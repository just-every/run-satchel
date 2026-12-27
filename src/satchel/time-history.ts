import {rows} from './model';

// A closed interval supplies the first draft duration, even after a manual edit.
export function elapsedMinutes(start:string,end:string){
 return Math.max(1,Math.ceil((Date.parse(end)-Date.parse(start))/60_000));
}

type TimeRow={id:string;matterId:string;minutes:number};
type History={originalMinutes?:number;reserved?:boolean};

// Only look up the drafts behind the requested time rows, in their own matter.
// A direct or legacy entry need not have a draft. Never infer a prior duration
// from rounded units, the current minutes or another entry with the same text.
export async function timeHistory(db:D1Database,by:'id'|'entry_id',items:TimeRow[]){
 const result=new Map<string,History>();
 if(!items.length)return result;
 const current=new Map(items.map(item=>[item.id,item]));
 const history=await rows(db,`WITH drafts AS MATERIALIZED (
   SELECT id,entry_id,matter_id,interval_id FROM s_time_drafts
   WHERE ${by} IN (SELECT value FROM json_each(?))
  ), added AS MATERIALIZED (
   SELECT object_id, matter_id, CASE WHEN json_valid(detail) THEN json_extract(detail,'$.minutes') END minutes
   FROM s_audit WHERE action='time.draft_added' AND matter_id IN (SELECT matter_id FROM drafts)
   AND object_id IN (SELECT id FROM drafts)
  )
  SELECT d.${by} AS row_id,d.matter_id,a.minutes AS entered,t.minutes AS accepted,i.started_at,i.ended_at,
   CASE WHEN e.id IS NOT NULL THEN s.entry_id IS NOT NULL END AS reserved
  FROM drafts d LEFT JOIN added a ON a.object_id=d.id AND a.matter_id=d.matter_id
  LEFT JOIN s_time_activity t ON t.draft_id=d.id AND t.status='accepted'
  LEFT JOIN s_timer_intervals i ON i.id=d.interval_id
  LEFT JOIN s_entries e ON e.id=d.entry_id AND e.matter_id=d.matter_id
  LEFT JOIN s_billing_sources s ON s.entry_id=e.id`,JSON.stringify([...current.keys()]));
 for(const row of history){
  const item=current.get(row.row_id);
  if(!item||item.matterId!==row.matter_id)continue;
  const first=row.ended_at?Math.min(1440,elapsedMinutes(row.started_at,row.ended_at)):row.accepted??row.entered;
  const detail:History={};
  if(Number.isInteger(first)&&first>=1&&first<=1440&&first!==item.minutes)detail.originalMinutes=first;
  if(by==='id'&&row.reserved!=null)detail.reserved=!!row.reserved;
  result.set(item.id,detail);
 }
 return result;
}
