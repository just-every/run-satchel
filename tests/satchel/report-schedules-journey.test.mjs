import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from '@playwright/test';
import {harness,open} from './harness.mjs';
import {assertViewportFits} from './browser-shots.mjs';
const nextMonday=(weeks=0)=>{for(let d=1+7*weeks;d<=8+7*weeks;d++){const probe=new Date(Date.now()+d*86400000),parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',weekday:'short',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(probe).map(p=>[p.type,p.value]));if(parts.weekday!=='Mon')continue;for(const utcHour of [12,13]){const t=Date.UTC(+parts.year,+parts.month-1,+parts.day,utcHour,0);if(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',hourCycle:'h23'}).format(new Date(t))==='08')return t;}}};
const iconOnly=page=>page.evaluate(()=>[...document.querySelectorAll('button,a[href],[role=button]')].filter(e=>!e.textContent.trim()&&!e.querySelector('input,img[alt]')).map(e=>e.outerHTML.slice(0,160)));
const width=1440,height=1000;
test(`REPORT-003 the principal schedules a weekly overdue-work summary, sees a failed delivery as an exception and removes a recipient at ${width}px`,async()=>{
 let failing=true;
 const h=await harness({mailResponse:message=>message.subject.startsWith('Weekly summary')&&message.to.includes('lawyer@example.test')&&failing?Response.json({name:'validation_error',message:'Mailbox refused'},{status:422}):Response.json({id:'ok-'+Math.random()})}),browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']});
 try{
  await h.json('/team',{email:'lawyer@example.test',name:'Marcus Lee',role:'lawyer'},h.owner);await h.json('/team/invite',{email:'lawyer@example.test'},h.owner);await h.login('lawyer@example.test');
  const m=await open(h,'Harper lease dispute','Harper Bakery LLC','Main Street Holdings');await h.json('/matters/'+m.id+'/access',{email:'lawyer@example.test'},h.owner);await h.json('/matters/'+m.id+'/tasks',{title:'Serve the notice',priority:'high',dueDate:'2026-09-01'},h.owner);await h.json('/providers/mail/review',{termsUrl:'https://resend.com/legal/terms-of-service',confirmed:true},h.owner);
  const errors=[],page=await(await browser.newContext({viewport:{width,height},ignoreHTTPSErrors:true})).newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(String(e)));
  await page.goto(h.origin+'/signin');await page.getByLabel('Email').fill('owner@example.test');await page.getByRole('button',{name:'Email a sign-in link'}).click();await page.getByText('a sign-in link is on its way').waitFor();
  const mail=h.mails.toReversed().find(x=>x.to.includes('owner@example.test')),link=(mail.text??mail.html).match(/https:\/\/[^\s"<]+\/auth\/confirm\?token=[^\s"&<]+/)[0];await page.goto(link);await page.getByRole('button',{name:'Confirm'}).click();await page.waitForURL(/\/setup/);await page.getByLabel('Your name').fill('Avery Barton');await page.getByRole('checkbox').check();await page.getByRole('button',{name:'Finish setup'}).click();await page.waitForURL(/\/app/);
  await page.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name:'Reports',exact:true}).click();const panel=page.locator('section.report-schedules');await panel.getByRole('heading',{name:'Scheduled summaries'}).waitFor();
  await panel.getByText('Save a report definition').click();await panel.getByLabel('Saved report name').fill('Open work');await panel.getByLabel('Saved case status').selectOption('open');await panel.getByRole('button',{name:'Save definition',exact:true}).click();await page.getByRole('status').getByText('Report definition saved').waitFor();await panel.getByRole('link',{name:'Export Open work CSV'}).waitFor();
  await panel.getByText('Schedule a weekly summary').click();const form=panel.locator('form',{has:page.getByRole('button',{name:'Save schedule',exact:true})});
  await form.getByLabel('Report name').fill('Weekly overdue work');await form.getByLabel('Day').selectOption('1');await form.getByLabel('Timezone (IANA)').fill('America/New_York');await form.getByLabel('Recipients (emails, comma separated)').fill('owner@example.test, lawyer@example.test');await form.getByRole('button',{name:'Save schedule',exact:true}).click();await page.getByRole('status').getByText('Schedule saved').waitFor();
  await panel.getByRole('article',{name:'Schedule Weekly overdue work'}).getByText('Recipients: owner@example.test, lawyer@example.test').waitFor();
  const slot=nextMonday();await h.scheduled(slot+5*60000);await page.reload();await page.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name:'Reports',exact:true}).click();
  const card=panel.getByRole('article',{name:'Schedule Weekly overdue work'});await card.getByText(/lawyer@example.test · failed · Provider result/).waitFor();await card.getByText(/owner@example.test · accepted/).waitFor();
  const exception=panel.getByRole('article',{name:'Exception for lawyer@example.test'});await exception.getByText(/lawyer@example.test · open · due \d{4}-\d{2}-\d{2}/).waitFor();
  await exception.getByLabel('What was done for lawyer@example.test').fill('Asked Marcus to fix his mailbox');await exception.getByRole('button',{name:'Resolve exception for lawyer@example.test'}).click();await page.getByRole('status').getByText('Exception resolved').waitFor();await exception.getByText(/lawyer@example.test · resolved/).waitFor();
  await card.getByLabel('Recipient to remove from Weekly overdue work').selectOption('lawyer@example.test');await card.getByLabel('Reason for removing from Weekly overdue work').fill('Left the litigation group');await card.getByRole('button',{name:'Remove a recipient from Weekly overdue work'}).click();await page.getByRole('status').getByText('Recipient removed').waitFor();await card.getByText('Recipients: owner@example.test',{exact:true}).waitFor();
  const before=h.mails.length;failing=false;await h.scheduled(nextMonday(1)+5*60000);assert.deepEqual(h.mails.slice(before).map(x=>x.to[0]),['owner@example.test'],'The removed recipient receives nothing');
  assert.deepEqual(await iconOnly(page),[]);await assertViewportFits(page);
  if(process.env.SATCHEL_SCREENSHOTS){await page.reload();await page.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name:'Reports',exact:true}).click();await card.waitFor();await card.scrollIntoViewIfNeeded();await page.screenshot({path:`${process.env.SATCHEL_SCREENSHOTS}/report-schedules-${width}.png`});}
  assert.deepEqual(errors,[]);
 }finally{await browser.close();await h.close();}
});
