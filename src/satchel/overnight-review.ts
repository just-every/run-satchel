import {matterScope,matterScopeFor} from './matter-scope';
import {allows,requireArea} from './role-areas';
import {atomic,audit,human,id,insist,integer,need,now,rows,stmt,type Actor,type Data} from './model';
import {guard} from './trust-guards';

const checks=['records','treatment','billing','limitations','tasks'] as const;
const defaultSettings={records:0,treatment:0,billing:0,limitations:0,tasks:0};
const unwalled=(matterId:string)=>`NOT EXISTS(SELECT 1 FROM s_ethical_walls w WHERE w.matter_id=${matterId} AND w.dissolved_at IS NULL)`;
const activeMatter=`m.lifecycle_status='open' AND ${unwalled('m.id')}`;
const lawyerAuthority=`member.role='lawyer' AND member.active=1 AND
 (member.custom_role_id IS NULL OR (json_extract(grants.permissions,'$.documents') IN ('read','write') AND json_extract(grants.permissions,'$.settings')='write'))`;
const sponsorAuthority=`o.status='active' AND
 (p.sponsor_role='owner' AND o.role='owner' OR
  p.sponsor_role='lawyer' AND ${lawyerAuthority})
 AND ${matterScopeFor('m.id','p.sponsor_role','o.email',"'agent'")}`;
const policies=`SELECT p.*,o.email sponsor_email,o.display_name sponsor_name,m.matter_number
 FROM s_overnight_policies p JOIN s_matters m ON m.id=p.matter_id
 JOIN oa_operators o ON o.email=p.sponsor_email LEFT JOIN s_members member ON member.email=o.email
 LEFT JOIN s_custom_roles grants ON grants.id=member.custom_role_id
 WHERE ${activeMatter} AND ${sponsorAuthority}`;

async function policyState(db:D1Database,actor:Actor,matterId:string) {
 const state=await stmt(db,`SELECT (${activeMatter}) eligible,p.settings,p.revision,p.last_review_day,
  p.sponsor_role
  FROM s_matters m LEFT JOIN s_overnight_policies p ON p.matter_id=m.id
  WHERE m.id=? AND ${matterScope('m.id')}`,matterId,actor.role,actor.email).first<Data>();
 insist(state,'Matter not found',404);
 const canConfigure=allows(actor,'settings','write')&&(actor.role==='owner'||state.sponsor_role!=='owner');
 const saved=state.settings?JSON.parse(state.settings):defaultSettings;
 const settings=actor.role==='owner'?saved:{...saved,treatment:0,billing:0};
 return {eligible:Boolean(state.eligible),canConfigure,settings,revision:state.revision,lastReviewDay:state.last_review_day};
}

export async function overnightPolicy(db:D1Database,actor:Actor,matterId:string) {
 human(actor);need(actor,'owner','lawyer');requireArea(actor,'documents','read');
 return policyState(db,actor,matterId);
}

export async function saveOvernightPolicy(db:D1Database,actor:Actor,matterId:string,body:Data) {
 requireArea(actor,'settings','write');
 const state=await overnightPolicy(db,actor,matterId);
 insist(state.eligible,'Only open matters outside ethical walls can be reviewed',409);
 insist(state.canConfigure,'The principal administers this review',403);
 insist(body.revision===state.revision,'The overnight policy changed. Refresh before saving.',409);
 const settings=Object.fromEntries(checks.map(key=>[key,integer(body[key],key+' days',0,365)]));
 insist(actor.role==='owner'||(!settings.treatment&&!settings.billing),'Only the principal can enable medical chronology checks',403);
 const revision=id(),at=now();
 await atomic(db,actor,[
  guard(db,`EXISTS(SELECT 1 FROM s_matters m LEFT JOIN s_overnight_policies p ON p.matter_id=m.id
   WHERE m.id=? AND ${activeMatter} AND ${matterScope('m.id',"'agent'")} AND p.revision IS ?)
   AND EXISTS(SELECT 1 FROM oa_operators o LEFT JOIN s_members member ON member.email=o.email
    LEFT JOIN s_custom_roles grants ON grants.id=member.custom_role_id
    WHERE o.id=? AND (o.role='owner' OR (${lawyerAuthority})))`,matterId,actor.role,actor.email,state.revision,actor.id),
  stmt(db,`INSERT INTO s_overnight_policies(matter_id,sponsor_email,sponsor_role,settings,revision,updated_at) VALUES(?,?,?,?,?,?)
   ON CONFLICT(matter_id) DO UPDATE SET sponsor_email=excluded.sponsor_email,sponsor_role=excluded.sponsor_role,
   settings=excluded.settings,revision=excluded.revision,updated_at=excluded.updated_at`,matterId,actor.email,actor.role,JSON.stringify(settings),revision,at),
  audit(db,actor,'overnight.policy_saved',matterId,JSON.stringify(settings),{matterId,revision}),
 ]);
 return policyState(db,actor,matterId);
}

const sourceVisible=(deadline:string,role:string,email:string)=>`(${deadline}.document_id IS NULL OR EXISTS(
 SELECT 1 FROM s_documents d WHERE d.id=${deadline}.document_id AND d.erased_at IS NULL
 AND (d.visibility='matter' OR d.created_by=${email} OR ${role}='owner')))`;

const latestChronology=(matterId:string)=>`SELECT c.id FROM s_document_chronologies c
 WHERE c.matter_id=${matterId} AND c.status='published' ORDER BY c.published_at DESC,c.id DESC LIMIT 1`;

const duePolicies=`day(value) AS (VALUES (?)), eligible AS (${policies}
 AND p.updated_at < (SELECT value FROM day)
 AND COALESCE(p.last_review_day,'')<(SELECT value FROM day)
 AND EXISTS(SELECT 1 FROM json_each(p.settings) WHERE value>0))`;

export async function runOvernightReviews(db:D1Database,at:number) {
 const day=new Date(at).toISOString().slice(0,10);
 // The regular cron catches up after midnight UTC. Both writes commit together;
 // a retry on the same day and a late delivery from yesterday are harmless.
 await db.batch([
  stmt(db,`WITH ${duePolicies},
   chronologies AS (
    SELECT p.matter_id,p.settings,c.id,c.snapshot,c.review FROM eligible p
    JOIN s_document_chronologies c ON c.id=(${latestChronology('p.matter_id')})
    WHERE p.sponsor_role='owner' AND (json_extract(p.settings,'$.treatment')>0 OR json_extract(p.settings,'$.billing')>0)
   ), records AS (
    SELECT c.matter_id,c.settings,c.id,e.key entry_index,
     json_extract(e.value,'$.date') record_date,json_extract(e.value,'$.kind') kind,
     lower(json_extract(e.value,'$.provider')) provider
    FROM chronologies c,json_each(c.snapshot,'$.entries') e
    WHERE NOT EXISTS(SELECT 1 FROM json_each(c.review,'$.decisions') decision
     WHERE json_extract(decision.value,'$.decision')='exclude' AND json_extract(decision.value,'$.index')=e.key)
   ), intervals AS (
    SELECT *,lag(entry_index) OVER provider_order previous_entry,lag(record_date) OVER provider_order previous_date
    FROM records WINDOW provider_order AS (PARTITION BY id,kind,provider ORDER BY record_date,entry_index)
   ), findings(matter_id,kind,source_id,source_revision,first_entry,second_entry,priority,severity) AS (
    SELECT p.matter_id,'limitation',t.id,t.revision,-1,-1,1,CAST(julianday(day.value)-julianday(t.date) AS INTEGER)
    FROM eligible p JOIN s_deadlines t ON t.matter_id=p.matter_id CROSS JOIN day
    WHERE t.kind='limitation' AND t.status IN ('proposed','confirmed') AND json_extract(p.settings,'$.limitations')>0
    AND t.date BETWEEN day.value AND date(day.value,'+'||json_extract(p.settings,'$.limitations')||' days')
    AND ${sourceVisible('t','p.sponsor_role','p.sponsor_email')}
    UNION ALL
    SELECT p.matter_id,'records',q.id,'',-1,-1,2,CAST(julianday(day.value)-julianday(date(COALESCE(q.due_date,q.created_at))) AS INTEGER)
    FROM eligible p JOIN s_document_requests q ON q.matter_id=p.matter_id CROSS JOIN day
    WHERE q.status='open' AND json_extract(p.settings,'$.records')>0
    AND date(COALESCE(q.due_date,q.created_at),'+'||json_extract(p.settings,'$.records')||' days')<=day.value
    UNION ALL
    SELECT matter_id,CASE kind WHEN 'bill' THEN 'billing' ELSE 'treatment' END,id,'',previous_entry,entry_index,
     CASE kind WHEN 'bill' THEN 4 ELSE 3 END,CAST(julianday(record_date)-julianday(previous_date) AS INTEGER)
    FROM intervals
    WHERE json_extract(settings,CASE kind WHEN 'bill' THEN '$.billing' ELSE '$.treatment' END)>0
    AND julianday(record_date)-julianday(previous_date)>json_extract(settings,CASE kind WHEN 'bill' THEN '$.billing' ELSE '$.treatment' END)
    UNION ALL
    SELECT matter_id,'bill-total',id,'',-1,-1,5,abs(json_extract(review,'$.differenceCents'))
    FROM chronologies WHERE json_extract(settings,'$.billing')>0 AND json_extract(review,'$.differenceCents')<>0
    UNION ALL
    SELECT p.matter_id,'task',t.id,t.revision,-1,-1,6,CAST(julianday(day.value)-julianday(date(COALESCE(
     (SELECT max(e.at) FROM s_task_events e WHERE e.task_id=t.id),t.created_at))) AS INTEGER)
    FROM eligible p JOIN s_tasks t ON t.matter_id=p.matter_id LEFT JOIN s_deadlines d ON d.id=t.deadline_id CROSS JOIN day
    WHERE t.status='open' AND json_extract(p.settings,'$.tasks')>0 AND ${sourceVisible('d','p.sponsor_role','p.sponsor_email')}
    AND date(COALESCE((SELECT max(e.at) FROM s_task_events e WHERE e.task_id=t.id),t.created_at),
     '+'||json_extract(p.settings,'$.tasks')||' days')<=day.value
   )
   INSERT INTO s_overnight_recommendations(id,matter_id,kind,source_id,source_revision,first_entry,second_entry,
    priority,severity,policy_revision,review_day)
   SELECT lower(hex(randomblob(16))),f.matter_id,f.kind,f.source_id,f.source_revision,f.first_entry,f.second_entry,
    f.priority,f.severity,p.revision,day.value FROM findings f JOIN eligible p ON p.matter_id=f.matter_id CROSS JOIN day WHERE true
   ON CONFLICT(matter_id,kind,source_id,first_entry,second_entry) DO UPDATE SET
    source_revision=excluded.source_revision,priority=excluded.priority,severity=excluded.severity,
    policy_revision=excluded.policy_revision,review_day=excluded.review_day
   WHERE s_overnight_recommendations.dismissed_at IS NULL`,day),
  stmt(db,`WITH ${duePolicies} UPDATE s_overnight_policies SET last_review_day=(SELECT value FROM day)
   WHERE matter_id IN (SELECT matter_id FROM eligible)`,day),
 ]);
}

const visibleRecommendations=`WITH reader(role,email) AS (VALUES (?,?)), policy AS (${policies}), visible AS (
 SELECT r.*,p.matter_number,p.sponsor_email,p.sponsor_name,
  COALESCE(t.title,q.title,k.title) source_title,t.date limitation_date,t.status limitation_status,
  t.document_id,t.document_version,q.due_date,
  json_remove(json_extract(c.snapshot,'$.entries['||nullif(r.first_entry,-1)||']'),'$.treatment','$.sourceText') first_source,
  json_remove(json_extract(c.snapshot,'$.entries['||nullif(r.second_entry,-1)||']'),'$.treatment','$.sourceText') second_source,
  assigned.email assigned_email,assigned.display_name assigned_name
 FROM policy p JOIN s_overnight_recommendations r ON r.matter_id=p.matter_id AND r.policy_revision=p.revision AND r.review_day=p.last_review_day
 CROSS JOIN reader
 LEFT JOIN s_deadlines t ON r.kind='limitation' AND t.id=r.source_id
 LEFT JOIN s_document_requests q ON r.kind='records' AND q.id=r.source_id
 LEFT JOIN s_tasks k ON r.kind='task' AND k.id=r.source_id
 LEFT JOIN s_deadlines d ON d.id=k.deadline_id
 LEFT JOIN s_document_chronologies c ON r.kind IN ('treatment','billing','bill-total') AND reader.role='owner' AND p.sponsor_role='owner'
  AND c.id=r.source_id AND c.id=(${latestChronology('p.matter_id')})
 LEFT JOIN oa_operators assigned ON assigned.email=COALESCE(t.owner_email,q.owner_email,k.owner_email) AND assigned.status='active'
  AND (assigned.role='owner' OR EXISTS(SELECT 1 FROM s_members s WHERE s.email=assigned.email AND s.active=1))
  AND ${matterScopeFor('p.matter_id','assigned.role','assigned.email',"'agent'")}
  AND ${sourceVisible('t','assigned.role','assigned.email')} AND ${sourceVisible('d','assigned.role','assigned.email')}
 WHERE r.dismissed_at IS NULL AND ${matterScopeFor('p.matter_id','reader.role','reader.email',"'agent'")}
 AND (t.status IN ('proposed','confirmed') AND t.revision=r.source_revision AND
    ${sourceVisible('t','reader.role','reader.email')} AND ${sourceVisible('t','p.sponsor_role','p.sponsor_email')}
  OR q.status='open'
  OR k.status='open' AND k.revision=r.source_revision AND
    ${sourceVisible('d','reader.role','reader.email')} AND ${sourceVisible('d','p.sponsor_role','p.sponsor_email')}
  OR c.id IS NOT NULL)
)`;

const recordLink=(matterId:string,source:string,record:string)=>'/app?'+new URLSearchParams({matter:matterId,source,record});
const pageLink=(entry:Data)=>({
 label:`${entry.sourceName}, version ${entry.version}, page ${entry.page}`,
 href:`/api/satchel/documents/${encodeURIComponent(entry.documentId)}/file?version=${entry.version}#page=${entry.page}`,
});

function recommendation(r:Data) {
 const base={id:r.id,kind:r.kind,matterId:r.matter_id,matterNumber:r.matter_number,
  owner:r.assigned_email??r.sponsor_email,ownerName:r.assigned_name??r.sponsor_name,reviewDay:r.review_day};
 const source=(kind:string,label:string)=>({label,href:recordLink(r.matter_id,kind,r.source_id)});
 switch(r.kind) {
  case 'limitation':
   return {...base,title:'Review approaching limitation',detail:`${r.source_title} · ${r.limitation_date} · ${r.limitation_status}`,
    sources:[source('deadline',r.source_title),...(r.document_id?[{
     label:`Source document, version ${r.document_version}`,
     href:`/api/satchel/documents/${encodeURIComponent(r.document_id)}/file?version=${r.document_version}`,
    }]:[])]};
  case 'records':
   return {...base,title:'Follow up on missing records',detail:r.due_date?`${r.source_title} · due ${r.due_date}`:r.source_title,
    sources:[source('request',r.source_title)]};
  case 'task':
   return {...base,title:'Review stalled work',detail:`${r.source_title} · ${r.severity} days without recorded task activity`,sources:[source('task',r.source_title)]};
  case 'bill-total':
   return {...base,title:'Reconcile inconsistent bill totals',detail:'The reviewed bill total differs from the total reported in the packet.',
    sources:[source('chronology','Published billing chronology and reconciliation')]};
  default: {
   const first=JSON.parse(r.first_source),second=JSON.parse(r.second_source);
   const record=r.kind==='treatment'?'treatment':'billing';
   return {...base,title:`Review ${record} record gap`,detail:`${first.provider} · ${r.severity} days between records dated ${first.date} and ${second.date}`,
    sources:[pageLink(first),pageLink(second)]};
  }
 }
}

export async function overnightRecommendations(db:D1Database,actor:Actor,matterId?:string) {
 if(actor.channel!=='person'||!['owner','lawyer'].includes(actor.role)||!allows(actor,'documents','read'))return [];
 const found=await rows(db,`${visibleRecommendations}
  SELECT * FROM visible ${matterId?'WHERE matter_id=?':''}
  ORDER BY priority,severity DESC,matter_number,kind,source_id,first_entry,second_entry`,actor.role,actor.email,...(matterId?[matterId]:[]));
 return found.map(recommendation);
}

export async function dismissOvernightRecommendation(db:D1Database,actor:Actor,recId:string) {
 human(actor);need(actor,'owner','lawyer');requireArea(actor,'documents','read');
 const source=`${visibleRecommendations} SELECT matter_id FROM visible WHERE id=?`;
 const args=[actor.role,actor.email,recId];
 const rec=await stmt(db,source,...args).first<Data>();
 insist(rec,'Recommendation not found',404);
 await atomic(db,actor,[
  guard(db,`EXISTS(${source})`,...args),
  stmt(db,'UPDATE s_overnight_recommendations SET dismissed_at=?,dismissed_by=? WHERE id=?',now(),actor.email,recId),
  audit(db,actor,'overnight.dismissed',recId,'',{matterId:rec.matter_id}),
 ]);
 return {id:recId,dismissed:true};
}
