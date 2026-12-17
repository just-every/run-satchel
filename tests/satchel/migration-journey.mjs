import {smokeballFixture} from './smokeball-migration-flow.mjs';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setupMove,csvRows,clioTrustControls} from './migration-fixture.mjs';
import {designate} from './trust-fixture.mjs';
import {invoiceTemplate,setupInvoicePayers} from './invoice-delivery-fixture.mjs';
import {section,view} from './workspace-nav.mjs';
const form=(scope,name)=>scope.locator('form',{has:(typeof scope.page==='function'?scope.page():scope).getByRole('button',{name,exact:true})});
const tab=async(page,name)=>{await section(page,name);await page.getByRole('heading',{level:1,name,exact:true}).waitFor();};

export async function provePracticePantherMoveInUi(h, page, shot) {
  await tab(page, 'Move in');
  const source = page.getByRole('combobox', { name: 'Matter CSV source', exact: true });
  await source.selectOption('practicepanther');
  const panel = page.locator('section.panel').filter({ has: page.getByRole('heading', { name: 'PracticePanther matters', exact: true }) });
  const fixture = await readFile(new URL('../../fixtures/practicepanther-matters.csv', import.meta.url));
  await panel.getByLabel('Matters CSV', { exact: true }).setInputFiles({ name: 'practicepanther-matters.csv', mimeType: 'text/csv', buffer: fixture });
  await panel.getByRole('button', { name: 'Preview matters', exact: true }).click();
  await panel.getByText('0 already imported · 12 pending · 18 source rows', { exact: true }).waitFor();
  await panel.getByText('Columns retained in provenance only: Closed Date, Matter Tags', { exact: true }).waitFor();
  await panel.getByText(/Source close date 2025-01-14 \(retained in provenance\)/).waitFor();
  await panel.getByRole('alert').filter({ hasText: 'Close' }).first().waitFor();
  assert.equal(await panel.getByRole('button', { name: 'Search conflicts for PP-0056', exact: true }).count(), 0);
  await shot('practicepanther-preview');
  await panel.getByLabel('Adverse party for PP-0041', { exact: true }).fill('Bell Orchard Holdings');
  await panel.getByRole('button', { name: 'Search conflicts for PP-0041', exact: true }).click();
  const review = form(panel, 'Import reviewed matter PP-0041');
  await review.getByLabel('Conflict conclusion and any clearance', { exact: true }).fill('Principal reviewed the source and completed the conflict review.');
  await review.getByRole('checkbox').check();
  await review.getByRole('button', { name: 'Import reviewed matter PP-0041', exact: true }).click();
  await panel.getByText('1 already imported · 11 pending · 18 source rows', { exact: true }).waitFor();
  await source.selectOption('clio');
  const item = page.locator('article.record').filter({ has: page.getByText('practicepanther-matters.csv', { exact: true }) });
  await item.getByRole('button', { name: 'Resume from original CSV', exact: true }).click();
  await page.getByRole('status').getByText('Original CSV loaded.', { exact: false }).waitFor();
  assert.equal(await source.inputValue(), 'practicepanther');
  await panel.getByRole('button', { name: 'Verify existing import', exact: true }).click();
  await page.getByRole('status').getByText('Existing matter retained', { exact: false }).waitFor();
  const imported = (await h.json('/state', undefined, h.owner)).matters.filter(matter => matter.matter_number === 'PP-0041');
  assert.equal(imported.length, 1);
  assert.equal(imported[0].client, 'Mélo & Sons, LLC');
}

export async function proveWholeFirmMoveInUi(h,page,shot){
 const p=await setupMove(h),original=structuredClone(p.files.find(f=>f.id==='original-2'));p.files=p.files.filter(f=>f.id!=='original-2');await designate(h);
 await tab(page,'Move in');
 const panel=page.locator('section.panel').filter({has:page.getByRole('heading',{name:'Whole firm move',exact:true})});
 const preview=async()=>{await panel.getByRole('button',{name:'Preview whole firm move',exact:true}).click();await panel.getByRole('heading',{name:'Review package',exact:true}).waitFor();};
 await panel.getByLabel('Prepared migration package',{exact:true}).setInputFiles({name:'synthetic-satchel-package.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(p))});
 await preview();const initialErrors=await panel.getByRole('alert').allTextContents();assert.ok(initialErrors.some(e=>e.includes('unmatched contacts identity missing-client')));assert.ok(initialErrors.some(e=>e.includes('missing original original-2')));assert.equal(await panel.getByRole('button',{name:'Commit reviewed package',exact:true}).isDisabled(),true);
 await shot('migration-repair');
 await panel.getByLabel('Repair client for 2020-C1',{exact:true}).selectOption('client-1');await preview();
 await panel.getByLabel('Supply missing original original-2',{exact:true}).setInputFiles({name:original.name,mimeType:'text/plain',buffer:Buffer.from(original.contentBase64,'base64')});await preview();
 assert.equal(await panel.getByRole('alert').count(),0);assert.equal(await panel.getByRole('row').filter({has:page.getByRole('rowheader',{name:'matters',exact:true})}).count(),1);
 const repaired=JSON.parse(await panel.getByLabel('Package contents',{exact:true}).inputValue());
 await panel.getByRole('button',{name:'Commit reviewed package',exact:true}).click();await panel.getByRole('heading',{name:'Package checkpoint',exact:true}).waitFor();
 async function apply(records){
  for(let index=0;index<records;index++){
   const search=panel.getByRole('button',{name:'Search conflicts for next matter',exact:true}),trust=panel.getByRole('button',{name:'Approve source trust opening',exact:true});
   if(await search.count()){
    await search.click();const review=form(panel,'Import reviewed source matter');await review.getByLabel('Conflict conclusion and clearance',{exact:true}).fill('Principal reviewed all source relationships and every conflict match.');await review.getByLabel('I reviewed the source matter, every match and my authority to open it.',{exact:true}).check();await review.getByRole('button',{name:'Import reviewed source matter',exact:true}).click();
   }else if(await trust.count()){
    const review=form(panel,'Approve source trust opening');await review.getByLabel('Trust source reconciliation approval',{exact:true}).fill('Designated officer checked the exact statement and client allocation.');await review.getByLabel('I approve the exact source-backed client trust opening.',{exact:true}).check();await trust.click();
   }else await panel.getByRole('button',{name:'Apply next source record',exact:true}).click();
   await panel.getByText(new RegExp('^(applying|completed) · '+(index+1)+' of '+records+' records$')).waitFor();
  }
 }
 await apply(21);
 await panel.getByRole('button',{name:'Reconcile whole firm move',exact:true}).click();await panel.getByRole('heading',{name:'Source and native balances',exact:true}).waitFor();assert.equal(await panel.getByRole('alert').count(),0);await panel.getByText('Apply and reconcile a final delta before signing cutover.',{exact:true}).waitFor();
 const job=(await h.json('/migration',undefined,h.owner)).jobs.find(j=>j.account===p.account);
 const delta=structuredClone(repaired);delta.phase='delta';delta.previousFingerprint=job.fingerprint;delta.files=[];delta.counts.notes=2;
 for(const kind of Object.keys(delta.datasets))delta.datasets[kind]=delta.datasets[kind].split('\r\n')[0]+'\r\n';
 delta.trustControls=clioTrustControls(p.trustAccountId,1250);
 delta.datasets.notes=csvRows(['id','matter_id','title','body','occurred_at','visibility','staff_id'],[['note-2','matter-2','Final delta note','Last source change','2020-04-03T12:00:00.000Z','team','staff-1']]);
 await panel.getByLabel('Package contents',{exact:true}).fill(JSON.stringify(delta));await preview();
 await panel.getByText('Uploaded Clio trust controls (2)',{exact:true}).click();
 const uploaded=panel.getByRole('table',{name:'Uploaded Clio trust controls'});
 await uploaded.getByRole('row',{name:/client-1.*matter-1.*Final Clio trust report page 1/}).getByRole('cell',{name:'$1,512.51',exact:true}).waitFor();
 await panel.getByRole('button',{name:'Commit reviewed package',exact:true}).click();await panel.getByText('applying · 0 of 1 records',{exact:true}).waitFor();await apply(1);
 await panel.getByRole('button',{name:'Reconcile whole firm move',exact:true}).click();
 const reconciliation=panel.getByRole('region',{name:'Move reconciliation'});await reconciliation.getByRole('cell',{name:'$4,500.04',exact:true}).first().waitFor();
 const trust=reconciliation.getByRole('table',{name:'Clio trust by client, matter and bank account'});
 await trust.getByRole('row',{name:/client-1.*2020-C1.*Final Clio trust report page 1/}).getByRole('cell',{name:'-$12.50',exact:true}).waitFor();
 await trust.getByRole('row',{name:/client-2.*2020-C2.*Final Clio trust report page 2/}).getByRole('cell',{name:'+$12.50',exact:true}).waitFor();
 assert.equal(await reconciliation.getByRole('alert').count(),2);
 assert.equal(await panel.getByRole('button',{name:'Sign reconciled cutover',exact:true}).count(),0);
 await shot('migration-trust-differences');
 const mismatched=(await h.json('/migration',undefined,h.owner)).jobs.find(j=>j.account===p.account);
 delta.previousFingerprint=mismatched.fingerprint;
 delta.datasets.notes=delta.datasets.notes.split('\r\n')[0]+'\r\n';
 delta.trustControls=clioTrustControls(p.trustAccountId,0,'Corrected Clio trust report');
 await panel.getByLabel('Prepared migration package',{exact:true}).setInputFiles({name:'synthetic-satchel-corrected.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(delta))});
 await preview();await panel.getByRole('button',{name:'Commit reviewed package',exact:true}).click();await panel.getByText('completed · 0 of 0 records',{exact:true}).waitFor();
 await panel.getByRole('button',{name:'Reconcile whole firm move',exact:true}).click();
 await trust.getByRole('cell',{name:/^Corrected Clio trust report page 1\s+CSV line 2$/}).waitFor();
 assert.equal(await reconciliation.getByRole('alert').count(),0);
 const sign=form(panel,'Sign reconciled cutover');await sign.getByLabel('Signed reconciliation declaration',{exact:true}).fill('Principal signs the reviewed final source inventory, originals and cent balances.');await sign.getByLabel('Source counts, originals and balances match after the final delta.',{exact:true}).check();await sign.getByRole('button',{name:'Sign reconciled cutover',exact:true}).click();await panel.getByText(/^Cutover signed ·/).waitFor();await shot('migration-cutover');
 await tab(page,'Matters');await page.getByLabel('Find a matter').fill('2020-C1');await page.getByRole('button',{name:/2020-C1 Source active advice/}).click();await view(page,'Timeline & evidence');
 const history=page.locator('section.panel').filter({has:page.getByRole('heading',{name:'Imported source history',exact:true})});await history.getByText('Historic invoice CLIO-2020-81 · $120.00',{exact:true}).waitFor();
 const [download]=await Promise.all([page.waitForEvent('download'),history.getByRole('link',{name:'Open original invoice PDF',exact:true}).click()]);assert.equal((await readFile(await download.path())).toString('base64'),p.files.find(f=>f.id==='pdf-1').contentBase64);await shot('migration-matter-history');
 const m=(await h.json('/state',undefined,h.owner)).matters.find(m=>m.matter_number==='2020-C1');await setupInvoicePayers(h,m);
 const templates=await h.json('/invoice-templates',undefined,h.owner);await h.json('/invoice-templates',invoiceTemplate(templates.templates.at(-1)?.id??null,{includeTrustBalance:false}),h.owner);
 const recipient=(await h.json('/contacts',undefined,h.owner)).contacts.find(c=>c.name===m.client).emails[0];
 await tab(page,'Time & bills');await view(page,'Bills');await page.getByText('Clio invoice CLIO-2020-81 · $120.00',{exact:true}).waitFor();
 const bill=page.locator('section.bill-packages article.record').filter({has:page.getByText('Clio invoice CLIO-2020-81 · $120.00',{exact:true})});await bill.getByText('Invoice delivery',{exact:true}).click();
 const deliver=form(bill,'Deliver invoice to portal');await deliver.getByLabel('Payer portal email',{exact:true}).fill(recipient);await deliver.getByLabel('Invoice payer name',{exact:true}).fill(m.client);await deliver.getByRole('button',{name:'Deliver invoice to portal',exact:true}).click();await page.getByRole('status').getByText('Branded invoice delivered inside the authenticated portal',{exact:true}).waitFor();const deliveryDetails=bill.locator('details').filter({has:page.getByText('Invoice delivery',{exact:true})});await deliveryDetails.waitFor();if(await deliveryDetails.getAttribute('open')===null)await bill.getByText('Invoice delivery',{exact:true}).click();await bill.getByRole('link',{name:'Download delivered PDF',exact:true}).waitFor();
 const [delivered]=await Promise.all([page.waitForEvent('download'),bill.getByRole('link',{name:'Download delivered PDF',exact:true}).click()]);assert.equal((await readFile(await delivered.path())).toString('base64'),p.files.find(f=>f.id==='pdf-1').contentBase64);await shot('migration-original-delivery');
}

export async function proveMyCaseMoveInUi(h,page,shot){
 const {mycasePackage}=await import('./mycase-migration-flow.mjs'),p=mycasePackage(),original=p.files.pop();
 await tab(page,'Move in');const panel=page.locator('section.panel').filter({has:page.getByRole('heading',{name:'Whole firm move',exact:true})});
 const preview=async()=>{await panel.getByRole('button',{name:'Preview whole firm move',exact:true}).click();await page.getByRole('status').getByText('Package preview complete; no records changed',{exact:true}).waitFor();};
 await panel.getByLabel('Prepared migration package',{exact:true}).setInputFiles({name:'synthetic-satchel-mycase.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(p))});
 await panel.getByLabel('MyCase Full Backup data ZIP',{exact:true}).setInputFiles({name:p.backup.name,mimeType:'application/zip',buffer:Buffer.from(p.backup.contentBase64,'base64')});await preview();
 await panel.getByText('Source: MyCase',{exact:true}).waitFor();await panel.getByText('Active cases: 1 · Archived cases: 1',{exact:true}).waitFor();assert.equal(await panel.getByRole('button',{name:'Commit reviewed package',exact:true}).isDisabled(),true);await shot('mycase-preview-gaps');
 await panel.getByLabel('Repair client for MC-2020-1',{exact:true}).selectOption('client-1');
 const repaired=JSON.parse(await panel.getByLabel('Package contents',{exact:true}).inputValue());repaired.caseRepairs['missing-case']='matter-1';await panel.getByLabel('Package contents',{exact:true}).fill(JSON.stringify(repaired));await preview();
 await panel.getByLabel('Supply missing original original-2',{exact:true}).setInputFiles({name:original.name,mimeType:'text/plain',buffer:Buffer.from(original.contentBase64,'base64')});await preview();assert.equal(await panel.getByRole('alert').count(),0);
 await panel.getByRole('button',{name:'Commit reviewed package',exact:true}).click();await panel.getByText('applying · 0 of 5 records',{exact:true}).waitFor();await panel.getByRole('button',{name:'Apply next source record',exact:true}).click();await panel.getByText('applying · 1 of 5 records',{exact:true}).waitFor();
 await page.reload();await tab(page,'Move in');const item=panel.locator('article.record').filter({has:page.getByText(/^mycase · synthetic-satchel-1/)});await item.getByRole('button',{name:'Open move checkpoint',exact:true}).click();await panel.getByText('applying · 1 of 5 records',{exact:true}).waitFor();
 for(let index=1;index<5;index++){
  const search=panel.getByRole('button',{name:'Search conflicts for next matter',exact:true});
  if(await search.count()){
   await search.click();const review=form(panel,'Import reviewed source matter');await review.getByLabel('Conflict conclusion and clearance',{exact:true}).fill('Principal reviewed the MyCase source case and every conflict match.');await review.getByLabel('I reviewed the source matter, every match and my authority to open it.',{exact:true}).check();await review.getByRole('button',{name:'Import reviewed source matter',exact:true}).click();
  }else await panel.getByRole('button',{name:'Apply next source record',exact:true}).click();
  await panel.getByText(new RegExp('^(applying|completed) · '+(index+1)+' of 5 records$')).waitFor();
 }
 await panel.getByRole('button',{name:'Review retained MyCase source',exact:true}).click();const [sourceDownload]=await Promise.all([page.waitForEvent('download'),panel.getByRole('link',{name:'Download MyCase-Full-Backup.zip',exact:true}).click()]);assert.equal((await readFile(await sourceDownload.path())).toString('base64'),p.backup.contentBase64);await shot('mycase-retained-source');
 await panel.getByRole('button',{name:'Reconcile whole firm move',exact:true}).click();await panel.getByRole('alert').filter({hasText:'MyCase unsupported: financial activity'}).waitFor();assert.equal(await panel.getByRole('button',{name:'Sign reconciled cutover',exact:true}).count(),0);await shot('mycase-incomplete-reconciliation');
 await tab(page,'Matters');await page.getByLabel('Find a matter').fill('MC-2020-1');await page.getByRole('button',{name:/MC-2020-1 MyCase active advice/}).click();await view(page,'Timeline & evidence');const history=page.locator('section.panel').filter({has:page.getByRole('heading',{name:'Imported source history',exact:true})});await history.getByText('matters · matter-1 · imported',{exact:true}).waitFor();await shot('mycase-case-provenance');
 await tab(page,'Documents');await page.getByText('MyCase-advice.txt',{exact:true}).first().waitFor();await shot('mycase-original');
 await proveMyCaseHistoryInUi(h,page,shot);
}

export async function proveSmokeballMoveInUi(h,page,shot){
 const p=await smokeballFixture(h,{zip:false});
 await tab(page,'Move in');
 const panel=page.locator('section.panel').filter({has:page.getByRole('heading',{name:'Whole firm move',exact:true})});
 await panel.getByLabel('Prepared migration package',{exact:true}).setInputFiles({name:'synthetic-satchel-smokeball.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(p))});
 await panel.getByRole('button',{name:'Preview whole firm move',exact:true}).click();await panel.getByRole('heading',{name:'Review unbilled work',exact:true}).waitFor();
 await panel.getByText('AutoTime source review · $11.67',{exact:true}).waitFor();assert.ok((await panel.innerText()).includes('Synthetic Satchel Timekeeper (staff-1)')); await panel.getByText('Source filing cost · $12.01',{exact:true}).waitFor();assert.ok((await panel.innerText()).includes('Legacy label'));assert.ok((await panel.innerText()).includes('Invoices.csv'));
 await shot('smokeball-preview');
 await panel.getByRole('button',{name:'Commit reviewed package',exact:true}).click();await panel.getByText('applying · 0 of 4 records',{exact:true}).waitFor();
 await panel.getByRole('button',{name:'Apply next source record',exact:true}).click();await panel.getByText('applying · 1 of 4 records',{exact:true}).waitFor();
 await panel.getByRole('button',{name:'Search conflicts for next matter',exact:true}).click();const review=form(panel,'Import reviewed source matter');await review.getByLabel('Conflict conclusion and clearance',{exact:true}).fill('Principal reviewed all Smokeball source relationships and cleared the matter.');await review.getByLabel('I reviewed the source matter, every match and my authority to open it.',{exact:true}).check();await review.getByRole('button',{name:'Import reviewed source matter',exact:true}).click();await panel.getByText('applying · 2 of 4 records',{exact:true}).waitFor();
 for(const count of [3,4]){await panel.getByRole('button',{name:'Apply next source record',exact:true}).click();await panel.getByText(`${count===4?'completed':'applying'} · ${count} of 4 records`,{exact:true}).waitFor();}
 await panel.getByRole('button',{name:'Reconcile whole firm move',exact:true}).click();await panel.getByRole('heading',{name:'Source and native balances',exact:true}).waitFor();assert.ok((await panel.getByRole('alert').allTextContents()).some(t=>t.includes('invoices')));assert.equal(await panel.getByRole('button',{name:'Sign reconciled cutover',exact:true}).count(),0);await shot('smokeball-incomplete-reconciliation');
 await tab(page,'Matters');await page.getByLabel('Find a matter').fill('SB-2020-1');await page.getByRole('button',{name:/SB-2020-1 Smokeball source matter/}).click();await view(page,'Timeline & evidence');
 const history=page.locator('section.panel').filter({has:page.getByRole('heading',{name:'Imported source history',exact:true})});await history.getByText('time · work-1 · imported',{exact:true}).click();await history.getByText('AutoTime source review',{exact:true}).first().waitFor();assert.ok((await history.innerText()).includes('review-1'));await shot('smokeball-provenance');
 await tab(page,'Time & bills');await view(page,'Bills');await page.getByRole('row').filter({hasText:'AutoTime source review'}).getByRole('cell',{name:'$11.67',exact:true}).waitFor();await shot('smokeball-native-work');
}

async function proveMyCaseHistoryInUi(h,page,shot){
 const {mycaseHistoryPackage,mycaseAuthority}=await import('./mycase-migration-flow.mjs'),p=await mycaseHistoryPackage(h);await designate(h);
 await tab(page,'Move in');const panel=page.locator('section.panel').filter({has:page.getByRole('heading',{name:'Whole firm move',exact:true})});
 await panel.getByLabel('Prepared migration package',{exact:true}).setInputFiles({name:'synthetic-satchel-mycase-history.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(p))});
 await panel.getByRole('button',{name:'Preview whole firm move',exact:true}).click();await panel.getByRole('heading',{name:'Review source work',exact:true}).waitFor();
 await panel.getByText('MyCase billed advice · $100.00',{exact:true}).waitFor();await panel.getByText('MyCase filing expense · $20.00',{exact:true}).waitFor();assert.equal(await panel.getByRole('alert').count(),0);await shot('mycase-history-review');
 const plan=await h.json('/migration/preview',{package:p},h.owner);assert.equal(plan.counts.fees.package,2);assert.equal(plan.counts.financial.package,4);assert.equal(plan.counts.portal.package,1);assert.equal(plan.counts.sms.package,1);
 const authorization=form(panel,'Commit reviewed package');await authorization.getByLabel('Supplemental export authority declaration',{exact:true}).fill(mycaseAuthority.reference);await authorization.getByLabel('I confirm authorization to import these exact supplemental source exports.',{exact:true}).check();await shot('mycase-supplemental-review');
 await panel.getByRole('button',{name:'Commit reviewed package',exact:true}).click();await panel.getByText('applying · 0 of '+plan.rows.length+' records',{exact:true}).waitFor();
 for(let index=0;index<plan.rows.length;index++){
  const search=panel.getByRole('button',{name:'Search conflicts for next matter',exact:true}),trust=panel.getByRole('button',{name:'Approve source trust opening',exact:true}),fee=panel.getByRole('button',{name:'Adopt reviewed source fee',exact:true});
  if(await search.count()){
   await search.click();const review=form(panel,'Import reviewed source matter');await review.getByLabel('Conflict conclusion and clearance',{exact:true}).fill('Principal reviewed MyCase source relationships and every conflict match.');await review.getByLabel('I reviewed the source matter, every match and my authority to open it.',{exact:true}).check();await review.getByRole('button',{name:'Import reviewed source matter',exact:true}).click();
  }else if(await trust.count()){
   const review=form(panel,'Approve source trust opening');await review.getByLabel('Trust source reconciliation approval',{exact:true}).fill('Designated officer reviewed the source statement and exact client balance.');await review.getByLabel('I approve the exact source-backed client trust opening.',{exact:true}).check();await trust.click();
  }else if(await fee.count()){
   const review=form(panel,'Adopt reviewed source fee');await review.getByText('Source engagement review · Agreement: Synthetic Satchel source signed agreement',{exact:true}).waitFor();await review.getByText('Exact source fee terms',{exact:true}).click();await review.getByText('once',{exact:true}).waitFor();await review.getByText('none',{exact:true}).waitFor();await shot('mycase-fee-terms');await review.getByLabel('Source fee terms review',{exact:true}).fill('Principal reviewed the exact source fee and prohibited trust draw.');await review.getByLabel('I reviewed the exact source fee terms and native earning rules.',{exact:true}).check();await fee.click();
  }else await panel.getByRole('button',{name:'Apply next source record',exact:true}).click();
  await panel.getByText(new RegExp('^(applying|completed) · '+(index+1)+' of '+plan.rows.length+' records$')).waitFor();
 }
 await panel.getByRole('button',{name:'Review retained MyCase source',exact:true}).click();await panel.getByText(/^Supplemental export authority:/).waitFor();const [supplemental]=await Promise.all([page.waitForEvent('download'),panel.getByRole('link',{name:'Download Full Backup/portal.csv',exact:true}).click()]);assert.equal((await readFile(await supplemental.path())).toString('base64'),p.supplements[0].file.contentBase64);await shot('mycase-supplemental-authority');
 await panel.getByRole('button',{name:'Reconcile whole firm move',exact:true}).click();await panel.getByText('AR · invoice-1: source $130.00 · activity $130.00 · 2 records',{exact:true}).waitFor();await panel.getByText('TRUST · trust-1: source $1,500.01 · activity $1,500.01 · 2 records',{exact:true}).waitFor();assert.equal(await panel.getByRole('button',{name:'Sign reconciled cutover',exact:true}).count(),0);await shot('mycase-activity-reconciliation');
 await tab(page,'Matters');await page.getByLabel('Find a matter').fill('MCH-2020-1');await page.getByRole('button',{name:/MCH-2020-1 MyCase active advice/}).click();await view(page,'Timeline & evidence');
 const history=page.locator('section.panel').filter({has:page.getByRole('heading',{name:'Imported source history',exact:true})});await history.getByText('Historic invoice MYCASE-2020-81 · $150.00',{exact:true}).waitFor();
 const [download]=await Promise.all([page.waitForEvent('download'),history.getByRole('link',{name:'Open original invoice PDF',exact:true}).click()]);assert.equal((await readFile(await download.path())).toString('base64'),Buffer.from((await import('fflate')).unzipSync(Buffer.from(p.binaryArchive.file.contentBase64,'base64'))['originals/MyCase-2020-81.pdf']).toString('base64'));await shot('mycase-historic-invoice');
 await history.getByText('portal · portal-1 · imported',{exact:true}).click();await history.getByText('Source portal body retained without sending.',{exact:true}).waitFor();await history.getByText('sms · sms-1 · imported',{exact:true}).click();await history.getByText('Source SMS body retained without sending.',{exact:true}).waitFor();await shot('mycase-message-history');
 await tab(page,'Time & bills');await view(page,'Bills');await page.getByRole('row').filter({hasText:'MyCase billed advice'}).getByRole('cell',{name:'$100.00',exact:true}).waitFor();await shot('mycase-native-billed-work');
}
