-- Follow-up packets have their own revision identity and cite the original
-- confirmed deadline revision.
ALTER TABLE s_matter_updates ADD COLUMN cited_deadline_revision TEXT;

CREATE TABLE s_matter_update_promise_slips (
 draft_id TEXT PRIMARY KEY REFERENCES s_matter_updates(id) DEFERRABLE INITIALLY DEFERRED,
 promise_id TEXT NOT NULL UNIQUE REFERENCES s_matter_update_promises(id),
 task_event_id TEXT NOT NULL REFERENCES s_task_events(id)
);
CREATE INDEX s_matter_update_promise_slip_event ON s_matter_update_promise_slips(task_event_id);

ALTER TABLE s_task_notifications ADD COLUMN promise_draft_id TEXT REFERENCES s_matter_update_promise_slips(draft_id);
CREATE UNIQUE INDEX s_task_notification_promise ON s_task_notifications(promise_draft_id) WHERE promise_draft_id IS NOT NULL;
