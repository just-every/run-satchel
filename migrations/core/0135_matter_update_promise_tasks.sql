ALTER TABLE s_matter_update_promises ADD COLUMN due_date TEXT;

CREATE TABLE s_matter_update_promise_tasks (
 promise_id TEXT NOT NULL REFERENCES s_matter_update_promises(id),
 task_id TEXT NOT NULL REFERENCES s_tasks(id),
 PRIMARY KEY(promise_id,task_id)
);
CREATE INDEX s_matter_update_promise_task ON s_matter_update_promise_tasks(task_id,promise_id);
