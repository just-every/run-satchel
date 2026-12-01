import assert from 'node:assert/strict';
import {test} from 'node:test';
import {chromium} from '@playwright/test';
import {harness,open} from './harness.mjs';
import {foundation} from './trust-fixture.mjs';
import {scheme} from './invoice-numbering-fixture.mjs';
import {exemptTaxReview} from './tax-fixture.mjs';
import {invoiceTemplate,setupInvoicePayers} from './invoice-delivery-fixture.mjs';

function shift(day,days) {
 const value=new Date(day+'T12:00:00Z');
 value.setUTCDate(value.getUTCDate()+days);
 return value.toISOString().slice(0,10);
}
const chargePath=m=>'/matters/'+m.id+'/overdue-charges';

test('BILL-014 reviews signed overdue charges, excludes protected balances and retains finance decisions',async()=>{
 const h=await harness();
 try{
  const f=await foundation(h),m=f.m,other=f.other,base=chargePath(m),owner=h.owner;
  const state=(matter=m,asOf='',cookie=owner)=>h.json(chargePath(matter)+(asOf?'?asOf='+asOf:''),undefined,cookie);
  const today=(await state()).today,aged=shift(today,-65),futureMonth=shift(today,35);
  const terms={scope:'matter',kind:'interest',termsDays:30,graceDays:10,rateBps:100,
   agreementReference:'Signed engagement, section 5',signedDate:shift(aged,-1),confirmed:true};
  await h.json(base+'/profile',{...terms,confirmed:false},owner,403);
  await h.json('/invoice-numbering',scheme(),owner);
  async function issue(matter,title,cents,day=aged,templateId){
   const path='/matters/'+matter.id;
   const entry=await h.json(path+'/entries',{kind:'time',date:day,description:title,minutes:60,rateCents:cents},owner);
   const draft=await h.json(path+'/bills',{title,date:day,entryIds:[entry.id]},owner);
   const approve='/bills/'+draft.id+'/approve';
   const bill=await h.json(approve,{revision:draft.revision,reviewNote:'Counsel reviewed earned work',taxReviewId:await exemptTaxReview(h,approve)},owner);
   const result=await h.json('/invoices/issue',{bills:[{id:bill.id,revision:bill.revision,templateId}]},owner);
   return {...bill,number:result.issues[0].number};
  }
  const interest=await issue(m,'Interest invoice',10050),planBill=await issue(m,'Installments invoice',8000);
  const grace=await issue(m,'At end of grace',5000,shift(today,-40));
  const future=await issue(m,'Future invoice',5000,'9999-12-31');
  const uncovered=await issue(other,'Matter with no charge terms',10050);
  const template=await h.json('/invoice-templates',invoiceTemplate(null,{dueDays:30}),owner);
  const branded=await issue(m,'Invoice with later due date',10050,aged,template.id);
  const path='/matters/'+m.id;
  const opening=await h.json('/trust/openings',{accountId:f.account.id,ledgerId:f.ledger.id,cents:30000,
   statementDate:aged,documentId:f.source.id,note:'Separate client funds held in trust'},owner);
  await h.json('/trust/openings/'+opening.id+'/approve',{revision:opening.revision,reviewNote:'Opening trust funds confirmed'},owner);
  const member=async(role)=>{
   const email=[role,'example.test'].join('@');
   await h.json('/team',{email,name:'Charge review '+role,role},owner);
   await h.json('/team/invite',{email},owner);
   const cookie=await h.login(email);
   return {cookie,email};
  };
  const counsel=await member('lawyer'),assistant=await member('assistant'),billing=await member('billing');
  await h.json(base,undefined,counsel.cookie,404);
  for(const user of [counsel,assistant,billing])await h.json(path+'/access',{email:user.email},owner);
  const profile=await h.json(base+'/profile',terms,counsel.cookie);
  await h.json(base+'/profile',terms,counsel.cookie,409);
  await h.json(base+'/profile',{...terms,scope:'client'},counsel.cookie,403);

  const find=(s,b)=>s.invoices.find(i=>i.id===b.id);
  assert.equal(find(await state(other),uncovered).draft,undefined);
  assert.equal(find(await state(),grace).graceThrough,today);
  assert.match(find(await state(),branded).message,/Within payment terms/);
  assert.equal(find(await state(),grace).draft,undefined);
  assert.match(find(await state(),future).message,/Invoice date has not arrived/);
  const draft=find(await state(m,'',billing.cookie),interest).draft;
  assert.equal(draft.profileId,profile.id);
  assert.equal(draft.eligibleCents,10050,'The separate trust balance contributes nothing');
  assert.equal(draft.cents,101,'Half a cent rounds up');

  const latestDue=shift(today,15);
  const plan=await h.json('/bills/'+planBill.id+'/payment-plans',{approve:true,billRevision:planBill.revision,balanceCents:8000,
   startDate:today,reason:'Principal approved current installments',installments:[{dueDate:today,cents:3000},{dueDate:latestDue,cents:5000}]},owner);
  assert.equal(find(await state(),planBill).currentInstallmentsCents,8000);
  assert.match(find(await state(),planBill).message,/Current installments excluded/);
  const partialPlan=find(await state(m,shift(today,1)),planBill);
  assert.equal(partialPlan.currentInstallmentsCents,5000);
  assert.equal(partialPlan.draft.cents,30);
  await h.json('/payment-plans/'+plan.id+'/actions',{kind:'dispute',reason:'Payer disputes the invoice',revision:plan.revision},owner);
  assert.match(find(await state(),planBill).message,/Disputed balance/);

  const parties=await setupInvoicePayers(h,m);
  const recipient=['client','example.test'].join('@');
  await h.json('/providers/mail/review',{termsUrl:'https://www.twilio.com/en-us/legal/tos',confirmed:true},owner);
  await h.json(path+'/stage-profile',{revision:null,lawyerEmail:['owner','example.test'].join('@')},owner);
  const invoiceNotice=await h.json('/client-reminder-templates',{kind:'invoice',confirmed:true,reason:'Approved invoice notice'},owner);
  const appointmentNotice=await h.json('/client-reminder-templates',{kind:'appointment',confirmed:true,reason:'Approved appointment notice'},owner);
  await h.json(path+'/client-reminders',{enabled:true,invoiceTemplate:invoiceNotice.id,appointmentTemplate:appointmentNotice.id,
   maxContacts:5,reason:'Counsel approved reminder authority'},owner);
  const delivery=await h.json('/bills/'+branded.id+'/deliveries',{recipient,payerName:m.client,templateId:template.id},owner);
  const overdueDate=shift(delivery.dueDate,11);
  assert.equal(find(await state(m,overdueDate),branded).draft.cents,101);
  const sequence=await h.json(path+'/collections',{billId:branded.id,recipient,firstDueAt:today+'T00:00:00.000Z',
   steps:[0,7],reason:'Counsel approves exact reminder sequence',confirmed:true},owner);
  const act=(kind)=>h.json('/collections/'+sequence.id+'/actions',{kind,note:'Counsel recorded '+kind},owner);
  await act('dispute');
  await act('promise');
  assert.match(find(await state(m,overdueDate),branded).message,/Disputed balance/);
  await act('clear');
  assert.equal(find(await state(m,overdueDate),branded).draft.cents,101);
  assert.ok(parties.client);

  const decide=(draft,decision,reason,cookie=owner,status=200,target=base)=>h.json(target+'/decisions',
   {billId:draft.billId,reviewId:draft.reviewId,decision,reason},cookie,status);
  await decide(draft,'waived','Client requested a waiver',assistant.cookie,403);
  await decide(draft,'waived','Client requested a waiver',billing.cookie,403);
  await decide(draft,'posted','Principal approved the exact monthly charge',owner,404,chargePath(other));
  await decide(draft,'posted','',owner,400);
  const reason='Principal approved the exact monthly charge';
  const results=await Promise.all([decide(draft,'posted',reason),decide(draft,'posted',reason)]);
  assert.equal(results[0].id,results[1].id,'Concurrent replay posts once');
  await decide(draft,'waived','Conflicting decision',owner,409);
  const paymentPath='/portal/invoices/'+interest.id+'/payment';
  assert.equal((await h.json(paymentPath,undefined,owner)).dueCents,10151);
  const before=find(await state(m,futureMonth),interest).draft;
  assert.equal(before.cents,101,'Posted charges never enter the interest base');
  const receipt=(bill,cents,key)=>h.json('/offline-payments',{requestKey:key,payer:m.client,method:'check',
   reference:'synthetic-satchel-'+key,receivedDate:today,depositDate:today,operatingAccountId:f.operating.id,
   cents,purpose:'operating',allocations:[{billId:bill.id,cents}]},owner);
  await receipt(interest,5000,'interest-partial');
  const after=find(await state(m,futureMonth),interest).draft;
  assert.equal(after.eligibleCents,5050);
  assert.equal(after.cents,51);
  assert.equal((await h.json(paymentPath,undefined,owner)).dueCents,5151);
  await decide(after,'posted','Forecast cannot be posted',owner,409);

  const stale=await issue(m,'Balance changes after review',10050);
  const staleDraft=find(await state(),stale).draft;
  await receipt(stale,4000,'interest-stale');
  await decide(staleDraft,'posted','Old balance review',owner,409);
  assert.equal(find(await state(),stale).draft.cents,61);

  const sibling=await open(h,'Second file under client terms',m.client,'Separate opposing party');
  const siblingBill=await issue(sibling,'Flat charge under client terms',20000);
  await h.json(base+'/profile',{...terms,scope:'client',kind:'late_fee',feeCents:725},owner);
  assert.equal(find(await state(sibling),siblingBill).draft.cents,725);
  assert.equal(find(await state(),stale).draft.kind,'interest','Matter terms override client terms');
  await reviewScreen(h,sibling,siblingBill);
  const waived=find(await state(sibling),siblingBill).history[0];
  assert.equal(waived.decision,'waived');
  assert.equal(waived.cents,725);
  assert.equal(waived.reason,'Principal approved a one-time courtesy waiver');
  assert.equal(find(await state(sibling,futureMonth),siblingBill).draft,undefined,'Flat fee stays decided');
  assert.equal((await h.json('/portal/invoices/'+siblingBill.id+'/payment',undefined,owner)).dueCents,20000);

  await h.restart();
  assert.equal(find(await state(),interest).history.length,1);
  const archive=await(await h.request('/api/satchel/backup',undefined,owner)).text();
  const target=await harness();
  try{
   await target.json('/restore',{archive,confirm:'RESTORE'},target.owner);
   const restored=await target.json(chargePath(sibling),undefined,target.owner);
   assert.equal(find(restored,siblingBill).history[0].id,waived.id);
  }finally{await target.close();}
 }finally{await h.close();}
});

async function reviewScreen(h,m,bill){
 const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  args:['--no-sandbox','--use-mock-keychain','--password-store=basic']});
 try{
  const context=await browser.newContext({viewport:{width:1440,height:1000},ignoreHTTPSErrors:true});
  await context.addCookies(h.owner.split('; ').map(cookie=>{
   const equal=cookie.indexOf('=');
   return {name:cookie.slice(0,equal),value:cookie.slice(equal+1),url:h.origin,secure:true};
  }));
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(String(error)));
  page.setDefaultTimeout(20000);
  await page.goto(h.origin+'/app');
  if(page.url().includes('/setup')){
   await page.getByLabel('Your name').fill('Avery Barton');
   await page.getByRole('checkbox').check();
   await page.getByRole('button',{name:'Finish setup'}).click();
  }
  await page.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name:'Time & bills',exact:true}).click();
  await page.getByLabel('Current matter').selectOption(m.id);
  const panel=page.getByRole('region',{name:'Overdue interest and late fees'});
  const row=panel.getByRole('article',{name:'Invoice '+bill.number+' charges'});
  await row.getByText('Draft · Flat late fee · $7.25',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth),0);
  await page.setViewportSize({width:390,height:844});
  await panel.getByText('Record signed payment terms',{exact:true}).click();
  await panel.getByLabel('Signed agreement reference').waitFor();
  await panel.getByText('Record signed payment terms',{exact:true}).click();
  await row.getByLabel('Finance decision',{exact:true}).selectOption('waived');
  await row.getByLabel('Finance decision reason').fill('Principal approved a one-time courtesy waiver');
  await row.getByRole('button',{name:'Record finance decision'}).click();
  await row.getByText('Waived · Flat late fee · $7.25',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth),0);
  assert.deepEqual(errors,[]);
  await context.close();
 }finally{await browser.close();}
}
