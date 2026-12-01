import test from 'node:test';
import AxeBuilder from '@axe-core/playwright';
import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {chromium} from '@playwright/test';
import {harness} from './harness.mjs';

async function signIn(page,h){
 await page.goto(h.origin+'/signin');await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByRole('button',{name:'Email a sign-in link'}).click();await page.getByText('a sign-in link is on its way').waitFor();
 const mail=h.mails.toReversed().find(m=>m.to.includes('owner@example.test')),link=(mail.text??mail.html).match(/https:\/\/[^\s"<]+\/auth\/confirm\?token=[^\s"&<]+/)[0];await page.goto(link);await page.getByRole('button',{name:'Confirm',exact:true}).click();await page.waitForURL(/\/setup|\/app/);
 if(page.url().includes('/setup')){await page.getByLabel('Your name').fill('Avery Barton');await page.getByRole('checkbox').check();await page.getByRole('button',{name:'Finish setup'}).click();await page.waitForURL(/\/app/);}
 await page.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name:'Matters',exact:true}).waitFor({state:'visible'});
 await page.getByRole('heading',{name:'Firm',level:1,exact:true}).waitFor();
}
async function downloaded(promise){const download=await promise,stream=await download.createReadStream(),chunks=[];for await(const chunk of stream)chunks.push(chunk);return Buffer.concat(chunks);}
for(const [width,height] of [[1440,1000],[390,844]])test(`INTAKE-001 author and publish a branded conditional form, submit a phone inquiry with an original, inspect consent and receipt, and restore its archive at ${width}px`,async()=>{
 const clinicFixture=await readFile('examples/brightpath-physio/clinic-sites.sql','utf8');
 const h=await harness({fixtureSql:clinicFixture}),restored=await harness(),browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']});try{
  const desktop=await browser.newContext({viewport:{width,height},ignoreHTTPSErrors:true}),page=await desktop.newPage(),errors=[];const responses=[];page.on('response',r=>{if(r.url().includes('/api/satchel')&&(r.status()>=400||!(r.headers()['content-type']??'').includes('application/json')))responses.push({url:r.url(),status:r.status(),type:r.headers()['content-type']});});page.on('pageerror',e=>errors.push(String(e)));page.setDefaultTimeout(15000);
  const shot=async(locator,name)=>{assert.equal(await locator.page().evaluate(()=>document.documentElement.scrollWidth-window.innerWidth),0);if(process.env.SATCHEL_SCREENSHOTS){await mkdir(process.env.SATCHEL_SCREENSHOTS,{recursive:true});await locator.screenshot({path:`${process.env.SATCHEL_SCREENSHOTS}/${width}-${name}.png`});}};
  await signIn(page,h);await page.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name:'Matters',exact:true}).click();
  const admin=page.locator('section.panel',{has:page.getByRole('heading',{name:'Intake forms',exact:true})});await admin.getByLabel('Form title',{exact:true}).waitFor();await shot(page.locator('section.panel',{has:page.getByRole('heading',{name:'Workflows',exact:true})}),'intake-empty-workflows');
  await admin.getByLabel('Form title',{exact:true}).fill('Family law inquiry');await admin.getByLabel('Practice',{exact:true}).fill('Family law');await admin.getByLabel('Firm name',{exact:true}).fill('Barton & Lee LLP');await admin.getByLabel('Assigned email',{exact:true}).fill('owner@example.test');
  await admin.getByLabel('Practice area',{exact:true}).selectOption({label:'HEA · Headingley'});
  await admin.getByRole('button',{name:'Add question',exact:true}).click();const q1=admin.getByRole('group',{name:'Question 1',exact:true});await q1.getByLabel('Question label').fill('Are children involved?');await q1.getByLabel('Answer type').selectOption('yesno');await q1.getByLabel('Required answer').check();
  await admin.getByRole('button',{name:'Add question',exact:true}).click();const q2=admin.getByRole('group',{name:'Question 2',exact:true});await q2.getByLabel('Question label').fill('Children ages');await q2.getByLabel('Required answer').check();await q2.getByLabel('Show this question').selectOption({label:'Are children involved?'});await q2.getByLabel('When the answer equals').selectOption('yes');
  assert.deepEqual(await admin.locator('form').evaluate(f=>Array.from(f.elements).filter(e=>e.willValidate&&!e.validity.valid).map(e=>({name:e.name,value:e.value,reason:e.validationMessage}))),[]);const saving=page.waitForResponse(r=>r.url().endsWith('/api/satchel/intake/forms')&&r.request().method()==='POST');await admin.getByRole('button',{name:'Create draft',exact:true}).click();const saved=await saving;assert.equal(saved.status(),200,await saved.text());await page.getByRole('status').getByText('Intake draft created',{exact:true}).waitFor();assert.deepEqual(responses.filter(r=>r.status>=400),[]);await admin.getByRole('button',{name:'Publish form',exact:true}).click();await page.getByRole('status').getByText('Intake form published',{exact:true}).waitFor();
  const path=await admin.getByRole('link').getAttribute('href');assert.match(path,/^\/intake\/[a-f0-9-]+$/);await shot(admin,'intake-editor');
  const anonymous=await browser.newContext({viewport:{width,height},ignoreHTTPSErrors:true}),publicPage=await anonymous.newPage();publicPage.setDefaultTimeout(15000);publicPage.on('pageerror',e=>errors.push(String(e)));
  const document=await publicPage.goto(h.origin+path);assert.equal(document.headers()['referrer-policy'],'strict-origin');await publicPage.getByRole('heading',{name:'Family law inquiry',exact:true}).waitFor();
  await publicPage.getByLabel('Full name').fill('Elena Rivera');await publicPage.getByLabel('Email address').fill('elena@example.test');await publicPage.getByLabel('Phone number').fill('(212) 555-0148');await publicPage.getByLabel('Matter summary').fill('Advice about parenting arrangements and a forthcoming hearing.');
  assert.equal(await publicPage.getByLabel('Children ages').count(),0);await publicPage.getByRole('radio',{name:'Yes',exact:true}).check();await publicPage.getByLabel('Children ages').fill('5 and 8');await publicPage.getByRole('radio',{name:'No',exact:true}).check();assert.equal(await publicPage.getByLabel('Children ages').count(),0);await publicPage.getByRole('radio',{name:'Yes',exact:true}).check();await publicPage.getByLabel('Children ages').fill('5 and 8');
  const original=await readFile('public/intake-assets/paper.png');await publicPage.getByLabel('Attach relevant documents').setInputFiles({name:'parenting-orders.png',mimeType:'image/png',buffer:original});await publicPage.getByRole('checkbox').check();const access=await new AxeBuilder({page:publicPage}).withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze();assert.deepEqual(access.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)})),[]);await shot(publicPage.locator('main'),'intake-inquiry');
  assert.equal(new URL(publicPage.url()).pathname,path);assert.equal(new URL(publicPage.url()).search,'');
  const received=publicPage.waitForResponse(r=>r.url().includes('/api/satchel/intake/public/')&&r.request().method()==='POST');await publicPage.getByRole('button',{name:'Send inquiry',exact:true}).focus();await publicPage.keyboard.press('Enter');const result=await received;assert.equal(result.status(),200);const receipt=await result.json();await publicPage.getByRole('heading',{name:'Inquiry received',exact:true}).waitFor();await publicPage.getByRole('status').getByText(receipt.receipt,{exact:true}).waitFor();await shot(publicPage.locator('main'),'intake-receipt');
  await page.reload();await page.getByRole('heading',{name:'Firm',level:1,exact:true}).waitFor();await page.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name:'Matters',exact:true}).click();
  const lead=page.getByRole('article',{name:'Lead Elena Rivera',exact:true});await lead.getByText('Advice about parenting arrangements and a forthcoming hearing.',{exact:true}).waitFor();await lead.getByText('Intake submissions',{exact:true}).click();await lead.getByText(receipt.receipt,{exact:true}).waitFor();await lead.getByText('5 and 8',{exact:true}).waitFor();await lead.getByText('I consent to this firm receiving and reviewing this inquiry. This does not authorize automated contact.',{exact:true}).waitFor();
  await lead.getByText('Update Elena Rivera',{exact:true}).click();
  const practice=lead.getByLabel('Practice area',{exact:true});
  assert.equal(await practice.inputValue(),'HEA');
  await practice.selectOption({label:'HOR · Horsforth'});
  await lead.getByRole('button',{name:'Save lead',exact:true}).click();
  await page.getByRole('status').getByText('Lead saved',{exact:true}).waitFor();
  const file=page.waitForEvent('download');await lead.getByRole('link',{name:'parenting-orders.png',exact:true}).click();assert.deepEqual(await downloaded(file),original);await shot(lead,'intake-private-history');
  await page.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name:'Team & safety',exact:true}).click();const archiveDownload=page.waitForEvent('download');await page.getByRole('link',{name:'Download firm archive',exact:true}).click();const archive=await downloaded(archiveDownload);
  const context=await browser.newContext({viewport:{width,height},ignoreHTTPSErrors:true}),restorePage=await context.newPage();restorePage.setDefaultTimeout(15000);await signIn(restorePage,restored);await restorePage.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name:'Team & safety',exact:true}).click();
  const backup=restorePage.locator('section.panel',{has:restorePage.getByRole('heading',{name:'Backup & restore',exact:true})});await backup.getByText('Restore into this empty firm',{exact:true}).click();await backup.getByLabel('Satchel archive',{exact:true}).setInputFiles({name:'satchel.rer',mimeType:'application/x-ndjson',buffer:archive});await backup.getByLabel('Type RESTORE',{exact:true}).fill('RESTORE');
  const restoreResponse=restorePage.waitForResponse(r=>r.url().endsWith('/api/satchel/restore')&&r.request().method()==='POST',{timeout:60000});
  await backup.getByRole('button',{name:'Restore archive',exact:true}).click();
  const restoredArchive=await restoreResponse;
  assert.equal(restoredArchive.status(),200,await restoredArchive.text());
  await restorePage.getByRole('status').getByText('Archive restored',{exact:true}).waitFor();await shot(backup,'intake-restore');
  await restorePage.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name:'Matters',exact:true}).click();const recovered=restorePage.getByRole('article',{name:'Lead Elena Rivera',exact:true});await recovered.getByText('Intake submissions',{exact:true}).click();await recovered.getByText(receipt.receipt,{exact:true}).waitFor();assert.deepEqual(errors,[]);
  const recoveredLead=(await restored.json('/leads',undefined,restored.owner)).leads.find(record=>record.name==='Elena Rivera');
  assert.equal(recoveredLead.practiceCode,'HOR');
  const originalIntake=await h.json('/leads/'+recoveredLead.id+'/intake',undefined,h.owner);
  assert.equal(originalIntake.submissions[0].practiceCode,'HEA');
  assert.deepEqual(await restored.json('/leads/'+recoveredLead.id+'/intake',undefined,restored.owner),originalIntake);
  const state=await restored.json('/state',undefined,restored.owner);
  assert.equal(state.firm,null);
  assert.deepEqual(state.practiceAreas,[
   {code:'CITY',name:'Leeds City Centre'},{code:'HEA',name:'Headingley'},
   {code:'CHA',name:'Chapel Allerton'},{code:'HOR',name:'Horsforth'},
  ]);
 }finally{await browser.close();await restored.close();await h.close();}
});
