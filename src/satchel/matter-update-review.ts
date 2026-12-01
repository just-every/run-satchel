import {atomic,audit,date,id,insist,integer,now,rows,stmt,text,type Actor,type Data} from './model';
import {eligible,fences} from './correspondence';
import {guard} from './trust-guards';
import {responsibleUpdateCounsel,responsibleUpdateCounselGuards,updateSourceGuards,updateVisibleSources,visibleMatterUpdate} from './matter-update-authority';
import {parseGrants} from './custom-roles';
import {portalAccess,readerKinds} from './portal';
import {latePromiseTask} from './matter-update-followups';

async function responsiblePerson(db:D1Database,email:string){
 const person=await stmt(db,"SELECT o.id,o.display_name,CASE WHEN o.role='owner' THEN 'owner' ELSE m.role END role,r.permissions FROM oa_operators o LEFT JOIN s_members m ON m.email=o.email LEFT JOIN s_custom_roles r ON r.id=m.custom_role_id WHERE o.email=? AND o.status='active' AND (o.role='owner' OR (m.active=1 AND m.role IN('lawyer','assistant')))",email).first<Data>();
 insist(person,'Choose an active responsible staff member',409);
 return {id:person.id,email,name:person.display_name,role:person.role,channel:'person',...(person.role!=='owner'&&person.permissions?{grants:parseGrants(person.permissions)}:{})} satisfies Actor;
}
async function promiseOwner(db:D1Database,u:Data,email:string,tracked:boolean){
 const owner=await responsiblePerson(db,email);
 if(!tracked)return;
 const source=updateVisibleSources(owner);
 insist(await stmt(db,`SELECT 1 FROM s_matter_updates u WHERE u.id=? AND ${source.sql}`,u.id,...source.params).first(),'Choose a promise owner with access to the matter and its cited sources',409);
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
 const portalOnly=Boolean(u.cited_deadline_revision);
 const title=text(b.title,'Reviewed title',200),body=text(b.body,'Reviewed client wording',20000),responsible=text(b.responsibleEmail,'Responsible person',254).toLowerCase();
 const dueAt=portalOnly?null:text(b.dueAt,'Scheduled instant',30),max=portalOnly?u.max_contacts:integer(b.maxContacts,'Trailing seven-day recipient contact limit',1,7);
 insist(!/[\r\n]/.test(title),'Use a single-line title');
 insist(!dueAt||Number.isFinite(Date.parse(dueAt))&&new Date(dueAt).toISOString()===dueAt,'Use an ISO UTC instant');await responsiblePerson(db,responsible);
 insist(Array.isArray(b.recipients)&&b.recipients.length>0&&b.recipients.length<=50,'Choose between one and fifty recipients');
 const recipients=[...new Set<string>(b.recipients.map((e:unknown)=>text(e,'Recipient',254).toLowerCase()))];
 insist(recipients.every(e=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)),'Use valid recipient emails');
 insist(Array.isArray(b.promises)&&b.promises.length<=50,'Supply at most fifty reviewed promises');
 insist(!portalOnly||b.promises.length===0,'The follow-up keeps the original reviewed promise');
 const promises=b.promises.map(reviewedPromise),taskChecks:D1PreparedStatement[]=[];
 for(const p of promises){
  await promiseOwner(db,u,p.responsible,p.taskIds.length>0);
  if(!p.taskIds.length)continue;
  const count=`(SELECT COUNT(*) FROM s_tasks t WHERE ${taskFitsPromise('?')} AND t.id IN (SELECT value FROM json_each(?)))`;
  const params=[u.matter_id,p.dueDate,JSON.stringify(p.taskIds),p.taskIds.length];
  insist((await stmt(db,`SELECT ${count}=? AS valid`,...params).first<Data>())?.valid,'Choose dated supporting tasks on this matter that can meet the promise due date',409);
  taskChecks.push(guard(db,count+'=?',...params));
 }
 const revision=id();
 await atomic(db,actor,[...updateSourceGuards(db,actor,u),...responsibleUpdateCounselGuards(db,actor,u.matter_id),
  ...taskChecks,guard(db,"EXISTS(SELECT 1 FROM s_matter_updates WHERE id=? AND status='draft' AND revision=?)",u.id,u.revision),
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
 const portalOnly=Boolean(u.cited_deadline_revision);
 insist(u.status==='draft'&&b.revision===u.revision&&b.confirmed===true,'Confirm the exact current delivery packet',409);
 const note=text(b.reviewNote,'Review and sending authority',2000);insist(portalOnly||u.due_at,'Review the scheduled instant first',409);
 const recipients=await rows(db,'SELECT email FROM s_matter_update_recipients WHERE update_id=? ORDER BY email',u.id),promises=await rows(db,'SELECT * FROM s_matter_update_promises WHERE update_id=? ORDER BY id',u.id);
 insist(recipients.length,'Review at least one recipient',409);await responsiblePerson(db,u.responsible_email);
 const checks:D1PreparedStatement[]=[];
 if(portalOnly){
  const atRisk=`EXISTS(SELECT 1 FROM s_matter_update_promise_slips s
   JOIN s_matter_update_promises p ON p.id=s.promise_id
   JOIN s_matter_update_promise_tasks l ON l.promise_id=p.id
   JOIN s_tasks t ON t.id=l.task_id
   WHERE s.draft_id=? AND t.matter_id=? AND ${latePromiseTask})`;
  insist((await stmt(db,`SELECT ${atRisk} AS at_risk`,u.id,u.matter_id).first<Data>())?.at_risk,
   'This follow-up no longer has an open promise with late supporting tasks',409);
  checks.push(guard(db,atRisk,u.id,u.matter_id));
 }
 for(const r of recipients){
  if(portalOnly){
   const grant=portalAccess('?',readerKinds);
   insist((await stmt(db,`SELECT ${grant} AS allowed`,r.email,u.matter_id).first<Data>())?.allowed,'Every selected recipient needs current portal access',409);
   checks.push(guard(db,grant,r.email,u.matter_id));
  }else{
   const m={matter_id:u.matter_id,recipient:r.email};checks.push(...fences(db,actor,m,await eligible(db,actor,m)));
  }
 }
 const links=await rows(db,'SELECT l.promise_id,l.task_id FROM s_matter_update_promise_tasks l JOIN s_matter_update_promises p ON p.id=l.promise_id WHERE p.update_id=? ORDER BY l.task_id',u.id);
 for(const p of promises){
  p.taskIds=links.filter(l=>l.promise_id===p.id).map(l=>l.task_id);
  await promiseOwner(db,u,p.responsible_email,p.taskIds.length>0);
 }
 const tasksCanMeetPromises=`NOT EXISTS(SELECT 1 FROM s_matter_update_promises p JOIN s_matter_update_promise_tasks l ON l.promise_id=p.id JOIN s_tasks t ON t.id=l.task_id WHERE p.update_id=? AND (p.due_date IS NULL OR NOT (${taskFitsPromise('p.due_date')})))`;
 insist((await stmt(db,`SELECT ${tasksCanMeetPromises} AS valid`,u.id,u.matter_id).first<Data>())?.valid,'A supporting task now slips past its promise. Review the draft again.',409);
 const at=now(),revision=id(),dueAt=portalOnly?at:u.due_at;
 const jobs=recipients.map(r=>stmt(db,'INSERT INTO s_matter_update_jobs(id,update_id,matter_id,recipient,due_at,created_at,status,portal_published_at) VALUES(?,?,?,?,?,?,?,?)',
  id(),u.id,u.matter_id,r.email,dueAt,at,portalOnly?'finished':'queued',portalOnly?at:null));
 // Recipients and promises were saved under the draft revision, so approval freezes the entire packet.
 await atomic(db,actor,[...updateSourceGuards(db,actor,u),...responsibleUpdateCounselGuards(db,actor,u.matter_id),...checks,
  guard(db,tasksCanMeetPromises,u.id,u.matter_id),guard(db,"EXISTS(SELECT 1 FROM s_matter_updates WHERE id=? AND status='draft' AND revision=?)",u.id,u.revision),
  stmt(db,"UPDATE s_matter_updates SET status='approved',revision=?,approved_by=?,approved_counsel_id=?,approved_at=?,review_note=?,due_at=? WHERE id=?",revision,actor.email,actor.id,at,note,dueAt,u.id),...jobs,
  audit(db,actor,'matter_update.approved',u.id,JSON.stringify({revision,title:u.title,body:u.body,sourceCitation:u.source_citation,recipients:recipients.map(r=>r.email),promises,dueAt,maxContacts:u.max_contacts,reviewNote:note,delivery:portalOnly?'portal':'scheduled'}),{matterId:u.matter_id}),
  ...(portalOnly?[audit(db,actor,'matter_update.portal_published',u.id,JSON.stringify({revision,recipients:recipients.map(r=>r.email),publishedAt:at}),{matterId:u.matter_id})]:[])]);
 return {id:u.id,revision};
}
