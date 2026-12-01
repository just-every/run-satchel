CREATE TABLE s_overnight_policies (
 matter_id TEXT PRIMARY KEY REFERENCES s_matters(id),
 sponsor_email TEXT NOT NULL,
 sponsor_role TEXT NOT NULL CHECK(sponsor_role IN ('owner','lawyer')),
 settings TEXT NOT NULL CHECK(json_valid(settings)),
 revision TEXT NOT NULL, updated_at TEXT NOT NULL, last_review_day TEXT
);
CREATE TABLE s_overnight_recommendations (
 id TEXT PRIMARY KEY, matter_id TEXT NOT NULL REFERENCES s_overnight_policies(matter_id),
 kind TEXT NOT NULL CHECK(kind IN ('limitation','records','treatment','billing','bill-total','task')),
 source_id TEXT NOT NULL, source_revision TEXT NOT NULL,
 first_entry INTEGER NOT NULL, second_entry INTEGER NOT NULL,
 priority INTEGER NOT NULL, severity INTEGER NOT NULL,
 policy_revision TEXT NOT NULL, review_day TEXT NOT NULL,
 dismissed_at TEXT, dismissed_by TEXT,
 UNIQUE(matter_id,kind,source_id,first_entry,second_entry)
);
CREATE INDEX s_overnight_current ON s_overnight_recommendations(matter_id,policy_revision,review_day) WHERE dismissed_at IS NULL;
CREATE INDEX s_overnight_request_state ON s_document_requests(matter_id,status);
CREATE INDEX s_overnight_task_activity ON s_task_events(task_id,at);
CREATE INDEX s_overnight_chronology ON s_document_chronologies(matter_id,published_at DESC,id DESC) WHERE status='published';
