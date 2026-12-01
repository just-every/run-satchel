import { atomic,audit,digest,human,id,insist,matter,need,now,rows,stmt,text,type Actor,type Data } from './model';
import { openMatter } from './matters';
import { prepareBill } from './billing';
import { approveOrderDeadline,proposeDeadline } from './deadlines';
import { compareOrders,orderSource } from './order-comparison';
import { documentGuard } from './documents';
import { requireArea } from './role-areas';
import {preparationWrites} from './agent-authority';
export async function propose(db:D1Database,actor:Actor,kind:string,body:Data,integration?:{id:string;requestKey:string;fingerprint:string}) {
 need(actor,'owner','lawyer'); insist(['matter','bill','deadline'].includes(kind),'Unknown preparation command',404);
 if(kind==='bill')requireArea(actor,'billing','write');
 if(kind!=='matter') await matter(db,actor,text(body.matterId,'Matter'));
 else { text(body.title,'Matter title',200); text(body.client,'Client',200); text(body.adverse,'Adverse party',200); }
 const proposalId=id();
 const result={id:proposalId,kind,status:'pending',payload:body},guardId=id();
 await atomic(db,actor,[...await preparationWrites(db,actor,proposalId),...(integration?[stmt(db,"INSERT INTO s_guard VALUES(?,CASE WHEN EXISTS(SELECT 1 FROM s_integrations WHERE id=? AND revoked=0) THEN 1 ELSE 0 END)",guardId,integration.id),stmt(db,'INSERT INTO s_integration_requests VALUES(?,?,?,?,?)',integration.id,integration.requestKey,integration.fingerprint,JSON.stringify(result),now()),stmt(db,'DELETE FROM s_guard WHERE id=?',guardId)]:[]),stmt(db,'INSERT INTO s_proposals(id,kind,payload,for_email,agent_label,created_at,delegation_id,agreement_id,sponsor_id,prepared_agent_id) VALUES(?,?,?,?,?,?,?,?,?,?)',proposalId,kind,JSON.stringify(body),actor.email,(actor as any).label??'Prepared by person',now(),actor.agentExecution?.delegation.id??null,actor.agentExecution?.delegation.agreement_id??null,actor.id,actor.agentAttribution?.agent.id??null),audit(db,actor,'proposal.prepared',proposalId,kind)]);
 return result;
}
export async function prepareOrderReview(db:D1Database,actor:Actor,matterId:string,body:Data){
 human(actor);need(actor,'owner','lawyer');requireArea(actor,'documents','read');
 const {earlier,amended,rows:changes,unmatchedEarlier,extractionNeedsReview}=await compareOrders(db,actor,matterId,body);
 const {documentId,version,sha256}=earlier.citation;
 const baseline={documentId,version,sha256};
 const candidates=await Promise.all(changes.map(async(change,index)=>{
  const {documentId,version,sha256,page,unit}=change.amended;
  const payload={matterId,earlier:baseline,amended:{documentId,version,sha256,page,unit}};
  // A repeat comparison, including another counsel's, opens the same proposals.
  const proposalId=await digest(JSON.stringify(['order-deadline',payload,index,change.expression]));
  return {id:proposalId,payload};
 }));
 const guards=[...documentGuard(db,actor,earlier.document,false,false),...documentGuard(db,actor,amended.document)];
 const data=JSON.stringify(candidates);
 await atomic(db,actor,[...guards,stmt(db,`INSERT INTO s_proposals(id,kind,payload,for_email,agent_label,created_at,sponsor_id)
  SELECT json_extract(value,'$.id'),'order-deadline',json_extract(value,'$.payload'),?,'Order comparison',?,?
  FROM json_each(?) WHERE true ON CONFLICT(id) DO NOTHING`,actor.email,now(),actor.id,data)]);
 const decisions=await rows(db,`SELECT p.id,p.status,p.decided_by,d.date FROM s_proposals p LEFT JOIN s_deadlines d ON d.id=p.result_id WHERE p.id IN (SELECT json_extract(value,'$.id') FROM json_each(?))`,data);
 const byId=new Map(decisions.map(p=>[p.id,p]));
 return {earlier:earlier.citation,amended:amended.citation,unmatchedEarlier,extractionNeedsReview,rows:changes.map((change,index)=>{
  const id=candidates[index].id,decision=byId.get(id)!;
  return {...change,id,status:decision.status,decidedBy:decision.decided_by,reviewedDate:decision.date};
 })};
}

export async function decideProposal(db:D1Database,actor:Actor,proposalId:string,body:Data) {
 human(actor);need(actor,'owner','lawyer');
 const p=await stmt(db,"SELECT * FROM s_proposals WHERE id=? AND (kind='order-deadline' OR sponsor_id=? OR EXISTS(SELECT 1 FROM s_proposal_sponsor_links ps WHERE ps.proposal_id=s_proposals.id AND ps.operator_id=?) OR (sponsor_id IS NULL AND for_email=?))",proposalId,actor.id,actor.id,actor.email).first<Data>();
 insist(p,'Proposal not found',404);
 const payload=JSON.parse(p.payload),orderReview=p.kind==='order-deadline';
 const sourceGuards:D1PreparedStatement[]=[];
 if(orderReview){
  requireArea(actor,'documents','read');
  const [earlier,amended]=await Promise.all([
   orderSource(db,actor,payload.matterId,payload.earlier,false),
   orderSource(db,actor,payload.matterId,payload.amended,true)
  ]);
  sourceGuards.push(...documentGuard(db,actor,earlier.document,false,false),...documentGuard(db,actor,amended.document));
 }
 insist(p.status==='pending','This proposal was already decided',409);if(p.kind==='bill')requireArea(actor,'billing','write');
 if(body.decision==='decline') { const reason=text(body.reason,'Reason');await atomic(db,actor,[...sourceGuards,stmt(db,"INSERT INTO s_guard VALUES(?,CASE WHEN EXISTS(SELECT 1 FROM s_proposals WHERE id=? AND status='pending') THEN 1 ELSE 0 END)",proposalId,proposalId),stmt(db,"UPDATE s_proposals SET status='declined',decided_by=?,decided_at=? WHERE id=?",actor.email,now(),proposalId),audit(db,actor,'proposal.declined',proposalId,reason),stmt(db,'DELETE FROM s_guard WHERE id=?',proposalId)]);return {status:'declined'}; }
 insist(body.decision==='approve','Choose approve or decline');
 const approving:Actor={...actor,approval:{id:proposalId,resultId:id(),...(orderReview?{orderReview:true}:{})}};
 if(orderReview){
  const source=payload.amended;
  return approveOrderDeadline(db,approving,payload.matterId,{
   title:body.title,kind:body.kind,date:body.date,timezone:body.timezone,note:body.note,
   documentId:source.documentId,version:source.version,
   source:'Amended order · version '+source.version+' · '+source.unit+' '+source.page+' · SHA-256 '+source.sha256
  },sourceGuards);
 }
 if(p.kind==='matter') {
  const c=await stmt(db,'SELECT client,adverse FROM s_conflicts WHERE id=?',text(body.conflictId,'Reviewed conflict search')).first<Data>();
  insist(c&&c.client===payload.client&&c.adverse===payload.adverse,'Run a conflict search for the proposed parties first');
  return openMatter(db,approving,{...payload,conflictId:body.conflictId,reviewNote:body.reviewNote,confirmed:body.confirmed});
 }
 if(p.kind==='bill') return prepareBill(db,approving,payload.matterId,payload);
 return proposeDeadline(db,approving,payload.matterId,payload);
}
