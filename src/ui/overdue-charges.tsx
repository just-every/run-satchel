import {useEffect,useState} from 'react';
import {api,dollars,Empty,Field,Form,type Row,type Run} from './common';

const chargeLabel=(kind:string)=>kind==='interest'?'Monthly simple interest':kind==='late_fee'?'Flat late fee':'No charge';

export function OverdueCharges({matterId,actor,run,tick}:{matterId:string;actor:Row;run:Run;tick:number}) {
 const [reviewDate,setReviewDate]=useState(''),[state,setState]=useState<Row>(),[error,setError]=useState('');
 const path='/matters/'+matterId+'/overdue-charges';
 useEffect(()=>{
  let active=true;
  setState(undefined);
  setError('');
  api(path+(reviewDate?'?asOf='+encodeURIComponent(reviewDate):'')).then(result=>{
   if(active)setState(result);
  }).catch(e=>{if(active)setError(e.message);});
  return ()=>{active=false;};
 },[path,reviewDate,tick]);

 const isCounsel=actor.role==='owner'||actor.role==='lawyer';
 const forecast=state&&state.asOf!==state.today;
 return <section className="panel" aria-label="Overdue interest and late fees">
  <h2>Overdue interest and late fees</h2>
  {error&&<><p className="error" role="alert">{error}</p>
   {reviewDate&&<button type="button" onClick={()=>setReviewDate('')}>Return to today’s review</button>}</>}
  {!state&&!error&&<p role="status">Loading overdue charges…</p>}
  {state&&<>
   {state.profiles.length===0&&<p>No signed payment terms recorded.</p>}
   {state.profiles.map((p:Row)=><p key={p.id}>
    <strong>{p.scope==='client'?'Client terms':'Matter terms'} · {chargeLabel(p.kind)}</strong>
    <br/>{p.terms_days} days to pay · {p.grace_days} days of grace
    {p.kind==='interest'?' · '+(p.rate_bps/100)+'% monthly':p.kind==='late_fee'?' · '+dollars(p.fee_cents):''}
    <br/><small>{p.agreement_reference} · signed {p.signed_date} · recorded by {p.recorded_by}</small>
   </p>)}
   {isCounsel&&<details><summary>Record signed payment terms</summary>
    <PaymentProfile state={state} principal={actor.role==='owner'}
     save={data=>run(()=>api(path+'/profile',data),'Signed payment terms recorded')}/>
   </details>}
   <details open={Boolean(forecast)}><summary>Review a future date</summary>
    <Form label="Preview overdue charges" submit={async d=>setReviewDate(d.asOf)}>
     <Field label="Forecast date" name="asOf"><input type="date" name="asOf" min={state.today} defaultValue={state.asOf} required/></Field>
    </Form>
   </details>
   {forecast&&<div className="actions">
    <p>Forecast for {state.asOf} using today’s balances. Finance can decide charges in today’s review.</p>
    <button type="button" onClick={()=>setReviewDate('')}>Return to today’s review</button>
   </div>}
   {state.invoices.length===0&&<Empty>No issued invoices to review.</Empty>}
   {state.invoices.map((invoice:Row)=><article className="record" key={invoice.id} aria-label={'Invoice '+invoice.number+' charges'}>
    <h3>Invoice {invoice.number}</h3>
    {invoice.graceThrough&&<p>Due {invoice.dueDate} · grace through {invoice.graceThrough}</p>}
    {invoice.message&&<p>{invoice.message}</p>}
    {invoice.draft&&<ChargeDraft key={invoice.draft.reviewId} draft={invoice.draft} canDecide={!forecast&&actor.role==='owner'}
     decide={data=>run(()=>api(path+'/decisions',data),data.decision==='posted'?'Overdue charge posted':'Overdue charge waived')}/>}
    {invoice.history.map((item:Row)=><p key={item.id}>
     <strong>{item.decision==='posted'?'Posted':'Waived'} · {chargeLabel(item.kind)} · {dollars(item.cents)}</strong>
     <br/>{item.as_of} · {item.decided_by} · {item.reason}
    </p>)}
   </article>)}
  </>}
 </section>;
}

function PaymentProfile({state,principal,save}:{state:Row;principal:boolean;save:(data:Row)=>Promise<void>}) {
 const [scope,setScope]=useState('matter');
 const profile=state.profiles.find((p:Row)=>p.scope===scope);
 return <PaymentProfileFields key={scope+':'+profile?.id} scope={scope} setScope={setScope}
  profile={profile} principal={principal} today={state.today} save={save}/>;
}

function PaymentProfileFields({scope,setScope,profile,principal,today,save}:{
 scope:string;setScope:(scope:string)=>void;profile?:Row;principal:boolean;today:string;save:(data:Row)=>Promise<void>;
}) {
 const [kind,setKind]=useState(profile?.kind??'none');
 return <Form label="Save signed payment terms" submit={d=>save({
  scope,kind,previousProfileId:profile?.id,agreementReference:d.agreementReference,signedDate:d.signedDate,
  termsDays:Number(d.termsDays),graceDays:Number(d.graceDays),rateBps:Number(d.rateBps),feeCents:Number(d.feeCents),
  confirmed:d.confirmed==='on',
 })}>
  {principal&&<Field label="Applies to" name="scope"><select value={scope} onChange={e=>setScope(e.target.value)}>
   <option value="matter">This matter</option><option value="client">This client’s matters without their own terms</option>
  </select></Field>}
  <Field label="Signed agreement reference" name="agreementReference" value={profile?.agreement_reference}/>
  <Field label="Signature date" name="signedDate"><input type="date" name="signedDate" max={today} defaultValue={profile?.signed_date} required/></Field>
  <div className="inline">
   <Field label="Payment terms (days)" name="termsDays" type="number" value={profile?.terms_days??30}/>
   <Field label="Grace period (days)" name="graceDays" type="number" value={profile?.grace_days??0}/>
  </div>
  <Field label="Authorized charge" name="kind"><select value={kind} onChange={e=>setKind(e.target.value)}>
   {['none','interest','late_fee'].map(value=><option key={value} value={value}>{chargeLabel(value)}</option>)}
  </select></Field>
  {kind==='interest'&&<Field label="Monthly interest (basis points, 100 = 1%)" name="rateBps" type="number" value={profile?.rate_bps||undefined}/>}
  {kind==='late_fee'&&<Field label="Flat fee (USD cents)" name="feeCents" type="number" value={profile?.fee_cents||undefined}/>}
  <label className="check"><input type="checkbox" name="confirmed" required/>I verified these terms in the signed agreement.</label>
 </Form>;
}

function ChargeDraft({draft,canDecide,decide}:{draft:Row;canDecide:boolean;decide:(data:Row)=>Promise<void>}) {
 return <>
  <p><strong>Draft · {chargeLabel(draft.kind)} · {dollars(draft.cents)}</strong><br/>
   Eligible principal {dollars(draft.eligibleCents)} · {draft.period==='once'?'One-time charge':draft.period}
  </p>
  {canDecide&&<Form label="Record finance decision" submit={d=>decide({
   billId:draft.billId,reviewId:draft.reviewId,decision:d.decision,reason:d.reason,
  })}>
   <Field label="Decision" name="decision"><select name="decision" aria-label="Finance decision" defaultValue="" required>
    <option value="" disabled>Choose a decision</option>
    <option value="posted">Post charge</option><option value="waived">Waive charge</option>
   </select></Field>
   <Field label="Finance decision reason" name="reason"/>
  </Form>}
 </>;
}
