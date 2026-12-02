import {human,matter,need,rows,stmt,type Actor,type Data} from './model';
import {visibleDocument} from './documents';
import {updateVisibleSources} from './matter-update-authority';

export async function matterUpdateState(db:D1Database,actor:Actor,matterId:string){
 human(actor);need(actor,'owner','lawyer','assistant');await matter(db,actor,matterId);const access=updateVisibleSources(actor);
 const candidates=await rows(db,`SELECT u.* FROM s_matter_updates u WHERE u.matter_id=? AND ${access.sql} ORDER BY u.created_at DESC,u.id`,matterId,...access.params);
 const tasks=await rows(db,'SELECT id,title,status,due_date,completion_evidence FROM s_tasks WHERE matter_id=? AND deadline_id IS NULL AND due_date IS NOT NULL ORDER BY due_date,title,id',matterId);
 const taskById=new Map(tasks.map(t=>[t.id,t]));
 const links=await rows(db,'SELECT l.* FROM s_matter_update_promise_tasks l JOIN s_matter_update_promises p ON p.id=l.promise_id JOIN s_matter_updates u ON u.id=p.update_id WHERE u.matter_id=? ORDER BY l.task_id',matterId);
 const slips=await rows(db,`SELECT s.draft_id,s.promise_id,p.update_id,p.text,p.status promise_status,p.due_date promise_due_date,u.title update_title,e.task_id,e.at,
  json_extract(e.detail,'$.due.from') previous_due_date,json_extract(e.detail,'$.due.to') new_due_date
  FROM s_matter_update_promise_slips s JOIN s_matter_update_promises p ON p.id=s.promise_id
  JOIN s_matter_updates u ON u.id=p.update_id JOIN s_task_events e ON e.id=s.task_event_id
  WHERE u.matter_id=? AND ${access.sql}`,matterId,...access.params);
 const updates:Data[]=[];
 for(const u of candidates){
  const [recipients,promises,jobs,replies]=await Promise.all([rows(db,'SELECT email FROM s_matter_update_recipients WHERE update_id=? ORDER BY email',u.id),rows(db,'SELECT * FROM s_matter_update_promises WHERE update_id=? ORDER BY id',u.id),rows(db,'SELECT * FROM s_matter_update_jobs WHERE update_id=? ORDER BY recipient',u.id),rows(db,'SELECT * FROM s_matter_update_replies WHERE update_id=? ORDER BY created_at,id',u.id)]);
  let permitted=true;for(const promise of promises)if(promise.fulfilled_document_id){try{await visibleDocument(db,actor,promise.fulfilled_document_id);}catch(error){if((error as {status?:number}).status!==404)throw error;permitted=false;break;}}if(!permitted)continue;
  for(const promise of promises){
   promise.tasks=links.filter(l=>l.promise_id===promise.id).flatMap(l=>taskById.has(l.task_id)?[taskById.get(l.task_id)]:[]);
   promise.slip=slips.find(s=>s.promise_id===promise.id)??null;
  }
  for(const j of jobs){
   const a=j.correspondence_id?await stmt(db,'SELECT * FROM s_correspondence_attempts WHERE correspondence_id=? ORDER BY decision_at DESC,rowid DESC LIMIT 1',j.correspondence_id).first<Data>():null;
   if(a){const events=await rows(db,'SELECT * FROM s_correspondence_events WHERE attempt_id=? ORDER BY observed_at,id',a.id),outcomes=events.map(e=>e.status);j.attempt_id=a.id;j.mail_status=a.status;j.mail_outcome=outcomes.includes('complained')?'complained':outcomes.includes('bounced')?'bounced':outcomes.includes('delivered')?'delivered':events.at(-1)?.status??(a.status==='sending'?'uncertain':a.status);j.mail_detail=a.detail;}
   else{j.mail_status='not_prepared';j.mail_outcome='not_prepared';}
  }
  updates.push(u);u.recipients=recipients.map(r=>r.email);u.promises=promises;u.jobs=jobs;u.replies=replies;u.outstandingActions=JSON.parse(u.actions_json);
  const slip=slips.find(s=>s.draft_id===u.id);
  const lateTasks=slip?.promise_status==='open'?links.filter(l=>l.promise_id===slip.promise_id)
   .map(l=>taskById.get(l.task_id)).filter((t):t is Data=>Boolean(t&&t.status==='open'&&t.due_date>slip.promise_due_date)):[];
  u.promiseFollowup=slip?{...slip,task_title:taskById.get(slip.task_id)?.title,late_tasks:lateTasks.map(({id,title,due_date})=>({id,title,due_date}))}:null;
 }
 return {updates,supportingTasks:tasks.map(({id,title,due_date,status})=>({id,title,due_date,status})),followups:updates.flatMap(u=>u.replies.filter((r:Data)=>!r.completed_at).map((r:Data)=>({...r,title:u.title})))};
}
