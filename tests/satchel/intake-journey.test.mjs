import test from 'node:test';
import AxeBuilder from '@axe-core/playwright';
import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {chromium} from '@playwright/test';
import {harness} from './harness.mjs';
import pilot from '../../examples/fernleaf-field-services/pilot.json' with {type:'json'};

const firmFile=new URL('../../examples/fernleaf-field-services/firm-settings.json',import.meta.url);

async function signIn(page,h){
 await page.goto(h.origin+'/signin');await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByRole('button',{name:'Email a sign-in link'}).click();await page.getByText('a sign-in link is on its way').waitFor();
 const mail=h.mails.toReversed().find(m=>m.to.includes('owner@example.test')),link=(mail.text??mail.html).match(/https:\/\/[^\s"<]+\/auth\/confirm\?token=[^\s"&<]+/)[0];await page.goto(link);await page.getByRole('button',{name:'Confirm',exact:true}).click();await page.waitForURL(/\/setup|\/app/);
 if(page.url().includes('/setup')){await page.getByLabel('Your name').fill('Avery Barton');await page.getByRole('checkbox').check();await page.getByRole('button',{name:'Finish setup'}).click();await page.waitForURL(/\/app/);}
 await page.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name:'Matters',exact:true}).waitFor({state:'visible'});
 await page.getByRole('heading',{name:'Firm',level:1,exact:true}).waitFor();
}
async function downloaded(promise){const download=await promise,stream=await download.createReadStream(),chunks=[];for await(const chunk of stream)chunks.push(chunk);return Buffer.concat(chunks);}
for(const [width,height] of [[1440,1000],[390,844]])test(`INTAKE-001 author and publish a branded conditional form, submit a phone inquiry with an original, inspect consent and receipt, and restore its archive at ${width}px`,async()=>{
 const h=await harness(),restored=await harness(),browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']});try{
  const desktop=await browser.newContext({viewport:{width,height},ignoreHTTPSErrors:true}),page=await desktop.newPage(),errors=[];const responses=[];page.on('response',r=>{if(r.url().includes('/api/satchel')&&(r.status()>=400||!(r.headers()['content-type']??'').includes('application/json')))responses.push({url:r.url(),status:r.status(),type:r.headers()['content-type']});});page.on('pageerror',e=>errors.push(String(e)));page.setDefaultTimeout(15000);
  const shot=async(locator,name)=>{assert.equal(await locator.page().evaluate(()=>document.documentElement.scrollWidth-window.innerWidth),0);if(process.env.SATCHEL_SCREENSHOTS){await mkdir(process.env.SATCHEL_SCREENSHOTS,{recursive:true});await locator.screenshot({path:`${process.env.SATCHEL_SCREENSHOTS}/${width}-${name}.png`});}};
  await signIn(page,h);await page.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name:'Matters',exact:true}).click();
  const admin=page.locator('section.panel',{has:page.getByRole('heading',{name:'Intake forms',exact:true})});await admin.getByLabel('Form title',{exact:true}).waitFor();await shot(page.locator('section.panel',{has:page.getByRole('heading',{name:'Workflows',exact:true})}),'intake-empty-workflows');
  await admin.getByLabel('Form title',{exact:true}).fill('Family law inquiry');await admin.getByLabel('Practice',{exact:true}).fill('Family law');await admin.getByLabel('Firm name',{exact:true}).fill('Barton & Lee LLP');await admin.getByLabel('Assigned email',{exact:true}).fill('owner@example.test');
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
  const file=page.waitForEvent('download');await lead.getByRole('link',{name:'parenting-orders.png',exact:true}).click();assert.deepEqual(await downloaded(file),original);await shot(lead,'intake-private-history');
  await page.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name:'Team & safety',exact:true}).click();const archiveDownload=page.waitForEvent('download');await page.getByRole('link',{name:'Download firm archive',exact:true}).click();const archive=await downloaded(archiveDownload);
  const context=await browser.newContext({viewport:{width,height},ignoreHTTPSErrors:true}),restorePage=await context.newPage();restorePage.setDefaultTimeout(15000);await signIn(restorePage,restored);await restorePage.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name:'Team & safety',exact:true}).click();
  const backup=restorePage.locator('section.panel',{has:restorePage.getByRole('heading',{name:'Backup & restore',exact:true})});await backup.getByText('Restore into this empty firm',{exact:true}).click();await backup.getByLabel('Satchel archive',{exact:true}).setInputFiles({name:'satchel.rer',mimeType:'application/x-ndjson',buffer:archive});await backup.getByLabel('Type RESTORE',{exact:true}).fill('RESTORE');await backup.getByRole('button',{name:'Restore archive',exact:true}).click();await restorePage.getByRole('status').getByText('Archive restored',{exact:true}).waitFor();await shot(backup,'intake-restore');
  await restorePage.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name:'Matters',exact:true}).click();const recovered=restorePage.getByRole('article',{name:'Lead Elena Rivera',exact:true});await recovered.getByText('Intake submissions',{exact:true}).click();await recovered.getByText(receipt.receipt,{exact:true}).waitFor();assert.deepEqual(errors,[]);
 }finally{await browser.close();await restored.close();await h.close();}
});

test('Fernleaf configures customer intake, filters and exports jobs, and hands off an assigned job after restore',async()=>{
 const h=await harness(),restored=await harness(),browser=await chromium.launch({headless:true});
 try{
  const {intake,workflow,coordinator,assignedJob,unassignedJob}=pilot;
  const firm=await h.json('/firm/import',{name:'firm-settings.json',content:await readFile(firmFile,'utf8')},h.owner);
  assert.equal(firm.settings.name,intake.firmName);
  const createForm={...intake,assignedEmail:'owner@example.test',published:true};
  await h.json('/intake/forms',{...createForm,accentColor:'red'},h.owner,400);
  const form=await h.json('/intake/forms',createForm,h.owner);
  const publicPage=await browser.newPage({ignoreHTTPSErrors:true});
  const path='/intake/'+form.id;
  await publicPage.goto(h.origin+path);
  await publicPage.getByRole('heading',{name:intake.title}).waitFor();
  await publicPage.getByText(intake.firmName,{exact:true}).waitFor();
  await publicPage.getByLabel(intake.summaryLabel).fill('Weekly mowing and edging at Maple Court');
  assert.equal(await publicPage.getByRole('button',{name:'Send inquiry'}).evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(40, 96, 68)');
  await publicPage.getByLabel('Full name').fill('Ellis Goodwin');
  await publicPage.getByRole('checkbox').check();
  await publicPage.getByRole('button',{name:'Send inquiry'}).click();
  await publicPage.getByRole('status').getByText(/Fernleaf Field Services received your inquiry/).waitFor();

  const {workflows:[template]}=await h.json('/workflows',workflow,h.owner);
  async function openJob(job){
   const conflict=await h.json('/conflicts',{client:job.client,adverse:job.adverse},h.owner);
   return h.json('/matters',{...job,conflictId:conflict.id,reviewNote:'Checked customer and property records',confirmed:true},h.owner);
  }
  const assigned=await openJob(assignedJob),unassigned=await openJob(unassignedJob),base='/matters/'+assigned.id;
  const preview=await h.json(base+'/workflow-preview',{workflowId:template.id},h.owner);
  assert.equal(preview.run.status,'proposed');
  assert.deepEqual(await h.json(base+'/tasks',undefined,h.owner),[]);
  await h.json(base+'/workflow-runs',{workflowId:template.id,version:preview.version,revision:preview.run.revision,steps:preview.steps.map(s=>s.key)},h.owner);

  const category='practice='+assignedJob.practiceCode;
  async function checkReport(source){
   const report=await source.json('/reports?'+category,undefined,source.owner);
   assert.deepEqual(report.dashboards.find(d=>d.id==='status').rows.map(row=>[row.title,row.practiceCode]),[[assignedJob.title,assignedJob.practiceCode]]);
   const csv=await (await source.request('/api/satchel/reports/export?dashboard=status&'+category,undefined,source.owner)).text();
   assert.ok(csv.includes(`"${assignedJob.title}"`)&&csv.includes(`"${assignedJob.practiceCode}"`));
   assert.ok(!csv.includes(unassignedJob.title));
  }
  await checkReport(h);
  await h.json('/team',coordinator,h.owner);
  await h.json(base+'/access',{email:coordinator.email},h.owner);
  const accessTask=workflow.steps[0].title,evidence='Site manager confirmed access at 07:00';
  async function checkAssistant(source,completeAccessTask=false){
   await source.json('/team/invite',{email:coordinator.email},source.owner);
   const staff=await source.login(coordinator.email);
   const state=await source.json('/state',undefined,staff);
   assert.deepEqual(state.matters.map(m=>m.id),[assigned.id]);
   await source.json('/matters/'+unassigned.id+'/workflows',undefined,staff,404);
   await source.json('/workflows/'+template.id+'/versions',{},staff,403);
   assert.equal((await source.request('/api/satchel/backup',undefined,staff)).status,403);
   let task=(await source.json(base+'/tasks',undefined,staff)).find(task=>task.title===accessTask);
   if(completeAccessTask)task=await source.json('/tasks/'+task.id+'/complete',{evidence},staff);
   assert.deepEqual([task.status,task.completedBy,task.evidence],['done',coordinator.email,evidence]);
   const context=await browser.newContext({ignoreHTTPSErrors:true});
   await context.addCookies(staff.split('; ').map(cookie=>{
    const split=cookie.indexOf('=');
    return {name:cookie.slice(0,split),value:cookie.slice(split+1),url:source.origin};
   }));
   try{
    const page=await context.newPage();
    await page.goto(source.origin+'/app');
    await page.getByLabel('Current matter').selectOption(assigned.id);
    const run=page.getByRole('article',{name:`Run ${workflow.name} active`});
    for(const step of workflow.steps)await run.getByText(`Task: ${step.title} · created`,{exact:true}).waitFor();
    assert.equal(await page.getByText('Edit '+workflow.name,{exact:true}).count(),0);
    assert.equal(await page.getByRole('button',{name:'Preview rollout of '+workflow.name}).count(),0);
   }finally{await context.close();}
  }
  await checkAssistant(h,true);
  const archive=await (await h.request('/api/satchel/backup',undefined,h.owner)).text();
  await restored.json('/restore',{archive,confirm:'RESTORE'},restored.owner);
  const restoredForm=await restored.json('/intake/public/'+form.id);
  assert.deepEqual([restoredForm.firmName,restoredForm.accentColor,restoredForm.summaryLabel],[intake.firmName,intake.accentColor,intake.summaryLabel]);
  await checkReport(restored);
  await checkAssistant(restored);
 }finally{await browser.close();await restored.close();await h.close();}
});
