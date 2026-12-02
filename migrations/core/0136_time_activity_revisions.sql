-- Keep earlier review decisions while allowing a moved occurrence to be reviewed again.
CREATE TABLE s_time_activity_revisions (
 id TEXT PRIMARY KEY,
 owner_email TEXT NOT NULL,
 matter_id TEXT NOT NULL REFERENCES s_matters(id),
 date TEXT NOT NULL,
 start_minute INTEGER NOT NULL,
 minutes INTEGER NOT NULL CHECK(minutes BETWEEN 1 AND 1440),
 description TEXT NOT NULL,
 billable INTEGER NOT NULL CHECK(billable IN (0,1)),
 source_kind TEXT NOT NULL CHECK(source_kind IN ('file','appointment')),
 source_id TEXT NOT NULL,
 source_part INTEGER NOT NULL,
 source_change TEXT,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','discarded','merged')),
 merged_into TEXT REFERENCES s_time_activity_revisions(id),
 draft_id TEXT UNIQUE REFERENCES s_time_drafts(id),
 revision TEXT NOT NULL,
 CHECK((status='merged')=(merged_into IS NOT NULL)),
 CHECK((status='accepted')=(draft_id IS NOT NULL))
);
INSERT INTO s_time_activity_revisions SELECT * FROM s_time_activity;
DROP TABLE s_time_activity;
ALTER TABLE s_time_activity_revisions RENAME TO s_time_activity;
CREATE UNIQUE INDEX s_time_activity_source ON s_time_activity(owner_email,source_kind,source_id,source_part,COALESCE(source_change,''));
CREATE INDEX s_time_activity_week ON s_time_activity(owner_email,date,status);
CREATE INDEX s_time_activity_merged ON s_time_activity(merged_into);
