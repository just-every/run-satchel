import {overduePostedSql} from './overdue-balances';
import {offlinePaidSql,offlineCountSql,writeoffSql} from './offline-balances';
import {requireArea} from './role-areas';
import {matterScope,wallAllows} from './matter-scope';
import {reversalState} from './trust-reversals';
import {atomic,audit,human,id,insist,integer,matter,need,now,rows,stmt,text,type Actor,type Data} from './model';
import {accessGuard,availabilitySql,guard} from './trust-guards';
import {officerGuard,sourceDocument,sourceGuard,trustOfficer,trustReconciler} from './trust';
import {currentDate,ledgerFor} from './trust-transactions';
import {noUnsplitInvoiceFundsSql,stripeApplicationCountSql,stripePaidSql,stripeReservedSql} from './processor-balances';
import {settlementFeeGuards} from './settlement-billing';
import {settlementFeeTransferGuards} from './settlements';
const branch=`WITH RECURSIVE branch AS (SELECT * FROM s_bills WHERE id=? UNION ALL SELECT b.* FROM s_bills b JOIN branch p ON b.corrects_bill_id=p.id WHERE b.status<>'void')`;
const earnedSql=`(${branch} SELECT COALESCE(SUM(CASE WHEN json_extract(snapshot,'$.feePlan') IS NOT NULL THEN COALESCE((SELECT earned_cents FROM s_fee_earning_reviews WHERE bill_id=branch.id),0) ELSE CAST(json_extract(snapshot,'$.totalCents') AS INTEGER) END),0) FROM branch WHERE status IN('approved','exported'))`;
// Tax is payable, separately from the immutable pre-tax draft and earned work.
const taxSql=`(${branch} SELECT COALESCE(SUM(CAST(json_extract(t.snapshot,'$.taxCents') AS INTEGER)),0) FROM branch JOIN s_bill_tax_approvals t ON t.bill_id=branch.id WHERE branch.status IN('approved','exported'))`;
const reservedSql=`(SELECT COALESCE((SELECT SUM(t.cents) FROM s_trust_transfers t WHERE t.bill_id=invoice.id AND t.id<>invoice.excluded AND NOT EXISTS(SELECT 1 FROM s_trust_transfer_actions a WHERE a.transfer_id=t.id AND a.kind IN('declined','cleared','not_executed'))),0)+${stripeReservedSql('invoice.id')} FROM (SELECT ? id,? excluded) invoice)`;
const paidSql=`(SELECT COALESCE((SELECT paid_cents FROM s_move_invoice_balances WHERE bill_id=invoice.id),0)+COALESCE((SELECT SUM(p.cents-COALESCE((SELECT SUM(r.cents) FROM s_operating_payment_reversals r WHERE r.payment_id=p.id),0)) FROM s_operating_payments p WHERE p.bill_id=invoice.id),0)+${stripePaidSql('invoice.id')}+${offlinePaidSql('invoice.id')} FROM (SELECT ? id) invoice)`;
// Every completed reversal restores the exact retained allocation. Legacy payments
// contain earned work only; tax-bearing requests always retain explicit components.
const componentPaid=(kind:string)=>`COALESCE((SELECT SUM(CASE WHEN EXISTS(SELECT 1 FROM s_operating_payment_reversals r WHERE r.payment_id=p.id) THEN 0 ELSE ${kind==='tax'?'COALESCE(a.tax_cents,0)':'COALESCE(a.earned_cents,p.cents)'} END) FROM s_operating_payments p LEFT JOIN s_tax_trust_allocations a ON a.transfer_id=p.transfer_id WHERE p.bill_id=?),0)`;
const componentReserved=(kind:string)=>`COALESCE((SELECT SUM(${kind==='tax'?'COALESCE(a.tax_cents,0)':'COALESCE(a.earned_cents,t.cents)'}) FROM s_trust_transfers t LEFT JOIN s_tax_trust_allocations a ON a.transfer_id=t.id WHERE t.bill_id=? AND t.id<>? AND NOT EXISTS(SELECT 1 FROM s_trust_transfer_actions x WHERE x.transfer_id=t.id AND x.kind IN('declined','cleared','not_executed'))),0)`;
const allocationColumns=`(SELECT earned_cents FROM s_tax_trust_allocations WHERE transfer_id=t.id) allocation_earned,(SELECT tax_cents FROM s_tax_trust_allocations WHERE transfer_id=t.id) allocation_tax,(SELECT reference FROM s_tax_trust_allocations WHERE transfer_id=t.id) allocation_reference`;
const writeoffTotalSql = `(SELECT ${writeoffSql('invoice.id')} FROM (SELECT ? id) invoice)`;
const postedTotalSql = `(SELECT ${overduePostedSql('invoice.id')} FROM (SELECT ? id) invoice)`;
const principalSql = `${earnedSql}+${taxSql}-${paidSql}-${writeoffTotalSql}`;
export async function invoiceFunds(db:D1Database,billId:string):Promise<Data>{
 const funds=(await stmt(db,`SELECT ${earnedSql} earned_cents,${taxSql} tax_cents,${paidSql} paid_cents,
  ${writeoffTotalSql} written_off_cents,${postedTotalSql} overdue_charge_cents,${reservedSql} reserved_cents,
  (SELECT (SELECT COUNT(*) FROM s_operating_payments WHERE bill_id=invoice.id)+${stripeApplicationCountSql('invoice.id')}+${offlineCountSql('invoice.id')} FROM (SELECT ? id) invoice) application_count,
  (SELECT status FROM s_bills WHERE id=?) bill_status`,billId,billId,billId,billId,billId,billId,'',billId,billId).first<Data>())!;
 const principal=funds.earned_cents+funds.tax_cents-funds.paid_cents-funds.written_off_cents;
 const balance=principal+funds.overdue_charge_cents;
 return {...funds,principal_cents:principal,due_cents:Math.max(0,balance),credit_cents:Math.max(0,-balance),
  reservable_cents:balance-funds.reserved_cents,status:funds.bill_status==='void'?'void':balance<=0?'paid':funds.paid_cents>0?'partially_paid':'unpaid'};
}

export function invoicePrincipalGuard(db:D1Database,billId:string,expected:number){
 return guard(db,`${principalSql}=?`,billId,billId,billId,billId,expected);
}
export async function transferPolicy(db:D1Database,actor:Actor,b?:Data){human(actor);need(actor,'owner');if(b){insist(typeof b.dualAuthorization==='boolean','Choose dual authorization');await atomic(db,actor,[guard(db,'EXISTS(SELECT 1 FROM s_trust_transfer_policy WHERE id=1 AND revision=?)',b.revision),stmt(db,'UPDATE s_trust_transfer_policy SET dual_authorization=?,revision=? WHERE id=1',b.dualAuthorization?1:0,id()),audit(db,actor,'trust.transfer_policy_changed','1',JSON.stringify({dualAuthorization:b.dualAuthorization}))]);}return stmt(db,'SELECT * FROM s_trust_transfer_policy WHERE id=1').first<Data>();}
export async function transferState(db:D1Database,actor:Actor){await trustReconciler(db,actor);const transfers=await rows(db,`SELECT t.*,${allocationColumns},b.matter_id,json_extract(b.snapshot,'$.title') bill_title,m.matter_number,m.client FROM s_trust_transfers t JOIN s_bills b ON b.id=t.bill_id JOIN s_matters m ON m.id=b.matter_id WHERE ${matterScope('m.id', actor.channel === 'agent' ? "'agent'" : "'person'")} ORDER BY t.created_at,t.id`,actor.role,actor.email);for(const t of transfers){t.actions=await rows(db,'SELECT * FROM s_trust_transfer_actions WHERE transfer_id=? ORDER BY at,id',t.id);t.approvals=t.actions.filter((a:Data)=>a.kind==='approved').length;t.status=t.actions.some((a:Data)=>a.kind==='cleared')?'cleared':t.actions.some((a:Data)=>a.kind==='not_executed')?'not_executed':t.actions.some((a:Data)=>a.kind==='declined')?'declined':t.actions.some((a:Data)=>a.kind==='submitted')?'awaiting_bank_reconciliation':t.approvals>=t.required_approvals?'authorized':'needs_review';t.invoice=await invoiceFunds(db,t.bill_id);t.reversal=t.status==='cleared'?await reversalState(db,actor,t.id):null;}return transfers;}
function liveGuard(db:D1Database,transferId:string){return guard(db,"NOT EXISTS(SELECT 1 FROM s_trust_transfer_actions WHERE transfer_id=? AND kind IN('declined','cleared','not_executed'))",transferId);}
async function settlementTransferGuards(db:D1Database,actor:Actor,billId:string,ledgerId:string,transferId=''){
 const raw=await stmt(db,'SELECT * FROM s_bills WHERE id=?',billId).first<Data>();insist(raw,'Bill not found',404);
 const bill={...raw,matterId:raw.matter_id,correctsBillId:raw.corrects_bill_id,snapshot:JSON.parse(raw.snapshot)};
 if(bill.snapshot.feePlan?.kind!=='settlement')return [];
 return [...await settlementFeeGuards(db,actor,bill),...await settlementFeeTransferGuards(db,actor,bill,ledgerId,transferId)];
}
function billGuards(db:D1Database,t:Data,creating=false){return [guard(db,noUnsplitInvoiceFundsSql(),t.bill_id),guard(db,"EXISTS(SELECT 1 FROM s_bill_tax_approvals WHERE bill_id=? AND json_extract(snapshot,'$.taxReview.snapshot.rule.trust.eligibility')='permitted')",t.bill_id),...(creating?[]:[guard(db,'EXISTS(SELECT 1 FROM s_tax_trust_allocations WHERE transfer_id=?)',t.id)]),guard(db,"EXISTS(SELECT 1 FROM s_bills WHERE id=? AND revision=? AND status IN('approved','exported'))",t.bill_id,t.bill_revision),guard(db,`${earnedSql}=?`,t.bill_id,t.earned_cents),guard(db,`NOT EXISTS(${branch} SELECT 1 FROM branch WHERE status='draft')`,t.bill_id),guard(db,`${earnedSql}+${taxSql}-${paidSql}-${reservedSql}>=?`,t.bill_id,t.bill_id,t.bill_id,t.bill_id,t.id,t.cents),...(t.allocation_earned===undefined||t.allocation_earned===null?[]:[guard(db,`${earnedSql}-${componentPaid('earned')}-${componentReserved('earned')}>=?`,t.bill_id,t.bill_id,t.bill_id,t.id,t.allocation_earned),guard(db,`${taxSql}-${componentPaid('tax')}-${componentReserved('tax')}>=?`,t.bill_id,t.bill_id,t.bill_id,t.id,t.allocation_tax)])];}
export async function requestTransfer(db:D1Database,actor:Actor,b:Data){
 human(actor);need(actor,'owner','lawyer','trust_officer','billing');if(actor.role==='billing'){requireArea(actor,'billing','write');requireArea(actor,'bank','balances');}const bill=await stmt(db,'SELECT * FROM s_bills WHERE id=?',text(b.billId,'Reviewed bill')).first<Data>();insist(bill,'Bill not found',404);await matter(db,actor,bill.matter_id);insist(['approved','exported'].includes(bill.status)&&!bill.corrects_bill_id,'Choose an approved earned invoice, not a correction',409);
 const ledger=await ledgerFor(db,actor,b.ledgerId);insist(ledger.matter_id===bill.matter_id,'Trust funds and invoice must belong to the same matter',409);const operating=text(b.operatingAccountId,'Operating account');insist(await stmt(db,"SELECT 1 FROM s_trust_accounts WHERE id=? AND kind='operating'",operating).first(),'Choose a separate operating account');
 const key=text(b.requestKey,'Request reference',100),prior=await stmt(db,'SELECT * FROM s_trust_transfers WHERE request_key=?',key).first<Data>();if(prior){insist(prior.bill_id===bill.id&&prior.ledger_id===ledger.id&&prior.operating_account_id===operating,'Request reference already names another application',409);const a=await stmt(db,'SELECT * FROM s_tax_trust_allocations WHERE transfer_id=?',prior.id).first<Data>();if(a)insist(b.allocation?.earnedCents===a.earned_cents&&b.allocation?.taxCents===a.tax_cents&&b.allocation?.reference===a.reference,'Request reference already retains a different tax allocation',409);return prior;}
 const approval=await stmt(db,'SELECT snapshot FROM s_bill_tax_approvals WHERE bill_id=?',bill.id).first<Data>(),snapshot=JSON.parse(approval?.snapshot??bill.snapshot);
 if(snapshot.feePlan){const review=await stmt(db,'SELECT * FROM s_fee_earning_reviews WHERE bill_id=?',bill.id).first<Data>();insist(review,'Unknown fee earning eligibility: counsel must review the earning event',422);insist(review.trust_eligible===1,'Reviewed fee terms prohibit retainer draw-down from trust',422);}
 insist(approval,'Unknown reviewed tax trust eligibility and allocation: invoice has no retained reviewed tax treatment',422);
 const eligibility=snapshot.taxReview.snapshot.rule.trust;
  insist(eligibility?.eligibility==='permitted','Unknown or prohibited reviewed tax trust eligibility and allocation: counsel must explicitly permit tax draw-down',422);
  insist(b.allocation&&typeof b.allocation==='object','Review explicit earned-base and tax trust allocation',422);
 const allocation={earned:integer(b.allocation.earnedCents,'Allocated earned-base USD cents',0,100000000000),tax:integer(b.allocation.taxCents,'Allocated tax USD cents',0,100000000000),reference:text(b.allocation.reference,'Reviewed allocation reference',1000)};
 insist(await stmt(db,`SELECT 1 WHERE ${noUnsplitInvoiceFundsSql()}`,bill.id).first(),'Resolve operating processor collections before allocating earned-base and tax trust funds',409);
 const funds=await invoiceFunds(db,bill.id),available=await stmt(db,`SELECT (${availabilitySql()}) cents`,ledger.id,ledger.id,'',ledger.id,'').first<Data>(),amount=allocation.earned+allocation.tax;
 if(amount<=0){await atomic(db,actor,[audit(db,actor,'trust.transfer_refused',bill.id,JSON.stringify({matterId:bill.matter_id,ledgerId:ledger.id,reason:'No unpaid earned fees or available cleared client funds'}))]);insist(false,'No unpaid earned fees or available cleared client funds',409);}integer(amount,'Trust application USD cents',1,100000000000);insist(amount<=funds.reservable_cents&&amount<=available!.cents,'Reviewed allocation exceeds unpaid invoice or cleared available trust funds',409);
 const policy=await stmt(db,'SELECT * FROM s_trust_transfer_policy WHERE id=1').first<Data>(),transferId=id(),t={id:transferId,bill_id:bill.id,bill_revision:bill.revision,earned_cents:funds.earned_cents,cents:amount,allocation_earned:allocation.earned,allocation_tax:allocation.tax};
 const settlementGuards=await settlementTransferGuards(db,actor,bill.id,ledger.id);
 const limits=await stmt(db,`SELECT ${earnedSql}-${componentPaid('earned')}-${componentReserved('earned')} earned,${taxSql}-${componentPaid('tax')}-${componentReserved('tax')} tax`,bill.id,bill.id,bill.id,'',bill.id,bill.id,bill.id,'').first<Data>();
  insist(allocation.earned<=limits!.earned&&allocation.tax<=limits!.tax,'Reviewed allocation exceeds its unpaid earned-base or tax component',409);
 await atomic(db,actor,[...(actor.role==='billing'?[guard(db,"EXISTS(SELECT 1 FROM s_members m LEFT JOIN s_custom_roles r ON r.id=m.custom_role_id WHERE m.email=? AND m.active=1 AND m.role='billing' AND (m.custom_role_id IS NULL OR (json_extract(r.permissions,'$.billing')='write' AND json_extract(r.permissions,'$.bank') IN('balances','full'))))",actor.email)]:[]),accessGuard(db,actor,bill.matter_id),...settlementGuards,...billGuards(db,t,true),guard(db,`(${availabilitySql()})>=?`,ledger.id,ledger.id,'',ledger.id,'',amount),guard(db,'EXISTS(SELECT 1 FROM s_trust_transfer_policy WHERE id=1 AND revision=?)',policy!.revision),stmt(db,'INSERT INTO s_trust_transfers VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',transferId,key,bill.id,bill.revision,funds.earned_cents,ledger.id,operating,amount,id(),policy!.dual_authorization?2:1,actor.email,now()),stmt(db,'INSERT INTO s_tax_trust_allocations VALUES(?,?,?,?)',transferId,allocation.earned,allocation.tax,allocation.reference),audit(db,actor,'trust.transfer_requested',transferId,JSON.stringify({matterId:bill.matter_id,billId:bill.id,billRevision:bill.revision,ledgerId:ledger.id,cents:amount,allocation,requiredApprovals:policy!.dual_authorization?2:1}))]);return stmt(db,'SELECT * FROM s_trust_transfers WHERE id=?',transferId).first<Data>();
}
async function transfer(db:D1Database,actor:Actor,transferId:string,b:Data){await trustOfficer(db,actor);const t=await stmt(db,`SELECT t.*,${allocationColumns},l.matter_id FROM s_trust_transfers t JOIN s_trust_ledgers l ON l.id=t.ledger_id WHERE t.id=?`,transferId).first<Data>();insist(t,'Transfer not found',404);await matter(db,actor,t.matter_id);insist(b.revision===t.revision,'Review the exact trust application revision',409);return t;}
export async function decideTransfer(db:D1Database,actor:Actor,transferId:string,b:Data){
 const t=await transfer(db,actor,transferId,b);insist(['approved','declined'].includes(b.decision),'Choose approved or declined');const prior=await stmt(db,'SELECT * FROM s_trust_transfer_actions WHERE transfer_id=? AND kind=? AND actor=?',t.id,b.decision,actor.email).first<Data>();if(prior)return prior;
 const settlementGuards=b.decision==='approved'?await settlementTransferGuards(db,actor,t.bill_id,t.ledger_id,t.id):[];
 const actionId=id();await atomic(db,actor,[officerGuard(db,actor),accessGuard(db,actor,t.matter_id),liveGuard(db,t.id),guard(db,"NOT EXISTS(SELECT 1 FROM s_trust_transfer_actions WHERE transfer_id=? AND kind='submitted')",t.id),...settlementGuards,...(b.decision==='approved'?billGuards(db,t):[]),stmt(db,'INSERT INTO s_trust_transfer_actions VALUES(?,?,?,?,?,?,?,?,?,?,?)',actionId,t.id,b.decision,actor.email,text(b.reviewNote,'Trust review note',1000),null,null,null,null,null,now()),audit(db,actor,'trust.transfer_'+b.decision,t.id,JSON.stringify({matterId:t.matter_id,billId:t.bill_id,billRevision:t.bill_revision,cents:t.cents,note:b.reviewNote,requiredApprovals:t.required_approvals}))]);return stmt(db,'SELECT * FROM s_trust_transfer_actions WHERE id=?',actionId).first<Data>();
}
export async function bankTransferResult(db:D1Database,actor:Actor,transferId:string,b:Data){
 const t=await transfer(db,actor,transferId,b);insist(['submitted','cleared','not_executed'].includes(b.outcome),'Choose a bank outcome');const source=await sourceDocument(db,actor,b.documentId,t.matter_id),day=currentDate(b.bankDate,'Bank result date'),reference=text(b.bankReference,'Bank reference',200),note=text(b.evidence,'Bank evidence',1000);
 const prior=await stmt(db,'SELECT * FROM s_trust_transfer_actions WHERE transfer_id=? AND kind=?',t.id,b.outcome).first<Data>();if(prior){insist(prior.bank_reference===reference&&prior.bank_date===day&&prior.source_document_id===source.id&&prior.source_version===source.version,'This result has already been recorded differently',409);return prior;}
 const actionId=id(),at=now(),extra:D1PreparedStatement[]=[];
 if(b.outcome!=='not_executed')extra.push(...await settlementTransferGuards(db,actor,t.bill_id,t.ledger_id,t.id));
 if(b.outcome==='cleared'){
  extra.push(...billGuards(db,t),guard(db,`(${availabilitySql()})>=?`,t.ledger_id,t.ledger_id,t.id,t.ledger_id,t.id,t.cents),guard(db,'? >= COALESCE((SELECT MAX(effective_date) FROM s_trust_entries WHERE account_id IN ((SELECT account_id FROM s_trust_ledgers WHERE id=?),?)),?)',day,t.ledger_id,t.operating_account_id,day));
  const trustEntry=id(),operatingEntry=id();extra.push(stmt(db,"INSERT INTO s_trust_entries SELECT ?,account_id,?,'earned_fee_transfer',?,?,?, ?,?,? FROM s_trust_ledgers WHERE id=?",trustEntry,t.ledger_id,-t.cents,day,day,t.id+':trust',actor.email,at,t.ledger_id),stmt(db,"INSERT INTO s_trust_entries VALUES(?,?,NULL,'earned_fee_transfer',?,?,?,?,?,?)",operatingEntry,t.operating_account_id,t.cents,day,day,t.id+':operating',actor.email,at),stmt(db,'INSERT INTO s_operating_payments VALUES(?,?,?,?,?,?,?,?,?)',id(),t.id,t.bill_id,t.cents,trustEntry,operatingEntry,day,actor.email,at));
 }
 await atomic(db,actor,[officerGuard(db,actor),accessGuard(db,actor,t.matter_id),sourceGuard(db,source,actor),liveGuard(db,t.id),guard(db,"(SELECT COUNT(*) FROM s_trust_transfer_actions a WHERE a.transfer_id=? AND a.kind='approved')>=?",t.id,t.required_approvals),...(b.outcome==='submitted'?[guard(db,`NOT EXISTS(SELECT 1 FROM s_trust_transfer_actions a WHERE a.transfer_id=? AND a.kind='approved' AND NOT EXISTS(SELECT 1 FROM s_members m JOIN oa_operators o ON o.email=m.email WHERE m.email=a.actor AND m.active=1 AND m.role='trust_officer' AND o.status='active' AND EXISTS(SELECT 1 FROM s_matters approval_matter WHERE approval_matter.id=? AND ${wallAllows('approval_matter.id','a.actor')})))`,t.id,t.matter_id)]:[]),...(b.outcome==='submitted'?[...billGuards(db,t)]:[guard(db,"EXISTS(SELECT 1 FROM s_trust_transfer_actions WHERE transfer_id=? AND kind='submitted' AND bank_reference=? AND bank_date<=?)",t.id,reference,day)]),...extra,stmt(db,'INSERT INTO s_trust_transfer_actions VALUES(?,?,?,?,?,?,?,?,?,?,?)',actionId,t.id,b.outcome,actor.email,note,reference,day,source.id,source.version,source.digest,at),audit(db,actor,'trust.transfer_bank_'+b.outcome,t.id,JSON.stringify({matterId:t.matter_id,billId:t.bill_id,cents:t.cents,source,bankReference:reference,bankDate:day,outcome:b.outcome,evidence:note}))]);return stmt(db,'SELECT * FROM s_trust_transfer_actions WHERE id=?',actionId).first<Data>();
}

// Billing receives only same-matter cleared availability and invoice allocation limits.
export async function invoiceTrustOptions(db:D1Database,actor:Actor,billId:string){
 human(actor);need(actor,'owner','lawyer','billing');requireArea(actor,'billing','write');requireArea(actor,'bank','balances');
 const bill=await stmt(db,'SELECT * FROM s_bills WHERE id=?',billId).first<Data>();insist(bill,'Bill not found',404);await matter(db,actor,bill.matter_id);
 insist(['approved','exported'].includes(bill.status)&&!bill.corrects_bill_id,'Choose an approved invoice',409);
 const approval=await stmt(db,'SELECT snapshot FROM s_bill_tax_approvals WHERE bill_id=?',bill.id).first<Data>();
 const snapshot=approval?JSON.parse(approval.snapshot):null;
 insist(snapshot?.taxReview?.snapshot?.rule?.trust?.eligibility==='permitted','Counsel must permit trust application in the reviewed tax treatment',422);
 if(snapshot.feePlan)insist(await stmt(db,'SELECT 1 FROM s_fee_earning_reviews WHERE bill_id=? AND trust_eligible=1',bill.id).first(),'Counsel must review fee earning and permit trust draw-down',422);
 insist(await stmt(db,`SELECT 1 WHERE ${noUnsplitInvoiceFundsSql()}`,bill.id).first(),'Resolve operating processor collections before allocating trust funds',409);
 const ledgers=await rows(db,'SELECT l.id,a.name,m.matter_number FROM s_trust_ledgers l JOIN s_trust_accounts a ON a.id=l.account_id JOIN s_matters m ON m.id=l.matter_id WHERE l.matter_id=? ORDER BY l.id',bill.matter_id);
 const available=await Promise.all(ledgers.map(async l=>({id:l.id,name:l.name+' — '+l.matter_number,availableCents:Number((await stmt(db,`SELECT (${availabilitySql()}) cents`,l.id,l.id,'',l.id,'').first<Data>())!.cents)})));
 const components=await stmt(db,`SELECT ${earnedSql}-${componentPaid('earned')}-${componentReserved('earned')} earnedCents,${taxSql}-${componentPaid('tax')}-${componentReserved('tax')} taxCents`,bill.id,bill.id,bill.id,'',bill.id,bill.id,bill.id,'').first<Data>();
 const applications=await rows(db,`SELECT t.id,t.revision,t.cents,CASE WHEN EXISTS(SELECT 1 FROM s_trust_transfer_actions a WHERE a.transfer_id=t.id AND a.kind='cleared') THEN 'cleared' WHEN EXISTS(SELECT 1 FROM s_trust_transfer_actions a WHERE a.transfer_id=t.id AND a.kind IN('declined','not_executed')) THEN 'closed' ELSE 'pending' END status FROM s_trust_transfers t WHERE t.bill_id=? ORDER BY t.created_at,t.id`,bill.id);
 return {billId:bill.id,revision:bill.revision,funds:await invoiceFunds(db,bill.id),components,ledgers:available,operatingAccounts:await rows(db,"SELECT id,name FROM s_trust_accounts WHERE kind='operating' ORDER BY name,id"),applications};
}

export async function invoiceIssuePayment(db:D1Database,billId:string){
 const funds=await invoiceFunds(db,billId);
 const pending=await stmt(db,"SELECT COUNT(*) n FROM s_trust_transfers t WHERE t.bill_id=? AND NOT EXISTS(SELECT 1 FROM s_trust_transfer_actions a WHERE a.transfer_id=t.id AND a.kind IN('declined','not_executed','cleared'))",billId).first<Data>();
 insist(!pending!.n,'Trust application is pending: designated officer approval and bank clearance are required before issuing',409);
 const trustSql="COALESCE((SELECT SUM(p.cents-COALESCE((SELECT SUM(r.cents) FROM s_operating_payment_reversals r WHERE r.payment_id=p.id),0)) FROM s_operating_payments p WHERE p.bill_id=?),0)";
 const trustPaid=Number((await stmt(db,'SELECT '+trustSql+' cents',billId).first<Data>())!.cents);
 return {snapshot:{...funds,trust_paid_cents:trustPaid},guards:[invoiceAvailableGuard(db,billId,funds.reservable_cents),
  guard(db,"NOT EXISTS(SELECT 1 FROM s_trust_transfers t WHERE t.bill_id=? AND NOT EXISTS(SELECT 1 FROM s_trust_transfer_actions a WHERE a.transfer_id=t.id AND a.kind IN('declined','not_executed','cleared')))",billId),
  guard(db,`${earnedSql}=? AND ${taxSql}=? AND ${paidSql}=? AND ${reservedSql}=? AND ${trustSql}=?`,billId,funds.earned_cents,billId,funds.tax_cents,billId,funds.paid_cents,billId,'',funds.reserved_cents,billId,trustPaid),
 ]};
}

// Invoice presentation binds the observed cleared payments without requiring a new trust action.
export function invoicePaidGuard(db:D1Database,billId:string,paidCents:number,writtenOffCents=0){return guard(db,`${paidSql}=? AND (SELECT ${writeoffSql('invoice.id')} FROM (SELECT ? id) invoice)=?`,billId,paidCents,billId,writtenOffCents);}

export function invoiceAvailableGuard(db:D1Database,billId:string,expected:number){return guard(db,`${principalSql}+${postedTotalSql}-${reservedSql}=?`,billId,billId,billId,billId,billId,billId,'',expected);}
