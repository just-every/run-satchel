import {useEffect,useState} from 'react';
import {api,dollars,type Row} from './common';
import {hours,totalMinutes,WorkedTime} from './time-review';

const free=(entry:Row)=>entry.billable&&!entry.reservedBy;
const inPeriod=(entry:Row,start:string,end:string)=>entry.date>=start&&entry.date<=end;

// Start with the available work. A refresh must not silently add newly posted,
// released or changed time to a selection already under review.
export type Selection=Map<string,string|false>;
const chosen=(checked:Selection,row:Row)=>checked.has(row.id)&&checked.get(row.id)===row.revision;

export function refreshSelection(entries:Row[],previous?:Selection){
 const next:Selection=new Map();
 for(const row of entries.filter(free)){
  const keep=!previous||(row.kind==='time'?chosen(previous,row):previous.get(row.id)!==false);
  next.set(row.id,keep?row.revision:false);
 }
 return next;
}

export function checkWork(checked:Selection,row:Row,include:boolean){
 return new Map(checked).set(row.id,include?row.revision:false);
}

export function workSelection(entries:Row[],checked:Selection,start:string,end:string){
 const available=start&&end&&start<=end?entries.filter(e=>free(e)&&inPeriod(e,start,end)):[];
 return {available,selected:available.filter(e=>chosen(checked,e))};
}

function TimeList({title,rows,collapsed=false}:{title:string;rows:Row[];collapsed?:boolean}){
 if(!rows.length)return null;
 const heading=title+' · '+hours(totalMinutes(rows));
 const list=<ul>{rows.map(e=><li key={e.id}>{e.date} · {e.description} · <WorkedTime row={e}/></li>)}</ul>;
 return collapsed?<details><summary>{heading}</summary>{list}</details>:<div><strong>{heading}</strong>{list}</div>;
}

type PreviewProps={entries:Row[];start:string;end:string;checked:Selection;onCheck:(row:Row,checked:boolean)=>void};

export function SelectWork({entries,start,end,checked,onCheck}:PreviewProps){
 if(!start||!end||start>end)return <p>Choose a valid period to preview work.</p>;
 const {available,selected}=workSelection(entries,checked,start,end);
 const time=entries.filter(e=>e.kind==='time'),period=time.filter(e=>inPeriod(e,start,end));
 const included=selected.filter(e=>e.kind==='time'),left=available.filter(e=>e.kind==='time'&&!chosen(checked,e));
 return <>
  {time.length>0&&<details>
   <summary>Preview hours · {hours(totalMinutes(included))} selected · {hours(totalMinutes(left))} left available</summary>
   <p>Worked time only. Uncheck a row below to leave it for later. New or changed time stays unchecked during review. Previewing does not reserve time.</p>
   <TimeList title="Selected" rows={included}/>
   <TimeList title="Left available" rows={left}/>
   <TimeList title="Already reserved" rows={period.filter(e=>e.reservedBy)}/>
   <TimeList title="Nonbillable" rows={period.filter(e=>!e.billable&&!e.reservedBy)}/>
   <TimeList collapsed title="Outside this period" rows={time.filter(e=>!inPeriod(e,start,end))}/>
  </details>}
  {available.length?available.map(e=><label className="check" key={e.id}>
   <input type="checkbox" checked={chosen(checked,e)} onChange={v=>onCheck(e,v.target.checked)}/>
   <span>{e.date} · {e.description} · {e.kind==='time'&&<><WorkedTime row={e}/> · </>}{dollars(e.amountCents)}</span>
  </label>):<p>No available billable work in this period.</p>}
 </>;
}

type DraftHoursProps={bill:Row;excluded:ReadonlySet<string>;exclude:(id:string,leaveOut:boolean)=>void};

// Read current availability separately from the saved selection. Returned work
// is still reserved. A proposed exclusion changes neither list on the server.
export function ReviewHours({bill,excluded,exclude}:DraftHoursProps){
 const [open,setOpen]=useState(false);
 const [work,setWork]=useState<{bill:Row;entries?:Row[];error?:string}>();
 const lines:Row[]=bill.snapshot.lines.filter((line:Row)=>line.kind==='time');
 useEffect(()=>{
  if(!open)return;
  let active=true;
  api('/matters/'+bill.matterId+'/billing').then(current=>{
   if(!active)return;
   const saved=current.bills.find((b:Row)=>b.id===bill.id);
   if(!saved||saved.revision!==bill.revision||saved.status!=='draft'){
    setWork({bill,error:'The draft changed. Reload it to review current hours.'});
   }else setWork({bill,entries:current.entries});
  }).catch(()=>{if(active)setWork({bill,error:'Could not check available time. Close and reopen the preview to try again.'});});
  return()=>{active=false;};
 },[open,bill]);
 if(!lines.length&&!bill.prebill.reviewedAdjustments?.some((a:Row)=>a.action==='exclude'&&a.kind==='time'))return null;
 const kept=lines.filter(line=>!excluded.has(line.sourceId));
 return <details onToggle={event=>{setOpen(event.currentTarget.open);if(!event.currentTarget.open)setWork(undefined);}}>
  <summary>Preview hours · {hours(totalMinutes(lines))} reserved · {hours(totalMinutes(kept))} selected</summary>
  {open&&(!work||work.bill!==bill?<p>Checking available time…</p>:work.entries?
   <ReviewTimeList entries={work.entries} bill={bill} excluded={excluded} exclude={exclude}/>:<p role="alert">{work.error}</p>)}
 </details>;
}

export function ReviewTimeList({entries,bill,excluded,exclude}:DraftHoursProps&{entries:Row[]}){
 const {periodStart,periodEnd}=bill.prebill;
 const time=entries.filter(e=>e.kind==='time'&&e.matterId===bill.matterId);
 const period=time.filter(e=>inPeriod(e,periodStart,periodEnd));
 const held=period.filter(e=>e.reservedBy===bill.id),available=period.filter(free);
 const lines:Row[]=bill.snapshot.lines.filter((line:Row)=>line.kind==='time');
 const sources=new Map(held.map(row=>[row.id,row]));
 const released=new Set((bill.prebill.reviewedAdjustments??[]).filter((a:Row)=>a.action==='exclude').map((a:Row)=>a.sourceId));
 if(held.length!==lines.length||lines.some(line=>{
  const row=sources.get(line.sourceId);
  return !row||row.revision!==line.sourceRevision||row.minutes!==line.minutes;
 })){
  return <p role="alert">The recorded time changed. Reload the draft before comparing hours.</p>;
 }
 const selected=held.filter(row=>!excluded.has(row.id)),release=held.filter(row=>excluded.has(row.id));
 const empty=bill.snapshot.lines.every((line:Row)=>excluded.has(line.sourceId));
 return <>
  <h4>{bill.snapshot.matterNumber} · {bill.snapshot.matterTitle}</h4>
  <p>Worked time from {periodStart} to {periodEnd}. Returning a draft keeps its time reserved.</p>
  <p>Uncheck time to leave it for later. This updates the line review below. Reloading the page drops unsaved changes.</p>
  {empty&&<p role="alert">Keep at least one source in the draft. All its time is still reserved.</p>}
  <div className="totals" aria-live="polite">
   <div>Available now<strong>{hours(totalMinutes(available))}</strong></div>
   {!empty&&<div>Available after revision<strong>{hours(totalMinutes(available)+totalMinutes(release))}</strong></div>}
  </div>
  <strong>Selected · {hours(totalMinutes(selected))}</strong>
  {release.length>0&&<p>{empty?'Still reserved':'To release'} · {hours(totalMinutes(release))}</p>}
  {lines.map(line=>{
   const row=sources.get(line.sourceId)!;
   return <label className="check" key={row.id}>
    <input type="checkbox" checked={!excluded.has(row.id)} onChange={event=>exclude(row.id,!event.target.checked)}/>
    <span>Keep {row.date} · {line.description} · <WorkedTime row={row}/>
     {line.description!==row.description&&<small> · Recorded as {row.description}</small>}
    </span>
   </label>;
  })}
  <TimeList title="Released from this draft and available" rows={available.filter(row=>released.has(row.id))}/>
  <TimeList title="Other available time" rows={available.filter(row=>!released.has(row.id))}/>
  <TimeList title="Reserved elsewhere" rows={period.filter(e=>e.reservedBy&&e.reservedBy!==bill.id)}/>
  <TimeList title="Nonbillable" rows={period.filter(e=>!e.billable&&!e.reservedBy)}/>
  <TimeList collapsed title="Outside this period" rows={time.filter(e=>!inPeriod(e,periodStart,periodEnd))}/>
 </>;
}
