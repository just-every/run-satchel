import assert from 'node:assert/strict';
import {test} from 'node:test';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {chromium} from '@playwright/test';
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
  const otherEmail='other-payer@example.test';
  await h.json(base+'/portal',{email:otherEmail,kind:'co_client',reason:'Separate client on this matter'},h.owner);
  const contacts=()=>h.json('/contacts',undefined,h.owner);
  const otherContact=await h.json('/contacts',{revision:(await contacts()).revision,kind:'person',name:'Other client',emails:[otherEmail]},h.owner);
  await h.json('/contacts/'+otherContact.id+'/matter-role',{revision:(await contacts()).revision,matterId:m.id,role:'client'},h.owner);
  await h.json('/contacts/'+otherContact.id+'/consent',{revision:(await contacts()).revision,channel:'email',decision:'allowed',
   evidenceDate:'2026-10-20',source:'Separate client email authority'},h.owner);
  await h.json('/providers/mail/review',{termsUrl:'https://resend.com/legal/terms-of-service',confirmed:true},h.owner);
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
  const {records}=await h.json('/audit?matterId='+m.id+'&action=invoice.payer_split_approved',undefined,h.owner);
  assert.equal(records.length,1);
  assert.equal(records[0].revision,bill.revision);
  assert.deepEqual(records[0].evidence.record.shares,split.shares);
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
  const notice={billId:bill.id,reviewNote:'Review the exact recipient before sending an invoice notice'};
  await h.json(base+'/correspondence',{...notice,recipient:otherEmail},h.owner,409);
  const approvedNotice=await h.json(base+'/correspondence',{...notice,recipient:clientEmail},h.owner);
  assert.ok(approvedNotice.attemptId);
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
   assert.ok(!JSON.stringify(record.snapshot).includes(m.title));
   const pdf=await readPdf(h,statement.pdfUrl,cookie);
   const privateText=[m.title,m.matter_number??m.number,'1000.00',cookie===client?'600.00':'400.00'];
   if(cookie===insurer)privateText.push(m.client);
   for(const phrase of privateText)assert.ok(!pdf.text.includes(phrase),phrase);
   assert.equal((await h.request(statement.pdfUrl,undefined,cookie===client?insurer:client)).status,404);
  }
  await h.restart();
  await detail(client,40000,0,40000,'unpaid');
  await detail(insurer,60000,60000,0,'paid');
  const archive=await (await h.request('/api/satchel/backup',undefined,h.owner)).text(),restored=await harness();
  try{
   await restored.json('/restore',{archive,confirm:'RESTORE'},restored.owner);
   const restoredSplit=await restored.json(path,undefined,restored.owner);
   assert.deepEqual(restoredSplit,await h.json(path,undefined,h.owner));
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

  const collision=await open(h,'Name matching a payer email',insurerEmail);
  const collisionPath='/matters/'+collision.id;
  await h.json(collisionPath+'/access',{email:'billing@example.test'},h.owner);
  const ordinary=await approvedBill(h,collision,20000,'Ordinary invoice for a different company');
  await h.json('/invoices/issue',{bills:[{id:ordinary.id,revision:ordinary.revision}]},h.owner);
  await h.json('/offline-payments/'+resubmitted.id+'/actions',{requestKey:'credit-to-unrelated-client',kind:'allocate',
   reason:'Unrelated client name matches the insurer email',allocations:[{billId:ordinary.id,cents:1000}]},billing,409);
  await h.json('/offline-payments',{...payment,requestKey:'ambiguous-payer',allocations:undefined,oldestFirst:true},billing,409);
  const ordinaryReceipt=await h.json('/offline-payments',{...payment,requestKey:'ordinary-receipt',cents:1000,
   allocations:[{billId:ordinary.id,cents:1000}]},billing);
  assert.equal(ordinaryReceipt.allocations[0].bill_id,ordinary.id);
  assert.equal((await h.json('/offline-payments/'+resubmitted.id,undefined,billing)).creditCents,1000);

  const restrictedAccount=await h.json('/trust/accounts',{name:'Restricted operating register',kind:'operating',bankReference:'Restricted statement'},h.owner);
  const source=await h.json(collisionPath+'/documents',{name:'Opening balance.txt',mime:'text/plain',
   contentBase64:Buffer.from('Opening balance evidence').toString('base64'),visibility:'matter'},h.owner);
  const officerEmail='officer@example.test';
  await h.json('/team',{email:officerEmail,name:'Trust officer',role:'trust_officer'},h.owner);
  await h.json('/team/invite',{email:officerEmail},h.owner);
  await h.json(collisionPath+'/access',{email:officerEmail},h.owner);
  await h.json('/trust/openings',{accountId:restrictedAccount.id,documentId:source.id,cents:0,statementDate:'2026-10-01',note:'Statement from the separate matter'},await h.login(officerEmail));
  await h.json(collisionPath+'/wall',{custodianEmail:'owner@example.test',members:[],reason:'Restrict access to the bank document',revision:null},h.owner);
  assert.deepEqual((await h.json(path,undefined,billing)).accounts.map(a=>a.id),[account.id]);
  await h.json('/offline-payments',{...payment,payer:clientEmail,requestKey:'inaccessible-operating-account',operatingAccountId:restrictedAccount.id,
   cents:1000,allocations:[{billId:bill.id,cents:1000}]},billing,409);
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

test('BILL-003 billing staff approve percentages, issue and manage a payer check at phone width',async()=>{
 const h=await harness();
 const allowTemplates=Promise.withResolvers();
 let browser;
 try{
  const m=await open(h,'Coverage review','Browser client'),base='/matters/'+m.id;
  await setupInvoicePayers(h,m);
  const billingEmail='billing@example.test';
  await h.json('/team',{email:billingEmail,name:'Billing clerk',role:'billing'},h.owner);
  await h.json('/team/invite',{email:billingEmail},h.owner);
  await h.json(base+'/access',{email:billingEmail},h.owner);
  const billing=await h.login(billingEmail);
  await h.json('/invoice-numbering',scheme(),h.owner);
  const template=await h.json('/invoice-templates',invoiceTemplate(),h.owner);
  await h.json('/trust/accounts',{name:'Check deposit account',kind:'operating',bankReference:'Synthetic register'},h.owner);
  const bill=await approvedBill(h,m,100000,'Coverage services');
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,args:['--no-sandbox','--use-mock-keychain','--password-store=basic']});
  async function loginPage(cookie){
   const context=await browser.newContext({viewport:{width:390,height:844},ignoreHTTPSErrors:true});
   await context.addCookies(cookie.split('; ').map(pair=>{
    const separator=pair.indexOf('=');
    return {name:pair.slice(0,separator),value:pair.slice(separator+1),url:h.origin,secure:true};
   }));
   const page=await context.newPage();page.setDefaultTimeout(15000);return page;
  }
  const owner=await loginPage(h.owner);
  await owner.goto(h.origin+'/setup');
  if(owner.url().includes('/setup')){
   await owner.getByLabel('Your name').fill('Principal');
   await owner.getByRole('checkbox').check();
   await owner.getByRole('button',{name:'Finish setup'}).click();
   await owner.waitForURL(/\/app/);
  }
  const page=await loginPage(billing);
  await page.route('**/api/satchel/invoice-templates',async route=>{
   await allowTemplates.promise;
   await route.continue();
  });
  await page.goto(h.origin+'/app');
  const shares=page.locator('details[aria-label="Invoice payer shares"]');
  const notice=text=>page.getByRole('status').getByText(text,{exact:true}).waitFor();
  await shares.getByText('Split invoice between client and insurer',{exact:true}).click();
  await shares.getByLabel('Share calculation').selectOption('percentage');
  await shares.getByLabel('Client portal email').fill(clientEmail);
  await shares.getByLabel('Insurer portal email').fill(insurerEmail);
  await shares.getByLabel('Client share (%)').fill('40');
  await shares.getByLabel('Insurer share (%)').fill('60');
  await shares.getByLabel('Reviewed agreement reference').fill('Reviewed exact coverage shares');
  await shares.getByRole('checkbox').check();
  await shares.getByRole('button',{name:'Approve payer shares',exact:true}).click();
  await notice('Payer shares approved for this invoice');
  const issueButton=page.getByRole('button',{name:'Issue exact approved invoice',exact:true});
  try{assert.equal(await issueButton.isDisabled(),true,'Issuance waits for the reviewed template selection');}
  finally{allowTemplates.resolve();}
  const [issued]=await Promise.all([
   page.waitForResponse(r=>new URL(r.url()).pathname==='/api/satchel/invoices/issue'&&r.request().method()==='POST',{timeout:60000}),
   issueButton.click(),
  ]);
  assert.equal(issued.request().postDataJSON().bills[0].templateId,template.id);
  assert.equal(issued.status(),200,(await issued.json()).error);
  await notice('Invoice issued; exact reviewed PDF retained');

  const summary=shares.getByText('Approved payer shares',{exact:true});
  await summary.waitFor();
  if(await shares.getAttribute('open')===null)await summary.click();
  const receipt=shares.locator('details',{hasText:'Record operating receipt'});
  await receipt.locator('summary').click();
  assert.equal(await receipt.getByLabel('Receipt payer').inputValue(),'');
  await receipt.getByLabel('Receipt payer').selectOption(bill.id+':'+insurerEmail);
  await receipt.getByLabel('Received amount (USD cents)').fill('60000');
  await receipt.getByLabel('Apply to invoice (USD cents)').fill('60000');
  await receipt.getByLabel('Check, wire, or receipt reference').fill('Insurer check 467');
  await receipt.getByRole('button',{name:'Record operating receipt',exact:true}).click();
  await notice('Operating receipt recorded');
  const payPath='/app/invoices/'+bill.id+'/pay';
  for(const [email,ownAmount,otherAmount] of [[clientEmail,'$400.00','$600.00'],[insurerEmail,'$600.00','$400.00']]){
   const payer=await loginPage(await h.login(email));
   await payer.goto(h.origin+payPath);
   const panel=payer.getByRole('region',{name:'Invoice payment'});
   await panel.getByText('Your share',{exact:true}).waitFor();
   assert.ok((await panel.innerText()).includes(ownAmount));
   assert.ok(!(await panel.innerText()).includes(otherAmount));
   await panel.getByRole('status').getByText(email===clientEmail?'Awaiting payment':'Paid',{exact:true}).waitFor();
  }
  await page.reload();
  await shares.getByText('Approved payer shares',{exact:true}).click();
  const retained=shares.locator('details',{hasText:'Insurer check 467'});
  await retained.locator('summary').first().click();
  const correction=retained.getByLabel('Receipt correction',{exact:true});
  await correction.locator('option[value="credit"]').waitFor({state:'attached'});
  assert.match(await correction.locator('option[value="credit"]').innerText(),/payer credit/);
  await correction.selectOption('bounce');
  await retained.getByLabel('Receipt correction reason').fill('The operating bank returned this check');
  await retained.getByRole('button',{name:'Record receipt correction',exact:true}).click();
  await notice('Receipt correction recorded; collected revenue refreshed');
  const insurerDue=shares.getByText(/^Insurer ·.*\$600\.00 due$/);
  await insurerDue.waitFor({state:'attached'});
  if(await shares.getAttribute('open')===null)await summary.click();
  await insurerDue.waitFor();
  await shares.getByText(/^Client ·.*\$400\.00 due$/).waitFor();
 }finally{allowTemplates.resolve();await browser?.close();await h.close();}
});
