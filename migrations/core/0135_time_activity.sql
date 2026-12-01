CREATE TABLE s_time_activity_preferences (
 owner_email TEXT PRIMARY KEY,
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1))
);

-- A filing/version or appointment occurrence can only enter a person's queue once.
-- Merged rows keep their source identity and point to the surviving suggestion.
CREATE TABLE s_time_activity (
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
 merged_into TEXT REFERENCES s_time_activity(id),
 draft_id TEXT UNIQUE REFERENCES s_time_drafts(id),
 revision TEXT NOT NULL,
 UNIQUE(owner_email,source_kind,source_id,source_part),
 CHECK((status='merged')=(merged_into IS NOT NULL)),
 CHECK((status='accepted')=(draft_id IS NOT NULL))
);
CREATE INDEX s_time_activity_week ON s_time_activity(owner_email,date,status);
CREATE INDEX s_time_activity_merged ON s_time_activity(merged_into);
CREATE INDEX s_document_versions_activity ON s_document_versions(created_by,created_at)
 WHERE created_channel='person' AND content_base64 IS NOT NULL;
