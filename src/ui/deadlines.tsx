import {DeadlineReminders} from './reminders';
import {useEffect,useState} from 'react';
import {api,Empty,Field,Form,today,type Row,type Run} from './common';

type DateChange = {
 id:string; title:string; oldDate:string; proposedDate:string; timezone:string;
 citation:string; documentId:string|null; version:number|null; offsetDays:number|null;
 tasks:{id:string;title:string;oldDate:string;proposedDate:string}[];
};
type TrialPreview = {trial:DateChange;changes:DateChange[];review:string};

function TrialOptions({trials}:{trials:Row[]}){
 return <>{trials.map(d=><option key={d.id} value={d.id}>{d.date} · {d.title}</option>)}</>;
}

function ReviewDate({change}:{change:DateChange}){
 return <>
  <strong>{change.title}</strong>
  <p>Current date {change.oldDate}<br/>Proposed date {change.proposedDate} · {change.timezone}</p>
  <p>{change.citation}{change.documentId&&<> · Source document version {change.version}</>}</p>
  {change.offsetDays!==null&&<small>Trial offset in calendar days {change.offsetDays}</small>}
  {change.tasks.length>0&&<ul>{change.tasks.map(task=><li key={task.id}>{task.title} · {task.oldDate} → {task.proposedDate}</li>)}</ul>}
 </>;
}

function TrialMove({trials,run}:{trials:Row[];run:Run}){
 const [preview,setPreview]=useState<TrialPreview|null>(null);
 const [selected,setSelected]=useState<string[]>([]);
 return <section className="panel">
  <h2>Move a trial date</h2>
  <Form label="Preview trial move" submit={b=>run(async()=>{
   setPreview(null);
   setSelected([]);
   setPreview(await api('/deadlines/'+b.trialId+'/trial-move/preview',{date:b.date}));
  },'Review the proposed dates')}>
   <Field name="trialId" label="Trial hearing">
    <select name="trialId" defaultValue="" required><option value="" disabled>Choose a confirmed hearing</option><TrialOptions trials={trials}/></select>
   </Field>
   <Field name="date" label="New trial date" type="date"/>
  </Form>
  {preview&&<>
   <article className="record"><ReviewDate change={preview.trial}/></article>
   <h3>Linked deadlines and open tasks</h3>
   <p>Choose the deadlines to move with the trial. Unchecked deadlines and their tasks keep their current dates.</p>
   {!preview.changes.length&&<Empty>No confirmed deadlines are linked to this trial.</Empty>}
   {preview.changes.map(change=><article key={change.id} className="record">
    <ReviewDate change={change}/>
    {change.oldDate!==change.proposedDate&&<label className="check">
     <input type="checkbox" checked={selected.includes(change.id)} onChange={e=>setSelected(e.target.checked?[...selected,change.id]:selected.filter(id=>id!==change.id))}/>
     Approve change to {change.title}
    </label>}
   </article>)}
   {(preview.trial.oldDate!==preview.trial.proposedDate||selected.length>0)&&<button type="button" onClick={()=>run(async()=>{
    await api('/deadlines/'+preview.trial.id+'/trial-move/approve',{date:preview.trial.proposedDate,review:preview.review,deadlineIds:selected});
    setPreview(null);
    setSelected([]);
   },'Reviewed dates applied')}>Apply reviewed dates</button>}
  </>}
 </section>;
}

function DeadlineProposal({matterId,firm,docs,trials,run}:{matterId:string;firm?:Row|null;docs:Row[];trials:Row[];run:Run}){
 const [trialId,setTrialId]=useState('');
 const linked=trials.some(trial=>trial.id===trialId);
 return <section className="panel">
  <h2>Propose a deadline</h2>
  <p>Record a cited date or scheduling-order offset for counsel to confirm.</p>
  <Form label="Propose deadline" submit={d=>run(()=>api('/matters/'+matterId+'/deadlines',{
   ...d,documentId:d.documentId||undefined,trialId:d.trialId||undefined,
   trialOffsetDays:linked&&d.trialOffsetDays!==''?Number(d.trialOffsetDays):undefined,
  }),'Deadline proposed for human review')}>
   <Field label="Deadline title" name="title"/>
   <Field label="Kind" name="kind"><select name="kind" defaultValue="deadline"><option value="deadline">Deadline</option><option value="limitation">Limitation</option><option value="hearing">Hearing</option><option value="filing">Filing</option></select></Field>
   {trials.length>0&&<Field name="trialId" label="Link to trial hearing (optional)">
    <select name="trialId" value={linked?trialId:''} onChange={e=>setTrialId(e.target.value)}>
     <option value="">Enter a date</option><TrialOptions trials={trials}/>
    </select>
   </Field>}
   {linked?<Field label="Trial offset in calendar days (negative before trial)" name="trialOffsetDays">
    <input name="trialOffsetDays" type="number" min={-3650} max={3650} step={1} required/>
   </Field>:<Field label="Date" name="date" type="date" value={today()}/>}
   <Field label="Timezone" name="timezone" value={firm?.timezone??'America/New_York'}/>
   <Field label="Source and citation" name="source"/>
   <Field label="Source document (optional)" name="documentId"><select name="documentId"><option value="">External source / no uploaded document</option>{docs.map(d=><option key={d.id} value={d.id}>{d.title} · version {d.currentVersion}</option>)}</select></Field>
  </Form>
 </section>;
}

export function Deadlines({matterId,actor,firm,run,tick}:{matterId:string;actor:Row;firm?:Row|null;run:Run;tick:number}){
 const [items,setItems]=useState<Row[]>([]),[docs,setDocs]=useState<Row[]>([]);
 useEffect(()=>{setItems([]);setDocs([]);},[matterId]);
 useEffect(()=>{
  if(!matterId)return;
  let live=true;
  Promise.all([api('/matters/'+matterId+'/deadlines'),api('/matters/'+matterId+'/documents')]).then(([d,f])=>{
   if(live){setItems(d);setDocs(f.filter((v:Row)=>!v.erasedAt));}
  }).catch(e=>{if(live)run(async()=>{throw e;});});
  return ()=>{live=false;};
 },[matterId,tick]);
 if(!matterId)return <Empty>Choose or open a matter first.</Empty>;
 const counsel=['owner','lawyer'].includes(actor.role);
 const trials=items.filter(d=>d.matterId===matterId&&d.kind==='hearing'&&d.trialOffsetDays===null&&d.status==='confirmed');
 return <div className="grid">
  <section className="panel">
   <h2>Dates to act on</h2><p>Only confirmed deadlines are active. Dates and timezones are recorded exactly as reviewed.</p>
   {!items.length&&<Empty>No deadlines yet.</Empty>}
   {items.map(d=><article className="record" key={d.id} id={'deadline-'+d.id} tabIndex={-1}>
    <strong>{d.title}</strong><small>Matter {d.matterNumber}</small>
    <p>{d.date} · {d.timezone} · {d.kind}<br/>Owner: {d.owner??'unassigned'}<br/><span className="badge">{d.status}</span></p>
    <p>{d.source}</p>
    {d.documentId&&<small>Source document version {d.version}</small>}
    {d.trialOffsetDays!=null&&<small>Trial offset in calendar days {d.trialOffsetDays}</small>}
    {counsel&&d.status==='proposed'&&<Form label="Confirm deadline" submit={b=>run(()=>api('/deadlines/'+d.id+'/confirm',{...b,revision:d.revision}),'Deadline confirmed by a person')}><Field name="note" label="Review note"/></Form>}
    {counsel&&d.status==='confirmed'&&<Form label="Mark complete" submit={b=>run(()=>api('/deadlines/'+d.id+'/complete',{...b,revision:d.revision}),'Completion recorded')}><Field name="evidence" label="What was done (evidence or reference)"/></Form>}
    {d.status!=='proposed'&&<DeadlineReminders deadline={d} actor={actor} members={[]} run={run} tick={tick}/>}
    <details><summary>Decision history</summary>{d.events.map((e:Row,i:number)=><p key={i}>{e.action} · {e.actor} · {e.at}</p>)}</details>
   </article>)}
  </section>
  <div className="grid">
   {counsel&&trials.length>0&&<TrialMove key={'move-'+matterId} trials={trials} run={run}/>}
   <DeadlineProposal key={matterId} matterId={matterId} firm={firm} docs={docs} trials={counsel?trials:[]} run={run}/>
  </div>
 </div>;
}
