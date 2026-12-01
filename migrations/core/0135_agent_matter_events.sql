-- The outer native write guard exists only inside its D1 batch. Triggers can
-- attribute changes (including nested writes) to the authenticated actor.
CREATE TABLE s_write_actor (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 actor TEXT NOT NULL,
 authorized INTEGER NOT NULL CHECK(authorized=1)
);

CREATE TRIGGER s_integration_matter_stage AFTER INSERT ON s_matter_stage_events
WHEN NEW.kind IN ('profile','transition')
BEGIN
 INSERT INTO s_integration_events(id,kind,matter_id,object_id,at)
 VALUES(NEW.id,'matter.updated',NEW.matter_id,NEW.matter_id,NEW.at);
END;

-- A matter preparation can be declined before it has a result matter. Its
-- approved delegation is the matter boundary in that case.
DROP TRIGGER s_integration_proposal_decided;
CREATE TRIGGER s_integration_proposal_decided AFTER UPDATE OF status ON s_proposals
WHEN NEW.status<>OLD.status
BEGIN
 INSERT INTO s_integration_events(id,kind,matter_id,object_id,at)
 VALUES(lower(hex(randomblob(16))),'proposal.decided',
  coalesce(json_extract(NEW.payload,'$.matterId'),
   (SELECT matter_id FROM s_agent_delegations WHERE id=NEW.delegation_id),
   iif(NEW.kind='matter',NEW.result_id,NULL)),NEW.id,NEW.decided_at);
END;

-- One journal ID crosses both doors. Preserve only notification metadata,
-- never the matter fields, proposal payload, or the person's review note.
CREATE TRIGGER s_agent_matter_event AFTER INSERT ON s_integration_events
WHEN NEW.kind IN ('matter.created','matter.updated','proposal.decided')
BEGIN
 INSERT INTO agent_door_events(id,uri,event)
 SELECT NEW.id,uri,json_patch(json_object('id',NEW.id,'type',NEW.kind,'uri',uri,
   'actor',json(actor),'at',NEW.at),iif(NEW.kind='proposal.decided',
   json_object('decision',(SELECT status FROM s_proposals WHERE id=NEW.object_id),'matterUri','satchel://matters/' || NEW.matter_id),'{}'))
 FROM (SELECT actor,iif(NEW.kind='proposal.decided','satchel://proposals/' || NEW.object_id,
   'satchel://matters/' || NEW.matter_id) uri FROM s_write_actor WHERE json_type(actor)='object');
END;

-- Only the native target saved by the policy decision can route a decision
-- to a matter connector. The saved arguments and summaries stay in Base.
CREATE VIEW s_agent_decision_targets AS
 SELECT r.id,r.family,
 CASE WHEN json_extract(saved,'$.tool')='resources/read'
           AND json_extract(saved,'$.summary.uri') LIKE 'satchel://matters/%'
  THEN (SELECT id FROM s_matters WHERE id=substr(json_extract(saved,'$.summary.uri'),length('satchel://matters/')+1))
  ELSE d.matter_id END matter_id FROM (
  SELECT id,'approval' family,saved FROM agent_door_approvals
  UNION ALL SELECT id,'review' family,saved FROM agent_door_reviews
 ) r LEFT JOIN s_agent_delegations d ON d.id=CASE
  WHEN json_extract(saved,'$.summary.nativeTarget.kind')='delegation'
   THEN json_extract(saved,'$.summary.nativeTarget.id')
  WHEN json_extract(saved,'$.tool')='resources/read'
   THEN (SELECT delegation_id FROM s_proposals WHERE 'satchel://proposals/' || id=json_extract(saved,'$.summary.uri'))
 END;

CREATE TRIGGER s_integration_agent_decision AFTER INSERT ON agent_door_events
WHEN json_extract(NEW.event,'$.type') IN ('approval.pending','approval.decided','review.flagged')
BEGIN
 INSERT INTO s_integration_events(id,kind,matter_id,object_id,at)
 SELECT NEW.id,json_extract(NEW.event,'$.type'),matter_id,id,json_extract(NEW.event,'$.at')
 FROM s_agent_decision_targets WHERE matter_id IS NOT NULL AND id=substr(NEW.uri,-36)
 AND family=iif(json_extract(NEW.event,'$.type')='review.flagged','review','approval');
 UPDATE agent_door_events SET event=json_set(event,
   '$.decision',iif(json_extract(event,'$.type')='review.flagged','review','approval'),
   '$.classes',json((SELECT json_group_array(json_object('class',json_extract(value,'$.class')))
     FROM json_each(event,'$.classes'))),
   '$.matterUri','satchel://matters/' ||
   (SELECT matter_id FROM s_integration_events WHERE id=NEW.id))
 WHERE id=NEW.id AND EXISTS(SELECT 1 FROM s_integration_events WHERE id=NEW.id);
END;
