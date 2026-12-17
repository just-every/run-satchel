import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from '@playwright/test';
import {harness} from './harness.mjs';
import {foundation} from './trust-fixture.mjs';
import {invoiceTemplate} from './invoice-delivery-fixture.mjs';
import {scheme} from './invoice-numbering-fixture.mjs';
import {exemptTaxReview} from './tax-fixture.mjs';
import {section,view} from './workspace-nav.mjs';

test('AGENT-008 demand workflow requires reviewed evidence, prepares one native prebill and reopens collection after a returned check',async()=>{
 const h=await harness();
 let browser,restored;
 try{
  const {m,other,source,otherSource,operating}=await foundation(h),base='/matters/'+m.id;
  const post=(path,data,status)=>h.json(path,data,h.owner,status),read=path=>post(path,undefined);
  const wf=(await post('/workflows',{name:'Settlement demand',trigger:'manual',note:'Counsel demand workflow',steps:[
   {key:'records',kind:'document_request',title:'Accepted damages records'},
   {key:'draft',kind:'demand_deliverable',title:'Settlement demand draft',body:'Demand for {{client}}'},
  ]})).workflows[0];
  const run=(await post(base+'/workflow-runs',{workflowId:wf.id,version:1,steps:['records','draft']})).runs[0];
  const path='/workflow-runs/'+run.id,state=async()=> (await read(base+'/workflows')).runs[0];
  const documentRequest='/document-requests/'+run.generated.find(g=>g.key==='records').id+'/receive';
  const entry=await post(base+'/entries',{kind:'time',date:'2026-10-01',description:'Research and review demand',minutes:60,rateCents:10000});
  const check={revision:run.revision,date:'2026-10-01',periodStart:'2026-10-01',periodEnd:'2026-10-01',entryIds:[entry.id]};
  const deadline=await post(base+'/deadlines',{title:'Demand due',date:'2026-10-20',timezone:'UTC',source:'Written client instructions'});
  const approval={revision:run.revision,deadlineId:deadline.id,deadlineRevision:deadline.revision,deliverableStep:'draft',deliverableVersion:1,confirmed:true};
  assert.match((await post(path+'/demand-prebill',check,409)).error,/must approve/);
  assert.match((await post(path+'/demand-approval',approval,409)).error,/Accept all required records/);
  await post(documentRequest,{documentId:otherSource.id},409);
  await post(documentRequest,{documentId:source.id});
  const revisedSource=await post(base+'/documents',{documentId:source.id,revision:source.revision,name:'Updated statement.txt',
   mime:'text/plain',visibility:'matter',contentBase64:Buffer.from('A later version of the statement').toString('base64')});
  assert.equal(revisedSource.currentVersion,2);
  assert.match((await post(path+'/demand-approval',approval,409)).error,/confirmed deadline/);
  const otherDeadline=await post('/matters/'+other.id+'/deadlines',{title:'Unrelated due date',date:'2026-10-20',timezone:'UTC',source:'An unrelated matter'});
  const confirmedOther=await post('/deadlines/'+otherDeadline.id+'/confirm',{revision:otherDeadline.revision});
  await post(path+'/demand-approval',{...approval,deadlineId:confirmedOther.id,deadlineRevision:confirmedOther.revision},409);
  const confirmed=await post('/deadlines/'+deadline.id+'/confirm',{revision:deadline.revision});
  approval.deadlineRevision=confirmed.revision;
  assert.match((await post(path+'/demand-approval',{...approval,deliverableVersion:2},409)).error,/current retained version/);
  await post(path+'/demand-approval',{...approval,confirmed:false},400);
  await post(path+'/demand-prebill',check,409);
  assert.deepEqual((await read(base+'/billing')).bills,[]);
  assert.equal((await read(base+'/billing')).entries[0].reservedBy,null);
  await post('/team',{email:'demand-counsel@example.test',name:'Other counsel',role:'lawyer'});
  await post('/team/invite',{email:'demand-counsel@example.test'});
  const otherCounsel=await h.login('demand-counsel@example.test');
  await h.json(base+'/workflows',undefined,otherCounsel,404);
  await h.json(path+'/demand-approval',approval,otherCounsel,404);
  await h.json(path+'/demand-prebill',check,otherCounsel,404);
  await post(base+'/access',{email:'demand-counsel@example.test'});
  const ceiling=await post('/roles',{name:'Without document access',reason:'Keep the records restricted',permissions:{
   documents:'none',billing:'write',contacts:'read',rates:'none',bank:'none',reports:'none',settings:'none',
  }});
  await post('/team',{email:'demand-counsel@example.test',name:'Other counsel',role:'lawyer',customRoleId:ceiling.id});
  const restricted=()=>h.json(base+'/workflows',undefined,otherCounsel).then(s=>s.runs[0].demandMilestone);
  assert.deepEqual((await restricted()).records,[]);
  assert.equal((await restricted()).canApprove,false);
  await h.json(path+'/demand-approval',approval,otherCounsel,403);
  await h.json(path+'/demand-prebill',check,otherCounsel,403);

  browser=await chromium.launch({args:['--use-mock-keychain','--password-store=basic']});
  const context=await browser.newContext({viewport:{width:390,height:844},ignoreHTTPSErrors:true});
  await context.addCookies(h.owner.split('; ').map(pair=>{const i=pair.indexOf('=');return {name:pair.slice(0,i),value:pair.slice(i+1),url:h.origin,secure:true};}));
  const page=await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(h.origin+'/app');
  if(page.url().includes('/setup')){
   await page.getByLabel('Your name').fill('Reviewing principal');
   await page.getByRole('checkbox').check();
   await page.getByRole('button',{name:'Finish setup'}).click();
   await page.waitForURL(/\/app/);
  }
  const selectMatter=async()=>{
   await section(page,'Matters');
   await page.getByLabel('Current matter',{exact:true}).selectOption(m.id);
   await view(page,'Workflows');
  };
  await selectMatter();
  const card=page.getByRole('region',{name:'Demand milestone'});
  await card.getByText('Legal milestone · Pending',{exact:true}).waitFor();
  const recordLink=card.getByRole('link',{name:source.title+' · version 1',exact:true});
  const recordHref=await recordLink.getAttribute('href');
  const original=await context.request.get(h.origin+recordHref);
  assert.equal(original.status(),200);
  assert.match(await original.text(),/Client opening funds supported by bank records/);
  const draftLink=card.getByRole('link',{name:'Settlement demand draft.txt · version 1',exact:true});
  const draftFile=await context.request.get(h.origin+await draftLink.getAttribute('href'));
  assert.equal(draftFile.status(),200);
  assert.equal(await draftFile.text(),'Demand for '+m.client);
  await card.getByLabel('Confirmed deadline').selectOption({label:'Demand due · 2026-10-20'});
  await card.getByRole('checkbox',{name:'I reviewed these records, this deadline and this deliverable version'}).check();
  await card.getByRole('button',{name:'Approve demand deliverable'}).click();
  await card.getByText('Legal milestone · Complete',{exact:true}).waitFor();
  assert.equal((await state()).demandMilestone.approval.by,'owner@example.test');
  assert.deepEqual((await read(base+'/billing')).bills,[]);
  const stop=await post(path+'/stop',{revision:run.revision,reason:'Pause before billing'});
  await post(path+'/demand-prebill',check,409);
  const restarted=await post(path+'/restart',{revision:stop.runs[0].revision,reason:'Resume review'});
  check.revision=restarted.runs[0].revision;

  await page.reload();
  await selectMatter();
  await card.getByText('Prepare a prebill for counsel review',{exact:true}).click();
  await card.getByRole('checkbox',{name:'Research and review demand · 2026-10-01'}).check();
  await card.getByLabel('Prebill date').fill(check.date);
  const browserCheck=page.waitForResponse(r=>r.url().endsWith(path+'/demand-prebill')&&r.request().method()==='POST');
  const [response,attempt]=await Promise.all([browserCheck,post(path+'/demand-prebill',check),card.getByRole('button',{name:'Check and prepare prebill'}).click()]);
  assert.equal(response.status(),200);
  const billId=(await response.json()).runs[0].demandMilestone.bill.id;
  assert.equal(attempt.runs[0].demandMilestone.bill.id,billId);
  assert.equal((await post(path+'/demand-prebill',check)).runs[0].demandMilestone.bill.id,billId);
  const [{bills:[draft]}]= (await read('/prebill-runs')).runs;
  assert.equal(draft.id,billId);
  assert.equal(draft.status,'draft');
  assert.equal(draft.approvedBy,null);
  assert.equal(draft.issue,null);
  assert.deepEqual(draft.snapshot.lines.map(line=>line.sourceId),[entry.id]);
  assert.equal((await read('/prebill-runs')).runs.length,1);
  assert.equal((await read(base+'/billing')).bills.length,1);
  assert.equal((await state()).history.filter(event=>event.kind==='demand_prebill_prepared').length,1);
  assert.equal((await state()).demandMilestone.collection,null);
  await card.getByText('Prebill prepared for counsel review in Time & bills',{exact:true}).waitFor();

  const approvalPath='/bills/'+billId+'/approve';
  const approved=await post(approvalPath,{revision:draft.revision,reviewNote:'Counsel reviewed this earned demand work',taxReviewId:await exemptTaxReview(h,approvalPath)});
  await post('/invoice-numbering',scheme());
  const template=await post('/invoice-templates',invoiceTemplate(null,{includeTrustBalance:false}));
  await post(base+'/invoice-template',{templateId:template.id,previousId:null,reason:'Approved demand invoice template'});
  const {issues:[invoice]}=await post('/invoices/issue',{bills:[{id:billId,revision:approved.revision}]});
  assert.equal((await state()).demandMilestone.bill.invoiceNumber,invoice.number);
  assert.deepEqual((await state()).demandMilestone.collection,{status:'open',dueCents:10000});
  const receipt=await post('/offline-payments',{requestKey:'demand-check',payer:m.client,method:'check',reference:'demand-check-01',receivedDate:'2026-10-21',depositDate:'2026-10-22',operatingAccountId:operating.id,cents:10000,purpose:'operating',allocations:[{billId,cents:10000}]});
  assert.deepEqual((await state()).demandMilestone.collection,{status:'resolved',dueCents:0});
  await post('/offline-payments/'+receipt.id+'/actions',{requestKey:'returned-demand-check',kind:'bounce',reason:'Bank returned the recorded check'});
  const completed=await state();
  assert.deepEqual(completed.demandMilestone.collection,{status:'open',dueCents:10000});
  assert.equal(completed.demandMilestone.legalStatus,'complete');
  assert.equal((await restricted()).collection,null);
  assert.equal((await restricted()).approval.deliverable,null);
  assert.equal(completed.history.filter(event=>event.kind==='demand_approved').length,1);
  await page.reload();
  await selectMatter();
  await card.getByText('Legal milestone · Complete',{exact:true}).waitFor();
  await card.getByText('Collection · Open · $100.00 due',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth),0);

  const archive=await (await h.request('/api/satchel/backup',undefined,h.owner)).text();
  restored=await harness();
  await restored.json('/restore',{archive,confirm:'RESTORE'},restored.owner);
  assert.deepEqual((await restored.json(base+'/workflows',undefined,restored.owner)).runs[0],completed);
  const restoredRecord=await restored.request(recordHref,undefined,restored.owner);
  assert.equal(restoredRecord.status,200);
  assert.match(await restoredRecord.text(),/Client opening funds supported by bank records/);
  const demandRows=data=>data.trim().split('\n').map(JSON.parse).filter(record=>record.kind==='part')
   .flatMap(record=>record.items).filter(item=>item.kind==='row'&&['s_document_requests','s_workflow_demand_milestones'].includes(item.table));
  const beforeRestore=demandRows(archive);
  assert.equal(beforeRestore.find(item=>item.table==='s_document_requests').row.received_version,1);
  assert.equal(beforeRestore.find(item=>item.table==='s_workflow_demand_milestones').row.prebill_id,billId);
  const restoredArchive=await (await restored.request('/api/satchel/backup',undefined,restored.owner)).text();
  assert.deepEqual(demandRows(restoredArchive),beforeRestore);

  const otherBase='/matters/'+other.id;
  const otherRun=(await post(otherBase+'/workflow-runs',{workflowId:wf.id,version:1,steps:['records','draft']})).runs[0];
  const otherPath='/workflow-runs/'+otherRun.id;
  await post('/document-requests/'+otherRun.generated.find(g=>g.key==='records').id+'/receive',{documentId:otherSource.id});
  await post(otherPath+'/demand-approval',{...approval,revision:otherRun.revision,deadlineId:confirmedOther.id,deadlineRevision:confirmedOther.revision});
  const otherEntry=await post(otherBase+'/entries',{kind:'time',date:check.date,description:'Work on the other demand',minutes:60,rateCents:10000});
  await post('/documents/'+otherSource.id+'/erase',{confirm:otherSource.title,reason:'Remove the original under the retention policy'});
  const unavailable=(await read(otherBase+'/workflows')).runs[0].demandMilestone;
  assert.equal(unavailable.legalStatus,'complete');
  assert.equal(unavailable.records[0].document,null);
  assert.equal(unavailable.canPrepare,false);
  assert.equal(unavailable.evidenceUnavailable,true);
  assert.match((await post(otherPath+'/demand-prebill',{...check,revision:otherRun.revision,entryIds:[otherEntry.id]},409)).error,/evidence is unavailable/);
  const otherBilling=await read(otherBase+'/billing');
  assert.deepEqual(otherBilling.bills,[]);
  assert.equal(otherBilling.entries.find(e=>e.id===otherEntry.id).reservedBy,null);
 }finally{
  await browser?.close();
  await restored?.close();
  await h.close();
 }
});
