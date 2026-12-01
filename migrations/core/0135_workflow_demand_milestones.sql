ALTER TABLE s_document_requests ADD COLUMN received_version INTEGER CHECK(received_version > 0);

CREATE TABLE s_workflow_demand_milestones (
 run_id TEXT PRIMARY KEY REFERENCES s_workflow_runs(id),
 evidence TEXT NOT NULL CHECK(json_valid(evidence)),
 approved_by TEXT NOT NULL,
 approved_at TEXT NOT NULL,
 prebill_id TEXT UNIQUE REFERENCES s_bills(id)
);
CREATE TRIGGER s_workflow_demand_milestone_update BEFORE UPDATE ON s_workflow_demand_milestones
 WHEN NEW.run_id IS NOT OLD.run_id OR NEW.evidence IS NOT OLD.evidence OR NEW.approved_by IS NOT OLD.approved_by
 OR NEW.approved_at IS NOT OLD.approved_at OR OLD.prebill_id IS NOT NULL OR NEW.prebill_id IS NULL
 BEGIN SELECT RAISE(ABORT,'constraint: a demand milestone may only gain its first prebill'); END;
CREATE TRIGGER s_workflow_demand_milestone_delete BEFORE DELETE ON s_workflow_demand_milestones
 BEGIN SELECT RAISE(ABORT,'constraint: demand milestones are history'); END;
