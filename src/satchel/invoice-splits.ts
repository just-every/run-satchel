import {rows,stmt} from './model';
import {guard} from './trust-guards';
import {offlinePaidSql} from './offline-balances';

export type PayerShare={kind:'client'|'insurer';recipient:string;contactId:string;name:string;cents:number;basisPoints?:number};

type InvoiceSplit={bill_id:string;revision:string;artifact_digest:string;mode:'fixed'|'percentage';reference:string;approved_by:string;approved_at:string;shares:PayerShare[]};
export async function invoiceSplit(db:D1Database,billId:string){
 const split=await stmt(db,'SELECT * FROM s_invoice_splits WHERE bill_id=?',billId).first<Omit<InvoiceSplit,'shares'>&{shares:string}>();
 return split?{...split,shares:JSON.parse(split.shares) as PayerShare[]}:null;
}

export const noInvoiceSplitSql=(bill:string)=>`NOT EXISTS(SELECT 1 FROM s_invoice_splits WHERE bill_id=${bill})`;

export async function payerShareInvoiceFunds(db:D1Database,billId:string,recipient?:string){
 const paid=offlinePaidSql('s.bill_id',"json_extract(p.value,'$.recipient')");
 const shares=await rows(db,`SELECT p.value share,${paid} paid_cents FROM s_invoice_splits s JOIN json_each(s.shares) p WHERE s.bill_id=? AND (? IS NULL OR json_extract(p.value,'$.recipient')=?) ORDER BY p.key`,billId,recipient??null,recipient??null);
 return shares.map(s=>{
  const share=JSON.parse(s.share) as PayerShare,paidCents=Number(s.paid_cents);
  return {...share,paidCents,dueCents:share.cents-paidCents,status:paidCents===share.cents?'paid':paidCents>0?'partially_paid':'unpaid'};
 });
}

export function payerSharePaidGuard(db:D1Database,billId:string,recipient:string,paidCents:number){
 return guard(db,`(SELECT ${offlinePaidSql('invoice.id','invoice.recipient')} FROM (SELECT ? id,? recipient) invoice)=?`,billId,recipient,paidCents);
}
