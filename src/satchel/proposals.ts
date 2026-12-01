import { atomic,audit,human,id,insist,matter,need,now,rows,stmt,text,type Actor,type Data } from './model';
import { openMatter } from './matters';
import { prepareBill } from './billing';
import { proposeDeadline } from './deadlines';
import { requireArea } from './role-areas';
import {preparationWrites} from './agent-authority';
import {addDraft} from './timesheets';
import {matterGuard} from './documents';
import {matterScope} from './matter-scope';
export async function propose(db:D1Database,actor:Actor,kind:string,body:Data,integration?:{id:string;requestKey:string;fingerprint:string}) {
 need(actor,'owner','lawyer'); insist(['matter','bill','deadline'].includes(kind)||(kind==='time'&&actor.agentExecution),'Unknown preparation command',404);
 if(kind==='bill'||kind==='time')requireArea(actor,'billing','write');
 if(kind!=='matter') await matter(db,actor,text(body.matterId,'Matter'));
 else { text(body.title,'Matter title',200); text(body.client,'Client',200); text(body.adverse,'Adverse party',200); }
 const proposalId=id();
 const result={id:proposalId,kind,status:'pending',payload:body},guardId=id();
 await atomic(db,actor,[...await preparationWrites(db,actor,proposalId),...(integration?[stmt(db,"INSERT INTO s_guard VALUES(?,CASE WHEN EXISTS(SELECT 1 FROM s_integrations WHERE id=? AND revoked=0) THEN 1 ELSE 0 END)",guardId,integration.id),stmt(db,'INSERT INTO s_integration_requests VALUES(?,?,?,?,?)',integration.id,integration.requestKey,integration.fingerprint,JSON.stringify(result),now()),stmt(db,'DELETE FROM s_guard WHERE id=?',guardId)]:[]),stmt(db,'INSERT INTO s_proposals(id,kind,payload,for_email,agent_label,created_at,delegation_id,agreement_id,sponsor_id,prepared_agent_id) VALUES(?,?,?,?,?,?,?,?,?,?)',proposalId,kind,JSON.stringify(body),actor.email,(actor as any).label??'Prepared by person',now(),actor.agentExecution?.delegation.id??null,actor.agentExecution?.delegation.agreement_id??null,actor.id,actor.agentAttribution?.agent.id??null),audit(db,actor,'proposal.prepared',proposalId,kind)]);
 return result;
}
export async function decideProposal(db:D1Database,actor:Actor,proposalId:string,body:Data) {
 human(actor);need(actor,'owner','lawyer');
 const proposalMatter="json_extract(s_proposals.payload,'$.matterId')";
 const p=await stmt(db,`SELECT * FROM s_proposals WHERE id=?
  AND (sponsor_id=? OR EXISTS(SELECT 1 FROM s_proposal_sponsor_links ps WHERE ps.proposal_id=s_proposals.id AND ps.operator_id=?) OR (sponsor_id IS NULL AND for_email=?))
  AND (kind<>'time' OR EXISTS(SELECT 1 FROM s_matters m WHERE m.id=${proposalMatter} AND ${matterScope('m.id')}))`,proposalId,actor.id,actor.id,actor.email,actor.role,actor.email).first<Data>();
 insist(p,'Proposal not found',404);insist(p.status==='pending','This proposal was already decided',409);if(p.kind==='bill'||p.kind==='time')requireArea(actor,'billing','write');
 const payload=JSON.parse(p.payload);
 if(body.decision==='decline') {
  const reason=text(body.reason,'Reason'),scope=p.kind==='time'?matterGuard(db,actor,payload.matterId):[];
  await atomic(db,actor,[...scope,stmt(db,"INSERT INTO s_guard VALUES(?,CASE WHEN EXISTS(SELECT 1 FROM s_proposals WHERE id=? AND status='pending') THEN 1 ELSE 0 END)",proposalId,proposalId),stmt(db,"UPDATE s_proposals SET status='declined',decided_by=?,decided_at=? WHERE id=?",actor.email,now(),proposalId),audit(db,actor,'proposal.declined',proposalId,reason),stmt(db,'DELETE FROM s_guard WHERE id=?',proposalId)]);
  return {status:'declined'};
 }
 insist(body.decision==='approve','Choose approve or decline');
 const approving={...actor,approval:{id:proposalId,resultId:id()}};
 if(p.kind==='matter') {
  const c=await stmt(db,'SELECT client,adverse FROM s_conflicts WHERE id=?',text(body.conflictId,'Reviewed conflict search')).first<Data>();
  insist(c&&c.client===payload.client&&c.adverse===payload.adverse,'Run a conflict search for the proposed parties first');
  return openMatter(db,approving,{...payload,conflictId:body.conflictId,reviewNote:body.reviewNote,confirmed:body.confirmed});
 }
 if(p.kind==='bill') return prepareBill(db,approving,payload.matterId,payload);
 if(p.kind==='time'){
  insist(body.confirmed===true,'Confirm you performed this work and have not already recorded it');
  return addDraft(db,approving,{matterId:payload.matterId,date:payload.date,minutes:payload.minutes,description:payload.title,billable:payload.billable});
 }
 return proposeDeadline(db,approving,payload.matterId,payload);
}
