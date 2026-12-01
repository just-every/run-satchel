import {atomic,audit,date,Fault,human,id,insist,integer,matter,need,now,rows,stmt,text,type Actor,type Data} from './model';
import {matterScope} from './matter-scope';
import {accessGuard,guard} from './trust-guards';
import {accountWallScope} from './trust-wall-scope';
import {requireArea} from './role-areas';
import {invoiceSplit,noInvoiceSplitSql,payerShareInvoiceFunds,payerSharePaidGuard} from './invoice-splits';
import {invoiceFunds,invoiceAvailableGuard} from './trust-transfers';

function staff(actor:Actor){human(actor);need(actor,'owner','billing');requireArea(actor,'billing','write');requireArea(actor,'bank','full');}
const operatingAccounts=`FROM s_trust_accounts a CROSS JOIN (SELECT ? email) viewer
 WHERE a.kind='operating' AND ${accountWallScope('a.id','viewer.email')}`;
const visibleOperatingAccount=`SELECT 1 ${operatingAccounts} AND a.id=?`;
function operatingAccountGuard(db:D1Database,actor:Actor,account:string){
 // Keep the existing account predicate out of the guard's nested WHERE
 // expression so it compiles under D1's SQL expression-depth limit.
 return stmt(db,`WITH visible_account AS MATERIALIZED (${visibleOperatingAccount})
  INSERT INTO s_guard(id,ok) SELECT ?,0 WHERE NOT EXISTS(SELECT 1 FROM visible_account)`,actor.email,account,id());
}
// Approved settlement fees can receive matching collections before numbered issue.
const invoicePayable="(COALESCE(json_extract(b.snapshot,'$.numberingCutover'),0)=0 OR json_extract(b.snapshot,'$.feePlan.kind')='settlement' OR EXISTS(SELECT 1 FROM s_invoice_issues i WHERE i.bill_id=b.id))";
const invoicePayer=`COALESCE((SELECT payer FROM s_invoice_issue_details i WHERE i.bill_id=b.id),
 json_extract(b.snapshot,'$.prebill.payer'),m.client)`;
const liveInvoice=`b.status IN('approved','exported') AND b.corrects_bill_id IS NULL AND ${invoicePayable}`;
const payerInvoices=`FROM s_bills b JOIN s_matters m ON m.id=b.matter_id WHERE ${invoicePayer}=? AND ${liveInvoice} AND ${noInvoiceSplitSql('b.id')}`;
const oldestOrder="ORDER BY json_extract(b.snapshot,'$.date'),b.created_at,b.id";
export async function offlinePaymentOptions(db:D1Database,actor:Actor,matterId:string,selectedPayer?:string){
 staff(actor);
 const m=await matter(db,actor,matterId);
 const recorded=await rows(db,`SELECT DISTINCT ${invoicePayer} payer FROM s_bills b
  JOIN s_matters m ON m.id=b.matter_id WHERE m.id=? AND ${liveInvoice} AND ${noInvoiceSplitSql('b.id')} ORDER BY payer`,matterId);
 const payers=[...new Set<string>([m.client,...recorded.map(r=>r.payer)])];
 const payer=selectedPayer??m.client;
 insist(payers.includes(payer),'Payer not found on this matter',404);
 const candidates=await rows(db,`SELECT b.id,json_extract(b.snapshot,'$.title') title,
  json_extract(b.snapshot,'$.date') workDate,m.matter_number matterNumber,
  COALESCE((SELECT number FROM s_invoice_issues WHERE bill_id=b.id),json_extract(b.snapshot,'$.ledes.invoiceNumber')) number
  ${payerInvoices} AND ${matterScope('m.id')} ${oldestOrder}`,payer,actor.role,actor.email);
 const bills=[];
 for(const b of candidates){
  const f=await invoiceFunds(db,b.id);
  if(f.reservable_cents>0)bills.push({id:b.id,title:b.title,workDate:b.workDate,
   matterNumber:b.matterNumber,number:b.number,dueCents:f.due_cents,availableCents:f.reservable_cents});
 }
 const accounts=await rows(db,`SELECT a.id,a.name ${operatingAccounts} ORDER BY a.created_at,a.id`,actor.email);
 return {payer,payers,bills,accounts};
}
async function billAccess(db:D1Database,actor:Actor,billId:string){
 const b=await stmt(db,`SELECT b.*,${invoicePayer} payer,${invoicePayable} payable
  FROM s_bills b JOIN s_matters m ON m.id=b.matter_id WHERE b.id=?`,billId).first<Data>();
 insist(b,'Invoice not found',404);await matter(db,actor,b.matter_id);return b;
}
async function receiptAccess(db:D1Database,actor:Actor,receiptId:string){
 const r=await stmt(db,'SELECT * FROM s_offline_receipts WHERE id=?',receiptId).first<Data>();insist(r,'Payment not found',404);
 insist(await stmt(db,visibleOperatingAccount,actor.email,r.operating_account_id).first(),'Payment not found',404);
 // A payer-wide receipt must never disclose a walled allocation or its residual.
 const bills=await rows(db,'SELECT DISTINCT bill_id FROM s_offline_allocations WHERE receipt_id=?',receiptId);
 for(const b of bills)await billAccess(db,actor,b.bill_id);
 return r;
}
async function replay(db:D1Database,table:string,key:string,json:string){
 const p=await stmt(db,`SELECT * FROM ${table} WHERE request_key=?`,key).first<Data>();
 if(p)insist(p.request_json===json,'This request reference retains a different decision',409);return p;
}
const unbounced=(db:D1Database,r:string)=>guard(db,"NOT EXISTS(SELECT 1 FROM s_offline_actions WHERE receipt_id=? AND kind='bounce')",r);
const creditSql=`(SELECT r.cents-COALESCE((SELECT SUM(a.cents) FROM s_offline_allocations a WHERE a.receipt_id=r.id AND NOT EXISTS(SELECT 1 FROM s_offline_releases x WHERE x.allocation_id=a.id)),0) FROM s_offline_receipts r WHERE r.id=?)`;
async function allocations(db:D1Database,actor:Actor,payer:string,input:unknown,available:number){
 insist(Array.isArray(input)&&input.length>0&&input.length<=100,'Select between 1 and 100 invoice allocations');
 const result:Data[]=[],seen=new Set();let left=available;
 for(const a of input){insist(a&&typeof a==='object'&&!Array.isArray(a),'Give an invoice and exact amount for every allocation');const billId=text(a.billId,'Invoice',100);insist(!seen.has(billId),'Select each invoice once');seen.add(billId);
  const b=await billAccess(db,actor,billId),split=await invoiceSplit(db,billId);
  const [share]=split?await payerShareInvoiceFunds(db,billId,payer.toLowerCase()):[];
  if(split)insist(share&&await stmt(db,'SELECT 1 FROM s_invoice_issues WHERE bill_id=?',billId).first(),'Choose an issued invoice for the approved payer',409);
  else insist(b.payer===payer,'Every invoice must belong to the recorded payer',409);
  insist(['approved','exported'].includes(b.status)&&!b.corrects_bill_id&&b.payable,'Choose a live issued, legacy, or approved settlement invoice',409);
  const f=await invoiceFunds(db,billId);const cents=integer(a.cents,'Allocated USD cents',1,100000000000);
  insist(cents<=left&&cents<=f.reservable_cents&&(!share||cents<=share.dueCents),'Allocation exceeds available credit or unpaid unreserved invoice balance',409);left-=cents;
  result.push({billId,cents,bill:b,funds:f,share});
 }
 insist(new Set(result.map(a=>a.share?.contactId??null)).size===1,
  'Allocate the receipt to invoices for one payer identity',409);
 return result;
}
function allocationGuards(db:D1Database,actor:Actor,aa:Data[]){return aa.flatMap(a=>[
 accessGuard(db,actor,a.bill.matter_id),
 guard(db,`EXISTS(SELECT 1 FROM s_bills b JOIN s_matters m ON m.id=b.matter_id WHERE b.id=? AND b.revision=? AND b.status IN('approved','exported') AND ${invoicePayer}=?)`,a.billId,a.bill.revision,a.bill.payer),
 invoiceAvailableGuard(db,a.billId,a.funds.reservable_cents),
 a.share?payerSharePaidGuard(db,a.billId,a.share.recipient,a.share.paidCents)
  :guard(db,noInvoiceSplitSql('?'),a.billId),
 ]);}
function insertAllocations(db:D1Database,receiptId:string,actionId:string,aa:Data[]){return aa.map(a=>stmt(db,'INSERT INTO s_offline_allocations VALUES(?,?,?,?,?)',id(),receiptId,actionId,a.billId,a.cents));}
export async function offlineReceipt(db:D1Database,actor:Actor,receiptId:string){
 staff(actor);const r=await receiptAccess(db,actor,receiptId),aa=await rows(db,'SELECT a.*,rel.action_id release_action_id FROM s_offline_allocations a LEFT JOIN s_offline_releases rel ON rel.allocation_id=a.id WHERE a.receipt_id=? ORDER BY a.id',receiptId),actions=await rows(db,'SELECT id,kind,reason,actor,at FROM s_offline_actions WHERE receipt_id=? ORDER BY at,id',receiptId);
 const bounced=actions.some(a=>a.kind==='bounce');return {...r,request_json:undefined,allocations:aa,actions,creditCents:bounced?0:r.cents-aa.filter(a=>!a.release_action_id).reduce((n,a)=>n+a.cents,0),status:bounced?'bounced':'recorded'};
}
export async function recordOffline(db:D1Database,actor:Actor,b:Data){
 staff(actor);const key=text(b.requestKey,'Request reference',100),payer=text(b.payer,'Payer',300),method=text(b.method,'Payment method',20);
 insist(['cash','check','wire','ach'].includes(method),'Choose cash, check, wire or ACH');
 insist(b.purpose==='operating','Trust receipts must use the trust receipt workflow');
 const reference=text(b.reference,'Check, wire or receipt reference',300),received=date(b.receivedDate),deposit=date(b.depositDate);insist(deposit>=received,'Deposit date cannot precede receipt date');
 const account=text(b.operatingAccountId,'Operating deposit account',100),cents=integer(b.cents,'Received USD cents',1,100000000000);
 const request=JSON.stringify({payer,method,reference,received,deposit,account,cents,purpose:b.purpose,allocation:b.allocations??null,oldestFirst:b.oldestFirst===true});
 const prior=await replay(db,'s_offline_receipts',key,request);if(prior)return offlineReceipt(db,actor,prior.id);
 let input=b.allocations;
 if(b.oldestFirst===true){
  insist(!b.allocations,'Choose oldest first or explicit amounts');
  const candidates=await rows(db,`SELECT b.id,b.matter_id,s.bill_id split,json_extract(p.value,'$.contactId') contact_id
   FROM s_bills b JOIN s_matters m ON m.id=b.matter_id
   LEFT JOIN s_invoice_splits s ON s.bill_id=b.id LEFT JOIN json_each(s.shares) p ON json_extract(p.value,'$.recipient')=?
   WHERE ${liveInvoice} AND
   ((s.bill_id IS NULL AND ${invoicePayer}=?) OR (p.value IS NOT NULL AND EXISTS(SELECT 1 FROM s_invoice_issues i WHERE i.bill_id=b.id)))
   ${oldestOrder}`,payer.toLowerCase(),payer);
  // Refuse a hidden payer invoice rather than leak its age or silently skip it.
  for(const c of candidates)await matter(db,actor,c.matter_id);
  insist(new Set(candidates.map(c=>c.contact_id)).size<=1,
   'Select explicit allocations for this payer; the name matches more than one payer identity',409);
  input=[];let left=cents;
  for(const c of candidates){
   if(left<=0)break;
   const {reservable_cents:reservable}=await invoiceFunds(db,c.id);
   const [share]=c.split?await payerShareInvoiceFunds(db,c.id,payer.toLowerCase()):[];
   const available=share?Math.min(reservable,share.dueCents):reservable;
   if(available>0){const amount=Math.min(left,available);(input as Data[]).push({billId:c.id,cents:amount});left-=amount;}
  }
 }
 const aa=await allocations(db,actor,payer,input,cents);
 const receiptId=id(),actionId=id(),at=now();
 try{await atomic(db,actor,[operatingAccountGuard(db,actor,account),...allocationGuards(db,actor,aa),
 stmt(db,'INSERT INTO s_offline_receipts VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',receiptId,key,request,payer,method,reference,received,deposit,account,cents,actor.email,at),
 stmt(db,"INSERT INTO s_offline_actions VALUES(?,?,?,?,'allocate',?,?,?)",actionId,'receipt:'+receiptId,request,receiptId,'Initial allocation',actor.email,at),...insertAllocations(db,receiptId,actionId,aa),audit(db,actor,'offline.received',receiptId,request)]);}catch(e){if(!(e instanceof Fault)||e.status!==409)throw e;const p=await replay(db,'s_offline_receipts',key,request);if(!p)throw e;return offlineReceipt(db,actor,p.id);}
 return offlineReceipt(db,actor,receiptId);
}
export async function offlineAction(db:D1Database,actor:Actor,receiptId:string,b:Data){
 staff(actor);const r=await receiptAccess(db,actor,receiptId),key=text(b.requestKey,'Request reference',100),reason=text(b.reason,'Reason',2000),kind=text(b.kind,'Payment action',20);
 insist(['allocate','credit','bounce'].includes(kind),'Choose allocation, move to credit or bounce');
 const request=JSON.stringify({receiptId,kind,reason,allocations:b.allocations??null,billId:b.billId??null});
 const prior=await replay(db,'s_offline_actions',key,request);if(prior)return offlineReceipt(db,actor,receiptId);
 insist(!await stmt(db,"SELECT 1 FROM s_offline_actions WHERE receipt_id=? AND kind='bounce'",receiptId).first(),'This receipt has been returned',409);
 const sourceMatters=await rows(db,'SELECT DISTINCT b.matter_id FROM s_offline_allocations a JOIN s_bills b ON b.id=a.bill_id WHERE a.receipt_id=?',receiptId);
 const actionId=id(),at=now(),extra:D1PreparedStatement[]=sourceMatters.map(m=>accessGuard(db,actor,m.matter_id));
 if(kind==='allocate'){
  const available=Number((await stmt(db,'SELECT '+creditSql+' cents',receiptId).first<Data>())!.cents),aa=await allocations(db,actor,r.payer,b.allocations,available);
  // Released allocations still identify the original payer of the retained credit.
  const identities=await rows(db,`SELECT DISTINCT json_extract(p.value,'$.contactId') contact_id
   FROM s_offline_allocations a JOIN s_offline_receipts r ON r.id=a.receipt_id
   LEFT JOIN s_invoice_splits s ON s.bill_id=a.bill_id
   LEFT JOIN json_each(s.shares) p ON json_extract(p.value,'$.recipient')=lower(r.payer)
   WHERE a.receipt_id=?`,receiptId);
  insist(identities.length===1&&identities[0].contact_id===(aa[0].share?.contactId??null),
   'Apply the credit only to invoices for the original payer identity',409);
  extra.push(guard(db,creditSql+'>=?',receiptId,aa.reduce((n,a)=>n+a.cents,0)),...allocationGuards(db,actor,aa),...insertAllocations(db,receiptId,actionId,aa));
 }else{
  const aa=await rows(db,'SELECT a.*,b.matter_id,(SELECT action_id FROM s_offline_releases x WHERE x.allocation_id=a.id) released FROM s_offline_allocations a JOIN s_bills b ON b.id=a.bill_id WHERE a.receipt_id=?',receiptId);
  const selected=kind==='credit'?aa.filter(a=>!a.released&&a.bill_id===text(b.billId,'Invoice',100)):aa.filter(a=>!a.released);
  insist(kind==='bounce'||selected.length,'No live payment allocation for this invoice',409);
  if(kind==='bounce')insist(['check','ach'].includes(r.method),'Only check and ACH returns use the bounce action');
  for(const a of selected)extra.push(accessGuard(db,actor,a.matter_id),stmt(db,'INSERT INTO s_offline_releases VALUES(?,?)',a.id,actionId));
  // Refuse concurrent credit applications while releasing the observed allocations.
  extra.push(guard(db,'(SELECT COUNT(*) FROM s_offline_allocations WHERE receipt_id=?)=?',receiptId,aa.length));
 }
 try{await atomic(db,actor,[operatingAccountGuard(db,actor,r.operating_account_id),unbounced(db,receiptId),stmt(db,'INSERT INTO s_offline_actions VALUES(?,?,?,?,?,?,?,?)',actionId,key,request,receiptId,kind,reason,actor.email,at),...extra,audit(db,actor,'offline.'+kind,receiptId,request)]);}catch(e){if(!(e instanceof Fault)||e.status!==409)throw e;const p=await replay(db,'s_offline_actions',key,request);if(!p)throw e;}
 return offlineReceipt(db,actor,receiptId);
}
export async function writeOffInvoice(db:D1Database,actor:Actor,billId:string,b:Data){
 staff(actor);need(actor,'owner');insist(b.approve===true,'Explicit principal finance approval is required',403);
 const bill=await billAccess(db,actor,billId),key=text(b.requestKey,'Request reference',100),reason=text(b.reason,'Write-off reason',2000),cents=integer(b.cents,'Write-off USD cents',1,100000000000),request=JSON.stringify({billId,cents,reason,revision:b.revision});
 const prior=await replay(db,'s_invoice_writeoffs',key,request);if(prior)return prior;
 insist(bill.revision===b.revision&&['approved','exported'].includes(bill.status)&&!bill.corrects_bill_id,'Review the current live invoice',409);
 insist(!await invoiceSplit(db,billId),'Split invoices require payer-specific operating receipts',409);
 const f=await invoiceFunds(db,billId);insist(cents<=f.reservable_cents,'Write-off exceeds the unpaid unreserved amount',409);
 const aa=[{billId,bill,funds:f}];const writeoffId=id();
 try{await atomic(db,actor,[...allocationGuards(db,actor,aa),stmt(db,'INSERT INTO s_invoice_writeoffs VALUES(?,?,?,?,?,?,?,?)',writeoffId,key,request,billId,cents,reason,actor.email,now()),audit(db,actor,'invoice.writeoff',billId,request,{matterId:bill.matter_id})]);}catch(e){if(!(e instanceof Fault)||e.status!==409)throw e;const p=await replay(db,'s_invoice_writeoffs',key,request);if(!p)throw e;return p;}
 return stmt(db,'SELECT * FROM s_invoice_writeoffs WHERE id=?',writeoffId).first<Data>();
}
