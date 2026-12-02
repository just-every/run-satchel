-- Policy approvals can retain submitted claims and, for approved reads, page
-- text. They share the demand's source erasure boundary.
CREATE TRIGGER s_erase_demand_approvals AFTER UPDATE OF erased_at ON s_documents
WHEN NEW.erased_at IS NOT NULL AND OLD.erased_at IS NULL
BEGIN
 UPDATE agent_door_approvals SET
  saved=json_remove(saved,'$.args.payload.claims'),
  state=iif(state IN ('pending','executing') OR json_type(result,'$.result.text') IS NOT NULL,'expired',state),
  result=iif(json_type(result,'$.result.text') IS NOT NULL,
    json_set(json_remove(result,'$.result'),'$.outcome','refused','$.code','approval_expired'),result)
 WHERE json_extract(saved,'$.tool') IN ('satchel.demand.prepare','satchel.demand.read_source')
  AND json_extract(saved,'$.args.delegationId') IN (SELECT delegation_id FROM s_agent_sources WHERE document_id=NEW.id);
END;

-- Close the race between classifying a call and recording its approval.
CREATE TRIGGER s_erase_late_demand_approval AFTER INSERT ON agent_door_approvals
WHEN json_extract(NEW.saved,'$.tool') IN ('satchel.demand.prepare','satchel.demand.read_source')
 AND EXISTS(SELECT 1 FROM s_agent_sources s JOIN s_documents d ON d.id=s.document_id
  WHERE s.delegation_id=json_extract(NEW.saved,'$.args.delegationId') AND d.erased_at IS NOT NULL)
BEGIN
 UPDATE agent_door_approvals SET saved=json_remove(saved,'$.args.payload.claims'),state='expired' WHERE id=NEW.id;
END;

-- An authorized read may finish recording its result while erasure is running.
CREATE TRIGGER s_erase_late_demand_page AFTER UPDATE OF result ON agent_door_approvals
WHEN json_extract(NEW.saved,'$.tool')='satchel.demand.read_source'
 AND json_type(NEW.result,'$.result.text') IS NOT NULL
 AND EXISTS(SELECT 1 FROM s_agent_sources s JOIN s_documents d ON d.id=s.document_id
  WHERE s.delegation_id=json_extract(NEW.saved,'$.args.delegationId') AND d.erased_at IS NOT NULL)
BEGIN
 UPDATE agent_door_approvals SET state='expired',
  result=json_set(json_remove(NEW.result,'$.result'),'$.outcome','refused','$.code','approval_expired') WHERE id=NEW.id;
END;
