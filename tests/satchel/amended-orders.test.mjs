import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from '@playwright/test';
import {PDFDocument,StandardFonts} from 'pdf-lib';
import {harness,open} from './harness.mjs';

test('AGENT-003 cites exact order versions and only adds an approved date to Calendar',async()=>{
 const h=await harness();
 try{
  const m=await open(h),documents='/matters/'+m.id+'/documents',compare='/matters/'+m.id+'/order-comparison';
  const upload=(name,body,extra={})=>h.json(documents,{name,mime:'text/plain',visibility:'matter',contentBase64:Buffer.from(body).toString('base64'),...extra},h.owner);
  const oldOrder='Responses are due on October 8, 2027.\nThe hearing is set for October 19, 2027.\nThe hearing is set for October 12, 2027.\nFile exhibits by October 5, 2027.\nSubmit objections by October 1, 2027.';
  const amendedOrder='Responses are due on 10/11/2027.\nThe hearing is set for October 19, 2027.\nThe hearing is set for October 19, 2027.\nFile exhibits by October 5, 2027.';
  const earlier=await upload('Order.txt',oldOrder);
  const amended=await upload('Amended order.txt',amendedOrder,{documentId:earlier.id,revision:earlier.revision});
  const selection={earlier:{documentId:earlier.id,version:1},amended:{documentId:amended.id,version:2}};
  const review=await h.json(compare,selection,h.owner);
  const [ambiguous,hearing]=review.rows;
  const decision=row=>'/proposals/'+row.id+'/decide';
  const approval={decision:'approve',title:'Amended hearing',kind:'hearing',date:'2027-10-19',timezone:'America/New_York',note:'Checked the amended order.'};
  const calendar='/matters/'+m.id+'/calendar';
  assert.deepEqual((await h.json(calendar,undefined,h.owner)).deadlines,[]);
  assert.deepEqual(review.rows.map(row=>[row.expression,row.suggestedDate,row.uncertain]),[
   ['10/11/2027',null,true],['October 19, 2027','2027-10-19',false]
  ]);
  assert.deepEqual(review.rows.map(row=>[row.earlier.text,row.amended.text]),[
   ['Responses are due on October 8, 2027.','Responses are due on 10/11/2027.'],
   ['The hearing is set for October 12, 2027.','The hearing is set for October 19, 2027.']
  ]);
  assert.deepEqual(review.unmatchedEarlier.map(p=>p.text),['Submit objections by October 1, 2027.']);
  for(const [side,version,original] of [['earlier',1,oldOrder],['amended',2,amendedOrder]]){
   const citation=review.rows[1][side];
   assert.deepEqual([citation.documentId,citation.version,citation.page,citation.sha256],[earlier.id,version,1,amended.versions[version-1].sha256]);
   const file=await h.request('/api/satchel/documents/'+citation.documentId+'/file?version='+version+'&sha256='+citation.sha256,undefined,h.owner);
   assert.equal(file.status,200);
   assert.equal(await file.text(),original);
  }
  await h.json(decision(hearing),approval,'',401);
  await h.json(decision(hearing),{...approval,date:undefined},h.owner,400);
  const email='reviewer@example.test';
  await h.json('/team',{email,name:'Reviewing lawyer',role:'lawyer'},h.owner);
  await h.json('/team/invite',{email},h.owner);
  const lawyer=await h.login(email);
  await h.json(compare,selection,lawyer,404);
  await h.json(decision(hearing),approval,lawyer,404);
  await h.json('/matters/'+m.id+'/access',{email},h.owner);
  assert.deepEqual((await h.json(compare,selection,lawyer)).rows.map(r=>r.id),review.rows.map(r=>r.id));
  assert.equal((await h.json(decision(ambiguous),{decision:'decline',reason:'Ambiguous date requires clarification.'},lawyer)).status,'declined');
  assert.deepEqual((await h.json(calendar,undefined,h.owner)).deadlines,[]);
  const attempts=await Promise.all([
   h.request('/api/satchel'+decision(hearing),approval,h.owner),
   h.request('/api/satchel'+decision(hearing),approval,lawyer)
  ]);
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
  const accepted=await attempts.find(r=>r.ok).json();
  assert.equal(accepted.active,true);
  assert.deepEqual([accepted.documentId,accepted.version],[amended.id,2]);
  assert.ok(accepted.events.some(e=>e.action==='confirm'&&e.detail.evidence===approval.note));
  await h.json(decision(ambiguous),approval,h.owner,409);
  const verifyCalendar=async path=>{
   const view=await h.json(path,undefined,h.owner);
   assert.deepEqual(view.deadlines.map(d=>[d.id,d.date,d.status]),[[accepted.id,'2027-10-19','confirmed']]);
  };
  await verifyCalendar(calendar);
  await verifyCalendar('/calendar?from=2027-10-01&to=2027-10-31');
  const reopened=await h.json(compare,selection,h.owner);
  assert.deepEqual(reopened.rows.map(r=>[r.id,r.status,r.reviewedDate]),[[ambiguous.id,'declined',null],[hearing.id,'approved','2027-10-19']]);
  assert.ok(!(await h.json('/state',undefined,h.owner)).proposals.some(p=>p.kind==='order-deadline'));

  const backup=async installation=>{
   const response=await installation.request('/api/satchel/backup',undefined,installation.owner);
   assert.equal(response.status,200);
   return response.text();
  };
  const archive=await backup(h);
  const otherFirm=await harness();
  try{
   await otherFirm.json(compare,selection,otherFirm.owner,404);
   await otherFirm.json(decision(hearing),approval,otherFirm.owner,404);
   await otherFirm.json('/restore',{archive,confirm:'RESTORE'},otherFirm.owner);
   assert.deepEqual(await otherFirm.json(compare,selection,otherFirm.owner),reopened);
   const restoredCalendar=await otherFirm.json(calendar,undefined,otherFirm.owner);
   assert.deepEqual(restoredCalendar.deadlines.map(d=>[d.id,d.date,d.status]),[[accepted.id,'2027-10-19','confirmed']]);
   const reviewRecords=archive=>archive.trim().split('\n').map(line=>JSON.parse(line))
    .filter(record=>record.kind==='part').flatMap(part=>part.items)
    .filter(item=>item.kind==='row'&&['s_proposals','s_deadlines','s_deadline_events','s_document_versions'].includes(item.table));
   assert.ok(reviewRecords(archive).some(item=>item.table==='s_proposals'&&item.row.id===hearing.id));
   assert.deepEqual(reviewRecords(await backup(otherFirm)),reviewRecords(archive));
  }finally{await otherFirm.close();}

  const privateOrder=await upload('Private order.txt','The hearing is set for October 14, 2027.',{visibility:'private'});
  const separate=await upload('New docket entry.txt','The hearing is set for October 21, 2027.');
  const privateSelection={earlier:{documentId:privateOrder.id,version:1},amended:{documentId:separate.id,version:1}};
  await h.json('/matters/'+(await open(h,'Separate matter','West Studio','East Studio')).id+'/order-comparison',privateSelection,h.owner,404);
  const privateReview=await h.json(compare,privateSelection,h.owner);
  await h.json(compare,privateSelection,lawyer,404);
  await h.json(decision(privateReview.rows[0]),approval,lawyer,404);
  await upload('New docket entry.txt','The hearing is set for October 22, 2027.',{documentId:separate.id,revision:separate.revision});
  await h.json(decision(privateReview.rows[0]),approval,h.owner,409);
  await verifyCalendar(calendar);
 }finally{await h.close();}
});

test('AGENT-003 reviews earlier and amended passages side by side from the Deadlines tab',async()=>{
 const h=await harness();
 try{
  const browser=await chromium.launch({headless:true});
  try{
   const m=await open(h),path='/matters/'+m.id+'/documents';
   const upload=async(name,passages)=>{
    const pdf=await PDFDocument.create(),font=await pdf.embedFont(StandardFonts.Helvetica);
    for(const passage of passages)pdf.addPage().drawText(passage,{x:48,y:720,size:14,lineHeight:18,font});
    await h.json(path,{name,mime:'application/pdf',visibility:'matter',contentBase64:Buffer.from(await pdf.save()).toString('base64')},h.owner);
   };
   await upload('Scheduling order.pdf',['File the brief by March 12, 2027.','Exchange exhibits by March 15, 2027.']);
   await upload('Amended scheduling order.pdf',['File the brief by March\n18, 2027.','Exchange exhibits by 3/16/2027.']);
   const context=await browser.newContext({viewport:{width:1440,height:1000},ignoreHTTPSErrors:true});
   const page=await context.newPage();
   page.setDefaultTimeout(15000);
   await page.goto(h.origin+'/signin');
   await page.getByLabel('Email').fill('owner@example.test');
   await page.getByRole('button',{name:'Email a sign-in link'}).click();
   await page.getByText('a sign-in link is on its way').waitFor();
   const mail=h.mails.toReversed().find(m=>m.to.includes('owner@example.test'));
   const link=(mail.text??mail.html).match(/https:\/\/[^\s"<]+\/auth\/confirm\?token=[^\s"&<]+/)[0];
   await page.goto(link);
   await page.getByRole('button',{name:'Confirm'}).click();
   await page.waitForURL(/\/setup|\/app/);
   if(page.url().includes('/setup')){
    await page.getByLabel('Your name').fill('Avery Barton');
    await page.getByRole('checkbox').check();
    await page.getByRole('button',{name:'Finish setup'}).click();
    await page.waitForURL(/\/app/);
   }
   const nav=page.getByRole('navigation',{name:'Workspace'});
   await nav.getByRole('button',{name:'Deadlines',exact:true}).click();
   await page.getByLabel('Earlier order').selectOption({label:'Scheduling order.pdf · version 1'});
   await page.getByLabel('Amended order').selectOption({label:'Amended scheduling order.pdf · version 1'});
   await page.getByRole('button',{name:'Compare orders'}).click();
   const brief=page.getByRole('article',{name:'Date proposal March 18, 2027'});
   const oldQuote=brief.getByText('File the brief by March 12, 2027.',{exact:true});
   const newQuote=brief.getByText('File the brief by March 18, 2027.',{exact:true});
   await newQuote.waitFor();
   assert.ok((await oldQuote.boundingBox()).x<(await newQuote.boundingBox()).x);
   assert.match(await brief.getByRole('link',{name:'Scheduling order.pdf · version 1 · page 1',exact:true}).getAttribute('href'),/version=1&sha256=[a-f0-9]{64}$/);
   const exhibits=page.getByRole('article',{name:'Date proposal 3/16/2027'});
   await exhibits.getByText('Uncertain · review required').waitFor();
   await exhibits.getByRole('link',{name:'Amended scheduling order.pdf · version 1 · page 2',exact:true}).waitFor();
   await exhibits.getByText('Reject date',{exact:true}).click();
   await exhibits.getByLabel('Reason').fill('Verify the numeric date with the court.');
   await exhibits.getByRole('button',{name:'Reject date proposal'}).click();
   await exhibits.getByText('Rejected',{exact:true}).waitFor();
   await brief.getByText('Approve date',{exact:true}).click();
   await brief.getByLabel('Deadline title').fill('File brief');
   assert.equal(await brief.getByLabel('Reviewed date').inputValue(),'2027-03-18');
   await brief.getByLabel('Review note').fill('Confirmed the date in the amended original.');
   await brief.getByRole('button',{name:'Approve and add to Calendar'}).click();
   await brief.getByText('Approved for Calendar',{exact:true}).waitFor();
   const calendar=await h.json('/matters/'+m.id+'/calendar',undefined,h.owner);
   assert.deepEqual(calendar.deadlines.map(d=>[d.title,d.date]),[['File brief','2027-03-18']]);
  }finally{await browser.close();}
 }finally{await h.close();}
});
