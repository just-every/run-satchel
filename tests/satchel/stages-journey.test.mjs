import {assertViewportFits} from './browser-shots.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {chromium} from '@playwright/test';
import {harness,open} from './harness.mjs';
import {section,view} from './workspace-nav.mjs';
const form=(p,name)=>p.locator('form',{has:p.getByRole('button',{name,exact:true})});
const width=390,height=844;
test(`MATTER-002 demand-ready evidence blocker, original filing, stage activity and list/kanban filters at ${width}px`,async()=>{
 const h=await harness(),browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']});
 try{
  await h.json('/team',{email:'owner@example.test',name:'Principal',role:'trust_officer'},h.owner);
  const m=await open(h,'Harper injury demand','Harper family','Main Street Holdings');await open(h,'Pine estate','Pine family','Elm Trustee');
  const prerequisite=await h.json('/matters/'+m.id+'/tasks',{title:'Collect hospital records',dueDate:'2026-01-02'},h.owner);await h.json('/matters/'+m.id+'/tasks',{title:'Review demand',prerequisites:[prerequisite.id],dueDate:'2026-01-03'},h.owner);
  const context=await browser.newContext({viewport:{width,height},ignoreHTTPSErrors:true}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(String(e)));page.setDefaultTimeout(15000);
  await page.goto(h.origin+'/signin');await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByRole('button',{name:'Email a sign-in link'}).click();await page.getByText('a sign-in link is on its way').waitFor();
  const mail=h.mails.at(-1),link=(mail.text??mail.html).match(/https:\/\/[^\s"<]+\/auth\/confirm\?token=[^\s"&<]+/)[0];await page.goto(link);await page.getByRole('button',{name:'Confirm'}).click();await page.waitForURL(/\/setup|\/app/);if(page.url().includes('/setup')){await page.getByLabel('Your name').fill('Avery Barton');await page.getByRole('checkbox').check();await page.getByRole('button',{name:'Finish setup'}).click();await page.waitForURL(/\/app/);}
  const tab=async name=>{await section(page,name);await page.getByRole('heading',{name,level:1,exact:true}).waitFor();};
  const done=async text=>page.getByRole('status').getByText(text).waitFor();
  const shot=async name=>{await assertViewportFits(page);if(process.env.SATCHEL_SCREENSHOTS){await mkdir(process.env.SATCHEL_SCREENSHOTS,{recursive:true});await page.screenshot({path:`${process.env.SATCHEL_SCREENSHOTS}/${width}-${name}.png`,fullPage:true});}};
  await page.getByRole('heading',{level:1,name:'Firm',exact:true}).waitFor();await tab('Matters');await page.getByLabel('Current matter',{exact:true}).selectOption(m.id);await view(page,'Stages');
  const panel=page.locator('section.panel',{has:page.getByRole('heading',{name:'Stages and milestones',exact:true})});await panel.getByText('Current stage: Unassigned',{exact:true}).waitFor();await panel.getByText('Configure firm stages').click();
  const config=form(page,'Create stage');await config.getByLabel('Stage name').fill('Demand-ready');await config.getByLabel('Required document types, separated by commas').fill('Medical bill');await config.getByRole('button',{name:'Create stage'}).click();await done('Stage created');
  const profile=form(page,'Save matter milestones');await profile.getByLabel('Responsible lawyer').selectOption('owner@example.test');await profile.getByLabel('Risk label').selectOption('high');await profile.getByLabel('Next milestone',{exact:true}).fill('Send demand');await profile.getByLabel('Milestone date').fill('2026-01-04');await profile.getByRole('button',{name:'Save matter milestones'}).click();await done('Matter milestones saved');
  const transition=form(page,'Move to stage');await transition.getByLabel('Destination stage').selectOption({label:'Demand-ready'});await transition.getByLabel('Transition reason').fill('Medical package reviewed');await transition.getByRole('button',{name:'Move to stage',exact:true}).click();await page.getByRole('alert').waitFor();assert.match(await page.getByRole('alert').innerText(),/Medical bill|evidence/i);await shot('stage-blocked');
  await tab('Documents');await page.getByLabel('Original file').setInputFiles({name:'Hospital bill.txt',mimeType:'text/plain',buffer:Buffer.from('Harper hospital bill, reviewed original, $2450.')});await form(page,'Save original').getByRole('button',{name:'Save original'}).click();await done('Original saved');
  await page.getByLabel('Select Hospital bill.txt',{exact:true}).check();const filing=form(page,'Preview filing');await filing.getByLabel('Set document type on selected documents').check();await filing.getByLabel('Document type',{exact:true}).fill('Medical bill');await filing.getByRole('button',{name:'Preview filing'}).click();await done('Filing preview ready');await page.getByRole('button',{name:'Apply reviewed filing'}).click();await done('Documents filed');
  await tab('Matters');await view(page,'Stages');await transition.getByLabel('Destination stage').selectOption({label:'Demand-ready'});await transition.getByLabel('Hospital bill.txt · Medical bill · version 1').check();await transition.getByLabel('Transition reason').fill('Reviewed exact hospital bill and carried open collection tasks');await transition.getByRole('button',{name:'Move to stage',exact:true}).click();await done('Stage transition recorded');await panel.getByText('Current stage: Demand-ready',{exact:true}).waitFor();await panel.getByRole('link',{name:'Hospital bill.txt · version 1'}).waitFor();
  const board=page.locator('section.panel',{has:page.getByRole('heading',{name:'Matter stages',exact:true})});await board.getByLabel('Filter by risk').fill('high');await board.getByText('1 matters in this view',{exact:true}).waitFor();await board.getByText('Blocked: Review demand',{exact:true}).waitFor();await board.getByText('Overdue task: Collect hospital records',{exact:true}).waitFor();await shot('stage-list');
  await board.getByLabel('Stage view').selectOption('kanban');await board.getByRole('region',{name:'Demand-ready',exact:true}).getByRole('button',{name:'Inspect stages',exact:true}).waitFor();await shot('stage-kanban');
  assert.deepEqual(errors,[]);
 }finally{await browser.close();await h.close();}
});
