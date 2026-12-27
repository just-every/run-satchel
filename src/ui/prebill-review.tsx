import {useState} from 'react';
import {ReviewHours} from './prebill-time';
import {api,dollars,Field,Form,type Row,type Run} from './common';

export function PrebillReview({bill,actor,run}:{bill:Row;actor:Row;run:Run}){
 if(bill.status!=='draft'||!['owner','lawyer'].includes(actor.role))return null;
 return <ReviewLines key={bill.revision} bill={bill} run={run}/>;
}

export function ReviewLines({bill,run}:{bill:Row;run:Run}){
 const [excluded,setExcluded]=useState(new Set<string>());
 const exclude=(sourceId:string,leaveOut:boolean)=>setExcluded(current=>{
  const next=new Set(current);
  if(leaveOut)next.add(sourceId);else next.delete(sourceId);
  return next;
 });
 return <><ReviewHours bill={bill} excluded={excluded} exclude={exclude}/>
 <details><summary>Review narratives and write-downs</summary><Form label="Save reviewed prebill lines" submit={d=>run(()=>api('/bills/'+bill.id+'/review',{revision:bill.revision,action:'revise',note:d.note,lines:bill.snapshot.lines.map((line:Row)=>({sourceId:line.sourceId,description:d['description.'+line.sourceId],amountCents:Number(d['amount.'+line.sourceId]),exclude:d['exclude.'+line.sourceId]==='on'}))}),'Reviewed lines saved; review tax again before approval')}>
  {bill.snapshot.lines.map((line:Row)=><fieldset key={line.sourceId}><legend>{line.date} · {line.kind==='time'&&<>{line.minutes} min worked · </>}{dollars(line.amountCents)}</legend><Field label="Reviewed narrative" name={'description.'+line.sourceId} value={line.description}/><Field label="Reviewed amount (USD cents)" name={'amount.'+line.sourceId} type="number" value={line.amountCents}/><label><input type="checkbox" name={'exclude.'+line.sourceId} checked={excluded.has(line.sourceId)} onChange={event=>exclude(line.sourceId,event.target.checked)}/>Exclude this source and release its reservation</label></fieldset>)}
  <Field label="Counsel line review reason" name="note"/>
 </Form></details><details><summary>Return this prebill</summary><Form label="Return prebill for revision" submit={d=>run(()=>api('/bills/'+bill.id+'/review',{revision:bill.revision,action:'return',note:d.note}),'Prebill returned; source reservations retained')}><Field label="Reason for returning prebill" name="note"/></Form></details></>;
}
