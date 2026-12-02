-- Keep source identities independent while allowing older archives to restore
-- their Clio journal into its original table.
CREATE TABLE s_practicepanther_matter_import_rows (
 source_id TEXT PRIMARY KEY NOT NULL,
 source_digest TEXT NOT NULL,
 source_number TEXT NOT NULL UNIQUE,
 matter_id TEXT NOT NULL UNIQUE REFERENCES s_matters(id),
 fingerprint TEXT NOT NULL REFERENCES s_matter_import_files(fingerprint),
 source_line INTEGER NOT NULL,
 source_json TEXT NOT NULL,
 conflict_id TEXT NOT NULL UNIQUE REFERENCES s_conflicts(id),
 review_note TEXT NOT NULL,
 reviewed_by TEXT NOT NULL,
 imported_at TEXT NOT NULL
);
CREATE INDEX s_practicepanther_matter_import_file ON s_practicepanther_matter_import_rows(fingerprint);
