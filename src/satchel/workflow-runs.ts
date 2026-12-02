import {manualRequest,stopRequestReminders} from './request-reminders';
import {matterScope} from './matter-scope';
import {visibleDeadline} from './deadlines';
import {stagePrebillRun} from './prebill-runs';
import {invoiceFunds} from './trust-transfers';
import {allows,requireArea} from './role-areas';
// MATTER-004: reviewed workflow runs on one matter. Counsel previews a version, approves
// selected steps, stops or restarts the run; each approved step creates its record once.
import {atomic,audit,date,digest,Fault,id,insist,matter,now,rows,stmt,text,type Actor,type Data} from './model';
import {guard} from './trust-guards';
import {documentAccess,documentGuard,matterGuard,visibleDocument} from './documents';
import {firmToday} from './retention';
import {counsel,workflowVersion,type Step} from './workflows';

const addDays=(day:string,n:number)=>{const d=new Date(day+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
const openMatterGuard=(db:D1Database,matterId:string)=>guard(db,"EXISTS(SELECT 1 FROM s_matters WHERE id=? AND lifecycle_status='open')",matterId);
type DemandDocument={documentId:string;version:number};
type DemandRecord={title:string;requestId:string;acceptedBy:string}&DemandDocument;
type DemandEvidence={
 records:DemandRecord[];
 deadline:{id:string;revision:string;date:string;timezone:string;confirmedBy:string;documentId:string|null;version?:number|null};
 deliverable:DemandDocument;
};

// Before received_version was recorded, portal review created a fresh original.
// A manually received record with several versions has no reliable version pin.
const documentRequestsSql=`SELECT q.*,COALESCE(q.received_version,CASE WHEN d.current_version=1 OR EXISTS(
 SELECT 1 FROM s_request_uploads u WHERE u.request_id=q.id AND u.document_id=q.document_id AND u.review='accepted'
 ) THEN 1 END) accepted_version
 FROM s_document_requests q LEFT JOIN s_documents d ON d.id=q.document_id AND d.matter_id=q.matter_id`;

async function demandDocuments(db:D1Database,actor:Actor,matterId:string,references:DemandDocument[]) {
 if(!references.length||!allows(actor,'documents','read'))return [];
 const access=documentAccess(actor);
 return rows(db,`SELECT d.*,v.version evidence_version,v.name evidence_name,v.sha256 evidence_sha256
  FROM json_each(?) ref JOIN s_documents d ON d.id=json_extract(ref.value,'$.documentId')
  JOIN s_document_versions v ON v.document_id=d.id AND v.version=json_extract(ref.value,'$.version')
  WHERE d.matter_id=? AND d.erased_at IS NULL AND v.content_base64 IS NOT NULL AND ${access.sql}`,
  JSON.stringify(references),matterId,...access.params);
}
function reviewDocument(documents:Data[],reference:DemandDocument) {
 const d=documents.find(d=>d.id===reference.documentId&&d.evidence_version===reference.version);
 return d?{documentId:reference.documentId,version:reference.version,name:d.evidence_name,sha256:d.evidence_sha256}:null;
}

// Deadlines in archives made by the first implementation may omit the source
// version. The deadline row retains that immutable reference.
async function deadlineSource(db:D1Database,matterId:string,deadline:DemandEvidence['deadline']) {
 if(!deadline.documentId)return null;
 const version=deadline.version??(await stmt(db,'SELECT document_version FROM s_deadlines WHERE id=? AND matter_id=? AND document_id=?',deadline.id,matterId,deadline.documentId).first<Data>())?.document_version;
 return {documentId:deadline.documentId,version:version??0};
}
export function runEvent(db:D1Database,actor:Actor,runId:string,matterId:string,kind:string,detail:Data,at:string) {
 const eventId=id();
 return [stmt(db,'INSERT INTO s_workflow_run_events(id,run_id,kind,detail,actor,at) VALUES(?,?,?,?,?,?)',eventId,runId,kind,JSON.stringify(detail),actor.email,at),audit(db,actor,`workflow.run_${kind}`,runId,JSON.stringify({matterId,...detail}),{matterId})];
}
export async function liveRuns(db:D1Database,actor:Actor,workflowId:string) {
 return rows(db,`SELECT r.*,m.matter_number,m.title FROM s_workflow_runs r JOIN s_matters m ON m.id=r.matter_id WHERE r.workflow_id=? AND r.status IN ('proposed','active') AND m.lifecycle_status='open' AND (${matterScope('m.id', actor.channel === 'agent' ? "'agent'" : "'person'")}) ORDER BY m.matter_number,m.id`,workflowId,actor.role,actor.email);
}
// Dates count from the firm's local date when the step is generated. Generated
// appointments use the firm timezone and invite nobody; drafts are matter-visible text.
export async function applyWrites(db:D1Database,actor:Actor,run:Data,steps:Step[],keys:string[],at:string) {
 const m=await stmt(db,'SELECT * FROM s_matters WHERE id=?',run.matter_id).first<Data>(),today=await firmToday(db);
 const zone=(await stmt(db,'SELECT timezone FROM s_firm WHERE id=1').first<Data>())?.timezone??'UTC';
 const done=new Set((await rows(db,'SELECT step_key FROM s_workflow_run_items WHERE run_id=?',run.id)).map(i=>i.step_key));
 const writes:D1PreparedStatement[]=[openMatterGuard(db,run.matter_id)];
 for(const step of steps.filter(s=>keys.includes(s.key)&&!done.has(s.key))) {
  const itemId=id(),due=addDays(today,step.offsetDays);
  if(step.kind==='task')writes.push(stmt(db,"INSERT INTO s_tasks(id,matter_id,parent_id,title,priority,due_date,deadline_id,owner_email,recurrence,series_id,status,revision,created_by,created_at) VALUES(?,?,NULL,?,?,?,NULL,NULL,'none',?,'open',?,?,?)",itemId,run.matter_id,step.title,step.priority,due,itemId,id(),actor.email,at),
   stmt(db,"INSERT INTO s_task_events(id,task_id,kind,detail,actor,at) VALUES(?,?,'created',?,?,?)",id(),itemId,JSON.stringify({owner:null,priority:step.priority,due,workflowRunId:run.id,step:step.key}),actor.email,at));
  if(step.kind==='appointment')writes.push(stmt(db,"INSERT INTO s_appointments(id,matter_id,title,location,video_url,timezone,start_date,start_time,duration_minutes,frequency,repeat_interval,occurrences,created_by,created_at) VALUES(?,?,?,'','',?,?,?,?,'once',1,1,?,?)",itemId,run.matter_id,step.title,zone,due,step.time,step.durationMinutes,actor.email,at));
  if(step.kind==='document_request')writes.push(stmt(db,"INSERT INTO s_document_requests(id,matter_id,title,due_date,status,created_by,created_at) VALUES(?,?,?,?,'open',?,?)",itemId,run.matter_id,step.title,due,actor.email,at));
  const itemKind=step.kind==='demand_deliverable'?'draft_document':step.kind;
  if(itemKind==='draft_document') {
   const body=step.body!.replaceAll('{{matter}}',m!.title).replaceAll('{{client}}',m!.client).replaceAll('{{number}}',m!.matter_number??''),bytes=new TextEncoder().encode(body),name=`${step.title}.txt`.replace(/[\x00-\x1f\x7f/\\]/g,'-');
   writes.push(stmt(db,"INSERT INTO s_documents(id,matter_id,title,visibility,created_by,created_at,current_version,revision,updated_by,updated_channel,updated_at,document_type) VALUES(?,?,?,'matter',?,?,1,?,?,?,?,'draft')",itemId,run.matter_id,name,actor.email,at,id(),actor.email,actor.channel,at),
    stmt(db,"INSERT INTO s_document_versions(document_id,version,name,mime,declared_mime,size,sha256,content_base64,created_by,created_channel,created_at) VALUES(?,1,?,'text/plain','text/plain',?,?,?,?,?,?)",itemId,name,bytes.length,await digest(bytes),btoa(String.fromCharCode(...bytes)),actor.email,actor.channel,at));
  }
  writes.push(stmt(db,'INSERT INTO s_workflow_run_items(run_id,step_key,version,kind,item_id,created_by,created_at) VALUES(?,?,?,?,?,?,?)',run.id,step.key,run.version,itemKind,itemId,actor.email,at));
 }
 return writes;
}
const runJson=(r:Data,items:Data[],events:Data[],steps:Step[])=>({id:r.id,workflowId:r.workflow_id,workflowName:r.name,version:r.version,status:r.status,source:r.source,approvedSteps:JSON.parse(r.approved_steps),revision:r.revision,createdBy:r.created_by,createdAt:r.created_at,
 steps:steps.map(s=>({...s,approved:JSON.parse(r.approved_steps).includes(s.key),item:items.find(i=>i.run_id===r.id&&i.step_key===s.key)?{kind:items.find(i=>i.run_id===r.id&&i.step_key===s.key)!.kind,id:items.find(i=>i.run_id===r.id&&i.step_key===s.key)!.item_id}:null})),
 generated:items.filter(i=>i.run_id===r.id).map(i=>({key:i.step_key,kind:i.kind,id:i.item_id,version:i.version,createdAt:i.created_at})),
 history:events.filter(e=>e.run_id===r.id).map(e=>({kind:e.kind,detail:JSON.parse(e.detail),actor:e.actor,at:e.at}))});
export async function matterWorkflows(db:D1Database,actor:Actor,matterId:string) {
 const m=await matter(db,actor,matterId);
 const [runs,items,events,requests,milestones]=await Promise.all([
  rows(db,'SELECT r.*,w.name FROM s_workflow_runs r JOIN s_workflows w ON w.id=r.workflow_id WHERE r.matter_id=? ORDER BY r.created_at,r.id',matterId),
  rows(db,'SELECT i.* FROM s_workflow_run_items i JOIN s_workflow_runs r ON r.id=i.run_id WHERE r.matter_id=? ORDER BY i.created_at,i.step_key',matterId),
  rows(db,'SELECT e.* FROM s_workflow_run_events e JOIN s_workflow_runs r ON r.id=e.run_id WHERE r.matter_id=? ORDER BY e.at,e.id',matterId),
  rows(db,`${documentRequestsSql} WHERE q.matter_id=? AND ${manualRequest} ORDER BY q.created_at,q.id`,matterId),
  rows(db,`SELECT d.*,b.status bill_status,i.number invoice_number
   FROM s_workflow_demand_milestones d JOIN s_workflow_runs r ON r.id=d.run_id
   LEFT JOIN s_bills b ON b.id=d.prebill_id LEFT JOIN s_invoice_issues i ON i.bill_id=b.id WHERE r.matter_id=?`,matterId)]);
 return {runs:await Promise.all(runs.map(async r=>{
  const run=runJson(r,items,events,await workflowVersion(db,r.workflow_id,r.version));
  return {...run,demandMilestone:await demandMilestoneView(db,actor,run,requests,m,milestones.find(m=>m.run_id===r.id))};
 })),
  documentRequests:requests.map(q=>({id:q.id,title:q.title,dueDate:q.due_date,status:q.status,documentId:q.document_id,receivedBy:q.received_by,receivedAt:q.received_at}))};
}
export async function previewWorkflow(db:D1Database,actor:Actor,matterId:string,body:Data) {
 counsel(actor);const m=await matter(db,actor,matterId);
 const w=await stmt(db,'SELECT * FROM s_workflows WHERE id=?',text(body.workflowId,'Workflow',100)).first<Data>();insist(w,'Workflow not found',404);
 const run=await stmt(db,"SELECT * FROM s_workflow_runs WHERE matter_id=? AND workflow_id=? AND status IN ('proposed','active')",matterId,w.id).first<Data>();
 const version=run?.version??w.current_version,steps=await workflowVersion(db,w.id,version),today=await firmToday(db);
 const done=run?(await rows(db,'SELECT step_key FROM s_workflow_run_items WHERE run_id=?',run.id)).map(i=>i.step_key):[];
 return {workflowId:w.id,name:w.name,version,matterId,matterStatus:m.lifecycle_status,run:run?{id:run.id,status:run.status,revision:run.revision}:null,
  steps:steps.map(s=>({key:s.key,kind:s.kind,title:s.title,date:addDays(today,s.offsetDays),...(s.time?{time:s.time}:{}),created:done.includes(s.key)}))};
}
// Approving creates the run (or approves a proposed or active one) and generates every
// approved step not yet generated, in one transaction.
export async function approveWorkflow(db:D1Database,actor:Actor,matterId:string,body:Data) {
 const preview=await previewWorkflow(db,actor,matterId,body);
 insist(preview.matterStatus==='open','Reopen the matter and approve the run before generating its steps',409);
 insist(body.version===preview.version,'The workflow changed. Preview it again.',409);
 insist(Array.isArray(body.steps)&&body.steps.length>=1&&body.steps.every((k:unknown)=>preview.steps.some(s=>s.key===k)),'Approve one or more previewed steps');
 const at=now(),run=preview.run?await stmt(db,'SELECT * FROM s_workflow_runs WHERE id=?',preview.run.id).first<Data>():null;
 if(run)insist(body.revision===run.revision,'The workflow run changed. Preview it again.',409);
 const runId=run?.id??id(),approved=[...new Set([...(run?JSON.parse(run.approved_steps):[]),...body.steps])],revision=id();
 const writes=[...matterGuard(db,actor,matterId),...(run?[guard(db,'EXISTS(SELECT 1 FROM s_workflow_runs WHERE id=? AND revision=?)',run.id,run.revision),stmt(db,"UPDATE s_workflow_runs SET status='active',approved_steps=?,revision=?,updated_by=?,updated_at=? WHERE id=?",JSON.stringify(approved),revision,actor.email,at,run.id)]
  :[stmt(db,"INSERT INTO s_workflow_runs(id,workflow_id,matter_id,version,status,source,approved_steps,revision,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,'active','manual',?,?,?,?,?,?)",runId,preview.workflowId,matterId,preview.version,JSON.stringify(approved),revision,actor.email,at,actor.email,at)]),
  ...runEvent(db,actor,runId,matterId,'approved',{version:preview.version,steps:body.steps},at),
  ...await applyWrites(db,actor,{id:runId,matter_id:matterId,version:preview.version},await workflowVersion(db,preview.workflowId,preview.version),approved,at)];
 await atomic(db,actor,writes);
 return matterWorkflows(db,actor,matterId);
}
async function ownRun(db:D1Database,actor:Actor,runId:string,body:Data) {
 counsel(actor);const r=await stmt(db,'SELECT * FROM s_workflow_runs WHERE id=?',runId).first<Data>();insist(r,'Workflow run not found',404);
 const m=await matter(db,actor,r.matter_id);insist(body.revision===r.revision,'The workflow run changed. Refresh before continuing.',409);return {r,m};
}

async function demandMilestoneView(db:D1Database,actor:Actor,run:ReturnType<typeof runJson>,requests:Data[],matterRow:Data,milestone?:Data) {
 if(!milestone&&!run.steps.some(s=>s.kind==='demand_deliverable'))return null;
 const counselCanAct=actor.channel==='person'&&['owner','lawyer'].includes(actor.role)&&run.status==='active'&&matterRow.lifecycle_status==='open';
 const billing=actor.channel==='person'&&['owner','lawyer'].includes(actor.role)&&allows(actor,'billing','read');
 const documentsAllowed=allows(actor,'documents','read');
 const evidence:DemandEvidence|null=milestone?JSON.parse(milestone.evidence):null;
 const records=evidence?evidence.records.map(r=>({title:r.title,accepted:true,reference:r})):run.steps.filter(s=>s.kind==='document_request').map(s=>{
  const request=requests.find(q=>q.id===s.item?.id&&q.status==='received');
  return {title:s.title,accepted:!!request,reference:request?.accepted_version?{documentId:request.document_id,version:request.accepted_version}:null};
 });
 const source=documentsAllowed&&evidence?await deadlineSource(db,matterRow.id,evidence.deadline):null;
 const references:DemandDocument[]=records.flatMap(r=>r.reference?[r.reference]:[]);
 if(evidence)references.push(evidence.deliverable);
 if(source)references.push(source);
 const documents=await demandDocuments(db,actor,matterRow.id,references);
 const evidenceAvailable=documentsAllowed&&references.every(r=>reviewDocument(documents,r));
 const canCheck=counselCanAct&&documentsAllowed&&allows(actor,'billing','write')&&!!evidence&&!milestone?.prebill_id;
 const bill=milestone?.prebill_id&&billing?{id:milestone.prebill_id,status:milestone.bill_status,invoiceNumber:milestone.invoice_number}:null;
 const funds=bill?.invoiceNumber&&bill.status!=='void'&&allows(actor,'bank','full')?await invoiceFunds(db,bill.id):null;
 return {
  records: documentsAllowed?records.map(r=>({title:r.title,accepted:r.accepted,document:r.reference?reviewDocument(documents,r.reference):null})):[],
  legalStatus:milestone?'complete':'pending',
  approval:milestone&&evidence?{by:milestone.approved_by,at:milestone.approved_at,
   deadlineDate:documentsAllowed&&(!source||reviewDocument(documents,source))?evidence.deadline.date:null,
   deliverable:reviewDocument(documents,evidence.deliverable)}:null,
  canApprove:counselCanAct&&documentsAllowed&&!milestone,
  canPrepare:canCheck&&evidenceAvailable,
  evidenceUnavailable:canCheck&&!evidenceAvailable,
  bill,
  collection:funds?{status:funds.due_cents>0?'open':'resolved',dueCents:funds.due_cents}:null,
 };
}

async function activeDemandRun(db:D1Database,actor:Actor,runId:string,body:Data) {
 requireArea(actor,'documents','read');
 const {r,m}=await ownRun(db,actor,runId,body);
 insist(r.status==='active'&&m.lifecycle_status==='open','Resume the workflow on an open matter before continuing',409);
 const writes=[...matterGuard(db,actor,m.id),openMatterGuard(db,m.id),
  guard(db,"EXISTS(SELECT 1 FROM s_workflow_runs WHERE id=? AND revision=? AND status='active')",r.id,r.revision)];
 return {r,m,writes};
}

export async function approveDemandMilestone(db:D1Database,actor:Actor,runId:string,body:Data) {
 const {r,m,writes}=await activeDemandRun(db,actor,runId,body);
 insist(body.confirmed===true,'Confirm that you reviewed the accepted records, deadline and demand deliverable');
 const steps=await workflowVersion(db,r.workflow_id,r.version);
 const deliverable=steps.find(s=>s.kind==='demand_deliverable');
 insist(deliverable,'Add a demand deliverable step before approving the milestone',409);
 const required=steps.filter(s=>s.kind==='document_request');
 const [items,requests]=await Promise.all([
  rows(db,'SELECT * FROM s_workflow_run_items WHERE run_id=?',r.id),
  rows(db,`${documentRequestsSql} WHERE q.matter_id=? AND q.status='received' AND ${manualRequest}`,m.id),
 ]);
 insist(required.length,'This workflow has no required records',409);
 const records:DemandRecord[]=[];
 for(const step of required){
  const item=items.find(i=>i.step_key===step.key&&i.kind==='document_request');
  insist(item,'Generate all required document requests before approving the milestone',409);
  const request=requests.find(q=>q.id===item.item_id);
  insist(request,'Accept all required records before approving the milestone',409);
  insist(request.accepted_version,'The accepted record version is unavailable. Replace the workflow request and accept a retained original.',409);
  records.push({requestId:request.id,title:step.title,documentId:request.document_id,version:request.accepted_version,acceptedBy:request.received_by});
 }
 const recordDocuments=await demandDocuments(db,actor,m.id,records);
 insist(records.every(r=>reviewDocument(recordDocuments,r)),'Required records must be available for review on this matter',409);
 for(const document of recordDocuments)writes.push(...documentGuard(db,actor,document,false,false));
 const deadline=await visibleDeadline(db,actor,text(body.deadlineId,'Deadline',100));
 insist(deadline.matter_id===m.id&&deadline.confirmed_at&&['confirmed','done'].includes(deadline.status),'Choose a confirmed deadline on this matter',409);
 insist(body.deadlineRevision===deadline.revision,'Review the current confirmed deadline',409);
 writes.push(guard(db,'EXISTS(SELECT 1 FROM s_deadlines WHERE id=? AND revision=?)',deadline.id,deadline.revision));
 if(deadline.document_id){
  const source=await visibleDocument(db,actor,deadline.document_id);
  insist(!source.erased_at&&source.current_version===deadline.document_version,'The deadline source changed. Review a current confirmed deadline.',409);
  writes.push(...documentGuard(db,actor,source));
 }
 const draft=items.find(i=>i.kind==='draft_document'&&i.step_key===deliverable.key);
 insist(draft&&body.deliverableStep===deliverable.key,'Generate and select the demand deliverable on this run',409);
 const document=await visibleDocument(db,actor,draft.item_id);
 insist(document.matter_id===m.id&&!document.erased_at&&body.deliverableVersion===document.current_version,'Review the current retained version of the demand deliverable',409);
 insist(records.every(record=>record.documentId!==document.id),'The demand deliverable cannot serve as its own required record',409);
 const approvedDocument={documentId:document.id,version:document.current_version};
 insist((await demandDocuments(db,actor,m.id,[approvedDocument])).length,'The demand deliverable must be available for review',409);
 const at=now(),evidence:DemandEvidence={records,deadline:{id:deadline.id,revision:deadline.revision,date:deadline.date,timezone:deadline.timezone,confirmedBy:deadline.confirmed_by,documentId:deadline.document_id,version:deadline.document_version},
  deliverable:approvedDocument};
 await atomic(db,actor,[...writes,...documentGuard(db,actor,document),
  stmt(db,'INSERT INTO s_workflow_demand_milestones(run_id,evidence,approved_by,approved_at) VALUES(?,?,?,?)',r.id,JSON.stringify(evidence),actor.email,at),
  ...runEvent(db,actor,r.id,m.id,'demand_approved',{},at)]);
 return matterWorkflows(db,actor,m.id);
}

export async function checkDemandPrebill(db:D1Database,actor:Actor,runId:string,body:Data) {
 const {r,m,writes}=await activeDemandRun(db,actor,runId,body);
 requireArea(actor,'billing','write');
 const load=()=>stmt(db,'SELECT * FROM s_workflow_demand_milestones WHERE run_id=?',r.id).first<Data>();
 const milestone=await load();
 insist(milestone,'Counsel must approve the demand milestone before preparing a prebill',409);
 if(milestone.prebill_id)return matterWorkflows(db,actor,m.id);
 const evidence:DemandEvidence=JSON.parse(milestone.evidence);
 const references:DemandDocument[]=[evidence.deliverable,...evidence.records];
 const source=await deadlineSource(db,m.id,evidence.deadline);
 if(source)references.push(source);
 const documents=await demandDocuments(db,actor,m.id,references);
 insist(references.every(r=>reviewDocument(documents,r)),'Required demand evidence is unavailable for review',409);
 for(const document of documents)writes.push(...documentGuard(db,actor,document,false,false));
 try{
  const billDate=date(body.date),title=m.matter_number?'Demand milestone — '+m.matter_number:'Demand milestone';
  const staged=await stagePrebillRun(db,actor,{title,date:billDate,items:[{
   matterId:m.id,title,payer:m.client,periodStart:body.periodStart,periodEnd:body.periodEnd,arrangement:'hourly',entryIds:body.entryIds,
  }]});
  await atomic(db,actor,[...writes,guard(db,'EXISTS(SELECT 1 FROM s_workflow_demand_milestones WHERE run_id=? AND prebill_id IS NULL)',r.id),
   ...staged.writes,stmt(db,'UPDATE s_workflow_demand_milestones SET prebill_id=? WHERE run_id=?',staged.billIds[0],r.id),
   ...runEvent(db,actor,r.id,m.id,'demand_prebill_prepared',{},now())]);
 }catch(error){
  // A competing check can reserve the work before this request stages or commits.
  if(!(error instanceof Fault&&error.status===409&&(await load())?.prebill_id))throw error;
 }
 return matterWorkflows(db,actor,m.id);
}

// Stopping keeps every generated record and its history; nothing is deleted or cancelled.
export async function stopRun(db:D1Database,actor:Actor,runId:string,body:Data) {
 const {r}=await ownRun(db,actor,runId,body);insist(r.status!=='stopped','This run is already stopped',409);
 const at=now(),reason=text(body.reason,'Stop reason',2000);
 await atomic(db,actor,[...matterGuard(db,actor,r.matter_id),guard(db,'EXISTS(SELECT 1 FROM s_workflow_runs WHERE id=? AND revision=?)',r.id,r.revision),
  stmt(db,"UPDATE s_workflow_runs SET status='stopped',revision=?,updated_by=?,updated_at=? WHERE id=?",id(),actor.email,at,r.id),...runEvent(db,actor,r.id,r.matter_id,'stopped',{reason},at)]);
 return matterWorkflows(db,actor,r.matter_id);
}
// Restarting resumes the stopped run and generates only approved steps not yet generated.
export async function restartRun(db:D1Database,actor:Actor,runId:string,body:Data) {
 const {r,m}=await ownRun(db,actor,runId,body);insist(r.status==='stopped','Only a stopped run can be restarted',409);
 insist(m.lifecycle_status==='open','Reopen the matter and approve the run before generating its steps',409);
 const at=now(),reason=text(body.reason,'Restart reason',2000),approved=JSON.parse(r.approved_steps);
 await atomic(db,actor,[...matterGuard(db,actor,r.matter_id),guard(db,'EXISTS(SELECT 1 FROM s_workflow_runs WHERE id=? AND revision=?)',r.id,r.revision),
  stmt(db,"UPDATE s_workflow_runs SET status='active',revision=?,updated_by=?,updated_at=? WHERE id=?",id(),actor.email,at,r.id),...runEvent(db,actor,r.id,r.matter_id,'restarted',{reason},at),
  ...await applyWrites(db,actor,r,await workflowVersion(db,r.workflow_id,r.version),approved,at)]);
 return matterWorkflows(db,actor,r.matter_id);
}
export async function receiveDocumentRequest(db:D1Database,actor:Actor,requestId:string,body:Data) {
 counsel(actor);const q=await stmt(db,'SELECT * FROM s_document_requests WHERE id=?',requestId).first<Data>();insist(q,'Document request not found',404);
 await matter(db,actor,q.matter_id);insist(q.status==='open','This request is already received',409);
 insist(await stmt(db,`SELECT 1 FROM s_document_requests q WHERE q.id=? AND ${manualRequest}`,q.id).first(),'Accept the client upload from Document requests',409);
 const d=await visibleDocument(db,actor,text(body.documentId,'Received document',100));insist(d.matter_id===q.matter_id&&!d.erased_at,'Choose a retained document on this matter',409);
 const at=now();
 await atomic(db,actor,[...matterGuard(db,actor,q.matter_id),...documentGuard(db,actor,d),guard(db,"EXISTS(SELECT 1 FROM s_document_requests WHERE id=? AND status='open')",q.id),
  ...stopRequestReminders(db,q.id,'accepted',at),stmt(db,"UPDATE s_document_requests SET status='received',document_id=?,received_version=?,received_by=?,received_at=? WHERE id=? AND status='open'",d.id,d.current_version,actor.email,at,q.id),
  audit(db,actor,'document_request.received',q.id,JSON.stringify({matterId:q.matter_id,documentId:d.id,date:date(at.slice(0,10))}),{matterId:q.matter_id})]);
 return matterWorkflows(db,actor,q.matter_id);
}
// Triggers propose a run for counsel's review; nothing is generated until approval.
// Stage triggers fire only inside a MATTER-002 transition that passed its evidence checks.
export async function proposeRuns(db:D1Database,actor:Actor,matterId:string,source:'opening'|'stage',sourceId:string|null,at:string) {
 const triggered=source==='opening'?await rows(db,"SELECT * FROM s_workflows WHERE trigger='opening'"):await rows(db,"SELECT * FROM s_workflows WHERE trigger='stage' AND trigger_stage_id=?",sourceId);
 const live=new Set((await rows(db,"SELECT workflow_id FROM s_workflow_runs WHERE matter_id=? AND status IN ('proposed','active')",matterId)).map(r=>r.workflow_id));
 return triggered.filter(w=>!live.has(w.id)).flatMap(w=>{const runId=id();return [stmt(db,"INSERT INTO s_workflow_runs(id,workflow_id,matter_id,version,status,source,source_id,approved_steps,revision,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,'proposed',?,?,'[]',?,?,?,?,?)",runId,w.id,matterId,w.current_version,source,sourceId,id(),actor.email,at,actor.email,at),...runEvent(db,actor,runId,matterId,'proposed',{source,sourceId,version:w.current_version},at)];});
}
// MATTER-007 reopening: a live run resumes only when counsel selects it; every other
// live run is stopped with that reason, keeping all it generated.
export function reopenRunWrites(db:D1Database,actor:Actor,matterId:string,runs:Data[],selected:string[],at:string) {
 return runs.filter(r=>['proposed','active'].includes(r.status)).flatMap(r=>selected.includes(`workflow-run:${r.id}`)?runEvent(db,actor,r.id,matterId,'resumed',{on:'reopen'},at)
  :[stmt(db,"UPDATE s_workflow_runs SET status='stopped',revision=?,updated_by=?,updated_at=? WHERE id=?",id(),actor.email,at,r.id),...runEvent(db,actor,r.id,matterId,'stopped',{reason:'Not resumed on reopening'},at)]);
}
