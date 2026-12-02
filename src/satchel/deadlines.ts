import {confirmedMatterUpdateWrites} from './matter-updates';
import {matterScope} from './matter-scope';
/* Adapted from just-every/run-locket obligations.ts,
 * commit 82478229f356d017bda62b4944b584138ef9671c.
 * MIT License, Copyright (c) 2026 Run Edit Run. See LICENSE for permission
 * and warranty disclaimer. Exact source versions, proposed/confirmed/done
 * transitions and audit fences are retained. */
import { atomic, audit, digest, human, id, insist, integer, matter, need, now, rows, stmt, text, type Actor, type Data } from './model';
import { documentAccess, documentGuard, matterGuard, visibleDocument } from './documents';
import { guard } from './trust-guards';

export const deadlineKinds = ['deadline', 'limitation', 'hearing', 'filing'];

export function calendarDate(value: unknown) {
 const day = text(value, 'Date', 10), parsed = new Date(day);
 insist(/^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day, 'Use a valid YYYY-MM-DD date');
 return day;
}

export function timezone(value: unknown) {
 const zone = text(value, 'Timezone', 100);
 try { new Intl.DateTimeFormat('en-US', { timeZone: zone }).format(); }
 catch { insist(false, 'Use an IANA timezone such as America/New_York'); }
 return zone;
}

function deadlineJson(d: Data, events: Data[] = []) {
 return { id: d.id, matterId: d.matter_id, matterNumber:d.matter_number, title: d.title, kind: d.kind ?? 'deadline', owner: d.owner_email ?? null, date: d.date, timezone: d.timezone, source: d.source, documentId: d.document_id, version: d.document_version, trialOffsetDays: d.trial_offset_days, status: d.status, active: d.status === 'confirmed', revision: d.revision, proposedBy: d.proposed_by, proposedChannel: d.proposed_channel, proposedAt: d.proposed_at, confirmedBy: d.confirmed_by, confirmedAt: d.confirmed_at, completedBy: d.completed_by, completedAt: d.completed_at, completionEvidence: d.completion_evidence, events: events.filter(e => e.deadline_id === d.id).map(e => ({ action: e.action, actor: e.actor, channel: e.channel, at: e.at, detail: JSON.parse(e.detail) })) };
}

function offsetDate(day: string, days: number) {
 const result = new Date(day);
 result.setUTCDate(result.getUTCDate() + days);
 return calendarDate(result.toISOString().split('T')[0]);
}

async function currentTrial(db: D1Database, actor: Actor, deadlineId: string, matterId?: string) {
 const trial = await visibleDeadline(db, actor, deadlineId);
 insist(!matterId || trial.matter_id === matterId, 'Trial hearing not found', 404);
 insist(trial.kind === 'hearing' && trial.trial_offset_days === null && trial.status === 'confirmed', 'Choose a current confirmed hearing as the trial date', 409);
 return trial;
}

function confirmedGuard(db: D1Database, row: Data) {
 return guard(db, "EXISTS(SELECT 1 FROM s_deadlines WHERE id=? AND revision=? AND status='confirmed')", row.id, row.revision);
}

export function visibility(actor: Actor) {
 const access = documentAccess(actor);
 return { sql: `(t.document_id IS NULL OR EXISTS(SELECT 1 FROM s_documents d WHERE d.id=t.document_id AND ${access.sql}))`, params: access.params };
}

export async function visibleDeadline(db: D1Database, actor: Actor, deadlineId: string) {
 const access = visibility(actor);
 const deadline = await stmt(db, `SELECT t.*,(SELECT matter_number FROM s_matters WHERE id=t.matter_id) AS matter_number FROM s_deadlines t WHERE t.id=? AND (${matterScope('t.matter_id', actor.channel === 'agent' ? "'agent'" : "'person'")}) AND ${access.sql}`, deadlineId, actor.role, actor.email, ...access.params).first<Data>();
 insist(deadline, 'Deadline not found', 404); return deadline;
}

function event(db: D1Database, actor: Actor, deadline: Data, action: string, at: string, detail: Data = {}) {
 const evidence = { source: deadline.source, documentId: deadline.document_id, version: deadline.document_version, date: deadline.date, timezone: deadline.timezone, ...detail };
 return [stmt(db, 'INSERT INTO s_deadline_events(id,deadline_id,action,actor,channel,at,detail) VALUES(?,?,?,?,?,?,?)', id(), deadline.id, action, actor.email, actor.channel, at, JSON.stringify(evidence)), audit(db, actor, `deadline.${action}`, deadline.id, JSON.stringify({ ...evidence, channel: actor.channel }))];
}

export async function listDeadlines(db: D1Database, actor: Actor, matterId: string) {
 await matter(db, actor, matterId);
 const access = visibility(actor);
 const deadlines = await rows(db, `SELECT t.*,(SELECT matter_number FROM s_matters WHERE id=t.matter_id) AS matter_number FROM s_deadlines t WHERE t.matter_id=? AND (${matterScope('t.matter_id', actor.channel === 'agent' ? "'agent'" : "'person'")}) AND ${access.sql} ORDER BY t.date,t.proposed_at,t.id`, matterId, actor.role, actor.email, ...access.params);
 const events = await rows(db, `SELECT e.* FROM s_deadline_events e JOIN s_deadlines t ON t.id=e.deadline_id WHERE t.matter_id=? AND (${matterScope('t.matter_id', actor.channel === 'agent' ? "'agent'" : "'person'")}) AND ${access.sql} ORDER BY e.at,e.id`, matterId, actor.role, actor.email, ...access.params);
 return deadlines.map(d => deadlineJson(d, events));
}

export async function proposeDeadline(db: D1Database, actor: Actor, matterId: string, body: Data) {
 need(actor, 'owner', 'lawyer', 'assistant');
 await matter(db, actor, matterId);
 const kind = body.kind ?? 'deadline'; insist(deadlineKinds.includes(kind), 'Choose deadline, limitation, hearing or filing');
 const title = text(body.title, 'Deadline title', 500), zone = timezone(body.timezone), source = text(body.source, 'Source and citation', 4000);
 const document = body.documentId ? await visibleDocument(db, actor, text(body.documentId, 'Source document ID', 100)) : null;
 if (document) { insist(document.matter_id === matterId, 'Source document not found', 404); insist(!document.erased_at, 'Use an available original as the deadline source', 409); }
 insist(document || body.version === undefined || body.version === null, 'A source version requires a document');
 const version = document ? integer(body.version ?? document.current_version, 'Source version', 1) : null;
 // Proposals against superseded text must use the current original.
 if (document) insist(version === document.current_version, 'Use the current source document version', 409);
 if (body.trialId != null) { human(actor); need(actor, 'owner', 'lawyer'); }
 const trial = body.trialId == null ? null : await currentTrial(db, actor, text(body.trialId, 'Trial hearing', 100), matterId);
 insist(trial || body.trialOffsetDays == null, 'Choose a trial hearing for the offset');
 const offset = trial ? integer(body.trialOffsetDays, 'Trial offset in calendar days', -3650, 3650) : null;
 const date = trial ? offsetDate(trial.date, offset!) : calendarDate(body.date);
 const trialDocument = trial?.document_id ? await visibleDocument(db, actor, trial.document_id) : null;
 insist(!trialDocument || trialDocument.visibility === 'matter' || trialDocument.id === document?.id, 'Use the same original for a deadline linked to a private trial source');
 const deadlineId = actor.approval?.resultId ?? id(), revision = id(), at = now();
 const anchor = trial ? trial.trial_anchor_id ?? trial.id : null;
 const deadline = { id: deadlineId, matter_id: matterId, title, kind, owner_email: null, date, timezone: zone, source, document_id: document?.id ?? null, document_version: version, trial_offset_days: offset, status: 'proposed', revision, proposed_by: actor.email, proposed_channel: actor.channel, proposed_at: at, confirmed_by: null, confirmed_at: null, completed_by: null, completed_at: null, completion_evidence: null };
 const writes = [...matterGuard(db, actor, matterId)];
 if (document) writes.push(...documentGuard(db, actor, document));
 if (trialDocument && trialDocument.id !== document?.id) writes.push(...documentGuard(db, actor, trialDocument));
 if (trial) writes.push(confirmedGuard(db, trial));
 writes.push(stmt(db, `INSERT INTO s_deadlines(id,matter_id,title,kind,date,timezone,source,document_id,document_version,status,revision,proposed_by,proposed_channel,proposed_at,trial_anchor_id,trial_offset_days) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, deadlineId, matterId, title, kind, date, zone, source, deadline.document_id, version, 'proposed', revision, actor.email, actor.channel, at, anchor, offset), ...event(db, actor, deadline, 'propose', at, trial ? { trialId: trial.id, offsetDays: offset } : {}));
 await atomic(db, actor, writes);
 return deadlineJson(deadline);
}

async function transition(db: D1Database, actor: Actor, deadlineId: string, body: Data, action: 'confirm' | 'complete') {
 human(actor); need(actor, 'owner', 'lawyer');
 const deadline = await visibleDeadline(db, actor, deadlineId), expected = action === 'confirm' ? 'proposed' : 'confirmed';
 insist(deadline.status === expected, `Only a ${expected} deadline can be ${action === 'confirm' ? 'confirmed' : 'completed'}`, 409);
 insist(body.revision === undefined || body.revision === deadline.revision, 'The deadline changed. Refresh before deciding.', 409);
 const document = deadline.document_id ? await visibleDocument(db, actor, deadline.document_id) : null;
 if (document) insist(!document.erased_at && document.current_version === deadline.document_version, 'Source changed; prepare and review a new deadline', 409);
 const evidence = action === 'complete' ? text(body.evidence, 'Completion evidence', 4000) : (body.note === undefined ? '' : text(body.note, 'Review note', 4000));
 const at = now(), revision = id(), guardId = id(), status = action === 'confirm' ? 'confirmed' : 'done';
 const writes = [...matterGuard(db, actor, deadline.matter_id)];
 if (document) writes.push(...documentGuard(db, actor, document));
 // The observed state, authority and source version are checked in the same
 // transaction as the decision and its audit. A repeated decision loses CAS.
 writes.push(stmt(db, 'INSERT INTO s_guard(id,ok) SELECT ?,CASE WHEN EXISTS(SELECT 1 FROM s_deadlines WHERE id=? AND revision=? AND status=?) THEN 1 ELSE 0 END', guardId, deadline.id, deadline.revision, expected));
 if (action === 'confirm') writes.push(stmt(db, "UPDATE s_deadlines SET status='confirmed',revision=?,confirmed_by=?,confirmed_at=? WHERE id=?", revision, actor.email, at, deadline.id));
 else writes.push(stmt(db, "UPDATE s_deadlines SET status='done',revision=?,completed_by=?,completed_at=?,completion_evidence=? WHERE id=?", revision, actor.email, at, evidence, deadline.id));
 if(action==='confirm')writes.push(...await confirmedMatterUpdateWrites(db,actor,{...deadline,revision,status,confirmed_by:actor.email,confirmed_at:at}));
 writes.push(...event(db, actor, deadline, action, at, { evidence, previousStatus: expected, status }), stmt(db, 'DELETE FROM s_guard WHERE id=?', guardId));
 await atomic(db, actor, writes);
 return deadlineJson(await visibleDeadline(db, actor, deadline.id), await rows(db, 'SELECT * FROM s_deadline_events WHERE deadline_id=? ORDER BY at,id', deadline.id));
}

export const confirmDeadline = (db: D1Database, actor: Actor, deadlineId: string, body: Data) => transition(db, actor, deadlineId, body, 'confirm');
export const completeDeadline = (db: D1Database, actor: Actor, deadlineId: string, body: Data) => transition(db, actor, deadlineId, body, 'complete');

const openDeadlineTasks = "FROM s_tasks WHERE matter_id=t.matter_id AND deadline_id=t.id AND status='open' ORDER BY id";
const taskRevisions = `(SELECT json_group_array(json_array(id,revision)) FROM (SELECT id,revision ${openDeadlineTasks}))`;

async function trialMove(db: D1Database, actor: Actor, trialId: string, newDate: unknown) {
 human(actor); need(actor, 'owner', 'lawyer');
 const trial = await currentTrial(db, actor, trialId), date = calendarDate(newDate);
 const m = await matter(db, actor, trial.matter_id);
 insist(m.lifecycle_status === 'open', 'Reopen the matter before moving its trial', 409);
 const anchor = trial.trial_anchor_id ?? trial.id, access = visibility(actor);
 const affected = await rows(db, `SELECT t.*, ${taskRevisions} AS task_revisions,
  (SELECT json_group_array(json_object('id',id,'title',title)) FROM (SELECT id,title ${openDeadlineTasks})) AS tasks
  FROM s_deadlines t WHERE t.matter_id=? AND t.status='confirmed' AND ${access.sql}
  AND (t.id=? OR (t.trial_anchor_id=? AND t.trial_offset_days IS NOT NULL))
  ORDER BY t.date,t.id`, trial.matter_id, ...access.params, trial.id, anchor);
 const trialRow = affected.find(d => d.id === trial.id);
 insist(trialRow && trialRow.revision === trial.revision, 'The trial changed. Refresh before reviewing.', 409);
 const view = (d: Data, proposedDate: string) => ({
  id: d.id, title: d.title, oldDate: d.date, proposedDate, timezone: d.timezone,
  citation: d.source, documentId: d.document_id, version: d.document_version, offsetDays: d.trial_offset_days,
  tasks: (JSON.parse(d.tasks) as {id:string;title:string}[]).map(task => ({ ...task, oldDate: d.date, proposedDate })),
 });
 const dependents = affected.filter(d => d.id !== trial.id);
 const changes = dependents.map(d => view(d, offsetDate(date, d.trial_offset_days)));
 const review = await digest(JSON.stringify([actor.id, trialId, date, affected.map(d => [d.id, d.revision, d.task_revisions])]));
 return { anchor, trial: trialRow, dependents, preview: { trial: view(trialRow, date), changes, review } };
}

export async function previewTrialMove(db: D1Database, actor: Actor, trialId: string, body: Data) {
 return (await trialMove(db, actor, trialId, body.date)).preview;
}

async function replaceTrialDate(db: D1Database, actor: Actor, old: Data, date: string, anchor: string, trialId: string, at: string) {
 const replacement = { ...old, id: id(), date, revision: id(), confirmed_by: actor.email, confirmed_at: at };
 const detail = { trialId, previousDeadlineId: old.id, replacementDeadlineId: replacement.id, previousDate: old.date, newDate: date, offsetDays: old.trial_offset_days };
 const document = old.document_id ? await visibleDocument(db, actor, old.document_id) : null;
 insist(!document || !document.erased_at && document.current_version === old.document_version, 'Source changed; review the current original', 409);
 const writes = [
  confirmedGuard(db, old),
  guard(db, `EXISTS(SELECT 1 FROM s_deadlines t WHERE t.id=? AND ${taskRevisions}=?)`, old.id, old.task_revisions),
  ...(document ? documentGuard(db, actor, document) : []),
  stmt(db, "UPDATE s_deadlines SET status='superseded',revision=? WHERE id=?", id(), old.id),
  stmt(db, `INSERT INTO s_deadlines(id,matter_id,title,kind,owner_email,date,timezone,source,document_id,document_version,status,revision,proposed_by,proposed_channel,proposed_at,confirmed_by,confirmed_at,trial_anchor_id,trial_offset_days)
   VALUES(?,?,?,?,?,?,?,?,?,?,'confirmed',?,?,?,?,?,?,?,?)`, replacement.id, old.matter_id, old.title, old.kind, old.owner_email, date, old.timezone, old.source, old.document_id, old.document_version, replacement.revision, actor.email, actor.channel, at, actor.email, at, anchor, old.trial_offset_days),
  ...event(db, actor, old, 'trial_superseded', at, detail),
  ...event(db, actor, replacement, 'trial_move_confirmed', at, detail),
  stmt(db, `INSERT INTO s_task_events(id,task_id,kind,detail,actor,at)
   SELECT lower(hex(randomblob(16))),id,'legal_date_changed',?,?,? FROM s_tasks WHERE matter_id=? AND deadline_id=? AND status='open'`, JSON.stringify(detail), actor.email, at, old.matter_id, old.id),
  stmt(db, "UPDATE s_tasks SET deadline_id=?,revision=lower(hex(randomblob(16))) WHERE matter_id=? AND deadline_id=? AND status='open'", replacement.id, old.matter_id, old.id),
  ...await confirmedMatterUpdateWrites(db, actor, replacement, {previousDeadlineId:old.id}),
 ];
 return { id: replacement.id, writes };
}

export async function approveTrialMove(db: D1Database, actor: Actor, trialId: string, body: Data) {
 const { trial, dependents, anchor, preview } = await trialMove(db, actor, trialId, body.date);
 insist(body.review === preview.review, 'The dates or tasks changed. Preview the trial move again.', 409);
 insist(Array.isArray(body.deadlineIds) && body.deadlineIds.every((value: unknown) => typeof value === 'string'), 'Choose which deadlines to replace');
 const selected = new Set<string>(body.deadlineIds);
 const changes = preview.changes.filter(d => selected.has(d.id) && d.oldDate !== d.proposedDate);
 insist(changes.length === selected.size, 'Choose only changed deadlines from this review');
 const trialChanged = preview.trial.oldDate !== preview.trial.proposedDate;
 insist(trialChanged || changes.length, 'There are no selected date changes');
 const writes = [
  ...matterGuard(db, actor, trial.matter_id),
  guard(db, "EXISTS(SELECT 1 FROM s_matters WHERE id=? AND lifecycle_status='open')", trial.matter_id),
  confirmedGuard(db, trial),
 ];
 const at = now(), replacements = [];
 const newTrial = trialChanged ? await replaceTrialDate(db, actor, trial, preview.trial.proposedDate, anchor, trial.id, at) : null;
 if (newTrial) writes.push(...newTrial.writes);
 const byId = new Map(dependents.map(d => [d.id, d]));
 for (const change of changes) {
  const next = await replaceTrialDate(db, actor, byId.get(change.id)!, change.proposedDate, anchor, trial.id, at);
  writes.push(...next.writes);
  replacements.push({ previousId: change.id, id: next.id });
 }
 await atomic(db, actor, writes);
 return { trialId: newTrial?.id ?? trial.id, replacements };
}
