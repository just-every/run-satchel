CREATE TABLE s_matter_evidence_items (
 id TEXT PRIMARY KEY,
 matter_id TEXT NOT NULL REFERENCES s_matters(id),
 title TEXT NOT NULL,
 evidence_needed TEXT NOT NULL,
 search_phrase TEXT NOT NULL,
 revision TEXT NOT NULL,
 created_at TEXT NOT NULL,
 accepted_by TEXT,
 accepted_at TEXT,
 source_document_id TEXT,
 source_version INTEGER,
 source_sha256 TEXT,
 source_page INTEGER CHECK(source_page > 0),
 source_unit TEXT CHECK(source_unit IN ('page','section')),
 FOREIGN KEY(source_document_id,source_version) REFERENCES s_document_versions(document_id,version),
 CHECK (
  (accepted_at IS NULL AND accepted_by IS NULL AND source_document_id IS NULL
   AND source_version IS NULL AND source_sha256 IS NULL AND source_page IS NULL AND source_unit IS NULL)
  OR
  (accepted_at IS NOT NULL AND accepted_by IS NOT NULL AND source_document_id IS NOT NULL
   AND source_version IS NOT NULL AND source_sha256 IS NOT NULL AND source_page IS NOT NULL AND source_unit IS NOT NULL)
 )
);
CREATE INDEX s_matter_evidence_order ON s_matter_evidence_items(matter_id,created_at,id);
