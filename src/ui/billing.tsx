import {Collections} from './collections';
import {PaymentPlans} from './payment-plans';
import {PaymentReconciliation} from './payment-reconciliation';
import {Settlements} from './settlements';
import {Revenue} from './revenue';
import {BillApproval} from './bill-approval';
import {InvoicePayerSplit} from './invoice-payer-split';
import {InvoiceDelivery} from './invoice-delivery';
import {ReleasedEntries} from './released-entries';
import {hours,totalMinutes} from './time-review';
import {InvoiceVoid} from './invoice-void';
import {ExpenseFields,ExpenseDetails,expenseInput} from './expenses';
import {TaxRules} from './tax-reviews';
import {InvoiceNumbering,InvoiceIssue} from './invoice-numbering';
import {FeePlans} from './fee-plans';
import {useEffect,useRef,useState} from 'react';
import {api,dollars,Empty,Field,Form,today,type Row,type Run} from './common';
import {FeeAgreement} from './fee-agreement';
import {CodingFields,coding,correctionBody,LedesBill,LedesCorrectionFields,LedesPanel} from './ledes';
export function Billing({matterId,actor,firm,run,tick,view,switchView}:{view:string;switchView:(page:string)=>void;matterId:string;actor:Row;firm?:Row|null;run:Run;tick:number}){
 const [state,setState]=useState<Row>({entries:[],bills:[],correctionReviews:[],taxRules:[],documents:[]}),[kind,setKind]=useState('time'),[ledes,setLedes]=useState<Row|null>(null),[plans,setPlans]=useState<Row[]>([]);
 const destination=useRef<HTMLElement|null>(null);
 const show=(page:string,id:string)=>{
  destination.current=document.getElementById(id);
  switchView(page);
 };
 useEffect(()=>{
  if(!destination.current)return;
  destination.current.focus();
  destination.current.scrollIntoView({block:'start'});
  destination.current=null;
 },[view]);
 // A late response for an earlier matter or refresh must never replace the current one.
 useEffect(()=>{let active=true;setState({entries:[],bills:[],correctionReviews:[],taxRules:[],documents:[]});setLedes(null);if(matterId)Promise.all([api('/matters/'+matterId+'/billing'),api('/matters/'+matterId+'/ledes'),api('/matters/'+matterId+'/fee-plans'),actor.role==='billing'?Promise.resolve({rules:[]}):api('/matters/'+matterId+'/tax-rules'),actor.role==='billing'?Promise.resolve([]):api('/matters/'+matterId+'/documents')]).then(([s,l,p,t,documents])=>{if(active){setState({...s,taxRules:t.rules,documents});setLedes(l);setPlans(p.plans);}}).catch(e=>{if(active)void run(async()=>{throw e;});});return()=>{active=false;};},[matterId,tick]);
 if(!matterId)return ['Import','Prebill runs'].includes(view)?null:<Empty>Choose or open a matter first.</Empty>;
 const expenses=state.entries.filter((e:Row)=>e.expense);
 const free=state.entries.filter((e:Row)=>!e.reservedBy&&e.billable),nonbillable=state.entries.filter((e:Row)=>!e.billable&&e.kind==='time');
 const availableTime=hours(totalMinutes(free.filter((e:Row)=>e.kind==='time'&&e.matterId===matterId)));
 return <>
 {view==='Time'&&ledes&&<section className="panel work-summary" aria-label="Current matter billing">
  <div><small>Current matter</small><h2>Billing</h2><small>Available time across all dates · {availableTime}</small></div>
  <button className="quiet" onClick={()=>show('Bills','unbilled')}>Unbilled entries <strong>{free.length}</strong></button>
  <button className="quiet" onClick={()=>show('Bills','packages')}>Bill packages <strong>{state.bills.length}</strong></button>
  <button className="quiet" onClick={()=>show('Entries & expenses','record-work')}>Record work</button>
 </section>}
 <div hidden={view!=='Bills'}>
 <section className="panel"><h2 tabIndex={-1} id="unbilled">Unbilled work</h2>
 {ledes&&<p>Available time across all dates · {availableTime}</p>}
 {nonbillable.length>0&&<p>Nonbillable time recorded, never billed: {nonbillable.length} {nonbillable.length===1?'entry':'entries'}</p>}{!free.length?<Empty>No unbilled entries.</Empty>:<><div className="table-scroll"><table><thead><tr><th>Work</th><th>Date</th><th>USD</th></tr></thead><tbody>{free.map((e:Row)=><tr key={e.id}><td>{e.description}<br/><small>{e.kind}{e.minutes?' · '+e.minutes+' minutes':''}{e.originalMinutes!=null?` (originally ${e.originalMinutes} min)`:''}{e.billedMinutes&&e.billedMinutes!==e.minutes?` · billed ${e.billedMinutes}`:''}{e.discountBps?` · ${e.discountBps/100}% discount`:''}</small></td><td>{e.date}</td><td>{dollars(e.amountCents)}</td></tr>)}</tbody></table></div>{['owner','lawyer','billing'].includes(actor.role)&&<details className="prepare-bill"><summary>Prepare bill from all unbilled work</summary><Form label="Prepare bill from all unbilled work" submit={d=>run(()=>api('/matters/'+matterId+'/bills',{title:d.title,date:d.date,entryIds:free.map((e:Row)=>e.id),feePlanId:d.feePlanId||undefined,exceptionReason:d.exceptionReason||undefined,...(ledes?.guideline?{coding:coding(d,free)}:{})}),'Bill prepared. Review the exact lines below.')}><Field label="Bill title" name="title"/><Field label="Bill date" name="date" type="date" value={today()}/>{plans.some(p=>['capped','blended'].includes(p.kind))&&<><Field label="Reviewed cap or blended plan" name="feePlanId"><select name="feePlanId"><option value="">Select applicable terms</option>{plans.filter(p=>['capped','blended'].includes(p.kind)).map(p=><option key={p.id} value={p.id}>{p.title}</option>)}</select></Field><Field label="Approved exception evidence (if applicable)" name="exceptionReason" required={false}/></>}{ledes?.guideline&&<CodingFields entries={free}/>}</Form></details>}</>}</section>
 <section className="panel bill-packages"><h2 tabIndex={-1} id="packages">Reviewed bill packages</h2><p>Exports are bill-preparation records for your external accounting system. Downloading an export does not move money. Reviewed trust applications are recorded separately in Trust.</p>{!state.bills.length&&<Empty>No bill packages prepared yet.</Empty>}{state.bills.map((b:Row)=><article key={b.id} className="record"><strong>{b.snapshot.title} · {dollars(b.snapshot.totalCents)}</strong><small>Matter {b.snapshot.matterNumber}</small>{b.snapshot.taxReview&&<p>Before tax: {dollars(b.snapshot.subtotalCents)} · Tax: {dollars(b.snapshot.taxCents)}<br/><small>{b.snapshot.taxReview.snapshot.rule.jurisdiction} · firm-reviewed calculation · {b.snapshot.taxReview.snapshot.rule.reference}</small></p>}{b.earningReview&&<p>Earning evidence: {b.earningReview.evidence} · reviewed by {b.earningReview.reviewed_by}</p>}{b.snapshot.feePlan&&<p>Fee plan: {b.snapshot.feePlan.title} · earned {dollars(b.trustPayment?.earned_cents??0)} · trust draw {b.snapshot.feePlan.trustDraw}{b.snapshot.exception?' · Exception: '+b.snapshot.exception:''}</p>}{b.trustPayment?.application_count>0&&<p>Payments: {dollars(b.trustPayment.paid_cents)} · {b.trustPayment.status.replaceAll('_',' ')} · remaining due {dollars(b.trustPayment.due_cents)}{b.trustPayment.credit_cents>0&&<> · credit {dollars(b.trustPayment.credit_cents)}</>}</p>}<p><span className="badge">{b.status}</span> · {b.snapshot.date}{b.snapshot.kind==='correction'?' · Correction':''}</p><div className="table-scroll"><table><thead><tr><th>Line</th><th>Amount</th></tr></thead><tbody>{b.snapshot.lines.map((l:Row,i:number)=><tr key={i}><td>{l.description}</td><td>{dollars(l.amountCents)}</td></tr>)}</tbody></table></div>{b.approvedBy&&<p>Reviewed by {b.approvedBy} · {b.reviewNote}</p>}<InvoicePayerSplit bill={b} actor={actor} run={run} tick={tick}/><InvoiceIssue bill={b} actor={actor} run={run}/><InvoiceDelivery bill={b} matterId={matterId} actor={actor} run={run} tick={tick}/>{actor.role==='owner'&&<PaymentReconciliation bill={b} run={run} tick={tick}/>}{b.issue&&!b.payerSplit&&actor.role==='owner'&&<details><summary>Manage payment plans</summary><PaymentPlans billId={b.id} revision={b.revision} principal run={run} tick={tick}/></details>}<InvoiceVoid bill={b} actor={actor} run={run}/><LedesBill bill={b} actor={actor} run={run}/><BillApproval bill={b} actor={actor} run={run} rules={state.taxRules}/>{['owner','lawyer','billing'].includes(actor.role)&&(['approved','exported'].includes(b.status)||b.invoiceVoid)&&<div className="actions"><button onClick={()=>run(async()=>{const response=await fetch('/api/satchel/bills/'+b.id+'/export');if(!response.ok)throw new Error(((await response.json()) as Row).error);const url=URL.createObjectURL(await response.blob()),a=document.createElement('a');a.href=url;a.download='satchel-bill.csv';a.click();URL.revokeObjectURL(url);},'Reviewed bill exported')}>Download reviewed CSV</button></div>}{state.correctionReviews.filter((r:Row)=>r.billId===b.id).map((r:Row)=><details key={r.billId}><summary>Prepare a correction</summary><Form label="Prepare correction for review" submit={d=>run(()=>api('/bills/'+b.id+'/correct',{sourceId:d.sourceId,reason:d.reason,date:d.date,revision:b.revision,...correctionBody(d,!!b.ledes)}),'Correction prepared; original export preserved')}><Field label="Source line" name="sourceId"><select name="sourceId">{r.sources.map((s:Row)=><option value={s.sourceId} key={s.sourceId}>{s.description} · {dollars(s.currentAmountCents)}</option>)}</select></Field><Field label={b.ledes?'Correct total for this source (USD cents, blank: unchanged)':'Correct total for this source (USD cents)'} name="correctedAmountCents" type="number" required={!b.ledes}/>{b.ledes&&<LedesCorrectionFields/>}<Field label="Reason" name="reason"/><Field label="Date" name="date" type="date" value={today()}/></Form></details>)}</article>)}</section>
 <Collections matterId={matterId} actor={actor} run={run} tick={tick}/>
 </div>
 <div hidden={view!=='Entries & expenses'}><div className="grid">
 <section className="panel"><h2 tabIndex={-1} id="record-work">Record work</h2><Form label="Record entry" submit={d=>run(()=>api('/matters/'+matterId+'/entries',{...d,kind,minutes:Number(d.minutes),rateCents:Number(d.rateCents),amountCents:Number(d.amountCents),utbmsTask:d.utbmsTask||undefined,utbmsActivity:d.utbmsActivity||undefined,utbmsExpense:d.utbmsExpense||undefined,...(kind==='disbursement'?{expense:expenseInput(d)}:{})}),'Entry recorded')}><Field name="kind" label="Entry type"><select value={kind} onChange={e=>setKind(e.target.value)}><option value="time">Time</option><option value="disbursement">Disbursement</option></select></Field><Field label="Date" name="date" type="date" value={today()}/><Field label="Description" name="description"/>{kind==='time'?<div className="inline"><Field label="Minutes" name="minutes" type="number"/><Field label="Hourly rate (USD cents)" name="rateCents" type="number" value={firm?.billing.defaultRateCents}/></div>:<><Field label="Amount (USD cents)" name="amountCents" type="number"/><ExpenseFields documents={state.documents}/></>}{kind==='time'?<div className="inline"><Field label="UTBMS task" name="utbmsTask" required={false}/><Field label="UTBMS activity" name="utbmsActivity" required={false}/></div>:<Field label="UTBMS expense" name="utbmsExpense" required={false}/>}<small>$250.00 per hour = 25000 cents. This hourly rate is recorded exactly as entered; timesheet time uses the fee agreement. Work amounts are before reviewed bill tax. Trust applications are reviewed separately.</small></Form></section>
 <div><ReleasedEntries entries={state.entries} matterId={matterId} actor={actor} run={run} tick={tick}/><section className="panel"><h2>Expense provenance</h2><p>Imported references are recorded from your source. No provider verification or markup is performed. Amounts are before reviewed bill tax. Overhead is nonbillable.</p>{!expenses.length&&<Empty>No detailed expenses recorded.</Empty>}{expenses.map((e:Row)=><article className="record" key={e.id}><strong>{e.description} · {dollars(e.amountCents)}</strong><ExpenseDetails expense={e.expense}/><small>{e.reservedBy?'Reserved in bill '+e.reservedBy:e.billable?'Unbilled':'Nonbillable'}</small></article>)}</section></div>
 </div></div>
 <div hidden={view!=='Rates & rules'}>
 <InvoiceNumbering actor={actor} run={run} tick={tick}/><TaxRules matterId={matterId} actor={actor} run={run} rules={state.taxRules}/><FeePlans matterId={matterId} actor={actor} run={run} tick={tick}/>{actor.role!=='billing'&&<FeeAgreement matterId={matterId} actor={actor} run={run} tick={tick}/>}<LedesPanel matterId={matterId} actor={actor} run={run} state={ledes} setState={setLedes}/>
 </div>
 <div hidden={view!=='Settlements'}>
 <Settlements matterId={matterId} actor={actor} run={run} tick={tick}/><Revenue matterId={matterId} actor={actor} run={run} tick={tick}/>
 </div>
 </>;
}
