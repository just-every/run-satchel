-- Apply this batch before enabling preview removal, then switch readers.
-- Retry a rolled-back batch while the original evidence is still available.
-- Going back to a preview-dependent reader after pruning loses events, as a
-- matter notification cannot identify the exact proposal or delegation.
CREATE TABLE s_agent_decision_bindings (
 family TEXT NOT NULL CHECK(family IN ('approval','review')),
 id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('matter','proposal','delegation','argument')),
 target_id TEXT NOT NULL,
 PRIMARY KEY(family,id)
);

-- One projection for the backfill and both insert triggers. Keep only a
-- matching native row's ID. Require the exact URI and agreement between
-- independent fields when both are present.
CREATE VIEW s_agent_decision_evidence AS
WITH records AS (
 SELECT id,'approval' family,saved FROM agent_door_approvals
 UNION ALL SELECT id,'review' family,saved FROM agent_door_reviews
), inputs AS NOT MATERIALIZED (
 SELECT family,id,json_extract(saved,'$.tool') tool,
  CASE WHEN json_extract(saved,'$.tool')='resources/read'
   AND json_type(saved,'$.summary.nativeTarget') IS NULL
   AND json_type(saved,'$.summary.arguments') IS NULL
   AND (json_type(saved,'$.args.uri') IS NULL OR json_extract(saved,'$.args.uri')=json_extract(saved,'$.summary.uri'))
   THEN json_extract(saved,'$.summary.uri') END uri,
  json_extract(saved,'$.summary.nativeTarget.kind') native_kind,
  json_extract(saved,'$.summary.nativeTarget.id') native_id,
  json_type(saved,'$.summary.nativeTarget') native_type,
  json_extract(saved,'$.args.delegationId') argument,
  json_extract(saved,'$.summary.arguments.delegationId') reviewed
 FROM records WHERE json_valid(saved) AND json_type(saved,'$.tombstone') IS NULL
  AND id IS NOT NULL AND json_type(saved,'$.decision_id')='text'
  AND json_type(saved,'$.principal.agent.id')='text' AND json_type(saved,'$.principal.person.id')='text'
)
SELECT r.family,r.id,'matter' kind,m.id target_id FROM inputs r
 JOIN s_matters m ON m.id=substr(r.uri,length('satchel://matters/')+1)
 WHERE r.uri='satchel://matters/' || m.id
UNION ALL
SELECT r.family,r.id,'proposal',p.id FROM inputs r
 JOIN s_proposals p ON p.id=substr(r.uri,length('satchel://proposals/')+1)
 WHERE r.uri='satchel://proposals/' || p.id
UNION ALL
-- Source reads and older decisions may name a delegation only in arguments.
-- Preserve the agent check for these IDs, but only an explicit native target
-- had a delegation route to a connector in 0135.
SELECT r.family,r.id,iif(r.native_kind='delegation','delegation','argument'),d.id FROM inputs r
 JOIN s_agent_delegations d ON d.id=coalesce(r.native_id,r.argument,r.reviewed)
 WHERE r.tool IN
   ('satchel.matter.context','satchel.proposal.prepare_matter','satchel.proposal.prepare_bill',
    'satchel.proposal.prepare_deadline','satchel.demand.prepare','satchel.demand.read_source')
 AND (r.native_type IS NULL OR (r.native_kind='delegation' AND r.native_id=d.id))
 AND (r.argument IS NULL OR r.argument=d.id) AND (r.reviewed IS NULL OR r.reviewed=d.id);

INSERT INTO s_agent_decision_bindings SELECT * FROM s_agent_decision_evidence;
CREATE TRIGGER s_bind_agent_approval AFTER INSERT ON agent_door_approvals
BEGIN
 INSERT INTO s_agent_decision_bindings SELECT * FROM s_agent_decision_evidence WHERE family='approval' AND id=NEW.id;
END;
CREATE TRIGGER s_bind_agent_review AFTER INSERT ON agent_door_reviews
BEGIN
 INSERT INTO s_agent_decision_bindings SELECT * FROM s_agent_decision_evidence WHERE family='review' AND id=NEW.id;
END;

-- Pruning a display field never rebinds a decision. Do not carry the link
-- across erasure, deletion or a different decision or principal.
CREATE TRIGGER s_forget_agent_approval AFTER UPDATE OF saved ON agent_door_approvals
WHEN json_type(NEW.saved,'$.tombstone') IS NOT NULL
 OR json_extract(NEW.saved,'$.decision_id','$.tool','$.principal.agent.id','$.principal.person.id')
 IS NOT json_extract(OLD.saved,'$.decision_id','$.tool','$.principal.agent.id','$.principal.person.id')
BEGIN
 DELETE FROM s_agent_decision_bindings WHERE family='approval' AND id=OLD.id;
END;
CREATE TRIGGER s_forget_agent_review AFTER UPDATE OF saved ON agent_door_reviews
WHEN json_type(NEW.saved,'$.tombstone') IS NOT NULL
 OR json_extract(NEW.saved,'$.decision_id','$.tool','$.principal.agent.id','$.principal.person.id')
 IS NOT json_extract(OLD.saved,'$.decision_id','$.tool','$.principal.agent.id','$.principal.person.id')
BEGIN
 DELETE FROM s_agent_decision_bindings WHERE family='review' AND id=OLD.id;
END;
CREATE TRIGGER s_delete_agent_approval AFTER DELETE ON agent_door_approvals
BEGIN
 DELETE FROM s_agent_decision_bindings WHERE family='approval' AND id=OLD.id;
END;
CREATE TRIGGER s_delete_agent_review AFTER DELETE ON agent_door_reviews
BEGIN
 DELETE FROM s_agent_decision_bindings WHERE family='review' AND id=OLD.id;
END;

-- The existing event trigger still journals and redacts the same event ID.
DROP VIEW s_agent_decision_targets;
CREATE VIEW s_agent_decision_targets AS
 SELECT b.id,b.family,b.kind,b.target_id,CASE b.kind
  WHEN 'matter' THEN (SELECT id FROM s_matters WHERE id=b.target_id)
  WHEN 'proposal' THEN (SELECT d.matter_id FROM s_proposals p JOIN s_agent_delegations d ON d.id=p.delegation_id WHERE p.id=b.target_id)
  WHEN 'delegation' THEN (SELECT matter_id FROM s_agent_delegations WHERE id=b.target_id)
 END matter_id FROM s_agent_decision_bindings b;

-- 0136 finds approved page text through saved.args. Keep the same erasure
-- fence when a closed read no longer has those arguments.
CREATE TRIGGER s_erase_bound_demand_pages AFTER UPDATE OF erased_at ON s_documents
WHEN NEW.erased_at IS NOT NULL AND OLD.erased_at IS NULL
BEGIN
 UPDATE agent_door_approvals SET state='expired',
  result=json_set(json_remove(result,'$.result'),'$.outcome','refused','$.code','approval_expired')
 WHERE id IN (SELECT b.id FROM s_agent_decision_bindings b JOIN s_agent_sources s ON s.delegation_id=b.target_id
  WHERE b.family='approval' AND b.kind IN ('delegation','argument') AND s.document_id=NEW.id)
 AND json_extract(saved,'$.tool')='satchel.demand.read_source'
 AND json_extract(saved,'$.args.delegationId') IS NULL
 AND json_type(result,'$.result.text') IS NOT NULL;
END;

-- As in 0136, a page which finishes recording after erasure must also go.
CREATE TRIGGER s_erase_late_bound_demand_page AFTER UPDATE OF result ON agent_door_approvals
WHEN json_type(NEW.result,'$.result.text') IS NOT NULL AND json_extract(NEW.saved,'$.tool')='satchel.demand.read_source'
 AND json_extract(NEW.saved,'$.args.delegationId') IS NULL
 AND EXISTS(SELECT 1 FROM s_agent_decision_bindings b
  JOIN s_agent_sources s ON s.delegation_id=b.target_id JOIN s_documents d ON d.id=s.document_id
  WHERE b.family='approval' AND b.id=NEW.id AND b.kind IN ('delegation','argument') AND d.erased_at IS NOT NULL)
BEGIN
 UPDATE agent_door_approvals SET state='expired',
  result=json_set(json_remove(result,'$.result'),'$.outcome','refused','$.code','approval_expired') WHERE id=NEW.id;
END;
