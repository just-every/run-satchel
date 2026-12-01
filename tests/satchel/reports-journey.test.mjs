import {assertViewportFits} from './browser-shots.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {chromium} from '@playwright/test';
import {harness,open} from './harness.mjs';
import {authorizeAgent} from './agent-fixture.mjs';
import {reportFoundation,csvRows} from './report-fixture.mjs';
async function signIn(page,h,email){
 await page.goto(h.origin+'/signin');await page.getByLabel('Email',{exact:true}).fill(email);await page.getByRole('button',{name:'Email a sign-in link'}).click();await page.getByText('a sign-in link is on its way').waitFor();
 const mail=h.mails.toReversed().find(m=>m.to.includes(email)),link=(mail.text??mail.html).match(/https:\/\/[^\s"<]+\/auth\/confirm\?token=[^\s"&<]+/)[0];await page.goto(link);await page.getByRole('button',{name:'Confirm',exact:true}).click();await page.waitForURL(/\/setup|\/app/);
 if(page.url().includes('/setup')){await page.getByLabel('Your name').fill('Jordan Lee');await page.getByRole('checkbox').check();await page.getByRole('button',{name:'Finish setup'}).click();await page.waitForURL(/\/app/);}
 await page.getByRole('heading',{name:'Matters',level:1,exact:true}).waitFor();
}
const width=1440,height=1000;
test(`REPORT-001 an attorney filters Litigation, drills an overdue source, downloads matching CSV and inspects outcomes and lead practice at ${width}px`,async()=>{
 const h=await harness(),browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']});try{
  const f=await reportFoundation(h),context=await browser.newContext({viewport:{width,height},ignoreHTTPSErrors:true,acceptDownloads:true}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(String(e)));page.setDefaultTimeout(15000);
  const shot=async(locator,name)=>{await assertViewportFits(page);if(process.env.SATCHEL_SCREENSHOTS){await mkdir(process.env.SATCHEL_SCREENSHOTS,{recursive:true});await locator.screenshot({path:`${process.env.SATCHEL_SCREENSHOTS}/${width}-${name}.png`});}};
  const tab=async name=>{await page.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name,exact:true}).click();await page.getByRole('heading',{name,level:1,exact:true}).waitFor();};
  await signIn(page,h,'lawyer@example.test');await tab('Reports');await page.getByText(/permitted matters in this cohort/).waitFor();
  await page.getByLabel('Report practice',{exact:true}).selectOption('LIT');await page.getByLabel('Report owner',{exact:true}).selectOption('lawyer@example.test');
  await page.getByRole('button',{name:'Apply report filters',exact:true}).click();await page.getByText('2 permitted matters in this cohort',{exact:false}).waitFor();
  for(const name of ['Case status','Stage duration','Legal outcomes','Lead conversion','Evidence gaps','Deadlines','Workload'])await page.getByRole('heading',{name,level:2,exact:true}).waitFor();
  assert.ok(!(await page.locator('main').innerText()).includes(f.hidden.title));await shot(page.locator('main'),'reports-overview');
  await page.getByRole('button',{name:'Show overdue Deadlines',exact:true}).click();await page.getByRole('heading',{name:'Overdue Deadlines details',exact:true}).waitFor();
  const rows=page.getByRole('region',{name:'Overdue Deadlines report rows'});await rows.getByText('Discovery response due',{exact:true}).waitFor();await rows.getByRole('cell',{name:'Overdue',exact:true}).waitFor();assert.equal(await rows.locator('tbody tr').count(),1);await shot(rows,'reports-overdue');
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Export overdue Deadlines',exact:true}).click()]);const chunks=[];for await(const c of await download.createReadStream())chunks.push(c);const csv=csvRows(Buffer.concat(chunks).toString('utf8'));assert.deepEqual(csv.map(r=>[r.id,r.title]),[[f.deadline.id,'Discovery response due']]);
  await rows.getByRole('button',{name:'Open matter '+f.active.matter_number,exact:true}).click();await page.getByRole('heading',{name:'Matters',level:1,exact:true}).waitFor();assert.equal(await page.getByLabel('Current matter').inputValue(),f.active.id);
  const register=page.locator('section.panel',{has:page.getByRole('heading',{name:'Matter register',exact:true})});
  const findMatter=register.getByRole('searchbox',{name:'Find a matter'});
  for(const query of ['Litigation','LIT']){
   await findMatter.fill(query);
   assert.equal(await register.getByRole('button',{name:new RegExp(f.active.matter_number)}).count(),1);
   assert.equal(await register.getByRole('button',{name:new RegExp(f.closed.matter_number)}).count(),1);
   assert.equal(await register.getByRole('button',{name:new RegExp(f.estate.matter_number)}).count(),0);
  }
  const leads=page.locator('section.panel',{has:page.getByRole('heading',{name:'Lead pipeline',exact:true})});await leads.getByText('Add a lead',{exact:true}).click();const add=leads.locator('form',{has:page.getByRole('button',{name:'Add lead',exact:true})});await add.getByLabel('Practice area',{exact:true}).selectOption('LIT');await add.getByLabel('Prospect name',{exact:true}).fill('Taylor litigation inquiry');await add.getByLabel('Inquiry summary').fill('Advice about a commercial contract dispute');await add.getByLabel('Referral source').fill('Client referral');await shot(add,'lead-practice');await add.getByRole('button',{name:'Add lead',exact:true}).click();await page.getByRole('status').getByText('Lead added',{exact:true}).waitFor();await leads.getByRole('article',{name:'Lead Taylor litigation inquiry',exact:true}).locator('p').filter({hasText:/^LIT ·/}).waitFor();
  await tab('Reports');await page.getByText(/permitted matters in this cohort/).waitFor();await page.getByLabel('Report practice').selectOption('LIT');await page.getByLabel('Report owner').selectOption('lawyer@example.test');await page.getByRole('button',{name:'Apply report filters'}).click();await page.getByText('2 permitted matters in this cohort',{exact:false}).waitFor();await page.getByRole('button',{name:'Show Legal outcomes',exact:true}).click();const outcome=page.getByRole('region',{name:'Legal outcomes report rows'});await outcome.getByRole('cell',{name:'Settled',exact:true}).waitFor();await shot(outcome,'reports-outcomes');
  await page.getByRole('button',{name:'Show Lead conversion',exact:true}).click();const conversion=page.getByRole('region',{name:'Lead conversion report rows'});await conversion.getByText('Dana unclassified inquiry',{exact:true}).waitFor();await conversion.getByRole('cell',{name:'No practice',exact:true}).first().waitFor();await shot(conversion,'reports-conversion');assert.deepEqual(errors,[]);
 }finally{await browser.close();await h.close();}
 await proveRecoveredWorkInBrowser();
});

async function proveRecoveredWorkInBrowser(){
 const h=await harness(),browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']});
 try{
  const address={line1:'200 Park Avenue',city:'New York',state:'NY',zip:'10166'};
  await h.json('/firm',{settings:{name:'Barton & Lee LLP',email:'office@example.test',phone:'212-555-0100',address,timezone:'America/New_York',billing:{defaultRateCents:30000,incrementMinutes:6,paymentTermsDays:30},fiscal:{yearStartMonth:1,basis:'cash'},offices:[{name:'Main',phone:'212-555-0100',timezone:'America/New_York',address}],practiceAreas:[{code:'LIT',name:'Litigation'}]}},h.owner);
  const assisted=await open(h,'Barton engagement'),declinedOnly=await open(h,'Northfield review','Northfield Works','Evergreen Partners'),manual=await open(h,'Morgan review','Morgan Family','Pinebrook Advisors'),walled=await open(h,'Sealed acquisition','Juniper Holdings','Cedar Industrial');
  const {today:date}=await h.json('/reports',undefined,h.owner),route='/reports/recovered-work';
  const report=(query='')=>h.json(route+query,undefined,h.owner);
  const key=await h.json('/keys',{label:'Time recovery assistant'},h.owner);
  const doc=await h.json('/matters/'+assisted.id+'/documents',{name:'Engagement activity record.txt',mime:'text/plain',visibility:'matter',contentBase64:Buffer.from('Reviewed engagement correspondence').toString('base64')},h.owner);
  const prepare=async(matter,title,minutes,documentId)=>{
   const {auth}=await authorizeAgent(h,key,matter.id,{delegation:{actions:['prepare-time'],sources:documentId?[{documentId,version:1,kind:'matter'}]:[]}});
   return h.json('/agent/prepare-time',{matterId:matter.id,date,title,minutes,billable:true,source:'Reviewed activity record',...(documentId?{documentId}:{})},'',200,auth);
  };
  const accepted=await prepare(assisted,'Engagement correspondence review',54,doc.id);
  const declined=await prepare(declinedOnly,'Duplicate review suggestion',90);
  const hidden=await prepare(walled,'Sealed acquisition review',75);
  await h.json('/proposals/'+hidden.id+'/decide',{decision:'approve',confirmed:true},h.owner);
  const buried=await h.json('/time/post',{from:date,to:date},h.owner);
  const hiddenEntry=buried.days.flatMap(d=>d.drafts).find(d=>d.matterId===walled.id).entryId;
  assert.equal((await report()).recoveredMinutes,75,'The time is in the report before wall access is removed');
  const hiddenDraft=await prepare(walled,'Sealed due diligence',25);
  await h.json('/proposals/'+hiddenDraft.id+'/decide',{decision:'approve',confirmed:true},h.owner);
  const hiddenPending=await prepare(walled,'Sealed filing review',10);
  for(const [matter,minutes] of [[manual,20],[declinedOnly,10]])await h.json('/matters/'+matter.id+'/entries',{kind:'time',date,description:'Manually recorded review',minutes},h.owner);
  const custodianEmail='custodian@example.test';
  await h.json('/team',{email:custodianEmail,name:'Wall custodian',role:'lawyer'},h.owner);await h.json('/team/invite',{email:custodianEmail},h.owner);
  const custodian=await h.login(custodianEmail);
  await h.json('/matters/'+walled.id+'/access',{email:custodianEmail},h.owner);
  await h.json('/matters/'+walled.id+'/wall',{custodianEmail,members:[],reason:'Ethical screen for adverse representation',revision:null},h.owner);
  for(const proposal of [hidden,hiddenDraft,hiddenPending]){
   const refusal=await h.json('/proposals/'+proposal.id+'/decide',{decision:'decline',reason:'Already recorded'},h.owner,404);
   assert.equal(refusal.error,'Proposal not found');
  }
  await h.json(route,undefined,custodian,403);
  await h.json(route+'?baseline=other',undefined,h.owner,400);

  const context=await browser.newContext({viewport:{width:390,height:844},ignoreHTTPSErrors:true}),page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(String(error)));page.setDefaultTimeout(15000);
  const tab=name=>page.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name,exact:true}).click();
  await signIn(page,h,'owner@example.test');
  await tab('Preparations');
  const preparation=title=>page.locator('article.record').filter({hasText:title});
  const accept=preparation('Engagement correspondence review');
  await accept.getByRole('checkbox',{name:'I performed this work and have not already recorded it.'}).check();
  await accept.getByRole('button',{name:'Accept preparation'}).click();
  await page.getByText('Preparation accepted and decision recorded',{exact:true}).waitFor();
  const decline=preparation('Duplicate review suggestion');
  await decline.getByText('Decline',{exact:true}).click();
  await decline.getByLabel('Reason',{exact:true}).fill('Already captured by the timekeeper');
  await decline.getByRole('button',{name:'Decline preparation'}).click();
  await page.getByText('Preparation declined',{exact:true}).waitFor();

  const section=page.getByRole('region',{name:'Recovered work and agent decisions',exact:true});
  const openReport=async()=>{
   await tab('Reports');
   await page.getByRole('button',{name:'Show recovered work and agent decisions'}).click();
  };
  await openReport();
  await section.getByText('0 recovered billable minutes',{exact:true}).waitFor();
  const pending=await report();
  assert.equal(pending.recommendations.find(p=>p.id===accepted.id).draftStatus,'draft');
  assert.equal(pending.recommendations.find(p=>p.id===accepted.id).postedEntry,null);

  await tab('Time & bills');
  const draft=page.getByRole('article',{name:/Draft .*Engagement correspondence review/});
  await draft.getByLabel('Time spent (min)').fill('41');
  await draft.getByRole('button',{name:'Save draft'}).click();
  await page.getByText('Draft saved',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Post day '+date,exact:true}).click();
  await page.getByText('Day posted',{exact:true}).waitFor();
  const hiddenBilling=await h.json('/matters/'+walled.id+'/billing',undefined,custodian);
  assert.deepEqual(hiddenBilling.entries.map(entry=>entry.id),[hiddenEntry]);
  const billing=await h.json('/matters/'+assisted.id+'/billing',undefined,h.owner);
  const [entry]=billing.entries;
  assert.equal(billing.entries.length,1);
  const result=await report();
  assert.deepEqual(result.assisted,{matterCount:1,postedMinutes:41,minutesPerMatter:41});
  assert.deepEqual(result.comparison,{matterCount:2,postedMinutes:30,minutesPerMatter:15});
  assert.equal(result.recoveredMinutes,41);
  assert.equal(result.recommendations.length,2);
  const approved=result.recommendations.find(p=>p.id===accepted.id);
  assert.equal(approved.decidedBy,'owner@example.test');assert.equal(approved.proposedMinutes,54);
  assert.equal(approved.postedEntry.id,entry.id);assert.equal(approved.postedEntry.minutes,41);
  assert.equal(approved.source.id,doc.id);assert.equal(approved.source.version,1);
  const rejected=result.recommendations.find(p=>p.id===declined.id);
  assert.equal(rejected.status,'declined');assert.equal(rejected.recoveredMinutes,0);assert.equal(rejected.postedEntry,null);
  for(const restricted of [walled.id,walled.title,hidden.id,hidden.payload.title,hiddenEntry,hiddenDraft.id,hiddenPending.id])assert.ok(!JSON.stringify(result).includes(restricted));
  const filtered=await report('?status=closed');assert.equal(filtered.assisted.matterCount+filtered.comparison.matterCount,0);assert.deepEqual(filtered.recommendations,[]);

  await openReport();
  await section.getByText('41 recovered billable minutes',{exact:true}).waitFor();
  await section.getByLabel('Comparison baseline').selectOption('no-recommendations');
  const baseline=section.getByRole('row',{name:/Matters with no recommendations/});
  await baseline.waitFor();
  assert.deepEqual(await baseline.getByRole('cell').allTextContents(),['1','20','20']);
  await section.getByText('Duplicate review suggestion',{exact:true}).click();
  const declineDetails=section.locator('details').filter({hasText:'Duplicate review suggestion'});
  await declineDetails.getByText('Already captured by the timekeeper',{exact:true}).waitFor();
  assert.match(await declineDetails.locator('summary').innerText(),/Declined · 0 recovered min/);
  assert.equal(await declineDetails.getByRole('button',{name:'Open posted entry'}).count(),0);
  await section.getByText('Engagement correspondence review',{exact:true}).click();
  const acceptedDetails=section.locator('details').filter({hasText:'Engagement correspondence review'});
  await acceptedDetails.getByText(/Accepted by owner@example.test/).waitFor();
  await acceptedDetails.getByText('synthetic-satchel-1',{exact:true}).waitFor();
  assert.equal(await acceptedDetails.getByRole('link',{name:'Engagement activity record.txt · version 1'}).getAttribute('href'),'/api/satchel/documents/'+doc.id+'/file?version=1');
  assert.equal(await page.getByText('Sealed acquisition review',{exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth),0);
  await acceptedDetails.getByRole('button',{name:'Open posted entry'}).click();
  const source=page.getByRole('region',{name:'Posted time entry'});
  await source.getByText('Engagement correspondence review',{exact:true}).waitFor();
  await source.getByText(/41 min · Billable/).waitFor();
  assert.equal(await page.getByLabel('Current matter').inputValue(),assisted.id);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();await h.close();}
}
