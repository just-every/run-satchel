-- The original hearing is a stable anchor across reviewed replacements.
ALTER TABLE s_deadlines ADD COLUMN trial_anchor_id TEXT REFERENCES s_deadlines(id);
ALTER TABLE s_deadlines ADD COLUMN trial_offset_days INTEGER CHECK(
 trial_offset_days IS NULL OR (trial_anchor_id IS NOT NULL AND trial_offset_days BETWEEN -3650 AND 3650)
);
CREATE INDEX s_deadlines_trial_anchor ON s_deadlines(trial_anchor_id,status);

-- A reviewed trial move also supersedes a deadline, without changing its source.
DROP TRIGGER s_deadline_superseded_audit;
CREATE TRIGGER s_deadline_superseded_audit AFTER UPDATE OF status ON s_deadlines
 WHEN NEW.status='superseded' AND OLD.status<>'superseded' BEGIN
 INSERT INTO s_audit(id,actor,action,object_id,detail,at,actor_id,role,channel,matter_id,revision,evidence)
 SELECT lower(hex(randomblob(16))),d.updated_by,'deadline.source_superseded',NEW.id,
 json_object('previousStatus',OLD.status,'replacementVersion',d.current_version,'erasedAt',d.erased_at),
 d.updated_at,o.id,CASE WHEN o.role='owner' THEN 'owner' ELSE m.role END,d.updated_channel,NEW.matter_id,NEW.revision,
 json_object('record',json_object('recordType','s_deadlines','id',NEW.id,'matterId',NEW.matter_id,'revision',NEW.revision,'source',NEW.source,'documentId',NEW.document_id,'reviewedDocumentVersion',NEW.document_version,'status',NEW.status))
 FROM s_documents d JOIN oa_operators o ON o.email=d.updated_by LEFT JOIN s_members m ON m.email=o.email
 WHERE d.id=NEW.document_id AND (NEW.document_version<d.current_version OR d.erased_at IS NOT NULL);
END;
