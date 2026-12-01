import {matterScopeFor} from './matter-scope';
import {atomic, audit, human, id, insist, integer, need, now, rows, stmt, type Actor, type Data} from './model';
import {staffReminderMailAuthorized} from './providers';
import {guard} from './trust-guards';

type Kind = 'task' | 'appointment';
const modes = ['off', 'workspace', 'both'];

function settings(body: Data) {
 insist(typeof body === 'object' && body !== null && modes.includes(body.mode), 'Choose off, in-app, or in-app and email');
 return {mode: body.mode, offsetMinutes: body.mode === 'off' ? 0 : integer(body.offsetMinutes, 'Minutes before', 0, 43200)};
}

export function reminderOverride(db: D1Database, kind: Kind, itemId: string, body: Data | null | undefined) {
 if (body === undefined) return [];
 if (body === null) return [stmt(db, 'DELETE FROM s_staff_reminder_overrides WHERE kind=? AND item_id=?', kind, itemId)];
 const {mode, offsetMinutes} = settings(body);
 return [stmt(db, `INSERT INTO s_staff_reminder_overrides(kind,item_id,mode,offset_minutes) VALUES(?,?,?,?)
  ON CONFLICT(kind,item_id) DO UPDATE SET mode=excluded.mode,offset_minutes=excluded.offset_minutes`, kind, itemId, mode, offsetMinutes)];
}

export function reminderOverrideJson(row: Data) {
 return row.reminder_mode ? {mode: row.reminder_mode, offsetMinutes: row.reminder_offset} : null;
}

export function taskNotificationWrites(db:D1Database,taskId:string,recipient:string,message:string,prerequisiteId:string|null=null) {
 const notificationId=id();
 return [
  ...(prerequisiteId===null?[stmt(db,`UPDATE s_staff_task_notification_mail SET status='skipped'
   WHERE status='queued' AND prerequisite_id IS NULL AND notification_id IN
   (SELECT id FROM s_task_notifications WHERE task_id=?)`,taskId)]:[]),
  stmt(db,'INSERT INTO s_task_notifications(id,task_id,recipient,message,created_at) VALUES(?,?,?,?,?)',notificationId,taskId,recipient,message,now()),
  stmt(db,`INSERT INTO s_staff_task_notification_mail(notification_id,prerequisite_id,status)
   SELECT ?,?,CASE WHEN ${staffReminderMailAuthorized} AND COALESCE(
    (SELECT mode FROM s_staff_reminder_overrides WHERE kind='task' AND item_id=?),
    (SELECT mode FROM s_staff_reminder_defaults WHERE kind='task'))='both' THEN 'queued' ELSE 'off' END`,
    notificationId,prerequisiteId,taskId),
 ];
}

export async function reminderDefaults(db: D1Database, actor: Actor) {
 human(actor); need(actor, 'owner');
 const saved = await rows(db, 'SELECT * FROM s_staff_reminder_defaults');
 const forKind = (kind: Kind, minutes: number) => {
  const row = saved.find(r => r.kind === kind);
  return {mode: row?.mode ?? 'off', offsetMinutes: row?.mode && row.mode !== 'off' ? row.offset_minutes : minutes};
 };
 const mail = await stmt(db, `SELECT ${staffReminderMailAuthorized} AS authorized`).first<number>('authorized');
 return {task: forKind('task', 60), appointment: forKind('appointment', 15), emailAuthorized: Boolean(mail)};
}

export async function saveReminderDefaults(db: D1Database, actor: Actor, body: Data) {
 human(actor); need(actor, 'owner');
 insist(body.kind === 'task' || body.kind === 'appointment', 'Choose task or appointment reminders');
 const {mode, offsetMinutes} = settings(body);
 await atomic(db, actor, [stmt(db, `INSERT INTO s_staff_reminder_defaults(kind,mode,offset_minutes) VALUES(?,?,?)
  ON CONFLICT(kind) DO UPDATE SET mode=excluded.mode,offset_minutes=excluded.offset_minutes`, body.kind, mode, offsetMinutes),
  audit(db, actor, 'staff_reminder.defaults_saved', body.kind, JSON.stringify({mode, offsetMinutes}))]);
 return reminderDefaults(db, actor);
}

// Use ordinary matter access at claim time. Temporary ethical-wall access does
// not authorize automation. The inbox also rechecks current access on every read.
function sourceDocumentAccess(document:string,version:string) {
 return `(${document} IS NULL OR EXISTS(SELECT 1 FROM s_documents d
  WHERE d.id=${document} AND d.erased_at IS NULL AND d.current_version=${version}
  AND (d.visibility='matter' OR d.created_by=o.email OR o.role='owner')))`;
}

export function staffReminderAccess(source: string, channel: 'person' | 'agent', includePrerequisite=false) {
 return `EXISTS(SELECT 1 FROM oa_operators o LEFT JOIN s_members m ON m.email=o.email
  WHERE o.email=${source}.recipient AND o.status='active' AND (o.role='owner' OR (m.active=1 AND m.role<>'client'))
  AND ${matterScopeFor(source+'.matter_id', 'o.role', 'o.email', "'"+channel+"'")}
  AND ${sourceDocumentAccess(source+'.document_id',source+'.document_version')}
  ${includePrerequisite?'AND '+sourceDocumentAccess(source+'.prerequisite_document_id',source+'.prerequisite_document_version'):''})`;
}

export const sameReminderSource = (source: string, delivery: string) =>
 `${source}.kind=${delivery}.kind AND ${source}.item_id=${delivery}.item_id
  AND ${source}.occurrence=${delivery}.occurrence AND ${source}.recipient=${delivery}.recipient`;

export async function myStaffReminders(db: D1Database, actor: Actor) {
 human(actor); need(actor, 'owner', 'lawyer', 'assistant', 'trust_officer', 'billing', 'accountant');
 const list = await rows(db, `SELECT r.*,s.title,s.matter_id,s.event_date,s.event_time,s.timezone
  FROM s_staff_reminder_deliveries r JOIN s_staff_reminder_sources s ON ${sameReminderSource('s','r')}
  WHERE r.recipient=? AND r.dismissed_at IS NULL AND (r.snoozed_until IS NULL OR r.snoozed_until<=?)
  AND ${staffReminderAccess('s','person')} ORDER BY r.shown_at DESC,r.id`, actor.email,Date.now());
 return list.map(r => ({
  id: r.id, kind: r.kind, itemId: r.item_id, matterId: r.matter_id, title: r.title,
  date: r.event_date, time: r.event_time, timezone: r.timezone, emailStatus: r.email_status,
  scheduledFor: new Date(r.scheduled_for).toISOString(),
 }));
}

export async function actOnStaffReminder(db: D1Database, actor: Actor, reminderId: string, body: Data) {
 human(actor); need(actor, 'owner', 'lawyer', 'assistant', 'trust_officer', 'billing', 'accountant');
 insist(body.action === 'dismiss' || body.action === 'snooze', 'Choose snooze or dismiss');
 const at = Date.now();
 const snoozedUntil = body.action === 'snooze' ? at + integer(body.minutes, 'Snooze minutes', 1, 10080)*60000 : null;
 const match=`SELECT s.matter_id FROM s_staff_reminder_deliveries r
  JOIN s_staff_reminder_sources s ON ${sameReminderSource('s','r')}
  WHERE r.id=? AND r.recipient=? AND r.dismissed_at IS NULL AND ${staffReminderAccess('s','person')}`;
 const reminder=await stmt(db,match,reminderId,actor.email).first<Data>();
 insist(reminder,'Reminder not found',404);
 await atomic(db,actor,[guard(db,`EXISTS(${match})`,reminderId,actor.email),
  stmt(db,'UPDATE s_staff_reminder_deliveries SET snoozed_until=?,dismissed_at=? WHERE id=?',
   snoozedUntil,body.action==='dismiss'?at:null,reminderId),
  audit(db,actor,body.action==='snooze'?'staff_reminder.snoozed':'staff_reminder.dismissed',reminderId,
   JSON.stringify({matterId:reminder.matter_id,snoozedUntil}))]);
 return {id: reminderId, snoozedUntil: snoozedUntil === null ? null : new Date(snoozedUntil).toISOString(), dismissed: body.action === 'dismiss'};
}
