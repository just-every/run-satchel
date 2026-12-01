import {wallAllows} from './matter-scope';
import type {Bindings} from '../auth.server';
import {MAIL_OFF,mailOff,operatorMail} from '../mail.server.mjs';
import {audit,Fault,id,now,rows,stmt,type Data} from './model';
import {eligible} from './reminder-access';
import {isQuiet,localInstant} from './reminder-time';
import {sameReminderSource,staffReminderAccess} from './staff-reminders';
import {staffReminderMailAuthorized} from './providers';
const live=`r.status='active' AND t.status='confirmed' AND EXISTS(SELECT 1 FROM oa_operators so WHERE so.id=r.created_by AND so.status='active' AND ${wallAllows('t.matter_id','so.email',"'agent'")} AND (so.role='owner' OR EXISTS(SELECT 1 FROM s_members sm JOIN s_matter_access sa ON sa.email=sm.email WHERE sm.email=so.email AND sm.active=1 AND sm.role='lawyer' AND sa.matter_id=t.matter_id)))`;
async function outcome(db:D1Database,d:Data,claim:string,status:string,provider:string,providerId:string|null,detail:string){
 await db.batch([stmt(db,"UPDATE s_reminder_deliveries SET status=?,provider=?,provider_id=?,detail=? WHERE id=? AND claim=? AND status='sending'",status,provider,providerId,detail,d.id,claim),audit(db,{id:'scheduled-reminders',email:'scheduler',role:'system',channel:'automation'},'deadline.reminder_result',d.id,JSON.stringify({recipient:d.recipient,status,provider,providerId,detail}))]);
}
export async function runReminders(env:Bindings,at=Date.now()){
 await Promise.all([runDeadlineReminders(env,at),runStaffReminders(env,at),runTaskNotificationMail(env,at)]);
}

async function runDeadlineReminders(env:Bindings,at:number){
 const db=env.DB;
 // A claimed send interrupted by a Worker restart is uncertain, never retried.
 await stmt(db,"UPDATE s_reminder_deliveries SET status='uncertain',detail='Worker stopped before recording the provider outcome. Reconcile before any new send.' WHERE status='sending' AND claimed_at<=?",at-600000).run();
 await stmt(db,`UPDATE s_reminder_deliveries SET status='cancelled',detail='Deadline or scheduling authority is no longer active' WHERE status='queued' AND NOT EXISTS(SELECT 1 FROM s_reminder_rules r JOIN s_deadlines t ON t.id=r.deadline_id WHERE r.id=rule_id AND ${live})`).run();
 const rules=await rows(db,`SELECT r.*,t.timezone FROM s_reminder_rules r JOIN s_deadlines t ON t.id=r.deadline_id WHERE ${live} AND r.due_at<=?`,at);
 for(const rule of rules){
  if(isQuiet(at,rule.timezone,rule.quiet_start,rule.quiet_end))continue;
  const primary=await rows(db,"SELECT * FROM s_reminder_deliveries WHERE rule_id=? AND stage='reminder'",rule.id);
  // Escalation waits for the actual primary attempt (quiet hours may defer it).
  const attempted=primary.filter(p=>p.attempted_at).map(p=>Date.parse(p.attempted_at));
  const base=attempted.length?Math.max(...attempted):rule.due_at;
  if(at>=base+rule.escalate_hours*3600000&&!primary.some(p=>p.acknowledged_at)){
   await db.batch((JSON.parse(rule.channels) as string[]).map(channel=>stmt(db,`INSERT OR IGNORE INTO s_reminder_deliveries(id,rule_id,stage,channel,recipient,status,scheduled_for) SELECT ?,r.id,'escalation',?,r.backup,'queued',? FROM s_reminder_rules r JOIN s_deadlines t ON t.id=r.deadline_id WHERE r.id=? AND ${live} AND NOT EXISTS(SELECT 1 FROM s_reminder_deliveries p WHERE p.rule_id=r.id AND p.stage='reminder' AND p.acknowledged_at IS NOT NULL)`,id(),channel,base+rule.escalate_hours*3600000,rule.id)));
  }
 }
 const pending=await rows(db,`SELECT d.*,r.quiet_start,r.quiet_end,t.timezone FROM s_reminder_deliveries d JOIN s_reminder_rules r ON r.id=d.rule_id JOIN s_deadlines t ON t.id=r.deadline_id WHERE d.status='queued' AND d.scheduled_for<=? AND ${live} ORDER BY d.scheduled_for,d.stage,d.id LIMIT 100`,at);
 for(const d of pending){
  if(isQuiet(at,d.timezone,d.quiet_start,d.quiet_end))continue;
  const claim=id(),attempted=new Date(at).toISOString();
  const result=await stmt(db,`UPDATE s_reminder_deliveries SET status='sending',claim=?,claimed_at=?,attempted_at=? WHERE id=? AND status='queued' AND EXISTS(SELECT 1 FROM s_reminder_rules r JOIN s_deadlines t ON t.id=r.deadline_id WHERE r.id=rule_id AND ${live} AND ${eligible('s_reminder_deliveries.recipient','t')} AND (s_reminder_deliveries.stage='reminder' OR NOT EXISTS(SELECT 1 FROM s_reminder_deliveries p WHERE p.rule_id=r.id AND p.stage='reminder' AND p.acknowledged_at IS NOT NULL)))`,claim,at,attempted,d.id).run();
  if(!result.meta.changes){await stmt(db,"UPDATE s_reminder_deliveries SET status='cancelled',detail='Recipient access changed, rule replaced, or primary acknowledged before sending' WHERE id=? AND status='queued'",d.id).run();continue;}
  if(d.channel==='workspace'){await outcome(db,d,claim,'available','workspace',d.id,'Reminder available to this recipient in the authenticated workspace; acknowledgment is separate.');continue;}
  const sender=operatorMail(env);
  if(!sender||!env.MAIL_FROM){await outcome(db,d,claim,'failed',env.MAIL_PROVIDER??'unconfigured',null,mailOff(env)?MAIL_OFF:'Configure the firm mail provider and sender. No alternative delivery was attempted.');continue;}
  try{
   const result=await sender.send({deliveryId:d.id,from:env.MAIL_FROM,to:[d.recipient],subject:d.stage==='escalation'?'Satchel deadline escalation':'Satchel deadline reminder',text:`A ${d.stage==='escalation'?'backup escalation':'deadline reminder'} needs your attention. Open your authenticated Satchel workspace: ${env.AUTH_ORIGIN}/app . Acknowledgment does not complete the underlying deadline.`,html:'',headers:{}});
   const status=result.status==='accepted'?'accepted':result.status==='development'?'development':result.status==='uncertain'?'uncertain':'failed';
   await outcome(db,d,claim,status,result.provider,result.providerMessageId,result.code??(status==='accepted'?'Provider accepted this message; mailbox delivery is unconfirmed.':`Provider result: ${result.status}`));
  }catch{await outcome(db,d,claim,'uncertain',env.MAIL_PROVIDER??'unconfigured',null,'The provider outcome is uncertain. Check the provider before resolving; no automatic resend.');}
 }
 return {processed:pending.length};
}

const minute=60_000,day=1440*minute;
async function sendStaffMail(env:Bindings,deliveryId:string,recipient:string,subject:string){
 try{
  const sender=operatorMail(env);
  if(!sender||!env.MAIL_FROM)return 'failed';
  const result=await sender.send({deliveryId,from:env.MAIL_FROM,to:[recipient],
   subject,text:new URL('/app?reminders=1',env.AUTH_ORIGIN).href,html:'',headers:{}});
  return result.status==='accepted'||result.status==='development'||result.status==='uncertain'?result.status:'failed';
 }catch{return 'uncertain';}
}

async function runTaskNotificationMail(env:Bindings,at:number){
 const db=env.DB;
 await stmt(db,"UPDATE s_staff_task_notification_mail SET status='uncertain' WHERE status='sending' AND claimed_at<=?",at-10*minute).run();
 const pending=await rows(db,`SELECT s.id,s.recipient FROM s_staff_task_notification_mail m
  JOIN s_staff_task_notification_sources s ON s.id=m.notification_id
  WHERE m.status='queued' AND s.created_at<=? ORDER BY s.created_at,s.id LIMIT 50`,new Date(at).toISOString());
 for(const notice of pending){
  const claim=await stmt(db,`UPDATE s_staff_task_notification_mail SET
   status=CASE WHEN ${staffReminderMailAuthorized} AND EXISTS(
    SELECT 1 FROM s_staff_task_notification_sources s WHERE s.id=notification_id
    AND s.task_status='open' AND s.owner_email=s.recipient AND s.mode='both' AND ${staffReminderAccess('s','agent',true)}
   ) THEN 'sending' ELSE 'skipped' END,claimed_at=?
   WHERE notification_id=? AND status='queued' RETURNING status`,at,notice.id).first<string>('status');
  if(claim!=='sending')continue;
  const status=await sendStaffMail(env,notice.id,notice.recipient,'Satchel task notification');
  await stmt(db,"UPDATE s_staff_task_notification_mail SET status=? WHERE notification_id=? AND status='sending'",status,notice.id).run();
 }
}

async function runStaffReminders(env:Bindings,at:number){
 const db=env.DB;
 await db.batch([
  stmt(db,"UPDATE s_staff_reminder_deliveries SET email_status='uncertain' WHERE email_status='sending' AND shown_at<=?",at-10*minute),
  stmt(db,"UPDATE s_staff_reminder_deliveries SET snoozed_until=NULL WHERE snoozed_until<=? AND dismissed_at IS NULL",at),
 ]);
 const date=(ms:number)=>new Date(ms).toISOString().slice(0,10);
 const candidates=await rows(db,`SELECT s.* FROM s_staff_reminder_sources s
  WHERE s.event_date BETWEEN ? AND ? AND ${staffReminderAccess('s','agent')}
  AND NOT EXISTS(SELECT 1 FROM s_staff_reminder_deliveries r WHERE ${sameReminderSource('s','r')})`,
  date(at-2*day),date(at+32*day));
 const due=candidates.flatMap(s=>{
  let starts:number;
  try{starts=localInstant(s.event_date,s.event_time,s.timezone);}
  catch(error){if(error instanceof Fault)return [];throw error;}
  const scheduledFor=starts-s.offset_minutes*minute;
  // A missed tick can catch up through the event's first scheduled interval.
  return scheduledFor<=at&&starts>at-15*minute?[{source:s,scheduledFor}]:[];
 }).sort((a,b)=>a.scheduledFor-b.scheduledFor);
 for(const {source:s,scheduledFor} of due.slice(0,100)){
  const deliveryId=id();
  // This write makes the inbox entry and claims the only email attempt. Match
  // the live schedule again in case an item or its access changed while reading.
  const claim=await stmt(db,`INSERT INTO s_staff_reminder_deliveries
   (id,kind,item_id,occurrence,recipient,scheduled_for,shown_at,email_status)
   SELECT ?,kind,item_id,occurrence,recipient,?,?,
    CASE WHEN mode<>'both' THEN 'off' WHEN ${staffReminderMailAuthorized} THEN 'sending' ELSE 'failed' END
   FROM s_staff_reminder_sources s
   WHERE kind=? AND item_id=? AND occurrence=? AND recipient=? AND event_date=? AND event_time=?
   AND timezone=? AND mode=? AND offset_minutes=? AND ${staffReminderAccess('s','agent')}
   ON CONFLICT(kind,item_id,occurrence,recipient) DO NOTHING RETURNING email_status`,
   deliveryId,scheduledFor,at,s.kind,s.item_id,s.occurrence,s.recipient,
   s.event_date,s.event_time,s.timezone,s.mode,s.offset_minutes).first<string>('email_status');
  if(claim!=='sending')continue;
  const status=await sendStaffMail(env,deliveryId,s.recipient,'Satchel reminder');
  await stmt(db,"UPDATE s_staff_reminder_deliveries SET email_status=? WHERE id=? AND email_status='sending'",status,deliveryId).run();
 }
}
