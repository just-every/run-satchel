import {useEffect,useState,type FormEvent} from 'react';
import {api,Empty,Field,type Run} from './common';
import {ReportTable,reportNumber,reportTotal,type ReportDashboard} from './report-table';
import type {agentReport} from '../satchel/agent-report';

type Filters={practice:string;owner:string;from:string;to:string;status:string};
type ReportView={
 timezone:string;today:string;filters:Filters;cohortCount:number;
 options:{practices:{code:string;name:string}[];owners:{email:string;name:string}[]};
 dashboards:ReportDashboard[];
};
const initialFilters:Filters={practice:'',owner:'',from:'',to:'',status:''};
function query(filters:Filters){return new URLSearchParams(filters).toString();}

async function exportReport(dashboard:ReportDashboard,filters:Filters,view='all'){
 const params=new URLSearchParams(query(filters));params.set('dashboard',dashboard.id);params.set('view',view);
 const response=await fetch('/api/satchel/reports/export?'+params,{credentials:'same-origin'});
 if(!response.ok){const result=await response.json().catch(()=>({})) as {error?:string};throw new Error(result.error??'The report could not be exported');}
 if(!response.headers.get('content-type')?.includes('text/csv'))throw new Error('The report export did not return CSV');
 const url=URL.createObjectURL(await response.blob()),link=document.createElement('a');
 try{link.href=url;link.download=`satchel-report-${dashboard.id}.csv`;link.click();}finally{link.remove();URL.revokeObjectURL(url);}
}

const baselines={
 'no-acceptance':'Matters with no accepted recommendations',
 'no-recommendations':'Matters with no recommendations'
} as const;
type Baseline=keyof typeof baselines;
type OpenEntry=(matterId:string,entryId:string)=>void;
type AgentReportView=Awaited<ReturnType<typeof agentReport>>;
const decisions:Record<string,string>={approved:'Accepted',declined:'Declined',pending:'Awaiting review'};

function RecoveredWork({filters,tick,openEntry}:{filters:Filters;tick:number;openEntry:OpenEntry}){
 const [baseline,setBaseline]=useState<Baseline>('no-acceptance');
 const [report,setReport]=useState<AgentReportView>(),[error,setError]=useState('');
 useEffect(()=>{
  let active=true;
  setReport(undefined);
  setError('');
  const params=new URLSearchParams(query(filters));
  params.set('baseline',baseline);
  api('/reports/recovered-work?'+params).then((data:AgentReportView)=>{if(active)setReport(data);})
   .catch(error=>{if(active)setError(error.message);});
  return()=>{active=false;};
 },[baseline,filters,tick]);
 return <section className="panel" aria-labelledby="recovered-work-heading">
  <h2 id="recovered-work-heading">Recovered work and agent decisions</h2>
  <Field name="baseline" label="Comparison baseline"><select name="baseline" value={baseline} onChange={event=>setBaseline(event.target.value as Baseline)}>
   {Object.entries(baselines).map(([id,label])=><option key={id} value={id}>{label}</option>)}
  </select></Field>
  <p>Both groups use the report’s matter filters. Assisted matters have at least one accepted time, bill or deadline recommendation. The comparison uses actual posted billable minutes.</p>
  {report?.baseline===baseline?<><p><strong>{reportNumber(report.recoveredMinutes)} recovered billable minutes</strong></p>
   <p>Recovered minutes come from accepted time recommendations that became posted billable entries.</p>
   <div className="table-scroll" tabIndex={0} role="region" aria-label="Agent-assisted matter comparison">
    <table><caption>Posted billable time by cohort</caption>
     <thead><tr><th scope="col">Cohort</th><th scope="col">Matters</th><th scope="col">Minutes</th><th scope="col">Minutes per matter</th></tr></thead>
     <tbody>{([['Agent-assisted matters',report.assisted],[baselines[baseline],report.comparison]] as const).map(([label,{matterCount,postedMinutes,minutesPerMatter}])=>{
      return <tr key={label}><th scope="row">{label}</th><td>{matterCount}</td><td>{reportNumber(postedMinutes)}</td><td>{minutesPerMatter===null?'—':reportNumber(minutesPerMatter)}</td></tr>;
     })}</tbody>
    </table>
   </div>
   <h3>Recommendation history</h3>
   <p>{report.recommendations.length} recommendations</p>
   {!report.recommendations.length?<Empty>No recommendations for these matters.</Empty>:report.recommendations.map(p=><details className="record" key={p.id}>
    <summary><strong>{p.title}</strong> · {decisions[p.status]} · {p.recoveredMinutes} recovered min</summary>
    <p>{p.matterNumber} · {p.matterTitle}</p>
    <dl>
     <dt>Prepared by</dt><dd>{p.preparedBy} · {p.preparedAt}</dd>
     <dt>Preparation</dt><dd>{p.kind}{p.proposedDate&&` · ${p.proposedDate}`}{p.proposedMinutes!==null&&` · ${p.proposedMinutes} suggested min`}</dd>
     <dt>Model revision</dt><dd>{p.modelRevision??'Unavailable'}</dd>
     <dt>Delegation record</dt><dd style={{overflowWrap:'anywhere'}}>{p.delegationId}</dd>
     {p.citation&&<><dt>Source citation</dt><dd>{p.citation}</dd></>}
     {p.source&&<><dt>Document version</dt><dd><a href={`/api/satchel/documents/${p.source.id}/file?version=${p.source.version}`}>{p.source.name} · version {p.source.version}</a></dd></>}
     <dt>Human decision</dt><dd>{decisions[p.status]}{p.decidedBy&&` by ${p.decidedBy} · ${p.decidedAt}`}{p.decisionReason&&<p>{p.decisionReason}</p>}</dd>
     {p.draftStatus&&<><dt>Timesheet status</dt><dd>{p.draftStatus}</dd></>}
     {p.postedEntry&&<><dt>Confirmed time</dt><dd>
      {p.postedEntry.description} · {p.postedEntry.date} · {p.postedEntry.minutes} min · {p.postedEntry.billable?'Billable':'Nonbillable'} · Posted by {p.postedEntry.postedBy}
      <div className="actions"><button type="button" className="quiet" onClick={()=>openEntry(p.matterId,p.postedEntry!.id)}>Open posted entry</button></div>
     </dd></>}
    </dl>
   </details>)}
  </>:error?<p className="error" role="alert">{error}</p>:<p role="status">Opening recovered work report…</p>}
 </section>;
}

export function Reports({run,tick,choose,navigate,openEntry}:{run:Run;tick:number;choose:(id:string)=>void;navigate:()=>void;openEntry?:OpenEntry}){
 const [draft,setDraft]=useState<Filters>(initialFilters),[filters,setFilters]=useState<Filters>(initialFilters);
 const [view,setView]=useState<ReportView>(),[selected,setSelected]=useState('status'),[selection,setSelection]=useState('all'),[loading,setLoading]=useState(true);
 useEffect(()=>{
  let active=true;setLoading(true);
  api('/reports?'+query(filters)).then((data:ReportView)=>{if(active){setView(data);setLoading(false);}}).catch(error=>{if(active){setView(undefined);setLoading(false);void run(async()=>{throw error;});}});
  return()=>{active=false;};
 },[filters,tick]);
 const change=(name:keyof Filters,value:string)=>setDraft(previous=>({...previous,[name]:value}));
 const apply=(event:FormEvent<HTMLFormElement>)=>{event.preventDefault();setFilters({...draft});};
 const source=view?.dashboards.find(item=>item.id===selected);
 const dashboard=source&&selection!=='all'?{...source,title:selection==='overdue'?'Overdue '+source.title:'Converted leads',rows:source.rows.filter(r=>selection==='overdue'?r.overdue:r.status==='converted'),count:selection==='overdue'?source.overdueCount??0:source.total??0,total:undefined}:source;
 return <>
  <section className="panel"><h2>Report filters</h2>
   <form aria-label="Report filters" onSubmit={apply}>
    <div className="inline">
     <Field label="Report practice" name="practice"><select name="practice" aria-label="Report practice" value={draft.practice} onChange={event=>change('practice',event.target.value)}><option value="">All practices</option><option value="__none__">No practice</option>{view?.options.practices.map(practice=><option key={practice.code} value={practice.code}>{practice.name}</option>)}</select></Field>
     <Field label="Report owner" name="owner"><select name="owner" aria-label="Report owner" value={draft.owner} onChange={event=>change('owner',event.target.value)}><option value="">All owners</option><option value="__none__">Unassigned owner</option>{view?.options.owners.map(owner=><option key={owner.email} value={owner.email}>{owner.name}</option>)}</select></Field>
    </div>
    <div className="inline"><label>Opened from<input type="date" name="from" value={draft.from} max={draft.to||undefined} onChange={event=>change('from',event.target.value)}/></label><label>Opened through<input type="date" name="to" value={draft.to} min={draft.from||undefined} onChange={event=>change('to',event.target.value)}/></label></div>
    <Field label="Report case status" name="status"><select name="status" aria-label="Report case status" value={draft.status} onChange={event=>change('status',event.target.value)}><option value="">All case statuses</option><option value="open">Open</option><option value="closed">Closed</option></select></Field>
    <button type="submit" disabled={loading}>Apply report filters</button>
   </form>
  </section>
  {loading?<p role="status">Opening reports…</p>:view&&<>
   <p>{view.cohortCount} permitted matters in this cohort · As of {view.today} · {view.timezone}</p>
   <p>Dates use firm-local matter opening / lead receipt. Unattributed leads remain in conversion totals. Case status applies to matters.</p>
   <div className="grid">{view.dashboards.map(item=><section className="panel" key={item.id} aria-labelledby={`report-${item.id}-heading`}>
    <h2 id={`report-${item.id}-heading`}>{item.title}</h2>
    <button type="button" className={`record${selected===item.id?' current':''}`} aria-pressed={selected===item.id} aria-label={`Show ${item.title}`} onClick={()=>{setSelected(item.id);setSelection('all');}}><strong>{item.count} records</strong>{item.total!==undefined&&<span>{reportTotal(item)}</span>}<span>Show {item.title}</span></button>
    <div className="actions"><button type="button" className="quiet" onClick={()=>run(()=>exportReport(item,filters),`${item.title} exported`)}>Export {item.title}</button></div>
    {item.overdueCount!==undefined&&<div className="actions"><button type="button" aria-label={`Show overdue ${item.title}`} onClick={()=>{setSelected(item.id);setSelection('overdue');}}>{item.overdueCount} overdue</button><button type="button" className="quiet" onClick={()=>run(()=>exportReport(item,filters,'overdue'),`Overdue ${item.title} exported`)}>Export overdue {item.title}</button></div>}
    {item.id==='conversion'&&<div className="actions"><button type="button" aria-label="Show converted leads" onClick={()=>{setSelected(item.id);setSelection('converted');}}>{item.total??0} converted</button><button type="button" className="quiet" onClick={()=>run(()=>exportReport(item,filters,'converted'),'Converted leads exported')}>Export converted leads</button></div>}
   </section>)}{openEntry&&<section className="panel" aria-labelledby="recovered-work-card-heading">
    <h2 id="recovered-work-card-heading">Recovered work</h2>
    <button type="button" className={`record${selected==='recovered-work'?' current':''}`} aria-pressed={selected==='recovered-work'} onClick={()=>setSelected('recovered-work')}>Show recovered work and agent decisions</button>
   </section>}</div>
   {dashboard&&<ReportTable dashboard={dashboard} owners={view.options.owners} practices={view.options.practices} openMatter={id=>{choose(id);navigate();}}/>}
  </>}
  {selected==='recovered-work'&&openEntry&&<RecoveredWork filters={filters} tick={tick} openEntry={openEntry}/>}
 </>;
}
