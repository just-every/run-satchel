import {useEffect,useRef,useState} from 'react';
import {api,dollars,Empty,Field,Form,type Row,type Run} from './common';
import {DraftTimeDetail,hours,WeekByMatter} from './time-review';
const time=(iso:string,timeZone:string)=>new Date(iso).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',timeZone,timeZoneName:'short'});
const sourceLabels:Record<string,string>={email:'Filed email',document:'Document',appointment:'Appointment'};
const inputTime=(iso:string,timeZone:string)=>new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone}).format(new Date(iso));

function ActivityAppointment({source,matterId}:{source:Row;matterId:string}){
 const [open,setOpen]=useState(false),[appointment,setAppointment]=useState<Row>(),[error,setError]=useState('');
 useEffect(()=>{
  if(!open)return;
  let active=true;
  api('/matters/'+matterId+'/calendar').then(data=>{
   if(!active)return;
   const series=data.appointments.find((a:Row)=>a.id===source.recordId);
   const occurrence=series?.occurrences.find((o:Row)=>o.index===source.part);
   if(occurrence)setAppointment({series,occurrence});
   else setError('Appointment occurrence is unavailable.');
  }).catch(e=>{if(active)setError(String(e.message));});
  return()=>{active=false;};
 },[open,matterId,source.recordId,source.part]);
 return <details onToggle={e=>setOpen(e.currentTarget.open)}>
  <summary>Open appointment · {source.name}</summary>
  {error?<p role="alert">{error}</p>:appointment?<p>{appointment.occurrence.date} · {appointment.occurrence.time} {appointment.series.timezone} · {appointment.series.durationMinutes} min · {appointment.occurrence.status}{appointment.series.location?' · '+appointment.series.location:''}</p>:<p>Opening appointment…</p>}
 </details>;
}

function ActivitySources({sources,matterId}:{sources:Row[];matterId:string}){
 return <ul>{sources.map(source=><li key={source.id}>
  {!source.name?'Source unavailable or changed':source.href?<a href={source.href}>{sourceLabels[source.kind]} · {source.name}</a>:<ActivityAppointment source={source} matterId={matterId}/>}
 </li>)}</ul>;
}

function ActivityQueue({sheet,run,setSheet}:{sheet:Row;run:Run;setSheet:(sheet:Row)=>void}){
 const {enabled,pending}=sheet.activity as {enabled:boolean;pending:Row[]};
 const act=(path:string,body:Row,message:string)=>run(async()=>setSheet(await api('/time/activity/'+path,{week:sheet.week.start,...body})),message);
 return <section aria-label="Activity suggestions">
  <h3>Activity suggestions</h3>
  {enabled?<><p>Review your filed emails, available document originals and past appointments for the selected week. Filing and saving times give estimates. Add reviewed time to the timesheet before posting it.</p>
   <div className="inline"><button type="button" onClick={()=>act('collect',{},'Activity checked')}>Check for activity</button>
    <button type="button" className="quiet" onClick={()=>act('preference',{enabled:false},'Activity suggestions turned off')}>Turn off activity suggestions</button></div>
   {!pending.length&&<p>No activity to review for this week.</p>}
   {pending.map(s=>{
    const start=Date.parse(s.start),end=start+s.minutes*60_000;
    const overlaps=pending.filter(other=>other.id!==s.id&&Date.parse(other.start)<end&&Date.parse(other.start)+other.minutes*60_000>start);
    const mergeable=overlaps.filter(other=>other.matterId===s.matterId&&other.date===s.date&&other.sources.every((r:Row)=>r.name));
    const available=s.sources.every((r:Row)=>r.name);
    const review=(body:Row,message:string)=>act(s.id,{revision:s.revision,...body},message);
    return <article className="record" key={s.id} aria-label={`Suggestion ${s.matterNumber} ${s.description}`}>
     <strong>{s.matterNumber} · {s.description}</strong>
     <p>{s.date} · {time(s.start,sheet.timezone)}–{time(new Date(end).toISOString(),sheet.timezone)} · {s.minutes} min</p>
     <ActivitySources sources={s.sources} matterId={s.matterId}/>
     {available&&<><form key={s.revision} onSubmit={e=>{
      e.preventDefault();
      const data=new FormData(e.currentTarget,(e.nativeEvent as SubmitEvent).submitter);
      const accept=data.get('action')==='accept';
      return review({action:accept?'accept':'edit',start:data.get('start'),minutes:Number(data.get('minutes')),
       description:data.get('description'),billable:data.get('billable')==='on'},accept?'Suggestion added to timesheet':'Suggestion saved');
     }}>
      <Field label="Work description" name="description" value={s.description}/>
      <div className="inline"><Field label="Start time" name="start" type="time" value={inputTime(s.start,sheet.timezone)}/><Field label="Suggested minutes" name="minutes" type="number" value={s.minutes}/></div>
      <label className="check"><input type="checkbox" name="billable" defaultChecked={s.billable}/>Billable work</label>
      <div className="inline"><button type="submit">Save suggestion</button><button type="submit" name="action" value="accept">Accept to timesheet</button></div>
     </form>
     {overlaps.length>0&&<p>{overlaps.length} other {overlaps.length===1?'suggestion overlaps':'suggestions overlap'} this time.</p>}
     {mergeable.length>0&&<Form label="Merge overlapping time" submit={b=>{
      const other=mergeable.find(item=>item.id===b.otherId);
      return review({action:'merge',otherId:other?.id,otherRevision:other?.revision},'Overlapping time merged');
     }}><Field label="Merge with" name="otherId"><select name="otherId" required defaultValue="">
      <option value="">Choose a suggestion</option>{mergeable.map(other=><option key={other.id} value={other.id}>{other.sources.map((r:Row)=>r.name).join(', ')} · {other.minutes} min</option>)}
     </select></Field></Form>}</>}
     <button type="button" className="quiet" onClick={()=>review({action:'discard'},'Suggestion discarded')}>Discard suggestion</button>
    </article>;
   })}
  </>:<><p>Build a private review queue from your filed emails, available document originals and past appointments.</p>
   <button type="button" onClick={()=>act('preference',{enabled:true},'Activity suggestions turned on')}>Turn on activity suggestions</button></>}
 </section>;
}

// Posting uses saved durations. Keep an in-progress correction on this revision
// from being silently posted at its old length, without blocking other days.
export function DraftDays({sheet,run,setSheet}:{sheet:Row;run:Run;setSheet:(sheet:Row)=>void}){
 const [edits,setEdits]=useState(new Set<string>());
 const unsaved=(draft:Row)=>draft.status==='draft'&&edits.has(draft.revision);
 const mark=(revision:string,changed:boolean)=>setEdits(current=>{
  const next=new Set(current);
  if(changed)next.add(revision);else next.delete(revision);
  return next;
 });
 return <>
  {sheet.days.filter((day:Row)=>day.drafts.length).map((day:Row)=><div key={day.date} role="group" aria-label={'Day '+day.date}><h3>{day.date} · {hours(day.totals.minutes)} · {dollars(day.totals.billableCents)} billable</h3>
   {day.drafts.map((d:Row)=><article className="record" key={d.id} aria-label={`Draft ${d.matterNumber} ${d.description}`}><strong>{d.matterNumber} · {d.description}</strong><p>{d.minutes} min{d.billedMinutes!==d.minutes?` (billed ${d.billedMinutes})`:''} · {d.billable?'billable':'nonbillable'} · {d.source} · {d.status}{d.utbmsTask?` · ${d.utbmsTask}`:''}{d.utbmsActivity?` · ${d.utbmsActivity}`:''} · {dollars(d.amountCents)}</p>
    <DraftTimeDetail draft={d}/>
    {d.sources&&<ActivitySources sources={d.sources} matterId={d.matterId}/>}
    {d.status==='draft'&&<><Form key={d.revision} label="Save draft" submit={b=>run(async()=>setSheet(await api('/time/drafts/'+d.id,{revision:d.revision,minutes:Number(b.minutes),utbmsTask:b.utbmsTask,utbmsActivity:b.utbmsActivity,billable:b.billable==='on'})),'Draft saved')}><div className="inline"><label>Time spent (min)<input type="number" name="minutes" min={1} max={1440} step={1} required defaultValue={d.minutes}
     onChange={event=>mark(d.revision,event.currentTarget.valueAsNumber!==d.minutes)}/></label><Field label="UTBMS task" name="utbmsTask" value={d.utbmsTask??''} required={false}/><Field label="UTBMS activity" name="utbmsActivity" value={d.utbmsActivity??''} required={false}/></div>
     {unsaved(d)&&<p aria-live="polite">Save draft before posting this day or week, or restore {d.minutes} min to undo the edit.</p>}
     <label className="check"><input type="checkbox" name="billable" defaultChecked={d.billable}/>Billable work</label></Form><button type="button" className="quiet" onClick={()=>run(async()=>setSheet(await api('/time/drafts/'+d.id,{revision:d.revision,reject:true})),'Draft rejected')}>Reject draft</button></>}
    {d.status==='rejected'&&<button type="button" className="quiet" onClick={()=>run(async()=>setSheet(await api('/time/drafts/'+d.id,{revision:d.revision,restore:true})),'Draft restored')}>Restore draft</button>}</article>)}
   {day.drafts.some((d:Row)=>d.status==='draft')&&<button type="button" disabled={day.drafts.some(unsaved)} onClick={()=>run(async()=>setSheet(await api('/time/post',{from:day.date,to:day.date})),'Day posted')}>Post day {day.date}</button>}</div>)}

  <button className="quiet" type="button" disabled={sheet.days.some((day:Row)=>day.drafts.some(unsaved))} onClick={()=>run(async()=>setSheet(await api('/time/post',{from:sheet.week.start,to:sheet.week.end})),'Week submitted')}>Submit week</button>

 </>;
}

export function Timesheet({matter,matterId,actor,run,tick}:{matter?:Row;matterId:string;actor:Row;run:Run;tick:number}){
 const [sheet,setSheet]=useState<Row>(),[week,setWeek]=useState(''),[switched,setSwitched]=useState<Row|null>(null),[loaded,setLoaded]=useState('');
 useEffect(()=>{let active=true;api('/time'+(week?'?week='+week:'')).then(s=>{if(active){setSheet(s);setLoaded(week+':'+tick);}}).catch(e=>{if(active)void run(async()=>{throw e;});});return()=>{active=false;};},[week,tick]);
 const timerRun=(path:string,body:Row,message:string)=>run(async()=>{const r=await api(path,body);setSwitched(r.paused);},message);
 const ready=loaded===week+':'+tick;
 const editor=useRef<HTMLDetailsElement>(null);
 const dayButton=useRef<HTMLButtonElement|null>(null);
 const addTime=(date:string,button:HTMLButtonElement)=>{
  dayButton.current=button;
  const form=editor.current;
  if(!form)return;
  form.open=true;
  form.querySelector<HTMLInputElement>('[name=date]')!.value=date;
  form.querySelector<HTMLInputElement>('[name=minutes]')?.focus();
 };
 const localDay=sheet?new Intl.DateTimeFormat('sv-SE',{timeZone:sheet.timezone}).format(new Date()):'';
 const defaultDay=sheet?.days.some((day:Row)=>day.date===localDay)?localDay:sheet?.week.start;
 return <div className="time-desk">
 <section className="panel"><h2>Weekly timesheet</h2><fieldset className="content" disabled={!ready} aria-busy={!ready}>{!sheet?<p>Opening your timesheet…</p>:<>

  <div className="week-tools">
   <label>Week of<input type="date" value={week||sheet.week.start} onChange={e=>setWeek(e.target.value)}/></label>
   <small>{sheet.week.start} – {sheet.week.end}<br/>{sheet.timezone}</small>
  </div>
  <div className="totals">
   <div>Total time<strong>{hours(sheet.week.totals.minutes)}</strong></div>
   <div>Billable<strong>{dollars(sheet.week.totals.billableCents)}</strong></div>
   <div>Posted<strong>{hours(sheet.week.totals.postedMinutes)}</strong></div>
  </div>
  <WeekByMatter days={sheet.days}/>
  <div className="week-strip">
   {sheet.days.map((day:Row)=>{
    const label=<><span>{new Date(day.date+'T12:00Z').toLocaleDateString('en-US',{weekday:'short',timeZone:'UTC'})}</span>
     <strong>{Number(day.date.slice(-2))}</strong>
     {(day.totals.minutes>0||!matterId)&&<small>{day.totals.minutes?day.totals.minutes+'m':'—'}</small>}</>;
    return matterId?<button key={day.date} aria-current={localDay===day.date?'date':undefined}
     aria-label={'Add time on '+day.date+' · '+hours(day.totals.minutes)} aria-controls="time-entry" onClick={e=>addTime(day.date,e.currentTarget)}>
      {label}<span className="day-plus" aria-hidden="true">+</span>
     </button>:<div key={day.date}>{label}</div>;
   })}
  </div>
  {matterId&&<details id="time-entry" ref={editor} className="time-entry" onKeyDown={event=>{
   if(event.key!=='Escape'||!event.currentTarget.open)return;
   event.currentTarget.open=false;
   const target=dayButton.current?.isConnected?dayButton.current:event.currentTarget.querySelector('summary');
   target?.focus();
  }}>
   <summary onClick={()=>{dayButton.current=null;}}>
    <span className="add-time"><span aria-hidden="true">+ </span>Add time</span>
    <span className="close-time">Close time entry</span>
   </summary>
   {matter&&<p className="entry-matter">For <strong>{matter.matter_number} · {matter.title}</strong></p>}
   <Form label="Add to timesheet" submit={d=>run(async()=>setSheet(await api('/time/drafts',{matterId,date:d.date,minutes:Number(d.minutes),description:d.description,billable:d.billable==='on',utbmsTask:d.utbmsTask,utbmsActivity:d.utbmsActivity})),'Time added to the timesheet')}><Field label="Day worked" name="date" type="date" value={defaultDay}/><Field label="Time spent (min)" name="minutes" type="number"/><Field label="Work performed" name="description"/><Field label="UTBMS task code" name="utbmsTask" required={false}/><Field label="UTBMS activity code" name="utbmsActivity" required={false}/><label className="check"><input type="checkbox" name="billable" defaultChecked/>Billable entry</label></Form></details>}
  {!sheet.days.some((day:Row)=>day.drafts.length>0)&&<p className="no-time">No time entries this week.{matterId?' Select a day to add time.':''}</p>}
  <DraftDays key={sheet.week.start} sheet={sheet} run={run} setSheet={setSheet}/>
 </>}</fieldset></section>
 <div>
 <section className="panel"><h2>Timers</h2><fieldset className="content" disabled={!ready} aria-busy={!ready}>
  {switched&&<p className="notice">Paused {switched.matterNumber} · {switched.description} so timers never overlap.</p>}
  {!sheet?.timers.length?<p>No timers running or paused.</p>:sheet.timers.map((t:Row)=><article className="record" key={t.id} aria-label={'Timer '+t.matterNumber}><strong>{t.matterNumber} · {t.description}</strong><p>{t.status==='running'?`Running since ${time(t.runningSince,sheet.timezone)}`:'Paused'} · {t.billable?'billable':'nonbillable'}</p>
   <div className="inline">{t.status==='running'?<button type="button" onClick={()=>timerRun('/timers/'+t.id+'/pause',{revision:t.revision},'Timer paused; interval drafted')}>Pause</button>:<button type="button" onClick={()=>timerRun('/timers/'+t.id+'/resume',{revision:t.revision},'Timer resumed')}>Resume</button>}<button type="button" className="quiet" onClick={()=>timerRun('/timers/'+t.id+'/stop',{revision:t.revision},'Timer stopped')}>Stop</button></div></article>)}
  {matterId?<Form label="Start timer" submit={d=>timerRun('/timers',{matterId,description:d.description,billable:d.billable==='on'},'Timer started')}><Field label="What you are working on" name="description"/><label className="check"><input type="checkbox" name="billable" defaultChecked/>Billable work</label></Form>:<Empty>Choose a matter to start a timer.</Empty>}
 </fieldset></section>

 {sheet&&<details className="panel suggestions">
  <summary>Activity suggestions{sheet.activity.pending.length?' · '+sheet.activity.pending.length:''}</summary>
  <fieldset className="content" disabled={!ready}><ActivityQueue sheet={sheet} run={run} setSheet={setSheet}/></fieldset>
 </details>}
 </div>
 </div>;
}
