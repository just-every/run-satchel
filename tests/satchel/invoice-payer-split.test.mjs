import assert from 'node:assert/strict';
import {test} from 'node:test';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {harness,open} from './harness.mjs';
import {reviewed,scheme} from './invoice-numbering-fixture.mjs';
import {invoiceTemplate,setupInvoicePayers} from './invoice-delivery-fixture.mjs';

const clientEmail='client@example.test',insurerEmail='insurer@example.test';
async function approvedBill(h,m,cents,title){
 const base='/matters/'+m.id;
 const entry=await h.json(base+'/entries',{kind:'time',date:'2026-10-01',description:title,minutes:60,rateCents:cents},h.owner);
 return reviewed(h,m,await h.json(base+'/bills',{title,date:'2026-10-01',entryIds:[entry.id]},h.owner));
}
async function readPdf(h,path,cookie){
 const response=await h.request(path,undefined,cookie);
 assert.equal(response.status,200);
 assert.match(response.headers.get('content-type'),/^application\/pdf$/);
 const bytes=new Uint8Array(await response.arrayBuffer()),pdf=getDocument({data:bytes.slice(),useSystemFonts:true});
 try{
  const doc=await pdf.promise,content=[];
  for(let page=1;page<=doc.numPages;page++)content.push((await(await doc.getPage(page)).getTextContent()).items.map(i=>i.str).join(' '));
  return {bytes,text:content.join(' ')};
 }finally{await pdf.destroy();}
}

test('BILL-003 billing approves one USD invoice, isolates payer PDFs and credits only the insurer check',async()=>{
 const h=await harness();
 try{
  const m=await open(h,'Reviewed coverage matter','Marsh Workshop'),base='/matters/'+m.id;
  await setupInvoicePayers(h,m);
  for(const [email,role] of [['billing@example.test','billing'],['other-payer@example.test','client']]){
   await h.json('/team',{email,name:role==='billing'?'Billing clerk':'Other payer',role},h.owner);
   await h.json('/team/invite',{email},h.owner);
  }
  await h.json(base+'/portal',{email:'other-payer@example.test',kind:'payer',reason:'Separate payer on this matter'},h.owner);
  const [client,insurer,billing,other]=await Promise.all([clientEmail,insurerEmail,'billing@example.test','other-payer@example.test'].map(h.login));
  const template=await h.json('/invoice-templates',invoiceTemplate(null,{includePriorBalance:true}),h.owner);
  await h.json('/invoice-numbering',scheme(),h.owner);
  const bill=await approvedBill(h,m,100000,'Confidential work description'),path='/bills/'+bill.id+'/payer-split';
  const approve={revision:bill.revision,mode:'fixed',clientEmail,insurerEmail,clientShare:40000,insurerShare:60000,reference:'Reviewed coverage agreement section 4',approve:true};
  await h.json(path,approve,billing,404);
  await h.json(base+'/access',{email:'billing@example.test'},h.owner);
  await h.json(path,approve,client,403);
  await h.json(path,{...approve,approve:false},billing,403);
  await h.json(path,{...approve,revision:'stale'},billing,409);
  await h.json(path,{...approve,insurerEmail:clientEmail},billing,400);
  await h.json(path,{...approve,insurerEmail:'other-payer@example.test'},billing,409);
  await h.json(path,{...approve,insurerShare:59999},billing,400);
  const split=await h.json(path,approve,billing);
  assert.deepEqual(split.shares.map(({kind,cents})=>[kind,cents]),[['client',40000],['insurer',60000]]);
  assert.equal(split.approved_by,'billing@example.test');
  assert.deepEqual(await h.json(path,approve,billing),split);
  await h.json(path,{...approve,clientShare:60000,insurerShare:40000},billing,409);
  const paymentPath='/portal/invoices/'+bill.id+'/payment',listPath='/portal'+base+'/invoices';
  await h.json(paymentPath,undefined,client,404);
  const account=await h.json('/trust/accounts',{name:'Operating receipts',kind:'operating',bankReference:'Synthetic operating register'},h.owner);
  const payment={payer:insurerEmail,purpose:'operating',method:'check',reference:'Check 463',receivedDate:'2026-11-01',depositDate:'2026-11-02',
   operatingAccountId:account.id,cents:60000,requestKey:'coverage-check-463',allocations:[{billId:bill.id,cents:60000}]};
  await h.json('/offline-payments',payment,billing,409);
  const issue={bills:[{id:bill.id,revision:bill.revision,templateId:template.id}]};
  await h.json('/invoices/issue',{bills:[{id:bill.id,revision:bill.revision}]},billing,422);
  const issued=await h.json('/invoices/issue',issue,billing);
  assert.deepEqual(await h.json('/invoices/issue',issue,billing),issued);
  assert.deepEqual(await h.json(listPath,undefined,other),{matterId:m.id,invoices:[]});
  await h.json(paymentPath,undefined,other,404);
  assert.equal((await h.request('/api/satchel/portal/invoices/'+bill.id+'/pdf',undefined,other)).status,404);
  await h.json('/bills/'+bill.id+'/deliveries',{recipient:'other-payer@example.test',payerName:'Other payer',templateId:template.id},billing,409);
  const detail=async(cookie,total,paid,due,status)=>{
   const view=await h.json(paymentPath,undefined,cookie);
   assert.deepEqual([view.totalCents,view.paidCents,view.dueCents,view.status,view.canPay,view.attempts],[total,paid,due,status,false,[]]);
   const list=(await h.json(listPath,undefined,cookie)).invoices;
   assert.deepEqual(list.map(i=>[i.id,i.totalCents,i.paidCents,i.dueCents,i.status]),[[bill.id,total,paid,due,status]]);
   assert.equal(view.deliveryPdfUrl,list[0].pdfUrl);
   return view;
  };
  const c=await detail(client,40000,0,40000,'unpaid'),i=await detail(insurer,60000,0,60000,'unpaid');
  assert.notEqual(c.deliveryPdfUrl,i.deliveryPdfUrl);
  for(const [mine,theirs,cookie,amount,otherAmount] of [[c,i,client,'400','600'],[i,c,insurer,'600','400']]){
   const pdf=await readPdf(h,mine.deliveryPdfUrl,cookie);
   assert.ok(pdf.text.includes('Your share USD '+amount+'.00'));
   for(const phrase of [otherAmount+'.00','1000.00','Confidential work description','Matter trust balance','Prior issued matter balance'])assert.ok(!pdf.text.includes(phrase),phrase);
   assert.deepEqual((await readPdf(h,mine.pdfUrl,cookie)).bytes,pdf.bytes);
   assert.equal((await h.request(theirs.deliveryPdfUrl,undefined,cookie)).status,404);
   assert.equal((await h.request('/api/satchel/bills/'+bill.id+'/invoice.pdf',undefined,cookie)).status,403);
  }
  assert.match((await readPdf(h,'/api/satchel/bills/'+bill.id+'/invoice.pdf',billing)).text,/Total USD 1000\.00/);
  await h.json('/portal/invoices/'+bill.id+'/checkout',{requestKey:'split-checkout'},insurer,409);
  await h.json('/offline-payments',{...payment,payer:clientEmail},billing,409);
  await h.json('/offline-payments',{...payment,cents:60001,allocations:[{billId:bill.id,cents:60001}]},billing,409);
  const [receipt,replay]=await Promise.all([h.json('/offline-payments',payment,billing),h.json('/offline-payments',payment,billing)]);
  assert.equal(receipt.id,replay.id);
  await detail(insurer,60000,60000,0,'paid');
  await detail(client,40000,0,40000,'unpaid');
  for(const [recipient,cookie,paid,due] of [[clientEmail,client,0,40000],[insurerEmail,insurer,60000,0]]){
   const statement=await h.json(base+'/payer-statements',{recipient},billing);
   const record=(await h.json('/portal'+base+'/payer-statements',undefined,cookie)).statements.at(-1);
   assert.deepEqual(record.snapshot.invoices.map(x=>[x.totalCents,x.paidCents,x.dueCents,x.lines]),[[paid+due,paid,due,[]]]);
   assert.equal(record.snapshot.totalDueCents,due);
   assert.equal((await h.request(statement.pdfUrl,undefined,cookie===client?insurer:client)).status,404);
  }
  await h.restart();
  await detail(client,40000,0,40000,'unpaid');
  await detail(insurer,60000,60000,0,'paid');
  const archive=await (await h.request('/api/satchel/backup',undefined,h.owner)).text(),restored=await harness();
  try{
   await restored.json('/restore',{archive,confirm:'RESTORE'},restored.owner);
   const restoredSplit=await restored.json(path,undefined,restored.owner);
   assert.deepEqual(restoredSplit.shares.map(x=>[x.kind,x.paidCents,x.dueCents]),[['client',0,40000],['insurer',60000,0]]);
   for(const {deliveryPdfUrl} of [c,i]){
    const original=await h.request(deliveryPdfUrl,undefined,h.owner),copy=await restored.request(deliveryPdfUrl,undefined,restored.owner);
    assert.equal(copy.status,200);assert.deepEqual(await copy.arrayBuffer(),await original.arrayBuffer());
   }
  }finally{await restored.close();}
  await h.json('/offline-payments/'+receipt.id+'/actions',{requestKey:'coverage-check-return',kind:'bounce',reason:'Bank returned the insurer check'},billing);
  await detail(insurer,60000,0,60000,'unpaid');
  await detail(client,40000,0,40000,'unpaid');
  const resubmitted=await h.json('/offline-payments',{...payment,allocations:undefined,oldestFirst:true,reference:'Replacement check',requestKey:'replacement-coverage-check',cents:61000},billing);
  assert.deepEqual(resubmitted.allocations.map(a=>[a.bill_id,a.cents]),[[bill.id,60000]]);
  assert.equal(resubmitted.creditCents,1000);
  await detail(insurer,60000,60000,0,'paid');
  await detail(client,40000,0,40000,'unpaid');

  const second=await approvedBill(h,m,100001,'Test percentage rounding');
  const percent={...approve,revision:second.revision,mode:'percentage',clientShare:5000,insurerShare:5000};
  await h.json('/bills/'+second.id+'/payer-split',{...percent,insurerShare:4999},billing,400);
  const rounded=await h.json('/bills/'+second.id+'/payer-split',percent,billing);
  assert.deepEqual(rounded.shares.map(x=>[x.basisPoints,x.cents]),[[5000,50001],[5000,50000]]);
  const grants=await h.json(base+'/portal',undefined,h.owner);
  const insurerGrant=grants.grants.find(g=>g.email===insurerEmail);
  await h.json('/portal-grants/'+insurerGrant.id+'/revoke',{reason:'Coverage payer access withdrawn'},h.owner);
  await h.json(paymentPath,undefined,insurer,404);
  assert.equal((await h.request(i.deliveryPdfUrl,undefined,insurer)).status,404);
  await h.json('/invoices/issue',{bills:[{id:second.id,revision:second.revision,templateId:template.id}]},billing,409);
 }finally{await h.close();}
});
