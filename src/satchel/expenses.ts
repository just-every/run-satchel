import {documentAccess,documentGuard,visibleDocument} from './documents';
import {atomic,audit,digest,human,id,insist,integer,matter,need,now,rows,stmt,text,type Actor,type Data} from './model';
import {accessGuard,guard} from './trust-guards';

// An approval belongs to the exact source revision and can only be superseded
// while the expense is unreserved. A zero rate is an explicit withdrawal.
const latestMarkup = `SELECT a.id FROM s_expense_markup_approvals a
 WHERE a.entry_id=e.id AND a.entry_revision=e.revision ORDER BY a.version DESC LIMIT 1`;
const markupRow=(a:Data)=>({id:a.id,rateBps:a.rate_bps,originalCostCents:a.cost_cents,markupCents:a.markup_cents,reference:a.reference,approvedBy:a.approved_by,approvedAt:a.approved_at});

export async function approveExpenseMarkup(db:D1Database,actor:Actor,entryId:string,body:Data){
 human(actor);need(actor,'owner','lawyer');
 const entry=await stmt(db,`SELECT e.*,d.category,s.bill_id,a.id markup_id,a.version markup_version
  FROM s_entries e JOIN s_expense_details d ON d.entry_id=e.id
  LEFT JOIN s_billing_sources s ON s.entry_id=e.id
  LEFT JOIN s_expense_markup_approvals a ON a.id=(${latestMarkup}) WHERE e.id=?`,entryId).first<Data>();
 insist(entry,'Detailed expense not found',404);await matter(db,actor,entry.matter_id);
 insist(entry.kind==='disbursement'&&entry.billable!==0&&entry.category!=='overhead','Only billable expenses can receive a markup',409);
 insist(!entry.bill_id,'Only unreserved expenses can receive a markup',409);
 const revision=text(body.revision,'Reviewed expense revision',100);
 const prior=body.priorApprovalId==null?null:text(body.priorApprovalId,'Current markup approval',100);
 insist(entry.revision===revision&&entry.markup_id===prior,'Expense or markup changed; review the current expense',409);
 const rateBps=integer(body.rateBps,'Markup in basis points',0,10000),reference=text(body.reference,'Markup review reference',1000);
 const cost=entry.amount_cents,markup=Number((BigInt(cost)*BigInt(rateBps)+5000n)/10000n);
 insist(cost+markup<=1_000_000_000_000,'Marked-up expense exceeds the maximum bill line amount');
 const approval={id:id(),rateBps,originalCostCents:cost,markupCents:markup,reference,approvedBy:actor.email,approvedAt:now()};
 await atomic(db,actor,[accessGuard(db,actor,entry.matter_id),
  expenseMarkupGuard(db,[{sourceId:entry.id,sourceRevision:revision,markupId:prior}]),
  guard(db,'NOT EXISTS(SELECT 1 FROM s_billing_sources WHERE entry_id=?)',entry.id),
  stmt(db,'INSERT INTO s_expense_markup_approvals VALUES(?,?,?,?,?,?,?,?,?,?,?)',approval.id,entry.id,entry.matter_id,revision,(entry.markup_version??0)+1,rateBps,cost,markup,reference,actor.email,approval.approvedAt),
  audit(db,actor,'billing.expense_markup.approved',approval.id,'',{matterId:entry.matter_id,reviewedRevision:revision}),
 ]);
 return approval;
}

export function expenseMarkupGuard(db:D1Database,sources:Data[]){
 return guard(db,`NOT EXISTS(SELECT 1 FROM json_each(?) l WHERE NOT EXISTS(
  SELECT 1 FROM s_entries e WHERE e.id=json_extract(l.value,'$.sourceId')
   AND e.revision=json_extract(l.value,'$.sourceRevision')
   AND (${latestMarkup}) IS json_extract(l.value,'$.markupId')))`,JSON.stringify(sources));
}

export async function expenseMarkups(db:D1Database,entryIds:string[]){
 const approvals=await rows(db,`SELECT a.* FROM s_entries e JOIN s_expense_markup_approvals a ON a.id=(${latestMarkup})
  WHERE e.id IN(SELECT value FROM json_each(?))`,JSON.stringify(entryIds));
 return new Map(approvals.map(a=>[a.entry_id,{entryRevision:a.entry_revision,...markupRow(a)}]));
}

// Expense provenance is attached in the same transaction as the native entry.
// A source reference records an import assertion; it is not provider verification.
export async function expenseInput(matterId:string,body:Data,entry:Data){
 if(body.expense===undefined)return null;
 insist(body.kind==='disbursement','Expense details require a disbursement');
 const e=body.expense;insist(e&&typeof e==='object'&&!Array.isArray(e),'Give expense details');
 insist(['overhead','client_disbursement','advanced_cost'].includes(e.category),'Choose overhead, client disbursement or advanced cost');
 const detail:Data={category:e.category,vendor:text(e.vendor,'Vendor',200),vendorReference:text(e.vendorReference,'Vendor reference',200),accountingCode:text(e.accountingCode,'Accounting code',100),sourceSystem:e.sourceSystem==null?null:text(e.sourceSystem,'Source system',100),sourceId:e.sourceId==null?null:text(e.sourceId,'Source charge reference',200)};
 insist(Boolean(detail.sourceSystem)===Boolean(detail.sourceId),'Give both source system and source charge reference');
 detail.receipt=e.receipt==null?null:{documentId:text(e.receipt.documentId,'Receipt document',100),version:integer(e.receipt.version,'Receipt version',1)};
 const requestDigest=await digest(JSON.stringify({matterId,...entry,...detail}));
 return {detail,requestDigest};
}

export async function expenseReplay(db:D1Database,input:Awaited<ReturnType<typeof expenseInput>>){
 if(!input?.detail.sourceSystem)return null;
 const existing=await stmt(db,'SELECT entry_id,request_digest FROM s_expense_details WHERE source_system=? AND source_id=?',input.detail.sourceSystem,input.detail.sourceId).first<Data>();
 if(!existing)return null;
 insist(existing.request_digest===input.requestDigest,'Source charge already recorded with different details',409);
 return existing.entry_id as string;
}

// Replays reconcile the original request even after a receipt is disposed of.
// Only a new attachment requires an accessible, retained original.
export async function expenseReceipt(db:D1Database,actor:Actor,matterId:string,input:NonNullable<Awaited<ReturnType<typeof expenseInput>>>){
 const receipt=input.detail.receipt;if(!receipt)return [];
 const document=await visibleDocument(db,actor,receipt.documentId);
 insist(document.matter_id===matterId&&!document.erased_at,'Use a retained receipt from this matter',409);
 const file=await stmt(db,'SELECT sha256 FROM s_document_versions WHERE document_id=? AND version=? AND content_base64 IS NOT NULL',document.id,receipt.version).first<Data>();
 insist(file,'Receipt version is unavailable',409);receipt.sha256=file.sha256;
 return documentGuard(db,actor,document);
}

export function expenseInsert(db:D1Database,entryId:string,input:NonNullable<Awaited<ReturnType<typeof expenseInput>>>){
 const e=input.detail;
 return stmt(db,'INSERT INTO s_expense_details(entry_id,category,vendor,vendor_reference,accounting_code,source_system,source_id,request_digest,receipt_document_id,receipt_version,receipt_digest) VALUES(?,?,?,?,?,?,?,?,?,?,?)',entryId,e.category,e.vendor,e.vendorReference,e.accountingCode,e.sourceSystem,e.sourceId,input.requestDigest,e.receipt?.documentId??null,e.receipt?.version??null,e.receipt?.sha256??null);
}

export async function expenseDetails(db:D1Database,actor:Actor,entryIds:string[]){
 const details=await rows(db,'SELECT * FROM s_expense_details WHERE entry_id IN(SELECT value FROM json_each(?))',JSON.stringify(entryIds));
 const result=new Map<string,Data>();
 for(const e of details){
  let receipt:Data|null=null;
  if(e.receipt_document_id){
   // Apply the existing document boundary before exposing even its identity.
   const access=documentAccess(actor);
   const d=await stmt(db,`SELECT d.id,d.title,d.erased_at,v.sha256,v.content_base64 IS NOT NULL retained FROM s_documents d JOIN s_document_versions v ON v.document_id=d.id AND v.version=? WHERE d.id=? AND ${access.sql}`,e.receipt_version,e.receipt_document_id,...access.params).first<Data>();
   receipt=d&&!d.erased_at&&d.retained?{documentId:d.id,title:d.title,version:e.receipt_version,sha256:e.receipt_digest}: {unavailable:true};
  }
  result.set(e.entry_id,{category:e.category,vendor:e.vendor,vendorReference:e.vendor_reference,accountingCode:e.accounting_code,sourceSystem:e.source_system,sourceId:e.source_id,receipt});
 }
 return result;
}
