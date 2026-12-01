import test from 'node:test';
import assert from 'node:assert/strict';
import {harness,open} from './harness.mjs';
import {authorizeAgent} from './agent-fixture.mjs';
import {reportFoundation,csvRows,withoutRecordedOutcomes} from './report-fixture.mjs';
test('REPORT-001 seven filtered dashboards drill and export identical permitted rows, retain unknown-practice lead denominators, report explicit outcomes and pause stage duration across closure',async()=>{
 const h=await harness();try{
  const f=await reportFoundation(h),q=new URLSearchParams({practice:'LIT',owner:'lawyer@example.test'}),report=await h.json('/reports?'+q,undefined,f.lawyer),dash=id=>report.dashboards.find(d=>d.id===id);
  assert.equal(report.cohortCount,2);assert.equal(report.dashboards.length,7);
  assert.deepEqual(dash('status').rows.map(r=>[r.matterId,r.status]),[[f.active.id,'open'],[f.closed.id,'closed']]);
  const workspace=await h.json('/state',undefined,f.lawyer);
  const practice=workspace.practiceAreas.find(p=>p.code==='LIT');
  assert.ok(practice);
  assert.equal(workspace.matters.find(m=>m.id===f.active.id).practice_name,practice.name);
  for(const query of [practice.name,practice.code]){
   const search=await h.json('/search?q='+encodeURIComponent(query),undefined,f.lawyer);
   const hits=search.groups.find(g=>g.type==='Matters').items;
   assert.deepEqual(new Set(hits.map(m=>m.id)),new Set([f.active.id,f.closed.id]));
   assert.ok(hits.every(m=>m.snippet.includes(practice.name)));
  }
  assert.deepEqual(dash('outcomes').rows.map(r=>[r.matterId,r.status,r.detail]),[[f.closed.id,'settled','Settled']]);
  assert.equal(dash('conversion').count,2);assert.equal(dash('conversion').total,1);assert.equal(dash('conversion').rows.filter(r=>r.practiceCode===null).length,1);
  assert.deepEqual(dash('evidence').rows.map(r=>[r.matterId,r.detail]),[[f.active.id,'Medical record'],[f.closed.id,'Medical record']]);
  assert.deepEqual(dash('deadlines').rows.map(r=>[r.id,r.detail]),[[f.deadline.id,'Overdue']]);
  assert.deepEqual(new Set(dash('workload').rows.map(r=>r.id)),new Set([f.deadline.id,f.task.id]));
  for(const banned of [f.hidden.id,f.hidden.title,'Restricted enforcement response','Sealed regulator inquiry',f.privateDeadline.id,f.privateDeadline.title,f.superseded.id,f.superseded.title,f.estate.id])assert.ok(!JSON.stringify(report).includes(banned),banned);
  for(const d of report.dashboards){
   assert.equal(d.count,d.rows.length);const response=await h.request('/api/satchel/reports/export?'+q+'&dashboard='+d.id,undefined,f.lawyer);assert.equal(response.status,200);
   const text=await response.text(),csv=csvRows(text);assert.deepEqual(csv.map(r=>r.id),d.rows.map(r=>r.id));assert.equal(csv.length,d.count);
   if(d.id==='status')assert.deepEqual(csv.map(r=>r.practiceCode),['LIT','LIT']);
   for(const banned of [f.hidden.id,f.hidden.title,f.privateDeadline.title])assert.ok(!text.includes(banned));
  }
  assert.equal((await h.json('/leads/report',undefined,f.lawyer)).converted,1,'The existing conversion report also excludes the inaccessible converted matter');
  assert.equal(dash('deadlines').overdueCount,1);assert.equal(dash('workload').overdueCount,2);
  const overdueCsv=csvRows(await(await h.request('/api/satchel/reports/export?'+q+'&dashboard=deadlines&view=overdue',undefined,f.lawyer)).text());assert.deepEqual(overdueCsv.map(r=>r.id),[f.deadline.id]);
  const convertedCsv=csvRows(await(await h.request('/api/satchel/reports/export?'+q+'&dashboard=conversion&view=converted',undefined,f.lawyer)).text());assert.equal(convertedCsv.length,dash('conversion').total);assert.ok(convertedCsv.every(r=>r.status==='converted'));
  const ownerReport=await h.json('/reports?'+q,undefined,h.owner);assert.deepEqual(ownerReport.dashboards.find(d=>d.id==='evidence').rows.map(r=>r.matterId),[f.closed.id]);
  const local=new Intl.DateTimeFormat('en-CA',{timeZone:report.timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(f.active.opened_at));
  assert.equal((await h.json('/reports?'+q+'&from='+local+'&to='+local,undefined,f.lawyer)).cohortCount,2);
  assert.equal((await h.json('/reports?'+q+'&status=closed',undefined,f.lawyer)).dashboards.find(d=>d.id==='status').count,1);
  assert.equal((await h.json('/reports?practice=__none__',undefined,f.lawyer)).dashboards.find(d=>d.id==='conversion').rows.length,1);
  await h.json('/reports?from=2026-02-30',undefined,f.lawyer,400);await h.json('/reports?from=2026-11-01&to=2026-01-01',undefined,f.lawyer,400);
  await h.json('/reports',undefined,f.assistant,403);await h.json('/reports/export?dashboard=status',undefined,f.assistant,403);

  const legacy=await harness();try{
   const archive=await(await h.request('/api/satchel/backup',undefined,h.owner)).text();
   await legacy.json('/restore',{archive:await withoutRecordedOutcomes(archive),confirm:'RESTORE'},legacy.owner);
   const old=await legacy.json('/reports?practice=LIT',undefined,legacy.owner);
   assert.equal(old.dashboards.find(d=>d.id==='outcomes').rows.find(r=>r.matterId===f.closed.id).detail,'Outcome not recorded');
   assert.equal((await legacy.json('/matters/'+f.closed.id+'/lifecycle',undefined,legacy.owner)).outcome,null);
  }finally{await legacy.close();}

  const stage=await h.json('/matters/'+f.closed.id+'/stage',undefined,h.owner),transition=stage.history.find(e=>e.kind==='transition'),life=await h.json('/matters/'+f.closed.id+'/lifecycle',undefined,h.owner),close=life.history.find(e=>e.kind==='closed');
  assert.equal(dash('stages').rows.find(r=>r.matterId===f.closed.id).durationMs,Date.parse(close.at)-Date.parse(transition.at));
  const reopened=await h.json('/matters/'+f.closed.id+'/reopen',{revision:life.revision,reason:'Further settlement implementation',workflows:[],access:[]},h.owner),reopen=reopened.history.find(e=>e.kind==='reopened');
  const after=await h.json('/reports?'+q,undefined,f.lawyer),interval=after.dashboards.find(d=>d.id==='stages').rows.find(r=>r.matterId===f.closed.id);
  assert.equal(interval.durationMs,(Date.parse(close.at)-Date.parse(transition.at))+(Date.parse(after.asOf)-Date.parse(reopen.at)));
  assert.equal(after.dashboards.find(d=>d.id==='outcomes').count,0,'An open matter does not count as a completed legal outcome');
  await h.json('/matters/'+f.active.id+'/access',{email:'lawyer@example.test',remove:true},h.owner);
  const revoked=await h.json('/reports?'+q,undefined,f.lawyer);assert.ok(!JSON.stringify(revoked).includes(f.active.id));assert.ok(!JSON.stringify(revoked).includes('Ellis litigation inquiry'));
  const file=await(await h.request('/api/satchel/reports/export?'+q+'&dashboard=workload',undefined,f.lawyer)).text();assert.ok(!file.includes(f.task.id));
 }finally{await h.close();}
 await proveDelegatedTimeRecovery();
});

async function proveDelegatedTimeRecovery(){
 const h=await harness();try{
  const m=await open(h),key=await h.json('/keys',{label:'Time recovery assistant'},h.owner);
  const doc=await h.json('/matters/'+m.id+'/documents',{name:'Activity record.txt',mime:'text/plain',visibility:'matter',contentBase64:Buffer.from('Reviewed correspondence').toString('base64')},h.owner);
  const {auth}=await authorizeAgent(h,key,m.id,{delegation:{actions:['prepare-time'],sources:[{documentId:doc.id,version:1,kind:'matter'}]}});
  const work={matterId:m.id,title:'Reviewed engagement correspondence',date:'2026-10-05',minutes:47,billable:true,source:'Engagement correspondence activity record',documentId:doc.id};
  await h.json('/agent/prepare-time',{...work,minutes:0},'',400,auth);
  const preparation=await h.json('/agent/prepare-time',work,'',200,auth),decide='/proposals/'+preparation.id+'/decide';
  const read=async()=>(await h.json('/time?week='+work.date,undefined,h.owner)).days.flatMap(d=>d.drafts);
  assert.deepEqual(await read(),[]);
  await h.json(decide,{decision:'approve',confirmed:true},'',401,auth);
  await h.json(decide,{decision:'approve'},h.owner,400);
  await h.json(decide,{decision:'approve',confirmed:true},h.owner);
  await h.json(decide,{decision:'approve',confirmed:true},h.owner,409);
  const decision=(await h.json('/state',undefined,h.owner)).proposals.find(p=>p.id===preparation.id),[draft]=await read();
  assert.equal(decision.result_id,draft.id);assert.equal(draft.status,'draft');assert.equal(draft.entryId,null);
  assert.equal((await h.json('/time/post',{from:work.date,to:work.date},h.owner)).posted,1);
  const [posted]=await read(),{entries}=await h.json('/matters/'+m.id+'/billing',undefined,h.owner);
  assert.equal(posted.status,'posted');assert.deepEqual(entries.map(e=>[e.id,e.minutes,e.description]),[[posted.entryId,47,work.title]]);
  assert.equal((await h.json('/time/post',{from:work.date,to:work.date},h.owner)).posted,0);

  const declined=await h.json('/agent/prepare-time',{...work,title:'Already recorded review'},'',200,auth);
  await h.json('/proposals/'+declined.id+'/decide',{decision:'decline',reason:'Time already recorded'},h.owner);
  const job=await h.json('/agent/jobs',{action:'prepare-time',requestKey:'nonbillable-review',dueAt:new Date(Date.now()-60000).toISOString(),payload:{...work,title:'Nonbillable review',billable:false}},'',200,auth);
  const executed=await h.json('/agent-jobs/'+job.id+'/run',{},h.owner);
  assert.equal(executed.status,'prepared');assert.equal((await read()).length,1);
  await h.json('/proposals/'+executed.proposalId+'/decide',{decision:'approve',confirmed:true},h.owner);
  assert.equal((await h.json('/time/post',{from:work.date,to:work.date},h.owner)).posted,1);
  const route='/reports/recovered-work',original=await h.json(route,undefined,h.owner);
  assert.equal(original.recoveredMinutes,47);
  const nonbillable=original.recommendations.find(p=>p.id===executed.proposalId);
  assert.equal(nonbillable.postedEntry.billable,false);assert.equal(nonbillable.recoveredMinutes,0);
  const backup=await h.request('/api/satchel/backup',undefined,h.owner);
  assert.equal(backup.status,200);
  const archive=await backup.text(),target=await harness();
  try{
   const empty=await target.json(route,undefined,target.owner);
   assert.equal(empty.recoveredMinutes,0);assert.deepEqual(empty.recommendations,[]);
   assert.equal((await target.json('/restore',{archive,confirm:'RESTORE'},target.owner)).phase,'complete');
   const restored=await target.json(route,undefined,target.owner);
   assert.deepEqual(restored,{...original,asOf:restored.asOf});
  }finally{await target.close();}
 }finally{await h.close();}
}

import {scheme,reviewed} from './invoice-numbering-fixture.mjs';
import {invoiceTemplate} from './invoice-delivery-fixture.mjs';
import {foundation} from './trust-fixture.mjs';
import {exemptTaxReview} from './tax-fixture.mjs';
test('Firm economics reconciles current source values, approved staff cost, void and corrected-rate rebilling without duplicate realization',async()=>{
 const h=await harness();let restored;
 try{
  await h.json('/invoice-numbering',scheme(),h.owner);
  const f=await foundation(h),m=f.m,base='/matters/'+m.id;
  await h.json('/reports/economics/export',undefined,h.owner,422);
  const address={line1:'100 Example Street',city:'New York',state:'NY',zip:'10001'};
  await h.json('/firm',{settings:{name:'Synthetic Satchel Counsel',email:'firm@example.test',phone:'212-555-0100',address,timezone:'America/New_York',billing:{defaultRateCents:20000,incrementMinutes:1,paymentTermsDays:30},fiscal:{yearStartMonth:1,basis:'cash'},offices:[{name:'Main',phone:'212-555-0100',timezone:'America/New_York',address}],practiceAreas:[{code:'LIT',name:'Litigation'}]}},h.owner);
  const template=await h.json('/invoice-templates',invoiceTemplate(null,{includeTrustBalance:false}),h.owner);await h.json(base+'/invoice-template',{templateId:template.id,reason:'Approved economics prebill template'},h.owner);
  const entry=await h.json(base+'/entries',{kind:'time',date:'2026-10-01',description:'Synthetic economic source',minutes:60,rateCents:20000},h.owner);
  const expense=await h.json(base+'/entries',{kind:'disbursement',date:'2026-10-01',description:'Synthetic recorded cost',amountCents:1000},h.owner);
  await h.json(base+'/entries',{kind:'time',date:'2026-10-01',description:'Synthetic nonbillable work',minutes:30,rateCents:20000,billable:false},h.owner);
  const read=async()=>{const r=await h.json('/reports/economics',undefined,h.owner);return r.matters.find(x=>x.matterId===m.id);};
  let r=await read();assert.equal(r.unbilledCents,21000);assert.equal(r.billedCents,0);assert.equal(r.utilization,2/3);assert.equal(r.profitCents,null);assert.equal(r.realization,null);
  const costInput={email:'owner@example.test',effectiveFrom:'2026-01-01',hourlyCents:6000,reason:'Synthetic principal-reviewed loaded staff cost'};
  const draft=await h.json('/reports/staff-costs/drafts',costInput,h.owner);
  assert.equal(draft.approvedAt,null);assert.equal((await read()).profitCents,null,'A saved cost is not an approved cost');
  await h.json('/reports/staff-costs/'+draft.id+'/approve',{revision:'synthetic-satchel-stale',confirmed:true},h.owner,409);
  const firstCost=await h.json('/reports/staff-costs/'+draft.id+'/approve',{revision:draft.revision,confirmed:true},h.owner);
  assert.equal(firstCost.createdBy,'owner@example.test');assert.equal(firstCost.approvedBy,'owner@example.test');assert.ok(firstCost.approvedAt);
  assert.deepEqual(await h.json('/reports/staff-costs/'+draft.id+'/approve',{revision:draft.revision,confirmed:true},h.owner),firstCost);
  await h.json('/reports/staff-costs',{...costInput,confirmed:true},h.owner,409);
  const zero=await h.json('/reports/staff-costs',{...costInput,effectiveFrom:'2026-10-01',hourlyCents:0,confirmed:true},h.owner);
  r=await read();assert.equal(r.staffCostCents,0);assert.equal(r.profitCents,-1000);assert.ok(r.source.costBasis.every(c=>c.approvalId===zero.id&&c.hourlyCents===0));
  const replacement=await h.json('/reports/staff-costs/drafts',{...costInput,effectiveFrom:'2026-10-01',supersedesId:zero.id},h.owner);
  const competing=await h.json('/reports/staff-costs/drafts',{...costInput,effectiveFrom:'2026-10-01',supersedesId:zero.id,hourlyCents:7000},h.owner);
  assert.equal((await read()).staffCostCents,0,'A superseding draft never changes economics');
  await h.json('/reports/staff-costs/'+replacement.id+'/approve',{revision:replacement.revision,confirmed:true},h.owner);
  await h.json('/reports/staff-costs/'+competing.id+'/approve',{revision:competing.revision,confirmed:true},h.owner,409);
  const future=await h.json('/reports/staff-costs',{...costInput,effectiveFrom:'2026-10-02',hourlyCents:1000,confirmed:true},h.owner);
  assert.ok((await read()).source.costBasis.every(c=>c.approvalId===replacement.id&&c.effectiveFrom==='2026-10-01'),'Work dates select the applicable approved version');
  const history=await h.json('/reports/staff-costs',undefined,h.owner);assert.equal(history.revisions.length,5);assert.equal(history.approved.length,3);assert.ok(!history.approved.some(c=>c.id===zero.id));assert.ok(history.revisions.some(c=>c.id===zero.id&&c.approved_at===zero.approvedAt));

  r=await read();assert.equal(r.staffCostCents,9000);assert.equal(r.profitCents,-10000);assert.equal(r.source.costBasis.length,2);assert.ok(r.source.costBasis.every(c=>c.createdBy==='owner@example.test'&&c.createdAt&&c.approvedAt&&c.basis===costInput.reason));
  const run=await h.json('/prebill-runs',{title:'Synthetic economics prebill',date:'2026-10-01',items:[{matterId:m.id,payer:m.client,periodStart:'2026-10-01',periodEnd:'2026-10-31',arrangement:'hourly',entryIds:[entry.id,expense.id]}]},h.owner);
  let bill=await h.json('/bills/'+run.bills[0].id+'/review',{revision:run.bills[0].revision,action:'revise',note:'Reviewed courtesy write-down',lines:[{sourceId:entry.id,amountCents:15000}]},h.owner);
  bill=await h.json('/bills/'+bill.id+'/approve',{revision:bill.revision,taxReviewId:await exemptTaxReview(h,'/bills/'+bill.id+'/approve'),reviewNote:'Approve exact economics prebill'},h.owner);await h.json('/invoices/issue',{bills:[{id:bill.id,revision:bill.revision}]},h.owner);
  r=await read();assert.equal(r.billedCents,16000);assert.equal(r.realization,0.75);assert.equal(r.effectiveHourlyCents,15000);assert.equal(r.unbilledCents,0);assert.equal(r.profitCents,6000);assert.equal(r.source.invoices[0].agingBucket,'unknown');
  const opening=await h.json('/trust/openings',{accountId:f.account.id,ledgerId:f.ledger.id,cents:5000,statementDate:'2026-10-01',documentId:f.source.id,note:'Synthetic cleared funds'},h.owner);await h.json('/trust/openings/'+opening.id+'/approve',{revision:opening.revision,reviewNote:'Reviewed exact opening'},h.owner);
  const transfer=await h.json('/trust/transfers',{billId:bill.id,ledgerId:f.ledger.id,operatingAccountId:f.operating.id,requestKey:'synthetic-satchel-economics',allocation:{earnedCents:5000,taxCents:0,reference:'Reviewed partial operating allocation'}},h.owner);
  r=await read();assert.equal(r.pendingCents,5000);assert.equal(r.paidCents,0);assert.equal(r.trustCashCents,5000);assert.equal(r.collectionRate,0);
  await h.json('/trust/transfers/'+transfer.id+'/decide',{revision:transfer.revision,decision:'approved',reviewNote:'Approve partial application'},h.owner);
  const bank={revision:transfer.revision,bankDate:'2026-10-02',bankReference:'synthetic-satchel-economics-bank',documentId:f.source.id,evidence:'Synthetic bank evidence'};
  for(const outcome of ['submitted','cleared'])await h.json('/trust/transfers/'+transfer.id+'/bank-result',{...bank,outcome},h.owner);
  r=await read();assert.equal(r.paidCents,5000);assert.equal(r.pendingCents,0);assert.equal(r.trustCashCents,0);assert.equal(r.collectionRate,5000/16000);assert.equal(r.billedCents,16000);
  const reversal=await h.json('/trust/transfers/'+transfer.id+'/reversal',{reason:'Reverse exact partial settlement before correction'},h.owner);
  for(const kind of ['approved','submitted','cleared'])await h.json('/trust/transfers/'+transfer.id+'/reversal/action',{revision:reversal.revision,kind,note:'Reviewed append-only return of funds',bankDate:'2026-10-03',bankReference:'synthetic-satchel-economics-return',documentId:f.source.id},h.owner);
  r=await read();assert.equal(r.paidCents,0);assert.equal(r.collectionRate,0);assert.equal(r.trustCashCents,5000);
  await h.json('/invoices/'+bill.id+'/void',{revision:bill.revision,reason:'Correct the source rate and rebill once'},h.owner);
  r=await read();assert.equal(r.billedCents,0);assert.equal(r.wipCents,21000);
  const released=(await h.json(base+'/billing',undefined,h.owner)).entries.find(e=>e.id===entry.id);
  await h.json('/entries/'+entry.id+'/edit',{revision:released.revision,reason:'Correct explicitly reviewed hourly rate',rateCents:25000},h.owner);
  let next=await h.json(base+'/bills',{title:'Synthetic corrected-rate rebill',date:'2026-10-02',entryIds:[entry.id,expense.id]},h.owner);next=await reviewed(h,m,next);await h.json('/invoices/issue',{bills:[{id:next.id,revision:next.revision}]},h.owner);
  r=await read();assert.equal(r.billedCents,26000);assert.equal(r.realization,1);assert.equal(r.effectiveHourlyCents,25000);assert.equal(r.source.invoices.length,1);assert.equal(r.source.lines.filter(l=>l.sourceId===entry.id).length,1);assert.equal(r.profitCents,16000);assert.equal(r.collectionRate,0);assert.equal(r.pendingCents,0);assert.equal(r.trustCashCents,5000);
  assert.deepEqual(r.metricBasis,{utilization:{numerator:60,denominator:90},realization:{numerator:25000,denominator:25000},collectionRate:{numerator:0,denominator:26000},effectiveHourlyCents:{numerator:1500000,denominator:60}});assert.equal(r.aging.unknown,26000);
  const originalCsv=await(await h.request('/api/satchel/bills/'+next.id+'/export',undefined,h.owner)).text();
  const correctionSource=(await h.json(base+'/billing',undefined,h.owner)).bills.find(b=>b.id===next.id);
  let correction=await h.json('/bills/'+next.id+'/correct',{revision:correctionSource.revision,sourceId:entry.id,correctedAmountCents:20000,reason:'Synthetic additive reduction',date:'2026-10-03'},h.owner);
  correction=await h.json('/bills/'+correction.id+'/approve',{revision:correction.revision,taxReviewId:await exemptTaxReview(h,'/bills/'+correction.id+'/approve'),reviewNote:'Approve exact additive correction'},h.owner);await h.json('/invoices/issue',{bills:[{id:correction.id,revision:correction.revision}]},h.owner);
  r=await read();assert.equal(r.billedCents,21000);assert.equal(r.earnedCents,21000);assert.equal(r.realization,0.8);assert.equal(r.effectiveHourlyCents,20000);assert.equal(r.profitCents,11000);assert.equal(r.source.invoices.length,2);assert.equal(r.source.lines.filter(l=>l.sourceId===entry.id&&l.correction).length,1);assert.equal(r.unbilledCents,0);
  await h.json('/invoices/issue',{bills:[{id:correction.id,revision:correction.revision}]},h.owner);assert.deepEqual(await read(),r);
  assert.equal(await(await h.request('/api/satchel/bills/'+next.id+'/export',undefined,h.owner)).text(),originalCsv);
  const exported=await h.request('/api/satchel/reports/economics/export',undefined,h.owner);assert.equal(exported.status,200);const artifact=await exported.text(),basis=JSON.parse(artifact);assert.deepEqual(basis.matters.find(x=>x.matterId===m.id),r);
  const {createHash}=await import('node:crypto'),sha=value=>createHash('sha256').update(value).digest('hex');
  const {manifest,...payload}=basis;assert.equal(manifest.marking,'CONFIDENTIAL — INTERNAL USE ONLY');assert.equal(manifest.requestedBy.email,'owner@example.test');assert.equal(manifest.generatedAt,basis.asOf);assert.equal(basis.units.money,'USD cents');for(const metric of ['utilization','realization','collectionRate','effectiveHourlyCents']){assert.deepEqual(basis.totals.metricBasis[metric],r.metricBasis[metric]);assert.equal(basis.totals[metric],r[metric]);}assert.deepEqual(manifest.filters,basis.filters);assert.equal(manifest.firm.name,'Synthetic Satchel Counsel');assert.equal(manifest.payloadSha256,sha(JSON.stringify(payload)));assert.equal(exported.headers.get('x-satchel-sha256'),sha(artifact));assert.ok(basis.matters.flatMap(m=>m.source.entries).every(e=>e.revision&&e.workDate));
  const custody=(await h.json('/audit?action=report.economics_exported',undefined,h.owner)).records.find(e=>e.detail.artifactSha256===sha(artifact));assert.ok(custody);assert.equal(custody.actor.email,'owner@example.test');assert.equal(custody.detail.payloadSha256,manifest.payloadSha256);
  const retro=await h.json('/reports/staff-costs',{...costInput,effectiveFrom:'2026-10-01',hourlyCents:4000,supersedesId:replacement.id,confirmed:true},h.owner);
  r=await read();assert.equal(r.staffCostCents,6000);assert.equal(r.profitCents,14000);assert.ok(r.source.costBasis.every(c=>c.approvalId===retro.id));assert.equal(JSON.parse(artifact).matters.find(x=>x.matterId===m.id).profitCents,11000,'A retroactive cost does not rewrite an earlier downloaded artifact');
  const costAudit=(await h.json('/audit?action=report.staff_cost_approved',undefined,h.owner)).records.find(e=>e.objectId===retro.id);assert.equal(costAudit.revision,retro.id);assert.equal(costAudit.evidence.record.hourly_cents,4000);assert.equal(costAudit.evidence.record.approval.approvedBy,'owner@example.test');
assert.match(basis.formulas.realization,/Void invoices contribute zero/);assert.ok(basis.asOf);
  await h.json('/reports/economics?asOf=2026-01-01',undefined,h.owner,422);
  await h.json('/team',{email:'economics-lawyer@example.test',name:'Synthetic counsel',role:'lawyer'},h.owner);await h.json('/team/invite',{email:'economics-lawyer@example.test'},h.owner);const lawyer=await h.login('economics-lawyer@example.test');await h.json(base+'/access',{email:'economics-lawyer@example.test'},h.owner);
  const nonPrincipals={};
  for(const role of ['lawyer','assistant','trust_officer','billing','accountant','client']){
   const email='cost-'+role+'@example.test';await h.json('/team',{email,name:'Synthetic '+role,role},h.owner);await h.json('/team/invite',{email},h.owner);const member=await h.login(email);nonPrincipals[role]=member;
   for(const path of ['/reports/economics','/reports/economics/export','/reports/staff-costs'])await h.json(path,undefined,member,403);
   await h.json('/reports/staff-costs/drafts',costInput,member,403);await h.json('/reports/staff-costs/'+draft.id+'/approve',{revision:draft.id,confirmed:true},member,403);
  }
  const broadRole=await h.json('/roles',{name:'Synthetic economics manager',permissions:{rates:'all',bank:'full',reports:'firm',contacts:'write',documents:'write',billing:'write',settings:'write'},reason:'Widest ceiling confers no principal authority'},h.owner);
  await h.json('/team',{email:'economics-lawyer@example.test',name:'Synthetic counsel',role:'lawyer',customRoleId:broadRole.id},h.owner);
  await h.json('/reports/staff-costs',undefined,lawyer,403);
  const agent=await h.json('/keys',{label:'Synthetic costing agent'},h.owner);
  for(const path of ['/reports/economics','/reports/economics/export','/reports/staff-costs'])await h.json(path,undefined,'',401,{authorization:'Bearer '+agent.key});
  await h.json('/reports/economics',undefined,lawyer,403);await h.json('/reports/economics/export',undefined,lawyer,403);await h.json('/reports/staff-costs',{email:'owner@example.test',effectiveFrom:'2026-02-01',hourlyCents:1,confirmed:true,reason:'Refused'},lawyer,403);
  const auth=async(path,body,cookie=h.owner,status=200)=>{const response=await h.request(path,body,cookie);assert.equal(response.status,status,await response.clone().text());return response.status===204?null:response.json();};
  await auth('/auth/step-up',{action:'owner:transfer'},h.owner,202);
  const stepMail=h.mails.toReversed().find(mail=>mail.to.includes('owner@example.test')),stepToken=(stepMail.text??stepMail.html).match(/token=([^\s"&<]+)/)[1];
  assert.equal((await h.request('/auth/confirm',{token:stepToken},h.owner)).status,303);
  const nativeManager=(await auth('/auth/operators')).find(o=>o.email==='economics-lawyer@example.test');
  await auth('/auth/operator/role',{operatorId:nativeManager.id,role:'owner'});
  const grantedPrincipal=await h.login('economics-lawyer@example.test');
  await h.json('/reports/staff-costs',undefined,grantedPrincipal);await h.json('/reports/economics',undefined,grantedPrincipal);
  await auth('/auth/operator/role',{operatorId:nativeManager.id,role:'admin'});
  for(const path of ['/reports/staff-costs','/reports/economics','/reports/economics/export'])await h.json(path,undefined,grantedPrincipal,401);
  const administrator=await h.login('economics-lawyer@example.test');await h.json('/reports/staff-costs',undefined,administrator,403);
  await auth('/auth/operator/role',{operatorId:nativeManager.id,role:'owner'});
  const activePrincipal=await h.login('economics-lawyer@example.test');
  await auth('/auth/operator/status',{operatorId:nativeManager.id,status:'inactive'});
  for(const path of ['/reports/staff-costs','/reports/economics','/reports/economics/export'])await h.json(path,undefined,activePrincipal,401);
  await auth('/auth/operator/status',{operatorId:nativeManager.id,status:'active'});
  const beforeRevoke=await h.login('economics-lawyer@example.test'),nativeSession=await auth('/auth/session',undefined,beforeRevoke);
  await auth('/auth/session/revoke',{sessionId:nativeSession.id},h.owner,204);
  for(const path of ['/reports/staff-costs','/reports/economics','/reports/economics/export'])await h.json(path,undefined,beforeRevoke,401);
  await auth('/auth/operator/role',{operatorId:nativeManager.id,role:'member'});
  const retainedCosts=await h.json('/reports/staff-costs',undefined,h.owner);assert.equal(retainedCosts.revisions.find(c=>c.id===draft.id).approved_at,firstCost.approvedAt);
  const integration=await h.json('/integrations',{label:'Synthetic economics exclusion',matterIds:[m.id],scopes:['matters:read','finance:read']},h.owner),integrationAuth={authorization:'Bearer '+integration.key};
  for(const path of ['/reports/staff-costs','/reports/economics','/reports/economics/export'])await h.json(path,undefined,'',401,integrationAuth);
  const noCosts=wire=>{for(const value of [retro.id,costInput.reason,'hourly_cents','costBasis','profitCents'])assert.ok(!JSON.stringify(wire).includes(value),value);};
  noCosts(await h.json('/agent/context',undefined,'',200,{authorization:'Bearer '+agent.key}));
  noCosts(await h.json('/v1/matters/'+m.id+'/finance',undefined,'',200,integrationAuth));
  const costSearch=await h.json('/search?q='+encodeURIComponent(costInput.reason),undefined,nonPrincipals.lawyer);assert.equal(costSearch.total,0);
  await h.json('/saved-reports',{name:'Synthetic forbidden economics export',dashboard:'economics',filters:{}},h.owner,400);
  for(const channel of ['email','portal'])await h.json('/report-schedules',{dashboard:'economics',channel},h.owner,400);
  const uncosted=await open(h,'Synthetic uncosted economics','Synthetic separate client','Synthetic separate adverse');
  const empty=(await h.json('/reports/economics',undefined,h.owner)).matters.find(x=>x.matterId===uncosted.id);assert.equal(empty.utilization,null);assert.equal(empty.realization,null);assert.equal(empty.collectionRate,null);assert.equal(empty.effectiveHourlyCents,null);
  await h.json('/matters/'+uncosted.id+'/access',{email:'cost-lawyer@example.test'},h.owner);
  const missing=await h.json('/matters/'+uncosted.id+'/entries',{kind:'time',date:'2026-10-01',description:'Synthetic uncosted source',minutes:30,rateCents:10000},nonPrincipals.lawyer);
  const coverage=await h.json('/reports/economics',undefined,h.owner),uncostedRow=coverage.matters.find(x=>x.matterId===uncosted.id);
  assert.equal(uncostedRow.profitCents,null);assert.deepEqual(uncostedRow.costCoverage.missingSourceIds,[missing.id]);assert.equal(coverage.totals.profitCents,null);assert.equal(coverage.totals.staffCostCents,null);assert.equal(coverage.totals.costCoverage.complete,false);assert.equal(coverage.totals.costCoverage.coveredCostCents,6000);assert.deepEqual(coverage.totals.metricBasis.utilization,{numerator:90,denominator:120});assert.equal(coverage.totals.utilization,0.75);assert.deepEqual(coverage.totals.costCoverage.missingSourceIds,[missing.id]);
  const missingExport=await(await h.request('/api/satchel/reports/economics/export',undefined,h.owner)).json();assert.deepEqual(missingExport.manifest.missingCostSourceIds,[missing.id]);
  const archive=await(await h.request('/api/satchel/backup',undefined,h.owner)).text();restored=await harness();await restored.json('/restore',{archive,confirm:'RESTORE'},restored.owner);const recovered=await restored.json('/reports/economics',undefined,restored.owner);assert.deepEqual(recovered.matters.find(x=>x.matterId===m.id),r);
  assert.deepEqual(await restored.json('/reports/staff-costs',undefined,restored.owner),await h.json('/reports/staff-costs',undefined,h.owner));
  assert.deepEqual((await restored.json('/audit?action=report.staff_cost_approved',undefined,restored.owner)).records,(await h.json('/audit?action=report.staff_cost_approved',undefined,h.owner)).records);
  await restored.json('/team/invite',{email:'economics-lawyer@example.test'},restored.owner);const custodian=await restored.login('economics-lawyer@example.test');
  await restored.json('/reports/staff-costs',undefined,custodian,403);await restored.json('/reports/economics',undefined,custodian,403);
  await restored.json('/agent/context',undefined,'',401,{authorization:'Bearer '+agent.key});
  assert.deepEqual((await restored.json('/audit?action=report.economics_exported',undefined,restored.owner)).records,(await h.json('/audit?action=report.economics_exported',undefined,h.owner)).records);
  const wall=await restored.json(base+'/wall',{custodianEmail:'economics-lawyer@example.test',members:['owner@example.test'],reason:'Synthetic confidential costing custody',revision:null},restored.owner);
  for(const action of ['report.staff_cost_saved','report.staff_cost_approved','report.economics_exported']){const audit=await restored.json('/audit?action='+action,undefined,custodian);assert.equal(audit.total,0);assert.deepEqual(audit.records,[]);const file=await restored.request('/api/satchel/audit/export?action='+action,undefined,custodian);assert.equal(await file.text(),'');}
  await restored.json(base+'/wall',{custodianEmail:'economics-lawyer@example.test',members:[],reason:'Exclude principal contributions',revision:wall.revision},custodian);
  const excluded=await restored.json('/reports/economics',undefined,restored.owner);assert.ok(!JSON.stringify(excluded).includes(m.id));assert.ok(!JSON.stringify(excluded).includes(entry.id));assert.equal(excluded.totals.billedCents,0);assert.equal(excluded.totals.costCoverage.coveredCostCents,0);assert.deepEqual(excluded.totals.costCoverage.missingSourceIds,[missing.id]);
  const excludedExport=await(await restored.request('/api/satchel/reports/economics/export',undefined,restored.owner)).text();assert.ok(!excludedExport.includes(m.id));assert.ok(!excludedExport.includes(entry.id));
 }finally{await restored?.close();await h.close();}
});
