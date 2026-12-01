// TIME-004: all amounts are integer USD cents; terms are human-reviewed originals.
import {atomic,audit,date,Fault,human,id,insist,integer,matter,need,now,rows,stmt,text,type Actor,type Data} from './model';
import {accessGuard,guard} from './trust-guards';
import {payerContact,invoiceReaders,invoiceStaff} from './invoice-delivery-access';
import {contactRevisionGuard} from './contact-data';
import {invoiceSplit,payerShareInvoiceFunds,type PayerShare} from './invoice-splits';
import {offlineCountSql} from './offline-balances';
import {allows} from './role-areas';
import {portalAccess} from './portal';
import {invoiceAvailableGuard,invoiceFunds} from './trust-transfers';
import {accountWallScope} from './trust-wall-scope';
import {matterScope} from './matter-scope';
import {checkCodes,utbmsTask,utbmsActivity} from './utbms-codes';
export const feePlan=(r:Data)=>({id:r.id,matterId:r.matter_id,...JSON.parse(r.terms),reviewedBy:r.created_by,reviewedAt:r.created_at});
export async function loadFeePlan(db:D1Database,actor:Actor,matterId:string,planId:string){
 await matter(db,actor,matterId);const r=await stmt(db,'SELECT * FROM s_fee_plans WHERE id=? AND matter_id=?',planId,matterId).first<Data>();insist(r,'Fee plan not found',404);return feePlan(r);
}
export async function feePlans(db:D1Database,actor:Actor,matterId:string){
 await matter(db,actor,matterId);return {errors:await rows(db,'SELECT at,reason FROM s_fee_schedule_errors WHERE matter_id=? ORDER BY at DESC,id DESC LIMIT 20',matterId),plans:(await rows(db,'SELECT * FROM s_fee_plans WHERE matter_id=? ORDER BY created_at,id',matterId)).map(feePlan),occurrences:await rows(db,'SELECT o.*,b.status FROM s_fee_occurrences o JOIN s_fee_plans p ON p.id=o.plan_id JOIN s_bills b ON b.id=o.bill_id WHERE p.matter_id=? ORDER BY o.period',matterId)};
}
async function feePlanWrites(db:D1Database,actor:Actor,matterId:string,b:Data,planId:string){
 human(actor);need(actor,'owner','lawyer');await matter(db,actor,matterId);
 insist(['flat','retainer','milestone','capped','blended'].includes(b.kind),'Choose a flat, retainer, milestone, capped or blended fee');
 insist(['once','monthly'].includes(b.recurrence),'Choose once or monthly recurrence');
 insist(['on_approval','period_end','milestone'].includes(b.earning),'Unknown earning eligibility: choose reviewed earning terms',422);
 insist(['permitted','prohibited'].includes(b.trustDraw),'Unknown retainer draw-down eligibility: review the trust terms',422);
 insist(b.reviewed===true,'Counsel must confirm the exact fee terms',422);
 const start=date(b.startDate),end=b.endDate?date(b.endDate):start;
 insist(end>=start,'Fee end date precedes its start');
 insist(b.recurrence!=='monthly'||end.slice(0,7)>=start.slice(0,7),'Give the final recurring month');
 insist(!['capped','blended'].includes(b.kind)||b.recurrence==='once','Caps and blended rates apply across this plan, without monthly reset');
 const task=utbmsTask(b.utbmsTask),activity=utbmsActivity(b.utbmsActivity);await checkCodes(db,{task,activity,expense:null});
 const terms={kind:b.kind,title:text(b.title,'Fee plan title',150),startDate:start,endDate:end,recurrence:b.recurrence,earning:b.earning,trustDraw:b.trustDraw,amountCents:integer(b.amountCents,'Fee, cap or hourly blended rate in USD cents',1,100000000000),includedWork:text(b.includedWork,'Included work',2000),exceptions:text(b.exceptions,'Approved exceptions (or none)',2000),reference:text(b.reference,'Reviewed agreement reference',1000),utbmsTask:task,utbmsActivity:activity};
 if(terms.recurrence==='monthly'){insist(start.endsWith('-01'),'Monthly plans start on the first calendar day');periods(terms,end);}
 const existing=(await rows(db,'SELECT * FROM s_fee_plans WHERE matter_id=?',matterId)).map(feePlan);
 if(['capped','blended'].includes(terms.kind)){insist(!existing.some(p=>['capped','blended'].includes(p.kind)&&p.startDate<=end&&p.endDate>=start),'A capped or blended plan already covers these dates',409);}
 const planCount=existing.length;
 return [accessGuard(db,actor,matterId),guard(db,'(SELECT COUNT(*) FROM s_fee_plans WHERE matter_id=?)=?',matterId,planCount),stmt(db,'INSERT INTO s_fee_plans VALUES(?,?,?,?,?)',planId,matterId,JSON.stringify(terms),actor.email,now()),audit(db,actor,'fee.terms_reviewed',planId,JSON.stringify(terms),{matterId})];
}
export async function saveFeePlan(db:D1Database,actor:Actor,matterId:string,b:Data){
 const planId=id();await atomic(db,actor,await feePlanWrites(db,actor,matterId,b,planId));return loadFeePlan(db,actor,matterId,planId);
}
export async function migrationFeePlan(db:D1Database,actor:Actor,matterId:string,b:Data,planId:string){
 return feePlanWrites(db,actor,matterId,b,planId);
}
export function periods(p:Data,asOf:string){
 if(p.recurrence==='once')return p.startDate<=asOf?[p.startDate]:[];
 const out:string[]=[];let month=p.startDate.slice(0,7);
 while(month<=asOf.slice(0,7)&&month<=p.endDate.slice(0,7)){
  const first=month+'-01';if(first<=asOf)out.push(first);
  const d=new Date(first+'T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+1);month=d.toISOString().slice(0,7);
 }
 return out;
}
export function periodEnd(period:string){const d=new Date(period+'T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+1);d.setUTCDate(0);return d.toISOString().slice(0,10);}
export async function earningReview(db:D1Database,actor:Actor,bill:Data,body:Data){
 const p=bill.snapshot.feePlan;if(!p)return [];
 insist(['on_approval','period_end','milestone'].includes(p.earning),'Unknown earning eligibility: review the recorded fee terms',422);
 insist(['permitted','prohibited'].includes(p.trustDraw),'Unknown retainer draw-down eligibility: review the recorded fee terms',422);
 insist(body.earnedConfirmed===true,'Unknown earning eligibility: review the fee plan and confirm its earning event',422);
 const evidence=text(body.earningEvidence,'Earning event evidence',2000);
 const timezone=(await stmt(db,'SELECT timezone FROM s_firm WHERE id=1').first<Data>())?.timezone??'UTC';
 const day=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 insist(day>=bill.snapshot.feePeriod,'The fee period has not started; this fee is unearned',409);
 if(p.earning==='period_end')insist(day>(p.recurrence==='monthly'?periodEnd(bill.snapshot.feePeriod):p.endDate),'Fee period has not ended; its fees are unearned',409);
 if(p.earning==='milestone')insist(body.milestoneCompleted===true,'Confirm milestone completion with source evidence before earning this fee',422);
 return [stmt(db,'INSERT INTO s_fee_earning_reviews VALUES(?,?,?,?,?,?)',bill.id,bill.snapshot.totalCents,p.trustDraw==='permitted'?1:0,evidence,actor.email,now()),audit(db,actor,'fee.earning_reviewed',bill.id,evidence,{matterId:bill.matterId})];
}
export async function feeAdjustedLines(db:D1Database,actor:Actor,matterId:string,entries:Data[],lines:Data[],body:Data){
 const allPlans=(await rows(db,'SELECT * FROM s_fee_plans WHERE matter_id=?',matterId)).map(feePlan),planGuard=guard(db,'(SELECT COUNT(*) FROM s_fee_plans WHERE matter_id=?)=?',matterId,allPlans.length);
 const count=await stmt(db,'SELECT COUNT(*) n FROM s_bills WHERE matter_id=?',matterId).first<Data>();
 const plans=allPlans.filter(p=>['capped','blended'].includes(p.kind)&&entries.some(e=>e.kind==='time'&&e.date>=p.startDate&&e.date<=p.endDate));
 insist(!plans.length||body.feePlanId,'Review the applicable capped or blended fee plan before billing',422);
 if(!body.feePlanId)return {lines,guards:[planGuard]};
 const p=await loadFeePlan(db,actor,matterId,text(body.feePlanId,'Fee plan'));
 insist(plans.every(x=>x.id===p.id),'Selected work belongs to a different capped or blended plan',422);
 insist(['capped','blended'].includes(p.kind),'Flat, retainer and milestone fees use their due schedule');
 insist(entries.every(e=>e.date>=p.startDate&&e.date<=p.endDate),'Selected work is outside the reviewed fee plan dates',422);
 const exception=body.exceptionReason?text(body.exceptionReason,'Approved exception evidence',2000):null;
 if(exception)insist(p.exceptions.toLowerCase()!=='none','This plan permits no exceptions',422);
 let remaining=p.amountCents;
 if(p.kind==='capped'){
  const used=await stmt(db,"SELECT COALESCE(SUM((SELECT COALESCE(SUM(CAST(json_extract(value,'$.amountCents') AS INTEGER)),0) FROM json_each(json_extract(snapshot,'$.lines')) WHERE json_extract(value,'$.kind')='time')),0) cents FROM s_bills WHERE matter_id=? AND json_extract(snapshot,'$.feePlan.id')=? AND status<>'void'",matterId,p.id).first<Data>();remaining=Math.max(0,p.amountCents-used!.cents);
 }
 const adjusted=lines.map(l=>{if(exception||l.kind!=='time')return l;const amount=p.kind==='blended'?Number((BigInt(l.minutes)*BigInt(p.amountCents)+30n)/60n):Math.min(l.amountCents,remaining);if(p.kind==='capped')remaining-=amount;return {...l,amountCents:amount,rateCents:p.kind==='blended'?p.amountCents:l.rateCents,rounding:p.kind==='blended'?'worked minutes × reviewed blended hourly USD cents / 60; half-up to cents':'reviewed cap across all live drafts and invoices; chronological lines consume remaining cap'};});
 return {lines:adjusted,feePlan:p,feePeriod:p.startDate,exception,guards:[planGuard,guard(db,'(SELECT COUNT(*) FROM s_bills WHERE matter_id=?)=?',matterId,count!.n)]};
}

export async function feeCorrectionGuards(db:D1Database,bill:Data,body:Data,delta:number){
 const p=bill.snapshot.feePlan;if(!p||delta<=0)return [];
 if(p.kind!=='capped'){
  const root=await stmt(db,'SELECT snapshot FROM s_bills WHERE id=? AND matter_id=?',bill.snapshot.originalBillId??bill.id,bill.matterId).first<Data>();
  const original=root?JSON.parse(root.snapshot).lines.find((l:Data)=>l.sourceId===body.sourceId):null;
  insist(original&&body.correctedAmountCents<=original.amountCents,'Correction exceeds the reviewed fee amount; record new reviewed terms for an additional fee',422);return [];
 }
 const count=await stmt(db,'SELECT COUNT(*) n FROM s_bills WHERE matter_id=?',bill.matterId).first<Data>();
 const totals=await rows(db,"SELECT * FROM s_bills WHERE matter_id=? AND status<>'void'",bill.matterId);
 const used=totals.filter(b=>JSON.parse(b.snapshot).feePlan?.id===p.id).reduce((n,b)=>n+JSON.parse(b.snapshot).lines.filter((l:Data)=>l.kind==='time').reduce((v:number,l:Data)=>v+l.amountCents,0),0);
 insist(used+delta<=p.amountCents,'Correction would exceed the reviewed cap',422);
 return [guard(db,'(SELECT COUNT(*) FROM s_bills WHERE matter_id=?)=?',bill.matterId,count!.n)];
}

export async function invoiceSplitState(db:D1Database,actor:Actor,billId:string){
 invoiceStaff(actor);
 const bill=await stmt(db,'SELECT b.matter_id,i.bill_id issued FROM s_bills b LEFT JOIN s_invoice_issues i ON i.bill_id=b.id WHERE b.id=?',billId).first<Data>();
 insist(bill,'Bill not found',404);await matter(db,actor,bill.matter_id);
 const split=await invoiceSplit(db,billId);
 const accounts=split&&bill.issued&&['owner','billing'].includes(actor.role)&&allows(actor,'billing','write')&&allows(actor,'bank','full')
  ?await rows(db,`SELECT a.id,a.name FROM s_trust_accounts a CROSS JOIN (SELECT ? email) viewer
   WHERE a.kind='operating' AND ${accountWallScope('a.id','viewer.email')} ORDER BY a.name,a.id`,actor.email):[];
 const receipts=accounts.length?await rows(db,`SELECT r.id,r.payer,r.reference,r.cents FROM s_offline_receipts r
  CROSS JOIN (SELECT ? email) viewer WHERE ${accountWallScope('r.operating_account_id','viewer.email')}
  AND EXISTS(SELECT 1 FROM s_offline_allocations a WHERE a.bill_id=? AND a.receipt_id=r.id)
  AND NOT EXISTS(SELECT 1 FROM s_offline_allocations a JOIN s_bills b ON b.id=a.bill_id
   WHERE a.receipt_id=r.id AND NOT ${matterScope('b.matter_id')})
  ORDER BY r.at DESC,r.id`,actor.email,billId,actor.role,actor.email):[];
 return {split,shares:split?await payerShareInvoiceFunds(db,billId):[],accounts,receipts};
}

export async function approveInvoiceSplit(db:D1Database,actor:Actor,billId:string,b:Data){
 invoiceStaff(actor,true);insist(b.approve===true,'Explicit approval of the payer shares is required',403);
 const bill=await stmt(db,'SELECT b.*,t.snapshot tax_snapshot FROM s_bills b LEFT JOIN s_bill_tax_approvals t ON t.bill_id=b.id WHERE b.id=?',billId).first<Data>();
 insist(bill,'Bill not found',404);await matter(db,actor,bill.matter_id);
 const revision=text(b.revision,'Reviewed invoice revision',100),reference=text(b.reference,'Reviewed agreement reference',1000);
 const mode=b.mode;insist(mode==='fixed'||mode==='percentage','Choose fixed amounts or percentages');
 const snapshot=JSON.parse(bill.tax_snapshot??bill.snapshot),total=snapshot.totalCents;
 insist(snapshot.currency==='USD'&&Number.isSafeInteger(total)&&total>0,'Choose a positive USD invoice',409);
 const clientEmail=text(b.clientEmail,'Client portal email',254).toLowerCase(),insurerEmail=text(b.insurerEmail,'Insurer portal email',254).toLowerCase();
 insist(clientEmail!==insurerEmail,'Choose two different payer identities');
 const limit=mode==='fixed'?total:10000;
 const client=integer(b.clientShare,'Client share',1,limit),insurer=integer(b.insurerShare,'Insurer share',1,limit);
 insist(client+insurer===limit,mode==='fixed'?'Fixed shares must add up to the reviewed total in USD cents':'Percentage shares must add up to 10,000 basis points');
 // Round the client's percentage half up and assign the remaining cents to the insurer.
 const clientCents=mode==='fixed'?client:Number((BigInt(total)*BigInt(client)+5000n)/10000n);
 insist(clientCents>0&&total-clientCents>0,'Each payer must owe at least one cent');
 const choices=[
  {kind:'client',recipient:clientEmail,cents:clientCents,...(mode==='percentage'?{basisPoints:client}:{})},
  {kind:'insurer',recipient:insurerEmail,cents:total-clientCents,...(mode==='percentage'?{basisPoints:insurer}:{})},
 ] as const;
 const replay=async()=>{
  const prior=await invoiceSplit(db,billId);
  if(!prior)return null;
  insist(prior.revision===revision&&prior.mode===mode&&prior.reference===reference&&choices.every((p,i)=>{
   const saved=prior.shares[i];
   return saved.kind===p.kind&&saved.recipient===p.recipient&&saved.cents===p.cents&&saved.basisPoints===p.basisPoints;
  }),'This invoice already retains a different payer approval',409);
  return prior;
 };
 const prior=await replay();if(prior)return prior;
 insist(bill.revision===revision&&bill.status==='approved'&&bill.artifact_digest&&bill.tax_snapshot&&!bill.corrects_bill_id&&!snapshot.imported,
  'Review the exact approved original bill before issuing or exporting it',409);
 const available=await invoiceFunds(db,billId);
 const noHistory=`NOT EXISTS(SELECT 1 FROM s_invoice_issues WHERE bill_id=?) AND NOT EXISTS(SELECT 1 FROM s_bills WHERE corrects_bill_id=? AND status<>'void') AND ${offlineCountSql('?')}=0`;
 insist(available.reservable_cents===total&&available.paid_cents===0&&available.written_off_cents===0&&(await stmt(db,`SELECT 1 WHERE ${noHistory}`,billId,billId,billId).first()),
  'Approve the payer shares before issue or any invoice payment or correction',409);
 const clientContact=await payerContact(db,actor,{...choices[0],matter_id:bill.matter_id});
 const insurerContact=await payerContact(db,actor,{...choices[1],matter_id:bill.matter_id});
 insist(clientContact.contact.id!==insurerContact.contact.id,'Choose separate client and insurer contacts',409);
 const shares:PayerShare[]=[{...choices[0],name:clientContact.contact.name,contactId:clientContact.contact.id},{...choices[1],name:insurerContact.contact.name,contactId:insurerContact.contact.id}],at=now();
 try{
  await atomic(db,actor,[accessGuard(db,actor,bill.matter_id),
   guard(db,"EXISTS(SELECT 1 FROM s_bills WHERE id=? AND revision=? AND status='approved' AND artifact_digest=?)",billId,revision,bill.artifact_digest),
   guard(db,noHistory,billId,billId,billId),invoiceAvailableGuard(db,billId,total),
   ...contactRevisionGuard(db,clientContact.revision),...contactRevisionGuard(db,insurerContact.revision),
   ...shares.map(p=>guard(db,portalAccess('?',invoiceReaders),p.recipient,bill.matter_id)),
   stmt(db,'INSERT INTO s_invoice_splits VALUES(?,?,?,?,?,?,?,?)',billId,revision,bill.artifact_digest,mode,JSON.stringify(shares),reference,actor.email,at),
   audit(db,actor,'invoice.payer_split_approved',billId,JSON.stringify({revision,mode,reference,shares}),{matterId:bill.matter_id}),
  ]);
 }catch(error){if(!(error instanceof Fault)||error.status!==409)throw error;const recorded=await replay();if(recorded)return recorded;throw error;}
 return invoiceSplit(db,billId);
}
