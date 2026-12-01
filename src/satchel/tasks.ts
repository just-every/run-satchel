import {wallAllows} from './matter-scope';
// MATTER-003: dependent matter work. A task linked to a legal deadline takes its date
// from that deadline; reassignment, coverage and bulk updates never change a deadline.
import { atomic, audit, human, id, insist, integer, matter, need, now, rows, stmt, text, type Actor, type Data } from './model';
import { calendarDate, visibleDeadline, visibility } from './deadlines';
import { documentGuard, matterGuard, visibleDocument } from './documents';
import { firmToday } from './retention';
import {promiseTaskSlipWrites,refreshPromiseDrafts} from './matter-update-followups';
import {updateVisibleSources} from './matter-update-authority';
import {guard} from './trust-guards';
import { reminderOverride, reminderOverrideJson, staffReminderAccess, taskNotificationWrites } from './staff-reminders';

const priorities = ['low', 'normal', 'high', 'urgent'], recurrences = ['none', 'daily', 'weekly', 'monthly'];
const sees = `EXISTS(SELECT 1 FROM oa_operators o LEFT JOIN s_members m ON m.email=o.email WHERE o.email=? AND o.status='active' AND EXISTS(SELECT 1 FROM s_matters scope_matter WHERE scope_matter.id=? AND ${wallAllows('scope_matter.id','o.email')} AND (o.role='owner' OR (m.active=1 AND EXISTS(SELECT 1 FROM s_matter_access a WHERE a.matter_id=scope_matter.id AND a.email=o.email)))))`;
function fence(db: D1Database, sql: string, ...params: unknown[]) { const g = id(); return [stmt(db, `INSERT INTO s_guard(id,ok) SELECT ?,CASE WHEN ${sql} THEN 1 ELSE 0 END`, g, ...params), stmt(db, 'DELETE FROM s_guard WHERE id=?', g)]; }
const event = (db: D1Database, actor: Actor, taskId: string, kind: string, detail: Data, eventId=id()) => stmt(db, 'INSERT INTO s_task_events VALUES(?,?,?,?,?,?)', eventId, taskId, kind, JSON.stringify(detail), actor.email, now());
async function assignee(db: D1Database, email: unknown, matterId: string) {
 const e = text(email, 'Task owner', 254).toLowerCase();
 insist(await stmt(db, `SELECT ${sees} ok`, e, matterId).first<Data>().then(r => r?.ok), `${e} cannot see this matter; grant matter access first`);
 return e;
}
function nextDue(day: string, recurrence: string) {
 const d = new Date(day + 'T00:00:00Z');
 if (recurrence === 'daily') d.setUTCDate(d.getUTCDate() + 1);
 else if (recurrence === 'weekly') d.setUTCDate(d.getUTCDate() + 7);
 else { const target = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1); const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); d.setUTCDate(Math.min(target, last)); }
 return d.toISOString().slice(0, 10);
}

export async function listTasks(db: D1Database, actor: Actor, matterId: string) {
 const m = await matter(db, actor, matterId), today = await firmToday(db), access = visibility(actor);
 const tasks = await rows(db, `SELECT t.*,r.mode reminder_mode,r.offset_minutes reminder_offset,d.date deadline_date,d.status deadline_status,d.title deadline_title,o.display_name owner_name FROM s_tasks t LEFT JOIN s_deadlines d ON d.id=t.deadline_id LEFT JOIN oa_operators o ON o.email=t.owner_email LEFT JOIN s_staff_reminder_overrides r ON r.kind='task' AND r.item_id=t.id WHERE t.matter_id=? AND (t.deadline_id IS NULL OR EXISTS(SELECT 1 FROM s_deadlines t WHERE t.id=d.id AND ${access.sql})) ORDER BY t.status DESC,COALESCE(d.date,t.due_date,'9999'),t.created_at,t.id`, m.id, ...access.params);
 const deps = await rows(db, 'SELECT x.* FROM s_task_dependencies x JOIN s_tasks t ON t.id=x.task_id WHERE t.matter_id=?', m.id);
 const events = await rows(db, 'SELECT e.* FROM s_task_events e JOIN s_tasks t ON t.id=e.task_id WHERE t.matter_id=? ORDER BY e.at,e.id', m.id);
 const absences = await rows(db, "SELECT a.*,(SELECT covering_email FROM s_absence_coverage c WHERE c.absence_id=a.id ORDER BY assigned_at DESC,id DESC LIMIT 1) covering_email FROM s_absences a");
 const visibleIds = new Set(tasks.map(t => t.id));
 return tasks.map(t => {
  const due = t.deadline_id ? t.deadline_date : t.due_date, on = due && due > today ? due : today;
  const away = t.owner_email && t.status === 'open' ? absences.find(a => a.email === t.owner_email && a.start_date <= on && on <= a.end_date) : undefined;
  const prerequisites = tasks.filter(p => deps.some(d => d.task_id === t.id && d.prerequisite_id === p.id));
  const subtasks = tasks.filter(s => s.parent_id === t.id);
  const blockers = [...prerequisites.filter(p => p.status === 'open').map(p => ({ id: p.id, title: p.title, kind: 'prerequisite' })), ...subtasks.filter(s => s.status === 'open').map(s => ({ id: s.id, title: s.title, kind: 'subtask' }))];
  return { id: t.id, matterId: t.matter_id, parentId: visibleIds.has(t.parent_id) ? t.parent_id : null, title: t.title, priority: t.priority, dueDate: due, legalDate: t.deadline_id ? { deadlineId: t.deadline_id, title: t.deadline_title, status: t.deadline_status } : null, owner: t.owner_email, ownerName: t.owner_name ?? t.owner_email, recurrence: t.recurrence, seriesId: t.series_id, status: t.status, completedBy: t.completed_by, completedAt: t.completed_at, evidence: t.completion_evidence, revision: t.revision, reminder: reminderOverrideJson(t), prerequisites: prerequisites.map(p => ({ id: p.id, title: p.title, status: p.status })), subtasks: subtasks.map(s => s.id), blockers, coverage: away ? { absent: away.email, coveredBy: away.covering_email ?? null } : null, history: events.filter(e => e.task_id === t.id).map(e => { const detail = JSON.parse(e.detail); if (Array.isArray(detail.prerequisites)) detail.prerequisites = detail.prerequisites.filter((p: string) => visibleIds.has(p)); if (detail.parentId && !visibleIds.has(detail.parentId)) detail.parentId = null; return { kind: e.kind, actor: e.actor, at: e.at, detail }; }) };
 });
}

export async function createTask(db: D1Database, actor: Actor, matterId: string, body: Data) {
 human(actor); need(actor, 'owner', 'lawyer', 'assistant');
 const m = await matter(db, actor, matterId);
 const priority = body.priority ?? 'normal', recurrence = body.recurrence ?? 'none';
 insist(priorities.includes(priority), 'Choose low, normal, high or urgent'); insist(recurrences.includes(recurrence), 'Choose none, daily, weekly or monthly');
 const deadline = body.deadlineId ? await visibleDeadline(db, actor, text(body.deadlineId, 'Legal date', 100)) : null;
 insist(!deadline || deadline.matter_id === m.id, 'Legal date not found', 404);
 insist(!deadline || deadline.status !== 'superseded', 'Choose a legal date that has not been superseded', 409);
 insist(!deadline || !body.dueDate, 'A task linked to a legal date takes its date from that deadline');
 const due = body.dueDate ? calendarDate(body.dueDate) : null;
 insist(recurrence === 'none' || due, 'A recurring task needs its own due date');
 const owner = body.ownerEmail ? await assignee(db, body.ownerEmail, m.id) : null;
 const parent = body.parentId ? await stmt(db, 'SELECT * FROM s_tasks WHERE id=? AND matter_id=?', text(body.parentId, 'Parent task', 100), m.id).first<Data>() : null;
 insist(!body.parentId || parent, 'Parent task not found', 404); insist(!parent || parent.status === 'open', 'Add subtasks only to open tasks', 409);
 insist(!body.prerequisites || Array.isArray(body.prerequisites) && body.prerequisites.length <= 20, 'Choose at most 20 prerequisites');
 const prerequisites = [...new Set(((body.prerequisites ?? []) as unknown[]).map(p => text(p, 'Prerequisite', 100)))];
 for (const p of prerequisites) insist(await stmt(db, 'SELECT 1 FROM s_tasks WHERE id=? AND matter_id=?', p, m.id).first(), 'Prerequisite not found', 404);
 const t = { id: id(), title: text(body.title, 'Task title', 300) };
 await atomic(db, actor, [...matterGuard(db, actor, m.id), ...(owner ? fence(db, sees, owner, m.id) : []),
  ...(deadline ? fence(db, "EXISTS(SELECT 1 FROM s_deadlines WHERE id=? AND status<>'superseded')", deadline.id) : []),
  stmt(db, 'INSERT INTO s_tasks(id,matter_id,parent_id,title,priority,due_date,deadline_id,owner_email,recurrence,series_id,status,revision,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)', t.id, m.id, parent?.id ?? null, t.title, priority, due, deadline?.id ?? null, owner, recurrence, t.id, 'open', id(), actor.email, now()),
  ...reminderOverride(db, 'task', t.id, body.reminder),
  ...prerequisites.map(p => stmt(db, 'INSERT INTO s_task_dependencies VALUES(?,?)', t.id, p)),
  event(db, actor, t.id, 'created', { owner, priority, due, deadlineId: deadline?.id ?? null, prerequisites, parentId: parent?.id ?? null, recurrence }),
  ...(owner && owner !== actor.email ? taskNotificationWrites(db, t.id, owner, `Assigned to you: ${t.title}`) : []),
  audit(db, actor, 'task.created', t.id, JSON.stringify({ matterId: m.id, owner }), { matterId: m.id })]);
 return (await listTasks(db, actor, m.id)).find(x => x.id === t.id);
}

async function openTask(db: D1Database, actor: Actor, taskId: string) {
 human(actor); need(actor, 'owner', 'lawyer', 'assistant');
 const t = await stmt(db, 'SELECT * FROM s_tasks WHERE id=?', taskId).first<Data>(); insist(t, 'Task not found', 404);
 await matter(db, actor, t.matter_id); return t;
}

export async function setTaskReminder(db: D1Database, actor: Actor, taskId: string, body: Data) {
 const t = await openTask(db, actor, taskId);
 const deadline = t.deadline_id ? await visibleDeadline(db, actor, t.deadline_id) : null;
 const source = deadline?.document_id ? await visibleDocument(db, actor, deadline.document_id) : null;
 insist(t.status === 'open', 'Only open tasks can be reminded', 409);
 insist(body.reminder !== undefined, 'Choose task reminder settings');
 await atomic(db, actor, [...matterGuard(db, actor, t.matter_id),
  ...(source ? documentGuard(db, actor, source) : []),
  ...fence(db, "EXISTS(SELECT 1 FROM s_tasks WHERE id=? AND status='open' AND revision=?)", t.id, t.revision),
  ...reminderOverride(db, 'task', t.id, body.reminder),
  audit(db, actor, 'staff_reminder.task_settings_saved', t.id, '', {matterId: t.matter_id})]);
 return (await listTasks(db, actor, t.matter_id)).find(x => x.id === t.id);
}

export async function assignTask(db: D1Database, actor: Actor, taskId: string, body: Data) {
 const t = await openTask(db, actor, taskId); insist(t.status === 'open', 'A completed task keeps its owner', 409);
 const owner = await assignee(db, body.email, t.matter_id), reason = text(body.reason, 'Reassignment reason', 500);
 insist(body.revision === undefined || body.revision === t.revision, 'The task changed. Refresh before reassigning.', 409);
 await atomic(db, actor, [...matterGuard(db, actor, t.matter_id), ...fence(db, sees, owner, t.matter_id),
  ...fence(db, "EXISTS(SELECT 1 FROM s_tasks WHERE id=? AND status='open' AND revision=?)", t.id, t.revision),
  stmt(db, 'UPDATE s_tasks SET owner_email=?,revision=? WHERE id=? AND revision=?', owner, id(), t.id, t.revision),
  event(db, actor, t.id, 'reassigned', { from: t.owner_email, to: owner, reason }), ...taskNotificationWrites(db, t.id, owner, `Reassigned to you: ${t.title} (${reason})`),
  audit(db, actor, 'task.reassigned', t.id, JSON.stringify({ matterId: t.matter_id, from: t.owner_email, to: owner, reason }), { matterId: t.matter_id })]);
 return (await listTasks(db, actor, t.matter_id)).find(x => x.id === t.id);
}

export async function completeTask(db: D1Database, actor: Actor, taskId: string, body: Data) {
 const t = await openTask(db, actor, taskId), task = (await listTasks(db, actor, t.matter_id)).find(x => x.id === t.id)!;
 insist(t.status === 'open', 'This task is already complete', 409);
 insist(!task.blockers.length, `Finish first: ${task.blockers.map(b => b.title).join(', ')}`, 409);
 const evidence = text(body.evidence, 'Completion evidence', 2000), at = now();
 const writes = [...matterGuard(db, actor, t.matter_id),
  ...fence(db, "NOT EXISTS(SELECT 1 FROM s_task_dependencies x JOIN s_tasks p ON p.id=x.prerequisite_id WHERE x.task_id=? AND p.status='open') AND NOT EXISTS(SELECT 1 FROM s_tasks s WHERE s.parent_id=? AND s.status='open')", t.id, t.id),
  guard(db,"EXISTS(SELECT 1 FROM s_tasks WHERE id=? AND status='open' AND revision=?)",t.id,t.revision),
  stmt(db, "UPDATE s_tasks SET status='done',completed_by=?,completed_at=?,completion_evidence=?,revision=? WHERE id=? AND status='open' AND revision=?", actor.email, at, evidence, id(), t.id, t.revision),
  refreshPromiseDrafts(db,[t.id]),
  event(db, actor, t.id, 'completed', { evidence }), audit(db, actor, 'task.completed', t.id, JSON.stringify({ matterId: t.matter_id, evidence }), { matterId: t.matter_id })];
 // Owners of dependent work learn what was finished and what still blocks them.
 const all = await listTasks(db, actor, t.matter_id);
 for (const d of all.filter(x => x.status === 'open' && x.prerequisites.some((p: Data) => p.id === t.id) && x.owner)) {
  const blockers = d.blockers.filter((b: Data) => b.id !== t.id);
  const privateBlockers = blockers.length ? await rows(db, `SELECT t.id FROM json_each(?) x
   JOIN s_tasks t ON t.id=x.value JOIN s_deadlines d ON d.id=t.deadline_id JOIN s_documents doc ON doc.id=d.document_id
   WHERE doc.visibility<>'matter' AND doc.created_by<>?
   AND NOT EXISTS(SELECT 1 FROM oa_operators WHERE email=? AND role='owner' AND status='active')`,
   JSON.stringify(blockers.map((b: Data) => b.id)),d.owner,d.owner) : [];
  const remaining = blockers.map((b: Data) => privateBlockers.some(item => item.id === b.id) ? 'a task with a private source' : b.title);
  writes.push(...taskNotificationWrites(db, d.id, d.owner, remaining.length ? `${t.title} is done; ${d.title} is still blocked by ${remaining.join(', ')}` : `${t.title} is done; ${d.title} is ready to start`, t.id));
 }
 if (t.recurrence !== 'none') {
  const next = id(), due = nextDue(t.due_date, t.recurrence);
  writes.push(stmt(db, 'INSERT INTO s_tasks(id,matter_id,parent_id,title,priority,due_date,deadline_id,owner_email,recurrence,series_id,status,revision,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)', next, t.matter_id, t.parent_id, t.title, t.priority, due, null, t.owner_email, t.recurrence, t.series_id, 'open', id(), actor.email, at), event(db, actor, next, 'recurred', { previous: t.id, due }),
   stmt(db, "INSERT INTO s_staff_reminder_overrides(kind,item_id,mode,offset_minutes) SELECT kind,?,mode,offset_minutes FROM s_staff_reminder_overrides WHERE kind='task' AND item_id=?", next, t.id));
 }
 await atomic(db, actor, writes);
 return (await listTasks(db, actor, t.matter_id)).find(x => x.id === t.id);
}

// Bulk updates apply per task with their own history; a task linked to a legal date never moves.
export async function bulkTasks(db: D1Database, actor: Actor, matterId: string, body: Data) {
 human(actor); need(actor, 'owner', 'lawyer', 'assistant');
 const m = await matter(db, actor, matterId), reason = text(body.reason, 'Bulk update reason', 500);
 insist(Array.isArray(body.taskIds) && body.taskIds.length > 0 && body.taskIds.length <= 100, 'Choose 1 to 100 tasks');
 const owner = body.ownerEmail ? await assignee(db, body.ownerEmail, m.id) : null, priority = body.priority ?? null;
 insist(!priority || priorities.includes(priority), 'Choose low, normal, high or urgent');
 const shift = body.shiftDays === undefined || body.shiftDays === null || body.shiftDays === 0 ? 0 : integer(Math.abs(Number(body.shiftDays)), 'Days to shift', 1, 365) * Math.sign(Number(body.shiftDays));
 insist(owner || priority || shift, 'Choose an owner, a priority or days to shift');
 const taskIds = new Set(body.taskIds.map((taskId: unknown) => text(taskId, 'Task', 100)));
 const tasks = await rows(db, "SELECT * FROM s_tasks WHERE matter_id=? AND status='open' AND id IN (SELECT value FROM json_each(?))", m.id, JSON.stringify([...taskIds]));
 insist(tasks.length === taskIds.size, 'Every selected task must be open on this matter', 409);
 const writes = [...matterGuard(db, actor, m.id), ...(owner ? fence(db, sees, owner, m.id) : [])], skipped: Data[] = [];
 const movedEvents:string[]=[], movedTasks:string[]=[];
 for (const t of tasks) {
  const due = shift && !t.deadline_id && t.due_date ? (() => { const d = new Date(t.due_date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + shift); return d.toISOString().slice(0, 10); })() : t.due_date;
  if (shift && t.deadline_id) skipped.push({ id: t.id, title: t.title, reason: 'linked to a legal date; change the deadline itself' });
  const change = { owner: owner && owner !== t.owner_email ? { from: t.owner_email, to: owner } : null, priority: priority && priority !== t.priority ? { from: t.priority, to: priority } : null, due: due !== t.due_date ? { from: t.due_date, to: due } : null };
  if (!change.owner && !change.priority && !change.due) continue;
  const eventId=id();
  writes.push(guard(db,"EXISTS(SELECT 1 FROM s_tasks WHERE id=? AND status='open' AND revision=?)",t.id,t.revision),
   stmt(db, 'UPDATE s_tasks SET owner_email=?,priority=?,due_date=?,revision=? WHERE id=? AND revision=?', owner ?? t.owner_email, priority ?? t.priority, due, id(), t.id, t.revision),
   event(db, actor, t.id, 'bulk', { ...change, reason },eventId));
  if(change.due){movedEvents.push(eventId);movedTasks.push(t.id);}
  if (change.owner) writes.push(...taskNotificationWrites(db, t.id, owner!, `Reassigned to you: ${t.title} (${reason})`));
 }
 if(movedEvents.length)writes.push(refreshPromiseDrafts(db,movedTasks),...promiseTaskSlipWrites(db,actor,m.id,movedEvents));
 writes.push(audit(db, actor, 'task.bulk_updated', m.id, JSON.stringify({ matterId: m.id, tasks: tasks.map(t => t.id), owner, priority, shift, skipped: skipped.map(s => s.id), reason }), { matterId: m.id }));
 await atomic(db, actor, writes);
 return { tasks: (await listTasks(db, actor, m.id)).filter(t => tasks.some(x => x.id === t.id)), skipped };
}

export async function myNotifications(db: D1Database, actor: Actor) {
 human(actor);
 const source=updateVisibleSources(actor);
 const list = await rows(db, `SELECT n.*,s.matter_id FROM s_task_notifications n JOIN s_staff_task_notification_sources s ON s.id=n.id
  WHERE s.recipient=? AND ${staffReminderAccess('s','person',true)} AND (n.promise_draft_id IS NULL OR EXISTS(SELECT 1 FROM s_matter_updates u WHERE u.id=n.promise_draft_id AND ${source.sql}))
  ORDER BY n.created_at DESC,n.id`, actor.email,...source.params);
 return list.map(n => ({ id: n.id, taskId: n.task_id, matterId: n.matter_id, message: n.message, createdAt: n.created_at, readAt: n.read_at, ...(n.promise_draft_id?{promiseDraftId:n.promise_draft_id}:{}) }));
}
export async function readNotification(db: D1Database, actor: Actor, notificationId: string) {
 human(actor);
 const note=await stmt(db,`SELECT n.promise_draft_id,s.matter_id FROM s_task_notifications n JOIN s_staff_task_notification_sources s ON s.id=n.id
  WHERE n.id=? AND n.recipient=? AND n.read_at IS NULL`,notificationId,actor.email).first<Data>();
 insist(note,'The notification changed or is no longer available.',409);
 const checks=[guard(db,`EXISTS(SELECT 1 FROM s_task_notifications n JOIN s_staff_task_notification_sources s ON s.id=n.id
  WHERE n.id=? AND s.recipient=? AND n.read_at IS NULL AND n.promise_draft_id IS ? AND ${staffReminderAccess('s','person',true)})`,
  notificationId,actor.email,note.promise_draft_id)];
 if(note.promise_draft_id){
  const source=updateVisibleSources(actor);
  checks.push(guard(db,`EXISTS(SELECT 1 FROM s_matter_updates u WHERE u.id=? AND ${source.sql})`,note.promise_draft_id,...source.params));
 }
 await atomic(db, actor, [...checks,stmt(db, 'UPDATE s_task_notifications SET read_at=? WHERE id=? AND recipient=?', now(), notificationId, actor.email)]);
 return { id: notificationId, read: true };
}
