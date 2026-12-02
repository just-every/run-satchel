import {useEffect,useState} from 'react';
import {api,dollars,Empty,Field,Form,today,type Row,type Run} from './common';
import {formatSteps,parseSteps,stepHelp} from './workflow-steps';
// MATTER-004: firm workflow templates, reviewed rollout, and this matter's runs.
const kindName:Record<string,string>={task:'Task',appointment:'Appointment',document_request:'Document request',draft_document:'Draft document',demand_deliverable:'Demand deliverable'};
const triggerName=(w:Row,stages:Row[])=>w.trigger==='stage'?`on moving to ${stages.find(s=>s.id===w.triggerStageId)?.name??'a stage'}`:w.trigger==='opening'?'on matter opening':'started by counsel';
function Template({w,stages,run}:{w:Row;stages:Row[];run:Run}){
 const [rollout,setRollout]=useState<Row|null>(null),current=w.versions.find((v:Row)=>v.version===w.currentVersion);
 return <article className="record" aria-label={'Workflow '+w.name}><strong>{w.name} · version {w.currentVersion}</strong><p>{triggerName(w,stages)} · {current.steps.length} steps</p>
  <ol>{current.steps.map((s:Row)=><li key={s.key}>{kindName[s.kind]}: {s.title} · day {s.offsetDays}</li>)}</ol>
  <details><summary>Edit {w.name}</summary><Form label="Save new version" submit={d=>run(()=>api('/workflows/'+w.id+'/versions',{version:w.currentVersion,steps:parseSteps(d.steps),note:d.note}),'Workflow version saved; generated history unchanged')}><label>Steps<textarea name="steps" rows={5} defaultValue={formatSteps(current.steps)}/></label><small>{stepHelp}</small><Field label="Version note" name="note"/></Form></details>
  <button type="button" className="quiet" onClick={()=>run(async()=>setRollout(await api('/workflows/'+w.id+'/rollout')),'Rollout previewed')}>Preview rollout of {w.name}</button>
  {rollout&&(rollout.matters.length?<Form label="Roll out to chosen matters" submit={d=>run(async()=>setRollout(await api('/workflows/'+w.id+'/rollout',{version:rollout.version,matterIds:rollout.matters.filter((m:Row)=>d['m:'+m.matterId]==='on').map((m:Row)=>m.matterId)})),'Rolled out to chosen matters')}>
   {rollout.matters.map((m:Row)=><label className="check" key={m.matterId}><input type="checkbox" name={'m:'+m.matterId}/>{m.matterNumber} · {m.title}: from version {m.fromVersion}, adds {m.newSteps.map((s:Row)=>s.title).join(', ')||'no new steps'}</label>)}</Form>:<p>No open matter runs an older version.</p>)}
 </article>;
}
function DemandDocumentLink({document}:{document:Row}){
 return <a href={`/api/satchel/documents/${encodeURIComponent(document.documentId)}/file?version=${document.version}&sha256=${encodeURIComponent(document.sha256)}`}>{document.name} · version {document.version}</a>;
}
function DemandMilestone({workflow,docs,deadlines,entries,run}:{workflow:Row;docs:Row[];deadlines:Row[];entries:Row[];run:Run}){
 const milestone=workflow.demandMilestone,complete=milestone.legalStatus==='complete';
 const deliverable=workflow.steps.find((step:Row)=>step.kind==='demand_deliverable');
 const draft=docs.find(d=>d.id===deliverable?.item?.id&&!d.erasedAt);
 const draftVersion=draft?.versions.find((v:Row)=>v.version===draft.currentVersion&&v.scanStatus!=='quarantined');
 const accepted=milestone.records.every((record:Row)=>record.accepted);
 const path='/workflow-runs/'+workflow.id;
 return <section aria-label="Demand milestone">
  <h4>Demand milestone</h4>
  <p>Legal milestone · {complete?'Complete':'Pending'}</p>
  {milestone.records.length>0&&<ul>{milestone.records.map((record:Row,index:number)=><li key={index}>{record.title} · {record.accepted?'Accepted':'Awaiting acceptance'}{record.document?<> · <DemandDocumentLink document={record.document}/></>:record.accepted?' · Original unavailable for review':''}</li>)}</ul>}
  {complete&&<p>{milestone.approval.deadlineDate&&<>Deadline confirmed for {milestone.approval.deadlineDate}. </>}Demand approved by {milestone.approval.by}.{milestone.approval.deliverable&&<> <DemandDocumentLink document={milestone.approval.deliverable}/></>}</p>}
  {milestone.canApprove&&(!accepted?<p>Accept the required records before approving the demand.</p>:
   !milestone.records.every((record:Row)=>record.document)?<p>All accepted originals must be available for review before approval.</p>:
   !deadlines.length?<p>Confirm a deadline in Deadlines before approving the demand.</p>:
   !deliverable?.item?<p>Generate the demand draft from this workflow before approving it.</p>:
   !draftVersion?<p>The current demand deliverable must be available for review.</p>:
   <Form key={draftVersion.sha256} label="Approve demand deliverable" submit={d=>run(()=>{
    const [deadlineId,deadlineRevision]=d.deadline.split(':');
    return api(path+'/demand-approval',{revision:workflow.revision,deadlineId,deadlineRevision,deliverableStep:deliverable.key,deliverableVersion:draftVersion.version,confirmed:d.confirmed==='on'});
   },'Demand milestone completed')}>
    <Field label="Confirmed deadline" name="deadline"><select name="deadline" required><option value="">Choose a deadline</option>{deadlines.map(d=><option key={d.id} value={d.id+':'+d.revision}>{d.title} · {d.date}</option>)}</select></Field>
    <p>Demand deliverable · <DemandDocumentLink document={{...draftVersion,documentId:draft!.id}}/></p>
    <label className="check"><input name="confirmed" type="checkbox" required/>I reviewed these records, this deadline and this deliverable version</label>
   </Form>)}
  {milestone.evidenceUnavailable&&<p>Approved evidence must be available for review before preparing a prebill.</p>}
  {milestone.canPrepare&&(entries.length?
   <details><summary>Prepare a prebill for counsel review</summary><Form label="Check and prepare prebill" submit={d=>run(()=>{
    const selected=entries.filter(e=>d['entry:'+e.id]==='on'),dates=selected.map(e=>e.date).sort();
    if(!selected.length)throw new Error('Select the recorded work to include in the prebill');
    return api(path+'/demand-prebill',{revision:workflow.revision,date:d.date,periodStart:dates[0],periodEnd:dates.at(-1),entryIds:selected.map(e=>e.id)});
   },'Demand prebill ready for counsel review')}>
    <p>Select recorded hourly time and expenses for this demand.</p>
    {entries.map(e=><label key={e.id} className="check"><input type="checkbox" name={'entry:'+e.id}/>{e.description} · {e.date}</label>)}
    <Field label="Prebill date" name="date" type="date" value={today()}/>
   </Form></details>:<p>Record billable hourly work in Time &amp; bills to prepare a prebill.</p>)}
  {milestone.bill&&<p>{milestone.bill.status==='void'?'Demand bill voided':milestone.bill.invoiceNumber?
   'Invoice '+milestone.bill.invoiceNumber:milestone.bill.status==='draft'?'Prebill prepared for counsel review in Time & bills':'Prebill reviewed · awaiting issue'}</p>}
  {milestone.collection&&<p>Collection · {milestone.collection.status==='resolved'?'Resolved':'Open'} · {dollars(milestone.collection.dueCents)} due</p>}
 </section>;
}
export function Workflows({matterId,actor,run,tick}:{matterId:string;actor:Row;run:Run;tick:number}){
 const [firm,setFirm]=useState<Row|null>(null),[mine,setMine]=useState<Row|null>(null),[stages,setStages]=useState<Row[]>([]),[preview,setPreview]=useState<Row|null>(null),[docs,setDocs]=useState<Row[]>([]);
 const [deadlines,setDeadlines]=useState<Row[]>([]),[entries,setEntries]=useState<Row[]>([]);
 useEffect(()=>{setPreview(null);setMine(null);setDocs([]);setDeadlines([]);setEntries([]);},[matterId]);
 useEffect(()=>{let active=true;Promise.all([api('/workflows'),api('/stages')]).then(([w,s])=>{if(active){setFirm(w);setStages(s.stages);}}).catch(e=>{if(active)void run(async()=>{throw e;});});return()=>{active=false;};},[tick]);
 const canReadDocuments=!actor.grants||actor.grants.documents!=='none';
 useEffect(()=>{let active=true;if(!matterId)return;Promise.all([api('/matters/'+matterId+'/workflows'),canReadDocuments?api('/matters/'+matterId+'/documents'):Promise.resolve([])]).then(([m,d])=>{if(active){setMine(m);setDocs(d);}}).catch(e=>{if(active)void run(async()=>{throw e;});});return()=>{active=false;};},[matterId,tick,canReadDocuments]);
 const loadsDeadlines=mine?.runs.some((r:Row)=>r.demandMilestone?.canApprove&&r.demandMilestone.records.every((record:Row)=>record.accepted));
 const loadsEntries=mine?.runs.some((r:Row)=>r.demandMilestone?.canPrepare);
 useEffect(()=>{
  if(!matterId)return;
  let active=true;
  if(loadsDeadlines)void api('/matters/'+matterId+'/deadlines').then(d=>{if(active)setDeadlines(d.filter((x:Row)=>x.confirmedAt&&['confirmed','done'].includes(x.status)));}).catch(e=>{if(active)void run(async()=>{throw e;});});
  if(loadsEntries)void api('/matters/'+matterId+'/billing').then(b=>{if(active)setEntries(b.entries.filter((x:Row)=>x.billable&&!x.reservedBy));}).catch(e=>{if(active)void run(async()=>{throw e;});});
  return()=>{active=false;};
 },[matterId,tick,loadsDeadlines,loadsEntries]);
 const counsel=['owner','lawyer'].includes(actor.role);
 if(!firm||(matterId&&!mine))return <section className="panel" aria-busy="true"><h2>Workflows</h2><p>Opening workflows…</p></section>;
 const runFor=(id:string)=>mine?.runs.find((r:Row)=>r.id===id);
 return <section className="panel"><h2>Workflows</h2>
  <h3>This matter</h3>{!matterId&&<p>Choose a matter to inspect its workflow runs.</p>}{mine&&!mine.runs.length&&<p>No workflow runs on this matter.</p>}
  {mine?.runs.map((r:Row)=><article className="record" key={r.id} aria-label={`Run ${r.workflowName} ${r.status}`}><strong>{r.workflowName} · version {r.version} · {r.status}</strong><p>Started {r.source==='manual'?'by counsel':r.source==='stage'?'by a stage transition (review below)':'on matter opening (review below)'}</p>
   <ul>{r.steps.map((s:Row)=><li key={s.key}>{kindName[s.kind]}: {s.title} · {s.item?'created':s.approved?'approved, not created':'not approved'}</li>)}</ul>
   {r.demandMilestone&&<DemandMilestone workflow={r} docs={docs} deadlines={deadlines} entries={entries} run={run}/>}
   {counsel&&r.status!=='stopped'&&<details><summary>Stop {r.workflowName}</summary><Form label="Stop run" submit={d=>run(()=>api('/workflow-runs/'+r.id+'/stop',{revision:r.revision,reason:d.reason}),'Run stopped; completed work kept')}><Field label="Reason" name="reason"/></Form></details>}
   {counsel&&r.status==='stopped'&&<details><summary>Restart {r.workflowName}</summary><Form label="Restart run" submit={d=>run(()=>api('/workflow-runs/'+r.id+'/restart',{revision:r.revision,reason:d.reason}),'Run restarted; only missing steps created')}><Field label="Reason" name="reason"/></Form></details>}
  </article>)}
  {matterId&&counsel&&firm.workflows.length>0&&<Form label="Preview workflow" submit={d=>run(async()=>setPreview(await api('/matters/'+matterId+'/workflow-preview',{workflowId:d.workflowId})),'Workflow previewed')}><Field label="Workflow" name="workflowId"><select name="workflowId">{firm.workflows.map((w:Row)=><option key={w.id} value={w.id}>{w.name}</option>)}</select></Field></Form>}
  {preview&&<Form label="Approve selected steps" submit={d=>run(async()=>{await api('/matters/'+matterId+'/workflow-runs',{workflowId:preview.workflowId,version:preview.version,revision:preview.run?runFor(preview.run.id)?.revision:undefined,steps:preview.steps.filter((s:Row)=>d['s:'+s.key]==='on').map((s:Row)=>s.key)});setPreview(null);},'Selected steps created once')}>
   <p>Preview of {preview.name} version {preview.version}{preview.run?` (${preview.run.status} run)`:''}</p>
   {preview.steps.map((s:Row)=><label className="check" key={s.key}><input type="checkbox" name={'s:'+s.key} disabled={s.created} defaultChecked={s.created}/>{kindName[s.kind]}: {s.title} · {s.date}{s.time?' '+s.time:''}{s.created?' · already created':''}</label>)}</Form>}
  {mine&&mine.documentRequests.length>0&&<><h3>Document requests</h3><p>Recorded in Satchel; nothing is sent to the client.</p>{mine.documentRequests.map((q:Row)=><article className="record" key={q.id} aria-label={'Request '+q.title}><strong>{q.title}</strong><p>{q.status==='open'?`Open · due ${q.dueDate}`:`Received ${q.receivedAt.slice(0,10)} · ${q.receivedBy}`}</p>
   {counsel&&(!actor.grants||actor.grants.documents==='write')&&q.status==='open'&&docs.length>0&&<Form label="Mark received" submit={d=>run(()=>api('/document-requests/'+q.id+'/receive',{documentId:d.documentId}),'Request marked received')}><Field label="Received document" name="documentId"><select name="documentId">{docs.map((x:Row)=><option key={x.id} value={x.id}>{x.title}</option>)}</select></Field></Form>}</article>)}</>}
  <h3>Firm workflows</h3>{!firm.workflows.length&&<Empty>No workflows yet.</Empty>}
  {firm.workflows.map((w:Row)=><Template key={w.id} w={w} stages={stages} run={run}/>)}
  {counsel&&<details><summary>New workflow</summary><Form label="Create workflow" submit={d=>run(()=>api('/workflows',{name:d.name,trigger:d.trigger,triggerStageId:d.trigger==='stage'?d.triggerStageId:undefined,steps:parseSteps(d.steps),note:d.note}),'Workflow created')}>
   <Field label="Workflow name" name="name"/><Field label="Starts" name="trigger"><select name="trigger"><option value="manual">When counsel starts it</option><option value="opening">On matter opening (proposed for review)</option><option value="stage">On an approved stage transition (proposed for review)</option></select></Field>
   {stages.length>0&&<Field label="Trigger stage" name="triggerStageId"><select name="triggerStageId">{stages.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>}
   <label>Steps<textarea name="steps" rows={5} required/></label><small>{stepHelp}</small><Field label="Version note" name="note"/></Form></details>}
 </section>;
}
