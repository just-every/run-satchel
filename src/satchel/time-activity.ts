import {activityAppointments} from './appointments';
import {documentAccess} from './documents';
import {matterScope} from './matter-scope';
import {atomic,id,insist,integer,now,rows,stmt,text,type Actor,type Data} from './model';
import {clock,localInstant} from './reminder-time';
import {allows} from './role-areas';
import {firmClock,localDate,timekeeper} from './timers';
import {accessGuard,guard} from './trust-guards';

const minuteMs=60_000;
const asIso=(minute:number)=>new Date(minute*minuteMs).toISOString();
const paddedDate=(day:string,days:number)=>new Date(Date.parse(day)+days*86_400_000).toISOString().slice(0,10);
const emailFile=(v:Data)=>/\.eml$/i.test(v.name)||v.declared_mime.toLowerCase()==='message/rfc822';
const noOverlap='This overlaps time already on your timesheet or running timer. Adjust or discard the overlapping suggestion.';
const ownsSource='(s.id=? OR s.merged_into=?)';
const latestAppointmentChange=`(SELECT c.id FROM s_appointment_changes c
 WHERE c.appointment_id=s.source_id AND c.occurrence=s.source_part ORDER BY c.changed_at DESC,c.id DESC LIMIT 1)`;

type Candidate={matterId:string;date:string;start:number;minutes:number;description:string;kind:'file'|'appointment';sourceId:string;part:number;change:string|null};

async function enabled(db:D1Database,actor:Actor){
 return Boolean((await stmt(db,'SELECT enabled FROM s_time_activity_preferences WHERE owner_email=?',actor.email).first<Data>())?.enabled);
}
const consentGuard=(db:D1Database,actor:Actor)=>guard(db,'EXISTS(SELECT 1 FROM s_time_activity_preferences WHERE owner_email=? AND enabled=1)',actor.email);

export async function setActivityPreference(db:D1Database,actor:Actor,body:Data){
 timekeeper(actor);
 insist(typeof body.enabled==='boolean','Choose whether to enable activity suggestions');
 await atomic(db,actor,[stmt(db,`INSERT INTO s_time_activity_preferences VALUES(?,?)
  ON CONFLICT(owner_email) DO UPDATE SET enabled=excluded.enabled`,actor.email,Number(body.enabled))]);
}

// File timestamps record filing or saving, so suggest a short interval ending
// at that event. Appointments have an actual scheduled interval.
export async function collectActivity(db:D1Database,actor:Actor,start:string,end:string){
 timekeeper(actor);
 insist(await enabled(db,actor),'Enable activity suggestions before checking for work',409);
 const {timezone}=await firmClock(db),from=paddedDate(start,-2),to=paddedDate(end,2),cutoff=now();
 const access=documentAccess(actor);
 const files=allows(actor,'documents','read')?await rows(db,`SELECT d.matter_id,v.document_id,v.version,v.name,v.declared_mime,v.created_at FROM s_document_versions v
  JOIN s_documents d ON d.id=v.document_id
  WHERE v.created_by=? AND v.created_channel='person' AND v.created_at>=? AND v.created_at<? AND v.content_base64 IS NOT NULL AND d.erased_at IS NULL AND ${access.sql}`,
  actor.email,from+'T00:00:00.000Z',to+'T00:00:00.000Z',...access.params):[];
 const candidates:Candidate[]=files.map(v=>{
  const email=emailFile(v),minutes=email?5:15,first=Math.floor(Date.parse(v.created_at)/minuteMs)-minutes;
  return {matterId:v.matter_id,date:localDate(asIso(first),timezone),start:first,minutes,
   description:email?'Review filed email':'Work on document',kind:'file',sourceId:v.document_id,part:v.version,change:null};
 });
 for(const a of await activityAppointments(db,actor,from,to)){
  for(const occurrence of a.occurrences){
   if(occurrence.status==='cancelled'||occurrence.end>cutoff)continue;
   candidates.push({matterId:a.matterId,date:localDate(occurrence.start,timezone),start:Date.parse(occurrence.start)/minuteMs,
    minutes:a.durationMinutes,description:'Attend appointment',kind:'appointment',sourceId:a.id,part:occurrence.index,change:occurrence.history.at(-1)?.id??null});
  }
 }
 const selected=candidates.filter(c=>c.date>=start&&c.date<=end).map(c=>({...c,id:id(),revision:id()}));
 await atomic(db,actor,[consentGuard(db,actor),stmt(db,`INSERT INTO s_time_activity
  (id,owner_email,matter_id,date,start_minute,minutes,description,billable,source_kind,source_id,source_part,source_change,revision)
  SELECT j.value->>'id',?,j.value->>'matterId',j.value->>'date',j.value->>'start',j.value->>'minutes',j.value->>'description',
         1,j.value->>'kind',j.value->>'sourceId',j.value->>'part',j.value->>'change',j.value->>'revision'
  FROM json_each(?) j WHERE ${matterScope("j.value->>'matterId'")}
  AND NOT EXISTS(SELECT 1 FROM s_time_activity previous
   JOIN s_time_activity root ON root.id=COALESCE(previous.merged_into,previous.id)
   JOIN s_time_drafts draft ON draft.id=root.draft_id
   WHERE previous.owner_email=? AND previous.source_kind=j.value->>'kind' AND previous.source_id=j.value->>'sourceId'
   AND previous.source_part=j.value->>'part' AND draft.status<>'rejected')
  ON CONFLICT(owner_email,source_kind,source_id,source_part,COALESCE(source_change,'')) DO NOTHING`,
  actor.email,JSON.stringify(selected),actor.role,actor.email,actor.email)]);
}

// Resolve the current original on each read. A changed appointment and an
// erased original cannot be newly accepted or posted from an old suggestion.
function sourceQuery(actor:Actor){
 const access=documentAccess(actor);
 return {
  sql:`SELECT s.id,COALESCE(s.merged_into,s.id) suggestion_id,s.source_kind,s.source_id,s.source_part,
   CASE WHEN s.source_kind='file' THEN v.name ELSE p.title END name,v.declared_mime,v.sha256
   FROM s_time_activity s
   LEFT JOIN s_documents d ON s.source_kind='file' AND d.id=s.source_id AND d.matter_id=s.matter_id AND d.erased_at IS NULL
     AND ? AND ${access.sql}
   LEFT JOIN s_document_versions v ON v.document_id=d.id AND v.version=s.source_part AND v.content_base64 IS NOT NULL
   LEFT JOIN s_appointments p ON s.source_kind='appointment' AND p.id=s.source_id AND p.matter_id=s.matter_id
     AND s.source_change IS ${latestAppointmentChange}`,
  params:[Number(allows(actor,'documents','read')),...access.params],
 };
}
function currentSourceCondition(actor:Actor,selector:string){
 const q=sourceQuery(actor);
 return {sql:`NOT EXISTS(SELECT 1 FROM (${q.sql} WHERE ${selector}) source WHERE source.name IS NULL)`,params:q.params};
}

async function checkSources(db:D1Database,actor:Actor,suggestionId:string){
 const q=currentSourceCondition(actor,ownsSource);
 const current=await stmt(db,`SELECT ${q.sql} ok`,...q.params,suggestionId,suggestionId).first<Data>();
 insist(current?.ok,'A source is unavailable or its appointment changed. Reject or discard this time before posting.',409);
 return guard(db,q.sql,...q.params,suggestionId,suggestionId);
}

export async function activityState(db:D1Database,actor:Actor,start:string,end:string){
 const optIn=await enabled(db,actor);
 const list=await rows(db,`SELECT s.*,m.matter_number FROM s_time_activity s JOIN s_matters m ON m.id=s.matter_id
  WHERE s.owner_email=? AND s.date BETWEEN ? AND ? AND (s.status='accepted' OR (? AND s.status='pending'))
  AND ${matterScope('s.matter_id')} ORDER BY s.date,s.start_minute,s.id`,actor.email,start,end,Number(optIn),actor.role,actor.email);
 const query=sourceQuery(actor);
 const records=list.length?await rows(db,`${query.sql} WHERE s.owner_email=? AND EXISTS(
  SELECT 1 FROM s_time_activity root WHERE root.id=COALESCE(s.merged_into,s.id) AND root.date BETWEEN ? AND ?
  AND (root.status='accepted' OR (? AND root.status='pending')) AND ${matterScope('root.matter_id')})
  ORDER BY s.id`,...query.params,actor.email,start,end,Number(optIn),actor.role,actor.email):[];
 const sources=new Map<string,Data[]>();
 for(const r of records){
  const list=sources.get(r.suggestion_id)??[];
  list.push({id:r.id,kind:r.source_kind==='appointment'?'appointment':r.name&&emailFile(r)?'email':'document',
   recordId:r.name?r.source_id:null,part:r.name?r.source_part:null,name:r.name,
   href:r.source_kind==='file'&&r.name?`/api/satchel/documents/${encodeURIComponent(r.source_id)}/file?version=${r.source_part}&sha256=${r.sha256}`:null});
  sources.set(r.suggestion_id,list);
 }
 const pending=list.filter(s=>s.status==='pending').map(s=>({
  id:s.id,matterId:s.matter_id,matterNumber:s.matter_number,date:s.date,start:asIso(s.start_minute),minutes:s.minutes,
  description:s.description,billable:!!s.billable,revision:s.revision,sources:sources.get(s.id)??[],
 }));
 return {enabled:optIn,pending,draftSources:new Map(list.filter(s=>s.draft_id).map(s=>[s.draft_id,sources.get(s.id)??[]]))};
}

function conflict(actor:Actor,start:number,end:number,excludeDraft:string|null,includeTimers:boolean){
 const sql=`NOT EXISTS(SELECT 1 FROM s_time_activity s JOIN s_time_drafts d ON d.id=s.draft_id
  WHERE s.owner_email=? AND d.status<>'rejected' AND d.id IS NOT ? AND s.start_minute<? AND s.start_minute+d.minutes>?)
  AND (?=0 OR NOT EXISTS(SELECT 1 FROM s_time_drafts d JOIN s_timer_intervals i ON i.id=d.interval_id
   WHERE d.owner_email=? AND d.status<>'rejected' AND unixepoch(i.started_at,'subsec')/60.0<?
   AND max(unixepoch(i.ended_at,'subsec')/60.0,unixepoch(i.started_at,'subsec')/60.0+d.minutes)>?)
   AND NOT EXISTS(SELECT 1 FROM s_timer_intervals WHERE owner_email=? AND ended_at IS NULL
    AND unixepoch(started_at,'subsec')/60.0<?))`;
 return {sql,params:[actor.email,excludeDraft,end,start,Number(includeTimers),actor.email,end,start,actor.email,end]};
}
async function nonoverlap(db:D1Database,actor:Actor,start:number,end:number,excludeDraft:string|null,includeTimers:boolean){
 const q=conflict(actor,start,end,excludeDraft,includeTimers);
 insist((await stmt(db,`SELECT ${q.sql} ok`,...q.params).first<Data>())?.ok,noOverlap,409);
 return guard(db,q.sql,...q.params);
}

// Used by the existing draft/posted workflow, including restoring a rejected
// draft and posting a timer recorded while a suggestion was awaiting review.
export async function activityDraftGuards(db:D1Database,actor:Actor,draft:Data,minutes:number){
 if(draft.activity_id){
  insist((draft.activity_start+minutes)*minuteMs<=Date.now(),'Review time that has already elapsed');
  return [await checkSources(db,actor,draft.activity_id),
   await nonoverlap(db,actor,draft.activity_start,draft.activity_start+minutes,draft.id,true)];
 }
 if(draft.interval_id){
  const i=await stmt(db,'SELECT started_at,ended_at FROM s_timer_intervals WHERE id=?',draft.interval_id).first<Data>();
  if(i?.ended_at){
   const start=Date.parse(i.started_at)/minuteMs,end=Math.max(start+minutes,Date.parse(i.ended_at)/minuteMs);
   return [await nonoverlap(db,actor,start,end,draft.id,false)];
  }
 }
 return [];
}

export async function reviewActivity(db:D1Database,actor:Actor,suggestionId:string,body:Data){
 timekeeper(actor);
 insist(await enabled(db,actor),'Enable activity suggestions before reviewing them',409);
 async function pending(suggestionId:string,revision:unknown){
  const s=await stmt(db,`SELECT s.* FROM s_time_activity s WHERE s.id=? AND s.owner_email=? AND ${matterScope('s.matter_id')}`,
   suggestionId,actor.email,actor.role,actor.email).first<Data>();
  insist(s,'Suggestion not found',404);
  insist(s.status==='pending'&&s.revision===revision,'The suggestion changed. Refresh before reviewing.',409);
  return s;
 }
 const s=await pending(suggestionId,body.revision);
 const writes=[consentGuard(db,actor),accessGuard(db,actor,s.matter_id)];
 const revisionGuard=(r:Data)=>guard(db,"EXISTS(SELECT 1 FROM s_time_activity WHERE id=? AND status='pending' AND revision=?)",r.id,r.revision);
 writes.push(revisionGuard(s));
 const op=body.action;
 insist(['edit','merge','discard','accept'].includes(op),'Choose a suggestion action');
 if(op!=='discard')writes.push(await checkSources(db,actor,s.id));

 if(op==='discard'){
  writes.push(stmt(db,"UPDATE s_time_activity SET status='discarded',revision=? WHERE id=?",id(),s.id));
 }else if(op==='merge'){
  const other=await pending(text(body.otherId,'Other suggestion',100),body.otherRevision);
  insist(other.id!==s.id&&other.matter_id===s.matter_id&&other.date===s.date,'Choose another suggestion on this matter and day');
  const start=Math.min(s.start_minute,other.start_minute),end=Math.max(s.start_minute+s.minutes,other.start_minute+other.minutes);
  insist(s.start_minute<other.start_minute+other.minutes&&other.start_minute<s.start_minute+s.minutes,'Choose suggestions whose times overlap');
  const minutes=integer(end-start,'Merged minutes',1,1440);
  writes.push(revisionGuard(other),await checkSources(db,actor,other.id),
   stmt(db,"UPDATE s_time_activity SET status='merged',merged_into=?,revision=? WHERE id=? OR merged_into=?",s.id,id(),other.id,other.id),
   stmt(db,'UPDATE s_time_activity SET start_minute=?,minutes=?,billable=?,revision=? WHERE id=?',start,minutes,Number(s.billable&&other.billable),id(),s.id));
 }else{
  const {timezone,rateCents}=await firmClock(db);
  let {start_minute:first,minutes,description,billable}=s;
  if(op==='edit'||['start','minutes','description','billable'].some(field=>Object.hasOwn(body,field))){
   const start=clock(body.start,'Start time');
   const previous=new Intl.DateTimeFormat('en-GB',{timeZone:timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(asIso(first)));
   if(start!==previous)first=localInstant(s.date,start,timezone)/minuteMs;
   minutes=integer(body.minutes,'Minutes',1,1440);
   description=text(body.description,'Work description',2000);
   insist(typeof body.billable==='boolean','Say whether the work is billable');
   billable=Number(body.billable);
  }
  insist((first+minutes)*minuteMs<=Date.now(),'Review time that has already elapsed');
  writes.push(stmt(db,'UPDATE s_time_activity SET start_minute=?,minutes=?,description=?,billable=?,revision=? WHERE id=?',
   first,minutes,description,billable,id(),s.id));
  if(op==='accept'){
   const at=now(),draftId=id();
   writes.push(await nonoverlap(db,actor,first,first+minutes,null,true),
    stmt(db,`INSERT INTO s_time_drafts(id,owner_email,matter_id,date,minutes,rate_cents,description,billable,source,status,revision,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,'timesheet','draft',?,?,?)`,draftId,actor.email,s.matter_id,s.date,minutes,rateCents,description,billable,id(),at,at),
    stmt(db,"UPDATE s_time_activity SET status='accepted',draft_id=? WHERE id=?",draftId,s.id));
  }
 }
 await atomic(db,actor,writes);
 return s.date as string;
}
