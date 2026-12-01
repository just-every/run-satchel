-- CAL-011 reminder policy and durable delivery history.
CREATE TABLE s_staff_reminder_defaults (
 kind TEXT PRIMARY KEY CHECK(kind IN ('task','appointment')),
 mode TEXT NOT NULL CHECK(mode IN ('off','workspace','both')),
 offset_minutes INTEGER NOT NULL CHECK(offset_minutes BETWEEN 0 AND 43200)
);
CREATE TABLE s_staff_reminder_overrides (
 kind TEXT NOT NULL CHECK(kind IN ('task','appointment')),
 item_id TEXT NOT NULL,
 mode TEXT NOT NULL CHECK(mode IN ('off','workspace','both')),
 offset_minutes INTEGER NOT NULL CHECK(offset_minutes BETWEEN 0 AND 43200),
 PRIMARY KEY(kind,item_id)
);
CREATE TABLE s_appointment_calendar_only (
 appointment_id TEXT NOT NULL REFERENCES s_appointments(id),
 recipient TEXT NOT NULL,
 PRIMARY KEY(appointment_id,recipient)
);
CREATE TABLE s_staff_reminder_deliveries (
 id TEXT PRIMARY KEY,
 kind TEXT NOT NULL CHECK(kind IN ('task','appointment')),
 item_id TEXT NOT NULL,
 occurrence INTEGER NOT NULL,
 recipient TEXT NOT NULL,
 scheduled_for INTEGER NOT NULL,
 shown_at INTEGER NOT NULL,
 snoozed_until INTEGER,
 dismissed_at INTEGER,
 email_status TEXT NOT NULL CHECK(email_status IN ('off','sending','accepted','development','failed','uncertain')),
 UNIQUE(kind,item_id,occurrence,recipient)
);
CREATE INDEX s_staff_reminder_inbox ON s_staff_reminder_deliveries(recipient,dismissed_at,shown_at);
CREATE INDEX s_staff_reminder_wake ON s_staff_reminder_deliveries(snoozed_until) WHERE snoozed_until IS NOT NULL AND dismissed_at IS NULL;
CREATE INDEX s_staff_reminder_sending ON s_staff_reminder_deliveries(shown_at) WHERE email_status='sending';
CREATE INDEX s_appointment_latest_change ON s_appointment_changes(appointment_id,occurrence,changed_at DESC,id DESC);

-- Resolve live recipients and local event times from the original records.
-- The worker converts these times using the same IANA rules as the calendar.
CREATE VIEW s_staff_reminder_sources AS
WITH RECURSIVE occurrence(n) AS (VALUES(0) UNION ALL SELECT n+1 FROM occurrence WHERE n<103),
participants AS (
 SELECT id AS appointment_id,created_by AS email FROM s_appointments
 UNION
 SELECT appointment_id,email FROM s_appointment_attendees
),
items AS (
 SELECT 'task' AS kind,t.id AS item_id,0 AS occurrence,t.owner_email AS recipient,t.matter_id,t.title,
  COALESCE(d.date,t.due_date) AS event_date,'09:00' AS event_time,COALESCE(d.timezone,f.timezone,'UTC') AS timezone,
  d.document_id,d.document_version
 FROM s_tasks t LEFT JOIN s_deadlines d ON d.id=t.deadline_id LEFT JOIN s_firm f ON f.id=1
 WHERE t.status='open' AND t.owner_email IS NOT NULL AND (d.id IS NULL OR d.status<>'superseded')
 UNION ALL
 SELECT 'appointment',p.id,n,a.email,p.matter_id,p.title,
  COALESCE(c.new_date,date(p.start_date,printf('+%d days',n*p.repeat_interval*CASE p.frequency WHEN 'weekly' THEN 7 ELSE 1 END))),
  COALESCE(c.new_time,p.start_time),p.timezone,NULL,NULL
 FROM s_appointments p JOIN occurrence ON n<p.occurrences JOIN participants a ON a.appointment_id=p.id
 LEFT JOIN s_appointment_changes c ON c.id=(
  SELECT x.id FROM s_appointment_changes x WHERE x.appointment_id=p.id AND x.occurrence=n
  ORDER BY x.changed_at DESC,x.id DESC LIMIT 1
 )
 WHERE NOT EXISTS(SELECT 1 FROM s_appointment_changes x WHERE x.appointment_id=p.id AND x.occurrence=n AND x.kind='cancelled')
 AND NOT EXISTS(SELECT 1 FROM s_appointment_calendar_only x WHERE x.appointment_id=p.id AND x.recipient=a.email)
)
SELECT items.*,COALESCE(o.mode,d.mode,'off') AS mode,COALESCE(o.offset_minutes,d.offset_minutes) AS offset_minutes
FROM items LEFT JOIN s_staff_reminder_overrides o ON o.kind=items.kind AND o.item_id=items.item_id
LEFT JOIN s_staff_reminder_defaults d ON d.kind=items.kind
WHERE items.event_date IS NOT NULL AND COALESCE(o.mode,d.mode,'off')<>'off';
