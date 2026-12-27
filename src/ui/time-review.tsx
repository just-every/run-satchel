import type {Row} from './common';

export const hours=(minutes:number)=>`${Math.floor(minutes/60)} h ${minutes%60} min`;
export const totalMinutes=(rows:Row[])=>rows.reduce((sum,row)=>sum+row.minutes,0);

export function WorkedTime({row}:{row:Row}){
 return <>{row.minutes} min worked{row.originalMinutes!=null&&row.originalMinutes!==row.minutes&&<> (originally {row.originalMinutes} min)</>}</>;
}

const states={
 draft:'Not posted',available:'Available',reserved:'Reserved',nonbillable:'Nonbillable',unlinked:'Check current matter'
};
function recordedState(draft:Row):keyof typeof states{
 if(draft.status==='draft')return 'draft';
 if(!draft.billable)return 'nonbillable';
 if(draft.reserved==null)return 'unlinked';
 return draft.reserved?'reserved':'available';
}

export function WeekByMatter({days}:{days:Row[]}){
 const matters=new Map<string,{label:string;minutes:number}&Record<keyof typeof states,number>>();
 for(const day of days)for(const draft of day.drafts){
  if(draft.status==='rejected')continue;
  const group=matters.get(draft.matterId)??{
   label:draft.matterNumber+' · '+draft.matterTitle,minutes:0,
   draft:0,available:0,reserved:0,nonbillable:0,unlinked:0
  };
  group.minutes+=draft.minutes;
  group[recordedState(draft)]+=draft.minutes;
  matters.set(draft.matterId,group);
 }
 if(!matters.size)return null;
 return <details>
  <summary>Your week by matter</summary>
  <p>Worked time on this timesheet only. Rejected drafts are left out. Available time is posted, billable and unreserved.</p>
  {[...matters].map(([id,group])=><div className="record" key={id}>
   <strong>{group.label} · {hours(group.minutes)}</strong>
   <p>Available {hours(group.available)} · Reserved {hours(group.reserved)}<br/>
    Not posted {hours(group.draft)} · Nonbillable {hours(group.nonbillable)}
    {group.unlinked>0&&<><br/>Check current matter {hours(group.unlinked)}</>}</p>
  </div>)}
 </details>;
}

export function DraftTimeDetail({draft}:{draft:Row}){
 return <small>{draft.originalMinutes!=null&&<><WorkedTime row={draft}/> · </>}{draft.status==='rejected'?'Excluded from totals':states[recordedState(draft)]}</small>;
}
