import {atomic,audit,date,digest,Fault,human,id,insist,integer,matter,need,now,rows,stmt,text,type Actor,type Data} from './model';
import {currentInstallmentsSql,invoiceDisputedSql} from './collection-state';
import {firmToday} from './retention';
import {accessGuard,guard} from './trust-guards';
import {invoiceFunds,invoicePrincipalGuard} from './trust-transfers';

function plusDays(day:string,days:number) {
 const value=new Date(day+'T00:00:00Z');
 value.setUTCDate(value.getUTCDate()+days);
 return value.toISOString().slice(0,10);
}

const profileForBill=`SELECT p.id FROM s_payment_profiles p
 WHERE (p.scope='matter' AND p.scope_key=m.id) OR (p.scope='client' AND p.scope_key=m.client_number)
 ORDER BY (p.scope='matter') DESC,p.sequence DESC LIMIT 1`;

const invoiceContext=`
 SELECT b.id,b.status,b.revision,i.number,json_extract(b.snapshot,'$.date') invoice_date,
  (SELECT MAX(d.due_date) FROM s_invoice_deliveries d WHERE d.bill_id=b.id) delivered_due_date,
  i.issued_at,details.due_date issued_due_date,json_extract(template.config,'$.dueDays') template_due_days,
  COALESCE((SELECT timezone FROM s_firm WHERE id=1),'UTC') timezone,
  (${profileForBill}) profile_id,${invoiceDisputedSql('b.id')} disputed,
  ${currentInstallmentsSql('b.id','review.day')} current_installments_cents
 FROM s_bills b JOIN s_invoice_issues i ON i.bill_id=b.id JOIN s_matters m ON m.id=b.matter_id
 LEFT JOIN s_invoice_issue_details details ON details.bill_id=b.id
 LEFT JOIN s_invoice_templates template ON template.id=details.template_id
 CROSS JOIN (SELECT ? day) review
 WHERE b.corrects_bill_id IS NULL AND b.matter_id=?`;

export async function savePaymentProfile(db:D1Database,actor:Actor,matterId:string,body:Data) {
 human(actor);
 need(actor,'owner','lawyer');
 const m=await matter(db,actor,matterId);
 const scope=body.scope,kind=body.kind;
 insist(scope==='matter'||scope==='client','Choose a matter or client payment profile');
 if(scope==='client') {
  need(actor,'owner');
  insist(m.client_number,'This matter has no recorded client number',409);
 }
 insist(body.confirmed===true,'Confirm these terms are in the signed agreement',403);
 insist(['none','interest','late_fee'].includes(kind),'Choose no charge, monthly simple interest or a flat late fee');
 const signedDate=date(body.signedDate);
 insist(signedDate<=await firmToday(db),'The agreement signature date cannot be in the future');
 const profileId=id(),at=now(),key=scope==='client'?m.client_number:matterId;
 const previousId=body.previousProfileId==null?null:text(body.previousProfileId,'Current payment profile',100);
 const reference=text(body.agreementReference,'Signed agreement reference',500);
 const termsDays=integer(body.termsDays,'Payment terms in days',0,365);
 const graceDays=integer(body.graceDays,'Grace period in days',0,365);
 const rate=kind==='interest'?integer(body.rateBps,'Monthly rate in basis points',1,10000):0;
 const fee=kind==='late_fee'?integer(body.feeCents,'Flat fee in USD cents',1):0;
 // Avoid silently replacing a newer version while an agreement is open in another session.
 const latest='SELECT id FROM s_payment_profiles WHERE scope=? AND scope_key=? ORDER BY sequence DESC LIMIT 1';
 await atomic(db,actor,[accessGuard(db,actor,matterId),
  guard(db,`(${latest}) IS ?`,scope,key,previousId),
  stmt(db,`INSERT INTO s_payment_profiles(id,recorded_matter_id,scope,scope_key,agreement_reference,signed_date,
   terms_days,grace_days,kind,rate_bps,fee_cents,recorded_by,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  profileId,matterId,scope,key,reference,signedDate,termsDays,graceDays,kind,rate,fee,actor.email,at),
  audit(db,actor,'overdue.profile_recorded',profileId,JSON.stringify({scope,reference,signedDate,termsDays,graceDays,kind,rate,fee}),{matterId})]);
 return {id:profileId};
}

async function reviewInvoice(db:D1Database,invoice:Data,profile:Data|undefined,history:Data[],asOf:string) {
 if(invoice.status==='void')return {message:'Invoice is void'};
 if(invoice.invoice_date>asOf)return {message:'Invoice date has not arrived'};
 if(!profile||profile.kind==='none'||profile.signed_date>invoice.invoice_date)return {message:'No recorded signed terms authorize a charge for this invoice'};
 const termsDue=plusDays(invoice.invoice_date,profile.terms_days);
 // Older branded issues did not retain the due date as a structured field.
 const legacyIssueDue=invoice.template_due_days==null?null:plusDays(
  new Intl.DateTimeFormat('en-CA',{timeZone:invoice.timezone,year:'numeric',month:'2-digit',day:'2-digit'})
   .format(new Date(invoice.issued_at)),invoice.template_due_days);
 const dueDate=[termsDue,invoice.issued_due_date??legacyIssueDue,invoice.delivered_due_date].filter(Boolean).sort().at(-1)!;
 const graceThrough=plusDays(dueDate,profile.grace_days);
 if(asOf<=graceThrough)return {dueDate,graceThrough,message:'Within payment terms or grace'};
 if(invoice.disputed)return {dueDate,graceThrough,message:'Disputed balance excluded'};
 const funds=await invoiceFunds(db,invoice.id);
 const eligibleCents=Math.max(0,funds.principal_cents-invoice.current_installments_cents);
 if(!eligibleCents)return {dueDate,graceThrough,message:invoice.current_installments_cents?'Current installments excluded':'No unpaid principal'};
 const kind=profile.kind,period=kind==='interest'?asOf.slice(0,7):'once';
 if(history.some(h=>h.kind===kind&&h.period===period))return {dueDate,graceThrough,message:'Charge already decided for this period'};
 insist(Number.isSafeInteger(eligibleCents),'Eligible balance exceeds exact integer range',409);
 const cents=kind==='interest'?Number((BigInt(eligibleCents)*BigInt(profile.rate_bps)+5000n)/10000n):profile.fee_cents;
 if(!cents)return {dueDate,graceThrough,message:'Calculated charge rounds to zero'};
 const draft={billId:invoice.id,billRevision:invoice.revision,profileId:profile.id,kind,period,asOf,eligibleCents,cents};
 return {dueDate,graceThrough,draft:{...draft,reviewId:await digest(JSON.stringify(draft))},principalCents:funds.principal_cents};
}

export async function overdueCharges(db:D1Database,actor:Actor,matterId:string,reviewDate?:string) {
 human(actor);
 need(actor,'owner','lawyer','billing');
 const m=await matter(db,actor,matterId),today=await firmToday(db),asOf=reviewDate?date(reviewDate):today;
 insist(asOf>=today&&asOf<=plusDays(today,365),'Choose today or a forecast date within the next year');
 const profiles=await rows(db,`SELECT DISTINCT p.* FROM s_payment_profiles p
  WHERE p.sequence IN (SELECT MAX(sequence) FROM s_payment_profiles
   WHERE (scope='matter' AND scope_key=?) OR (scope='client' AND scope_key=?) GROUP BY scope)`,matterId,m.client_number);
 const invoices=await rows(db,invoiceContext+' ORDER BY invoice_date,b.id',asOf,matterId);
 const decisions=await rows(db,`SELECT c.* FROM s_overdue_charge_decisions c JOIN s_bills b ON b.id=c.bill_id
  WHERE b.matter_id=? ORDER BY c.decided_at,c.id`,matterId);
 const byInvoice=new Map<string,Data[]>();
 for(const decision of decisions) {
  const history=byInvoice.get(decision.bill_id)??[];
  history.push(decision);
  byInvoice.set(decision.bill_id,history);
 }
 return {today,asOf,profiles,invoices:await Promise.all(invoices.map(async invoice=>{
  const history=byInvoice.get(invoice.id)??[];
  const profile=profiles.find(p=>p.id===invoice.profile_id);
  const {draft,message,dueDate,graceThrough}=await reviewInvoice(db,invoice,profile,history,asOf);
  return {id:invoice.id,number:invoice.number,dueDate,graceThrough,
   currentInstallmentsCents:invoice.current_installments_cents,draft,message,history};
 }))};
}

export async function decideOverdueCharge(db:D1Database,actor:Actor,matterId:string,body:Data) {
 human(actor);
 need(actor,'owner');
 await matter(db,actor,matterId);
 insist(body.decision==='posted'||body.decision==='waived','Choose post or waive');
 const billId=text(body.billId,'Invoice',100),reviewId=text(body.reviewId,'Draft review',64);
 const reason=text(body.reason,'Finance decision reason',2000),decisionId=id(),at=now();
 const previous=async()=>{
  const found=await stmt(db,`SELECT c.* FROM s_overdue_charge_decisions c JOIN s_bills b ON b.id=c.bill_id
   WHERE c.review_id=? AND c.bill_id=? AND b.matter_id=?`,reviewId,billId,matterId).first<Data>();
  if(found)insist(found.decision===body.decision&&found.reason===reason&&found.decided_operator_id===actor.id,
   'Finance already decided this draft differently',409);
  return found;
 };
 const replay=await previous();
 if(replay)return replay;
 const today=await firmToday(db),context=invoiceContext+' AND b.id=?';
 const invoice=await stmt(db,context,today,matterId,billId).first<Data>();
 insist(invoice,'Issued invoice not found',404);
 const profile=await stmt(db,'SELECT * FROM s_payment_profiles WHERE id=?',invoice.profile_id).first<Data>();
 const history=await rows(db,'SELECT kind,period FROM s_overdue_charge_decisions WHERE bill_id=?',billId);
 const {draft,principalCents}=await reviewInvoice(db,invoice,profile??undefined,history,today);
 if(draft?.reviewId!==reviewId) {
  const concurrent=await previous();
  insist(concurrent,'The exact draft is unavailable or changed. Review the current charge.',409);
  return concurrent;
 }
 try {
  await atomic(db,actor,[accessGuard(db,actor,matterId),
   guard(db,`EXISTS(SELECT 1 FROM (${context}) current WHERE current.revision=? AND current.status=?
    AND current.profile_id=? AND current.delivered_due_date IS ? AND current.timezone=?
    AND current.disputed=0 AND current.current_installments_cents=?)`,
   today,matterId,billId,invoice.revision,invoice.status,profile!.id,invoice.delivered_due_date,invoice.timezone,invoice.current_installments_cents),
   invoicePrincipalGuard(db,billId,principalCents!),
   stmt(db,`INSERT INTO s_overdue_charge_decisions(id,bill_id,bill_revision,profile_id,kind,period,as_of,eligible_cents,
    cents,decision,reason,decided_by,decided_operator_id,decided_at,review_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
   decisionId,billId,draft.billRevision,draft.profileId,draft.kind,draft.period,draft.asOf,draft.eligibleCents,draft.cents,
   body.decision,reason,actor.email,actor.id,at,reviewId),
   audit(db,actor,'overdue.charge_'+body.decision,decisionId,JSON.stringify({...draft,reason}),{matterId})]);
 } catch(error) {
  if(error instanceof Fault&&error.status===409) {
   const concurrent=await previous();
   if(concurrent)return concurrent;
  }
  throw error;
 }
 return previous();
}
