CREATE TABLE s_demand_drafts (
 id TEXT PRIMARY KEY,
 matter_id TEXT NOT NULL REFERENCES s_matters(id),
 delegation_id TEXT NOT NULL REFERENCES s_agent_delegations(id),
 created_at TEXT NOT NULL
);
CREATE INDEX s_demand_drafts_matter ON s_demand_drafts(matter_id,created_at,id);
CREATE TABLE s_demand_revisions (
 id TEXT PRIMARY KEY,
 draft_id TEXT NOT NULL REFERENCES s_demand_drafts(id),
 number INTEGER NOT NULL CHECK(number>0),
 snapshot TEXT CHECK(snapshot IS NULL OR json_valid(snapshot)),
 sha256 TEXT NOT NULL,
 created_by TEXT NOT NULL,
 agent_label TEXT,
 created_at TEXT NOT NULL,
 UNIQUE(draft_id,number)
);
CREATE TABLE s_demand_approvals (
 revision_id TEXT PRIMARY KEY REFERENCES s_demand_revisions(id),
 approved_by TEXT NOT NULL,
 approved_at TEXT NOT NULL,
 acknowledged_missing_authority INTEGER NOT NULL CHECK(acknowledged_missing_authority=1)
);
-- A draft may reflect any original in its pinned delegation, including ones
-- that did not make it into the final citations. Erasure clears every revision.
CREATE TRIGGER s_erase_demand_revisions AFTER UPDATE OF erased_at ON s_documents
WHEN NEW.erased_at IS NOT NULL AND OLD.erased_at IS NULL
BEGIN
 UPDATE s_demand_revisions SET snapshot=NULL WHERE draft_id IN (
  SELECT d.id FROM s_demand_drafts d JOIN s_agent_sources s ON s.delegation_id=d.delegation_id
  WHERE s.document_id=NEW.id
 );
END;
