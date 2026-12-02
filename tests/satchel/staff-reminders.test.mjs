import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from '@playwright/test';
import {harness,open} from './harness.mjs';

const ownerEmail='owner@example.test';
const reminderMail=h=>h.mails.filter(message=>message.subject==='Satchel reminder');
const taskMail=h=>h.mails.filter(message=>message.subject==='Satchel task notification');
const inbox=(h,cookie)=>h.json('/staff-reminders',undefined,cookie);
const reviewMail=h=>h.json('/providers/mail/review',{termsUrl:'https://mail.example.test/terms',confirmed:true},h.owner);
async function addStaff(h,m,email,name){
 await h.json('/team',{email,name,role:'assistant'},h.owner);
 await h.json('/team/invite',{email},h.owner);
 const session=await h.login(email);
 await h.json('/matters/'+m.id+'/access',{email},h.owner);
 return session;
}

test('CAL-011 a reassigned task and moved appointment remind only current participants once across worker restarts',async()=>{
 const h=await harness();
 try{
  const m=await open(h,'Privileged litigation review');
  await reviewMail(h);
  const day=86_400_000,start=Date.now();
  const date=days=>new Date(start+days*day).toISOString().slice(0,10);
  const tomorrow=date(1),movedTo=date(2);
  const formerEmail='former@example.test',currentEmail='current@example.test',guestEmail='guest@example.test';
  const former=await addStaff(h,m,formerEmail,'Former owner');
  const current=await addStaff(h,m,currentEmail,'Current owner');
  const guest=await addStaff(h,m,guestEmail,'Invited guest');
  const task=await h.json('/matters/'+m.id+'/tasks',{
   title:'Prepare confidential witness statement',ownerEmail:formerEmail,dueDate:tomorrow,
   reminder:{mode:'both',offsetMinutes:60},
  },h.owner);
  const appointment=await h.json('/matters/'+m.id+'/appointments',{
   title:'Private strategy discussion',location:'Private conference room',videoUrl:'https://meeting.example.test/confidential',
   date:tomorrow,time:'11:00',timezone:'America/Phoenix',durationMinutes:30,
   frequency:'weekly',interval:1,occurrences:2,attendees:[guestEmail,formerEmail],
   reminder:{mode:'both',offsetMinutes:15},
  },h.owner);
  await h.json('/tasks/'+task.id+'/assign',{email:currentEmail,reason:'Coverage',revision:task.revision},h.owner);
  await h.json('/appointments/'+appointment.id+'/occurrences/0/move',{date:movedTo,time:'11:00',reason:'Guest availability'},h.owner);
  await h.json('/appointments/'+appointment.id+'/occurrences/1/cancel',{reason:'Follow-up no longer needed'},h.owner);
  await h.json('/appointments/'+appointment.id+'/calendar-only',{calendarOnly:true},current,404);
  await h.json('/appointments/'+appointment.id+'/calendar-only',{calendarOnly:true},h.owner);
  const calendar=await h.json('/matters/'+m.id+'/calendar',undefined,h.owner);
  assert.deepEqual(calendar.calendarOnlyAppointmentIds,[appointment.id]);

  await h.restart();
  await h.scheduled(tomorrow+'T07:59:59Z');
  assert.deepEqual(reminderMail(h),[]);
  assert.deepEqual(await inbox(h,current),[]);
  await h.scheduled(tomorrow+'T08:00:00Z');
  const [taskReminder]=await inbox(h,current);
  assert.equal(taskReminder.itemId,task.id);
  assert.equal(taskReminder.scheduledFor,tomorrow+'T08:00:00.000Z');
  assert.deepEqual(reminderMail(h).map(email=>email.to),[[currentEmail]]);
  assert.deepEqual(await inbox(h,former),[]);
  await h.json('/staff-reminders/'+taskReminder.id+'/actions',{action:'dismiss'},former,404);
  await h.json('/team',{email:formerEmail,name:'Former owner',role:'client'},h.owner);
  await h.json('/staff-reminders',undefined,former,403);

  await h.scheduled(tomorrow+'T17:45:00Z'); // Former appointment reminder time.
  await h.scheduled(movedTo+'T17:44:59Z');
  assert.deepEqual(await inbox(h,guest),[]);
  assert.equal(reminderMail(h).length,1);
  await h.restart();
  await Promise.all([h.scheduled(movedTo+'T17:45:00Z'),h.scheduled(movedTo+'T17:45:00Z')]);
  const received=await inbox(h,guest);
  assert.deepEqual(received.map(r=>[r.itemId,r.scheduledFor,r.emailStatus]),[[appointment.id,movedTo+'T17:45:00.000Z','accepted']]);
  assert.deepEqual(await inbox(h,h.owner),[]);
  assert.deepEqual((await inbox(h,current)).map(r=>r.id),[taskReminder.id]);

  await h.restart();
  await h.scheduled(movedTo+'T17:46:00Z');
  await h.scheduled(date(8)+'T17:45:00Z'); // Cancelled occurrence.
  assert.deepEqual(reminderMail(h).map(email=>email.to),[[currentEmail],[guestEmail]]);
  for(const email of reminderMail(h)){
   assert.equal(email.text,h.origin+'/app?reminders=1');
   assert.ok(!email.html);
  }
  await h.json('/staff-reminders',undefined,'',401);
  await h.json('/matters/'+m.id+'/access',{email:guestEmail,remove:true},h.owner);
  assert.deepEqual(await inbox(h,guest),[]);
  await h.json('/staff-reminders/'+received[0].id+'/actions',{action:'snooze',minutes:15},guest,404);
 }finally{await h.close();}
});

test('CAL-011 staff use firm defaults and overrides, then snooze and dismiss in the authenticated workspace',async()=>{
 const h=await harness();
 let browser;
 try{
  const m=await open(h),email='staff@example.test',staff=await addStaff(h,m,email,'Invited staff');
  await reviewMail(h);
  const path='/matters/'+m.id+'/tasks',defaults='/staff-reminders/defaults';
  assert.equal((await h.json(defaults,undefined,h.owner)).task.mode,'off');
  await h.json(defaults,{kind:'task',mode:'both',offsetMinutes:60},staff,403);
  await h.json(defaults,{kind:'task',mode:'both',offsetMinutes:60},h.owner);
  const task=await h.json(path,{title:'Review exhibits',ownerEmail:email,dueDate:'2026-11-20'},h.owner);
  const noReminder=await h.json(path,{title:'No reminder for this task',ownerEmail:email,dueDate:'2026-11-20'},h.owner);
  await h.json('/tasks/'+noReminder.id+'/reminder',{reminder:{mode:'off'}},h.owner);
  const workspace=await h.json(path,{
   title:'In-app only',ownerEmail:email,dueDate:'2026-11-20',reminder:{mode:'workspace',offsetMinutes:45},
  },h.owner);
  const completed=await h.json(path,{title:'Already complete',ownerEmail:email,dueDate:'2026-11-20'},h.owner);
  await h.json('/tasks/'+completed.id+'/complete',{evidence:'Exhibits reviewed'},h.owner);
  await h.scheduled('2026-11-20T08:00:00Z');
  assert.deepEqual((await inbox(h,staff)).map(r=>r.itemId),[task.id]);
  await h.scheduled('2026-11-20T08:15:00Z');
  const received=await inbox(h,staff);
  assert.deepEqual(received.map(r=>[r.itemId,r.emailStatus]),[[workspace.id,'off'],[task.id,'accepted']]);
  assert.equal(reminderMail(h).length,1);

  browser=await chromium.launch({headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844},ignoreHTTPSErrors:true});
  await page.goto(reminderMail(h)[0].text);
  await page.getByRole('link',{name:'Open sign in'}).click();
  await page.getByLabel('Email',{exact:true}).fill(email);
  await page.getByRole('button',{name:'Email a sign-in link'}).click();
  await page.getByText('a sign-in link is on its way').waitFor();
  const signIn=h.mails.at(-1).text.match(/https:\/\/[^\s]+\/auth\/confirm\?token=[^\s]+/)[0];
  await page.goto(signIn);
  await page.getByRole('button',{name:'Confirm',exact:true}).click();
  await page.getByRole('heading',{level:1,name:'Reminders',exact:true}).waitFor();
  const card=page.locator('article',{hasText:'Review exhibits'});
  const action=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/staff-reminders/'+received[1].id+'/actions'));
  await card.getByRole('button',{name:'Snooze 15 minutes'}).click();
  const {snoozedUntil}=await (await action).json();
  const wake=Date.parse(snoozedUntil);
  await page.getByRole('status').getByText('Reminder snoozed for 15 minutes').waitFor();
  await card.waitFor({state:'hidden'});

  await h.restart();
  await h.scheduled(wake-1);
  assert.deepEqual((await inbox(h,staff)).map(r=>r.itemId),[workspace.id]);
  await h.scheduled(wake);
  await page.reload();
  await card.getByRole('button',{name:'Dismiss',exact:true}).click();
  await page.getByRole('status').getByText('Reminder dismissed').waitFor();
  await card.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth),0);
  assert.deepEqual((await inbox(h,staff)).map(r=>r.itemId),[workspace.id]);
  assert.equal(reminderMail(h).length,1);
 }finally{await browser?.close();await h.close();}
});

test('CAL-011 native archives retain reminder settings and delivery history while email waits for a fresh provider review',async()=>{
 const source=await harness();
 let restored;
 try{
  const m=await open(source),defaults='/staff-reminders/defaults';
  const path='/matters/'+m.id+'/tasks';
  await source.json(defaults,{kind:'task',mode:'both',offsetMinutes:60},source.owner);
  const first=await source.json(path,{title:'First task',ownerEmail,dueDate:'2027-01-04'},source.owner);
  const second=await source.json(path,{title:'Second task',ownerEmail,dueDate:'2027-01-05',reminder:{mode:'both',offsetMinutes:30}},source.owner);
  const third=await source.json(path,{title:'Third task',ownerEmail,dueDate:'2027-01-06'},source.owner);
  const appointment=await source.json('/matters/'+m.id+'/appointments',{
   title:'Private strategy discussion',date:'2027-01-05',time:'11:00',timezone:'Etc/UTC',
   durationMinutes:30,frequency:'once',attendees:[],reminder:{mode:'both',offsetMinutes:15},
  },source.owner);
  await source.json('/appointments/'+appointment.id+'/calendar-only',{calendarOnly:true},source.owner);
  await source.scheduled('2027-01-04T08:00:00Z');
  const [delivery]=await inbox(source,source.owner);
  assert.deepEqual([delivery.itemId,delivery.emailStatus],[first.id,'failed']);
  assert.deepEqual(reminderMail(source),[]);
  await source.json('/staff-reminders/'+delivery.id+'/actions',{action:'dismiss'},source.owner);
  await reviewMail(source);
  await source.json('/tasks/'+second.id+'/assign',{email:ownerEmail,reason:'Firm coverage'},source.owner);
  assert.equal((await source.json(defaults,undefined,source.owner)).emailAuthorized,true);

  const backup=h=>h.request('/api/satchel/backup',undefined,h.owner).then(async response=>{
   assert.equal(response.status,200);
   return response.text();
  });
  const archive=await backup(source);
  const reminderRows=value=>value.trim().split('\n').map(JSON.parse).filter(part=>part.kind==='part')
   .flatMap(part=>part.items).filter(item=>item.kind==='row'&&/^s_(staff_reminder|staff_task_notification_mail|appointment_calendar_only)/.test(item.table))
   .map(item=>JSON.stringify(item)).sort();
  assert.deepEqual([...new Set(reminderRows(archive).map(part=>JSON.parse(part).table))].sort(),[
   's_appointment_calendar_only','s_staff_reminder_defaults','s_staff_reminder_deliveries','s_staff_reminder_overrides',
   's_staff_task_notification_mail',
  ]);

  restored=await harness({bindings:{OWNER_EMAIL:'other-firm@example.test'}});
  assert.deepEqual(await inbox(restored,restored.owner),[]);
  await restored.json('/staff-reminders/'+delivery.id+'/actions',{action:'dismiss'},restored.owner,404);
  await restored.close();
  restored=await harness();
  const result=await restored.json('/restore',{archive,confirm:'RESTORE'},restored.owner);
  assert.equal(result.phase,'complete');
  assert.deepEqual(reminderRows(await backup(restored)),reminderRows(archive));
  assert.deepEqual(await inbox(restored,restored.owner),[]);
  assert.equal((await restored.json(defaults,undefined,restored.owner)).emailAuthorized,false);
  await restored.scheduled('2027-01-05T08:30:00Z');
  assert.deepEqual((await inbox(restored,restored.owner)).map(r=>[r.itemId,r.emailStatus]),[[second.id,'failed']]);
  await restored.scheduled('2027-01-05T10:45:00Z');
  assert.deepEqual(reminderMail(restored),[]);
  assert.deepEqual(taskMail(restored),[]);
  await reviewMail(restored);
  await restored.restart();
  await restored.scheduled('2027-01-06T08:00:00Z');
  assert.equal((await inbox(restored,restored.owner))[0].itemId,third.id);
  assert.deepEqual(reminderMail(restored).map(mail=>mail.to),[[ownerEmail]]);
 }finally{await restored?.close();await source.close();}
});

test('CAL-011 email follows the current task owner for assignments and newly completed prerequisites',async()=>{
 const h=await harness();
 try{
  const m=await open(h,'Privileged discovery');
  const formerEmail='former@example.test', currentEmail='current@example.test';
  const former=await addStaff(h,m,formerEmail,'Former owner');
  const current=await addStaff(h,m,currentEmail,'Current owner');
  const tasks='/matters/'+m.id+'/tasks';
  const prerequisite=await h.json(tasks,{title:'Verify private exhibit'},h.owner);
  const task=await h.json(tasks,{
   title:'Prepare privileged filing',ownerEmail:formerEmail,prerequisites:[prerequisite.id],
   reminder:{mode:'both',offsetMinutes:60},
  },h.owner);
  await h.scheduled(Date.now());
  assert.deepEqual(taskMail(h),[]);
  assert.equal((await h.json('/notifications',undefined,former))[0].taskId,task.id);
  await reviewMail(h);
  const assign='/tasks/'+task.id+'/assign';
  const temporary=await h.json(assign,{email:currentEmail,reason:'Temporary coverage',revision:task.revision},h.owner);
  await h.json(assign,{email:formerEmail,reason:'Original coverage restored',revision:temporary.revision},h.owner);
  await h.restart();
  const dispatch=()=>h.scheduled(Date.now()+1_000);
  await Promise.all([dispatch(),dispatch()]);
  assert.deepEqual(taskMail(h).map(mail=>mail.to),[[formerEmail]]);
  await h.json(assign,{email:currentEmail,reason:'Final coverage'},h.owner);
  await dispatch();

  const outcomes=await Promise.all([1,2].map(()=>h.request('/api/satchel/tasks/'+prerequisite.id+'/complete',{
   evidence:'Verified in case file',
  },h.owner)));
  assert.deepEqual(outcomes.map(response=>response.status).sort(),[200,409]);
  await dispatch();
  assert.match((await h.json('/notifications',undefined,current))[0].message,/ready to start/);
  assert.deepEqual(taskMail(h).map(mail=>mail.to),[[formerEmail],[currentEmail],[currentEmail]]);
  await h.restart();
  await dispatch();
  assert.equal(taskMail(h).length,3);
  for(const mail of taskMail(h)){
   assert.equal(mail.text,h.origin+'/app?reminders=1');
   assert.ok(!mail.html);
  }
  assert.deepEqual(reminderMail(h),[]);
 }finally{await h.close();}
});
