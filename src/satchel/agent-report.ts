import {human,insist,need,type Actor,type Data} from './model';
import {readAgentReportData} from './report-data';

export async function agentReport(db:D1Database,actor:Actor,input:Data){
 human(actor);need(actor,'owner');
 const baseline=input.baseline??'no-acceptance';
 insist(baseline==='no-acceptance'||baseline==='no-recommendations','Choose a recovered work baseline');
 const {cohort,asOf,timezone,history,posted}=await readAgentReportData(db,actor,input);
 const matters=new Map(cohort.map(m=>[m.id,m]));
 const totalMinutes=new Map(posted.map(e=>[e.matter_id,e.minutes]));
 const recommended=new Set(history.map(p=>p.matter_id));
 const assisted=new Set(history.filter(p=>p.status==='approved'&&p.decided_by&&p.decided_at).map(p=>p.matter_id));
 const compare=(ids:string[])=>{
  const postedMinutes=ids.reduce((sum,id)=>sum+(totalMinutes.get(id)??0),0);
  return {matterCount:ids.length,postedMinutes,minutesPerMatter:ids.length?postedMinutes/ids.length:null};
 };
 const baselineIds=cohort.filter(m=>!(baseline==='no-recommendations'?recommended:assisted).has(m.id)).map(m=>m.id);
 const recommendations=history.map(p=>{
  const m=matters.get(p.matter_id)!;
  const postedEntry=p.entry_id?{id:p.entry_id,description:p.entry_description,date:p.entry_date,minutes:p.entry_minutes,billable:p.entry_billable===1,postedBy:p.posted_by}:null;
  return {
   id:p.id,matterId:m.id,matterNumber:m.matter_number,matterTitle:m.title,kind:p.kind,title:p.title,
   preparedAt:p.created_at,preparedBy:p.agent_label,proposedDate:p.proposed_date,proposedMinutes:p.proposed_minutes,
   delegationId:p.delegation_id,modelRevision:p.model_revision,
   citation:p.citation,source:p.document_id?{id:p.document_id,version:p.source_version,name:p.source_name}:null,
   status:p.status,decidedBy:p.decided_by,decidedAt:p.decided_at,decisionReason:p.decision_reason,
   draftStatus:p.draft_status,postedEntry,recoveredMinutes:postedEntry?.billable?postedEntry.minutes:0
  };
 });
 return {
  asOf,timezone,baseline,assisted:compare([...assisted]),comparison:compare(baselineIds),
  recoveredMinutes:recommendations.reduce((sum,p)=>sum+p.recoveredMinutes,0),
  recommendations
 };
}
