import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {chromium} from '@playwright/test';
import {harness,open} from './harness.mjs';
import {scheme} from './invoice-numbering-fixture.mjs';

for(const width of [390])test(`TIME-006 reconcile a receipt-backed expense, approve a markup and issue the taxed invoice at ${width}px`,async()=>{
 const h=await harness(),browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']});
 try{
  const m=await open(h,'Harper estate administration','Harper family','Elm Trustee'),context=await browser.newContext({viewport:{width,height:1000},ignoreHTTPSErrors:true,acceptDownloads:true}),page=await context.newPage(),errors=[];
  const base='/matters/'+m.id;
  const tax=await h.json(base+'/tax-rules',{state:'NY',jurisdiction:'Reviewed expense locality',reference:'Synthetic accountant review',reviewed:true,rounding:'half_up',service:{eligibility:'exempt',ratePpm:0,reference:'Synthetic service exemption'},expense:{eligibility:'taxable',ratePpm:50000,reference:'Synthetic expense treatment'}},h.owner);
  await h.json('/invoice-numbering',scheme(),h.owner);
  page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(String(e)));
  await page.goto(h.origin+'/signin');await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByRole('button',{name:'Email a sign-in link'}).click();await page.getByText('a sign-in link is on its way').waitFor();
  const mail=h.mails.at(-1),link=(mail.text??mail.html).match(/https:\/\/[^\s"<]+\/auth\/confirm\?token=[^\s"&<]+/)[0];await page.goto(link);await page.getByRole('button',{name:'Confirm',exact:true}).click();await page.waitForURL(/\/setup|\/app/);
  if(page.url().includes('/setup')){await page.getByLabel('Your name').fill('Avery Barton');await page.getByRole('checkbox').check();await page.getByRole('button',{name:'Finish setup'}).click();await page.waitForURL(/\/app/);}
  const tab=async name=>page.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name,exact:true}).click();
  await tab('Documents');await page.getByLabel('Current matter').selectOption(m.id);
  const receipt=Buffer.from('County Court receipt 8841: estate filing fee USD 125.00');
  await page.getByLabel('Original file').setInputFiles({name:'court-filing-8841.txt',mimeType:'text/plain',buffer:receipt});await page.getByRole('button',{name:'Save original',exact:true}).click();await page.getByRole('status').getByText('Original saved; version history retained',{exact:true}).waitFor();
  await tab('Time & bills');
  const form=page.locator('form',{has:page.getByRole('button',{name:'Record entry',exact:true})});
  await form.getByLabel('Entry type').selectOption('disbursement');await form.getByLabel('Date',{exact:true}).fill('2026-10-20');await form.getByLabel('Description',{exact:true}).fill('Estate filing advanced by firm');await form.getByLabel('Amount (USD cents)').fill('12500');await form.getByLabel('Expense category').selectOption('advanced_cost');await form.getByLabel('Vendor',{exact:true}).fill('County Court');await form.getByLabel('Vendor reference',{exact:true}).fill('Court receipt 8841');await form.getByLabel('Accounting code').fill('Advanced client costs');await form.getByLabel('Imported reference system (optional)').fill('InfoTrack imported report');await form.getByLabel('Imported reference ID (optional)').fill('filing-8841');
  await form.getByLabel('Receipt (optional)').selectOption({label:'court-filing-8841.txt · court-filing-8841.txt · version 1'});
  const shot=async(name,locator)=>{assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth),0);if(process.env.SATCHEL_SCREENSHOTS){await mkdir(process.env.SATCHEL_SCREENSHOTS,{recursive:true});await locator.screenshot({path:`${process.env.SATCHEL_SCREENSHOTS}/${width}-${name}.png`});}};
  await shot('expense-form',form);
  await form.getByRole('button',{name:'Record entry',exact:true}).click();await page.getByRole('status').getByText('Entry recorded',{exact:true}).waitFor();
  const panel=page.locator('section.panel',{has:page.getByRole('heading',{name:'Expense provenance',exact:true})});await panel.getByText('Estate filing advanced by firm · $125.00',{exact:true}).waitFor();
  const [file]=await Promise.all([page.waitForEvent('download'),panel.getByRole('link',{name:'Download receipt · version 1',exact:true}).click()]);const chunks=[];for await(const c of await file.createReadStream())chunks.push(c);assert.deepEqual(Buffer.concat(chunks),receipt);
  // The unchanged source reference reconciles to the same entry, even from UI.
  await Promise.all([page.waitForResponse(r=>r.url().endsWith('/billing')&&r.status()===200),form.getByRole('button',{name:'Record entry',exact:true}).click()]);
  await panel.getByText('Estate filing advanced by firm · $125.00',{exact:true}).waitFor();assert.equal(await panel.locator('article.record').count(),1);
  await form.getByLabel('Expense category').selectOption('overhead');await form.getByLabel('Description',{exact:true}).fill('Office stationery');await form.getByLabel('Imported reference ID (optional)').fill('office-120');await form.getByLabel('Receipt (optional)').selectOption('');
  await form.getByRole('button',{name:'Record entry',exact:true}).click();await panel.getByText('Office stationery · $125.00',{exact:true}).waitFor();
  const unbilled=page.locator('section.panel',{has:page.getByRole('heading',{name:'Unbilled work',exact:true})});assert.equal(await unbilled.getByRole('row').count(),2);await unbilled.getByRole('row',{name:/Estate filing advanced by firm/}).waitFor();assert.equal(await unbilled.getByRole('row',{name:/Office stationery/}).count(),0);
  await shot('expense-provenance',panel);
  const entries=(await h.json('/matters/'+m.id+'/billing',undefined,h.owner)).entries;assert.equal(entries.length,2);assert.equal(entries.find(e=>e.expense.sourceId==='office-120').billable,false);assert.equal(entries.find(e=>e.expense.sourceId==='filing-8841').expense.receipt.version,1);
  await page.reload();await tab('Time & bills');await panel.getByText('Office stationery · $125.00',{exact:true}).waitFor();assert.equal(await panel.locator('article.record').count(),2);assert.deepEqual(errors,[]);
  const expense=panel.locator('article.record').filter({hasText:'Estate filing advanced by firm'}),office=panel.locator('article.record').filter({hasText:'Office stationery'});
  assert.equal(await office.getByText('Approve expense markup',{exact:true}).count(),0);
  await expense.getByText('Approve expense markup',{exact:true}).click();
  async function approveMarkup(percent,reference){
   await expense.getByLabel('Markup percentage').fill(percent);await expense.getByLabel('Markup review reference').fill(reference);
   await expense.getByRole('button',{name:'Approve markup',exact:true}).click();
   await page.getByRole('status').getByText('Expense markup approved',{exact:true}).waitFor();
  }
  await approveMarkup('0.10','Counsel reviewed the engagement expense schedule');
  await expense.getByText('Approved markup: $0.13 (0.1%)',{exact:false}).waitFor();
  const approvedEntry=(await h.json(base+'/billing',undefined,h.owner)).entries.find(e=>e.expense.sourceId==='filing-8841');
  assert.deepEqual([approvedEntry.amountCents,approvedEntry.expenseMarkup.markupCents],[12500,13]);
  await unbilled.getByRole('row',{name:/Estate filing advanced by firm.*\$125.13/}).waitFor();
  await unbilled.getByLabel('Bill title').fill('Reviewed estate expenses');
  await unbilled.getByRole('button',{name:'Prepare bill from all unbilled work'}).click();
  const bill=page.locator('.bill-packages article.record').filter({hasText:'Reviewed estate expenses'});
  await bill.getByText('Original expense cost: $125.00 · Expense markup: $0.13',{exact:true}).waitFor();
  assert.equal(await bill.getByText('Office stationery',{exact:false}).count(),0);
  await bill.getByText('Review exact tax calculation',{exact:true}).click();
  await bill.getByLabel('Immutable reviewed tax rule').selectOption(tax.id);
  await bill.getByRole('button',{name:'Calculate tax for this revision'}).click();
  await bill.getByLabel('Reviewed tax calculation').selectOption({label:'Reviewed expense locality · $6.26 tax · $131.39 total · owner@example.test'});
  await bill.getByLabel('Review note',{exact:true}).fill('Reviewed original expense, approved markup and applicable tax');
  await bill.getByRole('button',{name:'Approve exact bill'}).click();
  await bill.getByText('Before tax: $125.13 · Tax: $6.26',{exact:false}).waitFor();
  await bill.getByRole('button',{name:'Issue exact approved invoice'}).click();
  const pdfLink=bill.getByRole('link',{name:'Download issued PDF',exact:true});
  const [issued]=await Promise.all([page.waitForEvent('download'),pdfLink.click()]);
  async function downloadBytes(download){const chunks=[];for await(const chunk of await download.createReadStream())chunks.push(chunk);return Buffer.concat(chunks);}
  const pdf=await downloadBytes(issued),{getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const parsing=getDocument({data:Uint8Array.from(pdf),useSystemFonts:false});
  try{
   const rendered=(await(await(await parsing.promise).getPage(1)).getTextContent()).items.map(item=>item.str).join(' ');
   for(const label of ['Original expense cost USD 125.00','Expense markup USD 0.13','Subtotal USD 125.13','Tax USD 6.26','Total USD 131.39'])assert.ok(rendered.includes(label),label);
   assert.ok(!rendered.includes('Office stationery'));
  }finally{await parsing.destroy();}
  const [csvFile]=await Promise.all([page.waitForEvent('download'),bill.getByRole('button',{name:'Download reviewed CSV'}).click()]);
  const csv=await downloadBytes(csvFile);
  assert.match(csv.toString(),/"Original cost USD cents".*"Billed markup USD cents"/);
  assert.match(csv.toString(),/"12500","10","13","13"/);
  const issuedBill=(await h.json(base+'/billing',undefined,h.owner)).bills[0];
  assert.deepEqual(issuedBill.snapshot.lines.map(line=>line.sourceId),[approvedEntry.id]);
  await h.json('/entries/'+approvedEntry.id+'/markup',{revision:approvedEntry.revision,priorApprovalId:approvedEntry.expenseMarkup.id,rateBps:200,reference:'Attempt to revise reserved expense'},h.owner,409);
  await h.json('/invoices/'+issuedBill.id+'/void',{revision:issuedBill.revision,reason:'Release the expense for corrected rebilling'},h.owner);
  await h.json('/entries/'+approvedEntry.id+'/edit',{revision:approvedEntry.revision,description:'Estate filing advanced and reconciled',reason:'Clarify expense narrative'},h.owner);
  await page.reload();await tab('Time & bills');
  const released=panel.locator('article.record').filter({hasText:'Estate filing advanced and reconciled'});
  await released.getByText('Approve expense markup',{exact:true}).click();
  await released.getByLabel('Markup percentage').fill('2');
  await released.getByLabel('Markup review reference').fill('Counsel reviewed the revised engagement expense schedule');
  await released.getByRole('button',{name:'Approve markup',exact:true}).click();
  await released.getByText('Approved markup: $2.50 (2%)',{exact:false}).waitFor();
  await released.getByText('Revise expense markup',{exact:true}).click();
  await released.getByLabel('Markup percentage').fill('0');
  await released.getByLabel('Markup review reference').fill('Counsel withdrew the markup before rebilling');
  await released.getByRole('button',{name:'Approve markup',exact:true}).click();
  await released.getByText('Markup cleared',{exact:false}).waitFor();
  await unbilled.getByRole('row',{name:/Estate filing advanced and reconciled.*\$125\.00/}).waitFor();
  const [retained]=await Promise.all([page.waitForEvent('download'),pdfLink.click()]);
  assert.deepEqual(await downloadBytes(retained),pdf);
  const retainedCsv=await h.request('/api/satchel/bills/'+issuedBill.id+'/export',undefined,h.owner);
  assert.equal(retainedCsv.status,200);assert.deepEqual(Buffer.from(await retainedCsv.arrayBuffer()),csv);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();await h.close();}
});
