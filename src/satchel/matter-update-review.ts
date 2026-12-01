import {atomic,audit,date,id,insist,integer,now,rows,stmt,text,type Actor,type Data} from './model';
import {eligible,fences} from './correspondence';
import {guard} from './trust-guards';
import {responsibleUpdateCounsel,updateSourceGuards,visibleMatterUpdate} from './matter-update-authority';

async function responsiblePerson(db:D1Database,email:string){
 insist(await stmt(db,"SELECT 1 FROM oa_operators o LEFT JOIN s_members m ON m.email=o.email WHERE o.email=? AND o.status='active' AND (o.role='owner' OR (m.active=1 AND m.role IN('lawyer','assistant')))",email).first(),'Choose an active responsible staff member',409);
}
const taskFitsPromise = (due:string)=>`t.matter_id=? AND t.deadline_id IS NULL AND t.due_date IS NOT NULL AND (t.status='done' OR t.due_date<=${due})`;

function reviewedPromise(input:unknown){
 insist(input&&typeof input==='object','Supply a reviewed promise');
 const p=input as Data, dueDate=p.dueDate==null?null:date(p.dueDate), dependencies=p.taskIds??[];
 insist(Array.isArray(dependencies)&&dependencies.length<=20,'Select at most twenty supporting tasks per promise');
 const taskIds=[...new Set(dependencies.map((taskId:unknown)=>text(taskId,'Supporting task',100)))];
 insist(!taskIds.length||dueDate,'Set a promise due date before selecting supporting tasks');
 return {id:id(),text:text(p.text,'Promise',2000),responsible:text(p.responsibleEmail,'Promise responsible person',254).toLowerCase(),dueDate,taskIds};
}
export async function editMatterUpdate(db:D1Database,actor:Actor,updateId:string,b:Data){
 const u=await visibleMatterUpdate(db,actor,updateId);await responsibleUpdateCounsel(db,actor,u.matter_id);
 insist(u.status==='draft'&&b.revision===u.revision,'Refresh the draft before editing',409);
 const title=text(b.title,'Reviewed title',200),body=text(b.body,'Reviewed client wording',20000),responsible=text(b.responsibleEmail,'Responsible person',254).toLowerCase(),dueAt=text(b.dueAt,'Scheduled instant',30),max=integer(b.maxContacts,'Trailing seven-day recipient contact limit',1,7);
 insist(!/[\r\n]/.test(title),'Use a single-line title');insist(Number.isFinite(Date.parse(dueAt))&&new Date(dueAt).toISOString()===dueAt,'Use an ISO UTC instant');await responsiblePerson(db,responsible);
 insist(Array.isArray(b.recipients)&&b.recipients.length>0&&b.recipients.length<=50,'Choose between one and fifty recipients');
 const recipients=[...new Set<string>(b.recipients.map((e:unknown)=>text(e,'Recipient',254).toLowerCase()))];
 insist(recipients.every(e=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)),'Use valid recipient emails');
 insist(Array.isArray(b.promises)&&b.promises.length<=50,'Supply at most fifty reviewed promises');
 const promises=b.promises.map(reviewedPromise),taskChecks:D1PreparedStatement[]=[];
 for(const p of promises){
  await responsiblePerson(db,p.responsible);
  if(!p.taskIds.length)continue;
  const count=`(SELECT COUNT(*) FROM s_tasks t WHERE ${taskFitsPromise('?')} AND t.id IN (SELECT value FROM json_each(?)))`;
  const params=[u.matter_id,p.dueDate,JSON.stringify(p.taskIds),p.taskIds.length];
  insist((await stmt(db,`SELECT ${count}=? AS valid`,...params).first<Data>())?.valid,'Choose dated supporting tasks on this matter that can meet the promise due date',409);
  taskChecks.push(guard(db,count+'=?',...params));
 }
 const revision=id();
 await atomic(db,actor,[...updateSourceGuards(db,actor,u),...taskChecks,guard(db,"EXISTS(SELECT 1 FROM s_matter_updates WHERE id=? AND status='draft' AND revision=?)",u.id,u.revision),
  stmt(db,'UPDATE s_matter_updates SET title=?,body=?,responsible_email=?,due_at=?,max_contacts=?,revision=? WHERE id=?',title,body,responsible,dueAt,max,revision,u.id),
  stmt(db,'DELETE FROM s_matter_update_recipients WHERE update_id=?',u.id),
  stmt(db,'DELETE FROM s_matter_update_promise_tasks WHERE promise_id IN(SELECT id FROM s_matter_update_promises WHERE update_id=?)',u.id),
  stmt(db,'DELETE FROM s_matter_update_promises WHERE update_id=?',u.id),
  ...recipients.map(email=>stmt(db,'INSERT INTO s_matter_update_recipients VALUES(?,?)',u.id,email)),
  ...promises.flatMap(p=>[stmt(db,'INSERT INTO s_matter_update_promises(id,update_id,text,responsible_email,due_date) VALUES(?,?,?,?,?)',p.id,u.id,p.text,p.responsible,p.dueDate),
   ...(p.taskIds.length?[stmt(db,'INSERT INTO s_matter_update_promise_tasks SELECT ?,value FROM json_each(?)',p.id,JSON.stringify(p.taskIds))]:[])]),
  audit(db,actor,'matter_update.draft_reviewed',u.id,JSON.stringify({revision,recipients,promises,dueAt}),{matterId:u.matter_id})]);
 return {id:u.id,revision};
}
export async function approveMatterUpdate(db:D1Database,actor:Actor,updateId:string,b:Data){
 const u=await visibleMatterUpdate(db,actor,updateId);await responsibleUpdateCounsel(db,actor,u.matter_id);
 insist(u.status==='draft'&&b.revision===u.revision&&b.confirmed===true,'Confirm the exact current wording, recipients, promises and scheduled instant',409);
 const note=text(b.reviewNote,'Review and sending authority',2000);insist(u.due_at,'Review the scheduled instant first',409);
 const recipients=await rows(db,'SELECT email FROM s_matter_update_recipients WHERE update_id=? ORDER BY email',u.id),promises=await rows(db,'SELECT * FROM s_matter_update_promises WHERE update_id=? ORDER BY id',u.id);
 insist(recipients.length,'Review at least one recipient',409);await responsiblePerson(db,u.responsible_email);for(const p of promises)await responsiblePerson(db,p.responsible_email);
 const checks:D1PreparedStatement[]=[];
 for(const r of recipients){const m={matter_id:u.matter_id,recipient:r.email};checks.push(...fences(db,actor,m,await eligible(db,actor,m)));}
 const links=await rows(db,'SELECT l.promise_id,l.task_id FROM s_matter_update_promise_tasks l JOIN s_matter_update_promises p ON p.id=l.promise_id WHERE p.update_id=? ORDER BY l.task_id',u.id);
 for(const p of promises)p.taskIds=links.filter(l=>l.promise_id===p.id).map(l=>l.task_id);
 const tasksCanMeetPromises=`NOT EXISTS(SELECT 1 FROM s_matter_update_promises p JOIN s_matter_update_promise_tasks l ON l.promise_id=p.id JOIN s_tasks t ON t.id=l.task_id WHERE p.update_id=? AND (p.due_date IS NULL OR NOT (${taskFitsPromise('p.due_date')})))`;
 insist((await stmt(db,`SELECT ${tasksCanMeetPromises} AS valid`,u.id,u.matter_id).first<Data>())?.valid,'A supporting task now slips past its promise. Review the draft again.',409);
 const at=now(),revision=id();
 // Recipients and promises were saved under the draft revision, so approval freezes the entire packet.
 await atomic(db,actor,[...updateSourceGuards(db,actor,u),...checks,guard(db,tasksCanMeetPromises,u.id,u.matter_id),guard(db,'EXISTS(SELECT 1 FROM s_matter_stage_profiles WHERE matter_id=? AND lawyer_email=?)',u.matter_id,actor.email),guard(db,"EXISTS(SELECT 1 FROM s_matter_updates WHERE id=? AND status='draft' AND revision=?)",u.id,u.revision),stmt(db,"UPDATE s_matter_updates SET status='approved',revision=?,approved_by=?,approved_counsel_id=?,approved_at=?,review_note=? WHERE id=?",revision,actor.email,actor.id,at,note,u.id),...recipients.map(r=>stmt(db,'INSERT INTO s_matter_update_jobs(id,update_id,matter_id,recipient,due_at,created_at) VALUES(?,?,?,?,?,?)',id(),u.id,u.matter_id,r.email,u.due_at,at)),audit(db,actor,'matter_update.approved',u.id,JSON.stringify({revision,title:u.title,body:u.body,sourceCitation:u.source_citation,recipients:recipients.map(r=>r.email),promises,dueAt:u.due_at,maxContacts:u.max_contacts,reviewNote:note}),{matterId:u.matter_id})]);
 return {id:u.id,revision};
}
