import assert from 'node:assert/strict';
import {test} from 'node:test';
import {chromium} from '@playwright/test';
import {harness,open} from './harness.mjs';
import {exemptTaxReview,selectExemptTax} from './tax-fixture.mjs';
import {authorizeAgent} from './agent-fixture.mjs';
import {foundation} from './trust-fixture.mjs';
import {reviewed,scheme} from './invoice-numbering-fixture.mjs';

test('AGENT-006 reports confirmed work until a live invoice covers it and reopens it on void',async()=>{
 const h=await harness();
 try{
  const m=await open(h),other=await open(h,'Other matter','Other client','Other party'),path='/matters/'+m.id;
  const input={kind:'time',date:'2026-10-01',description:'Review client correspondence',minutes:60,rateCents:25000};
  const entry=await h.json(path+'/entries',input,h.owner);
  await h.json(path+'/entries',{...input,description:'Nonbillable administration',billable:false},h.owner);
  await h.json('/matters/'+other.id+'/entries',{...input,description:'Work for the other client'},h.owner);
  const review=async()=>(await h.json(path+'/billing',undefined,h.owner)).workToCash.unbilledWork;
  const gap={entryId:entry.id,date:input.date,description:input.description,billId:null};
  assert.deepEqual(await review(),[gap]);

  const draft=await h.json(path+'/bills',{title:'October work',date:input.date,entryIds:[entry.id]},h.owner);
  assert.deepEqual(await review(),[{...gap,billId:draft.id}]);
  const approve='/bills/'+draft.id+'/approve';
  const approved=await h.json(approve,{revision:draft.revision,reviewNote:'Counsel confirmed the exact work',taxReviewId:await exemptTaxReview(h,approve)},h.owner);
  assert.deepEqual(await review(),[]);

  await h.json('/bills/'+draft.id+'/void',{revision:approved.revision,reason:'Rebill to the correct payer'},h.owner);
  assert.deepEqual(await review(),[gap]);

  await h.json('/invoice-numbering',scheme(),h.owner);
  const replacement=await h.json(path+'/bills',{title:'Numbered October invoice',date:input.date,entryIds:[entry.id]},h.owner);
  const reviewedReplacement=await reviewed(h,m,replacement);
  assert.deepEqual(await review(),[{...gap,billId:replacement.id}]);
  await h.json('/invoices/issue',{bills:[{id:replacement.id,revision:reviewedReplacement.revision}]},h.owner);
  assert.deepEqual(await review(),[]);
 }finally{await h.close();}
});

test('AGENT-006 Billing links both gaps and clears them through invoice approval and matching receipts at 1440 and 390 pixels',async()=>{
 const h=await harness(),browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,args:['--no-sandbox','--use-mock-keychain','--password-store=basic']});
 try{
  const {m,other,operating}=await foundation(h),path='/matters/'+m.id,settlements=path+'/settlements',date='2026-10-01';
  const entry=await h.json(path+'/entries',{kind:'time',date,description:'Review settlement correspondence',minutes:60,rateCents:25000},h.owner);
  const terms=await h.json(settlements+'/terms',{previousVersion:0,reviewed:true,feeBasis:'gross',reference:'Retainer section 7',earningEvidence:'Executed release',outcomes:[{name:'Settlement',bps:2500}]},h.owner);
  const statement=await h.json(settlements+'/statements',{previousVersion:0,termsId:terms.id,outcome:'Settlement',grossCents:100000,reference:'Signed release',earnedConfirmed:true,earningEvidence:'The signed release was received',allocations:[],referrals:[]},h.owner);
  await h.json('/settlement-policy',{previousVersion:0,solePractitionerEnabled:true,reason:'Principal serves as counsel and trust officer',scope:'Firm settlement approvals'},h.owner);
  const approveSettlement=capacity=>h.json(settlements+'/approve',{statementId:statement.id,capacity,note:'Exact settlement and fee reviewed'},h.owner);
  await approveSettlement('counsel');
  const review=async()=>(await h.json(path+'/billing',undefined,h.owner)).workToCash;
  assert.deepEqual((await review()).settlementFees,[]);
  await approveSettlement('finance');

  const key=await h.json('/keys',{label:'Work and cash review'},h.owner),{auth}=await authorizeAgent(h,key,m.id);
  assert.deepEqual((await h.json('/agent/matters/'+m.id,undefined,'',200,auth)).billing.workToCash,await review());
  await h.json('/agent/matters/'+other.id,undefined,'',403,auth);
  await h.json(settlements+'/approve',{statementId:statement.id,capacity:'finance',note:'Attempted agent approval'},'',401,auth);
  await h.json('/trust/transfers',{billId:'unapproved'},'',401,auth);

  const lawyerEmail='review-counsel@example.test';
  const role=await h.json('/roles',{name:'Counsel without bank access',permissions:{rates:'all',bank:'balances',reports:'firm',contacts:'write',documents:'write',billing:'write',settings:'none'},reason:'Counsel may review billing without reading operating receipt amounts'},h.owner);
  await h.json('/team',{email:lawyerEmail,name:'Review Counsel',role:'lawyer',customRoleId:role.id},h.owner);
  await h.json('/team/invite',{email:lawyerEmail},h.owner);
  const lawyer=await h.login(lawyerEmail);
  await h.json(path+'/billing',undefined,lawyer,404);
  await h.json(path+'/access',{email:lawyerEmail},h.owner);
  await h.json(settlements,undefined,lawyer,403);
  const restricted=(await h.json(path+'/billing',undefined,lawyer)).workToCash;
  assert.deepEqual(restricted,{unbilledWork:(await review()).unbilledWork,settlementFees:null});

  const context=await browser.newContext({viewport:{width:1440,height:1000},ignoreHTTPSErrors:true}),page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(String(error)));
  page.setDefaultTimeout(15000);
  await page.goto(h.origin+'/signin');
  await page.getByLabel('Email',{exact:true}).fill('owner@example.test');
  await page.getByRole('button',{name:'Email a sign-in link'}).click();
  await page.getByText('a sign-in link is on its way').waitFor();
  const mail=h.mails.at(-1);
  await page.goto((mail.text??mail.html).match(/https:\/\/[^\s"<]+\/auth\/confirm\?token=[^\s"&<]+/)[0]);
  await page.getByRole('button',{name:'Confirm',exact:true}).click();
  await page.waitForURL(/\/setup|\/app/);
  if(page.url().includes('/setup')){
   await page.getByLabel('Your name').fill('Recovery Counsel');
   await page.getByRole('checkbox').check();
   await page.getByRole('button',{name:'Finish setup'}).click();
   await page.waitForURL(/\/app/);
  }

  const panel=page.getByRole('region',{name:'Work-to-cash review'});
  const selectBilling=async()=>{
   await page.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name:'Time & bills',exact:true}).click();
   await page.getByLabel('Current matter').selectOption(m.id);
   await panel.waitFor();
  };
  const done=text=>page.getByRole('status').getByText(text,{exact:true}).waitFor();
  const workLink=panel.getByRole('link',{name:entry.description,exact:true});
  const settlementLink=panel.getByRole('link',{name:'Settlement version 1',exact:true});
  const noWork=panel.getByText('No confirmed billable work is missing from live invoices.');
  const noFee=panel.getByText('No approved settlement fees are missing receipts.');
  const verifyWidth=async()=>{
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth),0);
  };
  await selectBilling();
  for(const width of [1440,390]){
   await page.setViewportSize({width,height:844});
   await workLink.waitFor();
   await settlementLink.waitFor();
   await panel.getByText(/\$250\.00 missing of \$250\.00 approved/).waitFor();
   await verifyWidth();
  }
  for(const [link,target] of [[workLink,'billing-entry-'+entry.id],[settlementLink,'billing-settlement-'+statement.id]]){
   assert.equal(await link.getAttribute('href'),'#'+target);
   await link.click();
   await page.waitForURL(url=>url.hash==='#'+target);
   await page.locator('#'+target).waitFor();
  }
  await page.getByLabel('Current matter').selectOption(other.id);
  await noWork.waitFor();await noFee.waitFor();
  await page.getByLabel('Current matter').selectOption(m.id);
  await workLink.waitFor();await settlementLink.waitFor();

  const workTitle='October correspondence invoice';
  await page.getByLabel('Bill title',{exact:true}).fill(workTitle);
  await page.getByRole('button',{name:'Prepare bill from all unbilled work',exact:true}).click();
  await done('Bill prepared. Review the exact lines below.');
  await panel.getByText(/Bill pending approval or issue/).waitFor();
  const workBill=page.locator('.bill-packages > article.record').filter({hasText:workTitle});
  await selectExemptTax(h,page,workBill);
  await workBill.getByLabel('Review note',{exact:true}).fill('Reviewed exact correspondence time');
  await workBill.getByRole('button',{name:'Approve exact bill',exact:true}).click();
  await done('Bill approved. The reviewed package is ready to export.');
  await noWork.waitFor();await settlementLink.waitFor();

  const receiptPanel=page.getByRole('region',{name:'Collected revenue and commissions'});
  await receiptPanel.locator('summary').getByText('Record operating receipt',{exact:true}).click();
  const recordReceipt=async(billId,cents,reference)=>{
   await receiptPanel.getByLabel('Receipt invoice').selectOption(billId);
   await receiptPanel.getByLabel('Operating deposit account').selectOption(operating.id);
   await receiptPanel.getByLabel('Received amount (USD cents)').fill(String(cents));
   await receiptPanel.getByLabel('Apply to invoice (USD cents)').fill(String(cents));
   await receiptPanel.getByLabel('Check, wire, or receipt reference').fill(reference);
   await receiptPanel.getByRole('button',{name:'Record operating receipt',exact:true}).click();
   await done('Operating receipt recorded');
   await receiptPanel.getByRole('article',{name:'Collected receipt '+reference}).waitFor();
  };
  const billing=async()=>(await h.json(path+'/billing',undefined,h.owner)).bills;
  await recordReceipt((await billing()).find(b=>b.snapshot.title===workTitle).id,25000,'Correspondence check');
  assert.equal((await review()).settlementFees[0].receivedCents,0,'An equal receipt for the same matter and a different invoice does not match');

  await h.json('/invoice-numbering',scheme(),h.owner);
  const draft=await h.json(settlements+'/bill',{statementId:statement.id,reviewed:true,date,trustDraw:'prohibited'},h.owner);
  const approve='/bills/'+draft.id+'/approve';
  await h.json(approve,{revision:draft.revision,reviewNote:'Reviewed the exact earned settlement fee',earnedConfirmed:true,milestoneCompleted:true,earningEvidence:'Reviewed the signed release',taxReviewId:await exemptTaxReview(h,approve)},h.owner);
  await page.reload();await selectBilling();
  await settlementLink.waitFor();
  const feeBillLink=panel.getByRole('link',{name:'Review fee bill'});
  assert.equal(await feeBillLink.getAttribute('href'),'#billing-bill-'+draft.id);
  await feeBillLink.click();
  await page.waitForURL(url=>url.hash==='#billing-bill-'+draft.id);
  await page.locator('#billing-bill-'+draft.id).getByText(/Settlement counsel fee/).first().waitFor();

  await receiptPanel.locator('summary').getByText('Record operating receipt',{exact:true}).click();
  await recordReceipt(draft.id,10000,'First settlement check');
  await panel.getByText(/\$150\.00 missing of \$250\.00 approved · \$100\.00 received/).waitFor();
  await recordReceipt(draft.id,15000,'Second settlement check');
  assert.equal((await billing()).find(b=>b.id===draft.id).issue,null,'The fee was collected before numbered issue');
  for(const width of [390,1440]){
   await page.setViewportSize({width,height:844});
   await noWork.waitFor();await noFee.waitFor();
   await verifyWidth();
  }
  assert.deepEqual(await review(),{unbilledWork:[],settlementFees:[]});
  const source=(await h.json(path+'/revenue',undefined,h.owner)).sources.find(s=>s.reference==='Second settlement check');
  await h.json('/offline-payments/'+source.receiptId+'/actions',{requestKey:'return-settlement-check',kind:'bounce',reason:'Operating bank returned the second settlement check'},h.owner);
  await page.reload();await selectBilling();
  await panel.getByText(/\$150\.00 missing of \$250\.00 approved · \$100\.00 received/).waitFor();
  await noWork.waitFor();
  const feeBill=(await billing()).find(b=>b.id===draft.id);
  await h.json('/invoices/'+draft.id+'/writeoff',{approve:true,revision:feeBill.revision,cents:15000,requestKey:'write-off-returned-check',reason:'Principal approved closing the remaining receivable'},h.owner);
  assert.equal((await review()).settlementFees[0].missingCents,15000,'Writing off the balance does not record a receipt');
  assert.deepEqual(errors,[]);
 }finally{await browser.close();await h.close();}
});
