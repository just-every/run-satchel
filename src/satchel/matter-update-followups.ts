import {atomic,audit,human,insist,integer,need,now,stmt,text,type Actor,type Data} from './model';
import {visibleDocument,documentGuard} from './documents';
import {accessGuard,guard} from './trust-guards';
import {visibleMatterUpdate} from './matter-update-authority';

export const latePromiseTask="p.status='open' AND t.status='open' AND t.due_date>p.due_date";

// A task move or completion changes the facts counsel can use in a draft.
// Keep the original alert and event, and invalidate any review in progress.
export function refreshPromiseDrafts(db:D1Database,taskIds:string[]){
 return stmt(db,`UPDATE s_matter_updates SET revision=lower(hex(randomblob(16)))
  WHERE status='draft' AND id IN (
   SELECT s.draft_id FROM s_matter_update_promise_slips s
   JOIN s_matter_update_promise_tasks l ON l.promise_id=s.promise_id
   WHERE l.task_id IN (SELECT value FROM json_each(?)))`,JSON.stringify(taskIds));
}

// The bulk task transaction records the dated events before preparing follow-ups.
// The promise's unique slip row makes the alert and packet a single decision.
export function promiseTaskSlipWrites(db:D1Database,actor:Actor,matterId:string,movedEvents:string[]){
 const events=JSON.stringify(movedEvents),at=now();
 const affected='s.task_event_id IN (SELECT value FROM json_each(?))';
 return [
  stmt(db,`INSERT INTO s_matter_update_promise_slips(draft_id,promise_id,task_event_id)
   SELECT lower(hex(randomblob(16))),p.id,e.id
   FROM s_task_events e JOIN s_tasks t ON t.id=e.task_id
   JOIN s_matter_update_promise_tasks l ON l.task_id=t.id
   JOIN s_matter_update_promises p ON p.id=l.promise_id
   JOIN s_matter_updates u ON u.id=p.update_id AND u.matter_id=t.matter_id
   JOIN s_matters m ON m.id=u.matter_id
   WHERE e.id IN (SELECT value FROM json_each(?)) AND m.id=? AND m.lifecycle_status='open'
    AND u.status='approved' AND ${latePromiseTask}
    AND json_extract(e.detail,'$.due.to')>json_extract(e.detail,'$.due.from')
   ORDER BY e.rowid,p.id
   ON CONFLICT(promise_id) DO NOTHING`,events,matterId),
  stmt(db,`INSERT INTO s_matter_updates(id,matter_id,deadline_id,previous_deadline_id,source_document_id,source_version,source_digest,
   source_revision,cited_deadline_revision,source_citation,previous_date,new_date,title,body,actions_json,responsible_email,revision,created_by,created_at)
   SELECT s.draft_id,u.matter_id,u.deadline_id,u.previous_deadline_id,u.source_document_id,u.source_version,u.source_digest,
    s.draft_id,u.source_revision,u.source_citation,u.previous_date,u.new_date,'Client promise schedule update',
    'We need more time for the following commitment:'||char(10,10)||p.text||char(10,10)||
    'The original due date was '||p.due_date||'. We will confirm a revised delivery date.',
    '[]',u.responsible_email,lower(hex(randomblob(16))),?,?
   FROM s_matter_update_promise_slips s JOIN s_matter_update_promises p ON p.id=s.promise_id
   JOIN s_matter_updates u ON u.id=p.update_id WHERE ${affected}`,actor.email,at,events),
  stmt(db,`INSERT INTO s_matter_update_recipients(update_id,email)
   SELECT s.draft_id,r.email FROM s_matter_update_promise_slips s
   JOIN s_matter_update_promises p ON p.id=s.promise_id JOIN s_matter_update_recipients r ON r.update_id=p.update_id
   WHERE ${affected}`,events),
  stmt(db,`INSERT INTO s_task_notifications(id,task_id,recipient,message,created_at,promise_draft_id)
   SELECT lower(hex(randomblob(16))),e.task_id,p.responsible_email,'A client promise is at risk. Review the draft in Client updates.',?,s.draft_id
   FROM s_matter_update_promise_slips s JOIN s_matter_update_promises p ON p.id=s.promise_id
   JOIN s_task_events e ON e.id=s.task_event_id WHERE ${affected}`,at,events),
 ];
}

export async function fulfilMatterUpdatePromise(db:D1Database,actor:Actor,promiseId:string,b:Data){
 human(actor);need(actor,'owner','lawyer');const p=await stmt(db,'SELECT * FROM s_matter_update_promises WHERE id=?',promiseId).first<Data>();insist(p,'Promise not found',404);
 const u=await visibleMatterUpdate(db,actor,p.update_id);insist(u.status==='approved'&&p.status==='open','Only an open reviewed promise can be fulfilled',409);
 const doc=await visibleDocument(db,actor,text(b.documentId,'Fulfillment source document',100)),version=integer(b.version,'Fulfillment source version',1),sha=text(b.digest,'Fulfillment source digest',64),evidence=text(b.evidence,'How this source fulfills the promise',4000);
 insist(doc.matter_id===u.matter_id&&!doc.erased_at,'Use retained fulfillment evidence on this matter',409);
 const v=await stmt(db,'SELECT sha256 FROM s_document_versions WHERE document_id=? AND version=? AND content_base64 IS NOT NULL',doc.id,version).first<Data>();insist(v?.sha256===sha,'The exact fulfillment source is unavailable or changed',409);
 await atomic(db,actor,[accessGuard(db,actor,u.matter_id),...documentGuard(db,actor,doc),guard(db,"EXISTS(SELECT 1 FROM s_matter_update_promises WHERE id=? AND status='open')",p.id),guard(db,'EXISTS(SELECT 1 FROM s_document_versions WHERE document_id=? AND version=? AND sha256=? AND content_base64 IS NOT NULL)',doc.id,version,sha),stmt(db,"UPDATE s_matter_update_promises SET status='fulfilled',fulfilled_document_id=?,fulfilled_version=?,fulfilled_digest=?,fulfilled_evidence=?,fulfilled_by=?,fulfilled_at=? WHERE id=?",doc.id,version,sha,evidence,actor.email,now(),p.id),audit(db,actor,'matter_update.promise_fulfilled',p.id,JSON.stringify({documentId:doc.id,version,digest:sha,evidence}),{matterId:u.matter_id})]);
 return {id:p.id};
}
export async function completeMatterUpdateReply(db:D1Database,actor:Actor,replyId:string,b:Data){
 human(actor);need(actor,'owner','lawyer','assistant');const r=await stmt(db,'SELECT * FROM s_matter_update_replies WHERE id=?',replyId).first<Data>();insist(r,'Followup not found',404);
 const u=await visibleMatterUpdate(db,actor,r.update_id);insist(!r.completed_at,'This reply already has completion evidence',409);
 insist(actor.email===r.responsible_email||actor.role==='owner'||actor.role==='lawyer','Only the responsible person or counsel may complete this followup',403);
 const evidence=text(b.evidence,'Followup completion evidence',4000);
 await atomic(db,actor,[accessGuard(db,actor,u.matter_id),guard(db,'EXISTS(SELECT 1 FROM s_matter_update_replies WHERE id=? AND completed_at IS NULL)',r.id),stmt(db,'UPDATE s_matter_update_replies SET completed_by=?,completed_at=?,completion_evidence=? WHERE id=?',actor.email,now(),evidence,r.id),audit(db,actor,'matter_update.reply_completed',r.id,JSON.stringify({evidence}),{matterId:u.matter_id})]);
 return {id:r.id};
}
