-- Keep the task notice and its optional email attempt in the same transaction.
CREATE TABLE s_staff_task_notification_mail (
 notification_id TEXT PRIMARY KEY REFERENCES s_task_notifications(id),
 prerequisite_id TEXT REFERENCES s_tasks(id),
 status TEXT NOT NULL CHECK(status IN ('off','queued','sending','accepted','development','failed','uncertain','skipped')),
 claimed_at INTEGER
);
CREATE INDEX s_staff_task_notification_mail_queue ON s_staff_task_notification_mail(status,claimed_at)
 WHERE status IN ('queued','sending');

CREATE VIEW s_staff_task_notification_sources AS
SELECT n.id,n.recipient,n.created_at,t.matter_id,t.status AS task_status,t.owner_email,
 d.document_id,d.document_version,COALESCE(r.mode,f.mode,'off') AS mode,
 p.document_id AS prerequisite_document_id,p.document_version AS prerequisite_document_version
FROM s_task_notifications n
JOIN s_tasks t ON t.id=n.task_id
LEFT JOIN s_staff_task_notification_mail m ON m.notification_id=n.id
LEFT JOIN s_deadlines d ON d.id=t.deadline_id
LEFT JOIN s_tasks prerequisite ON prerequisite.id=m.prerequisite_id
LEFT JOIN s_deadlines p ON p.id=prerequisite.deadline_id
LEFT JOIN s_staff_reminder_overrides r ON r.kind='task' AND r.item_id=t.id
LEFT JOIN s_staff_reminder_defaults f ON f.kind='task';
