import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from '@playwright/test';
import {PDFDocument} from 'pdf-lib';
import {harness,open} from './harness.mjs';

const DAY=86400000;
const date=t=>new Date(t).toISOString().slice(0,10);
const policy={records:1,treatment:20,billing:30,limitations:14,tasks:1};
const base=m=>'/matters/'+m.id;
const policyDoor=m=>base(m)+'/overnight-review';

test('AGENT-005 scheduled review ranks cited recommendations and preserves counsel dismissals',async()=>{
 const h=await harness(),browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']});
 try{
  const email='lawyer@example.test';
  await h.json('/team',{email,name:'Morgan Counsel',role:'lawyer'},h.owner);
  await h.json('/team/invite',{email},h.owner);
  const lawyer=await h.login(email);
  const clinical=await open(h,'Visit records','Alder Clinic client','North Mutual');
  const litigation=await open(h,'Records review','Birch Co','South Mutual');
  const screened=await open(h,'Screened matter','Cedar Co','West Mutual');
  for(const m of [clinical,litigation])await h.json(base(m)+'/access',{email},h.owner);
  await h.json('/agenda',undefined,undefined,401);
  await h.json(policyDoor(screened),undefined,lawyer,404);

  const pdf=await PDFDocument.create();pdf.addPage();pdf.addPage();
  const pdfBytes=Buffer.from(await pdf.save());
  const original=await h.json(base(clinical)+'/documents',{
   name:'Visit packet.pdf',mime:'application/pdf',visibility:'private',contentBase64:pdfBytes.toString('base64'),
  },h.owner);
  const chronologyDoor=base(clinical)+'/chronologies';
  await h.json(chronologyDoor+'/setup',{
   authorizationReference:'Reviewed authorization',agreementReference:'Reviewed native processing agreement',confirmed:true,
  },h.owner);
  const entry=(kind,date,page)=>({
   documentId:original.id,version:1,page,kind,provider:'Alder Clinic',date,treatment:'Reviewed synthetic record',
   ...(kind==='bill'?{chargeCents:2000}:{}),
  });
  const draft=await h.json(chronologyDoor,{gapDays:90,reportedTotalCents:4500,entries:[
   entry('treatment','2026-01-05',1),entry('treatment','2026-02-15',2),
   entry('bill','2026-01-05',1),entry('bill','2026-03-15',2),
  ]},h.owner);
  await h.json('/chronologies/'+draft.id+'/publish',{sha256:draft.sha256,reviewNote:'Checked both source pages',decisions:[]},h.owner);

  const old=date(Date.now()-10*DAY);
  const request=async(m,title)=> (await h.json(base(m)+'/requests',{
   title,dueDate:old,instructions:'Supply the signed copy',criteria:'All pages included',owner:email,
  },h.owner)).requests.find(r=>r.title===title);
  const missing=await request(litigation,'Missing signed authorization');
  const done=await request(litigation,'Completed records request');
  const retained=await h.json(base(litigation)+'/documents',{
   name:'Received record.txt',mime:'text/plain',visibility:'matter',contentBase64:Buffer.from('Received record').toString('base64'),
  },h.owner);
  await h.json('/document-requests/'+done.id+'/receive',{documentId:retained.id},h.owner);
  await request(screened,'Screened record request');
  await h.json(policyDoor(screened),{...policy,revision:null},h.owner);
  await h.json(base(screened)+'/wall',{custodianEmail:'owner@example.test',members:[],reason:'Screened representation',revision:null},h.owner);
  await h.json(policyDoor(screened),undefined,h.owner).then(state=>assert.equal(state.eligible,false));
  await h.json(policyDoor(litigation),{...policy,revision:null},lawyer,403);
  await h.json(policyDoor(litigation),{...policy,treatment:0,billing:0,revision:null},lawyer);
  const task=await h.json(base(litigation)+'/tasks',{title:'Review responses',priority:'high',ownerEmail:email},h.owner);
  const limitation=await h.json(base(litigation)+'/deadlines',{
   kind:'limitation',title:'Recorded limitation date',date:date(Date.now()+5*DAY),timezone:'UTC',source:'Counsel-reviewed instruction',
  },h.owner);
  await h.json(base(litigation)+'/deadlines',{
   kind:'limitation',title:'Principal-only limitation',date:date(Date.now()+4*DAY),timezone:'UTC',source:'Private counsel chronology',
   documentId:(await h.json(base(litigation)+'/documents',{
    name:'Private source.txt',visibility:'private',mime:'text/plain',contentBase64:Buffer.from('Private source').toString('base64'),
   },h.owner)).id,
  },h.owner);

  const context=await browser.newContext({viewport:{width:390,height:844},ignoreHTTPSErrors:true});
  await context.addCookies(h.owner.split('; ').map(cookie=>{
   const i=cookie.indexOf('=');
   return {name:cookie.slice(0,i),value:cookie.slice(i+1),url:h.origin,secure:true};
  }));
  const page=await context.newPage();page.setDefaultTimeout(15000);
  const agenda=async()=>{
   await page.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name:'Calendar',exact:true}).click();
   return page.getByRole('region',{name:'Overnight matter review'});
  };
  await page.goto(h.origin+'/app');
  if(new URL(page.url()).pathname==='/setup'){
   await page.getByLabel('Your name').fill('Principal');
   await page.getByRole('checkbox').check();
   await page.getByRole('button',{name:'Finish setup'}).click();
   await page.waitForURL(h.origin+'/app');
  }
  const panel=await agenda();
  await page.getByLabel('Current matter').selectOption(clinical.id);
  await panel.getByText('Review settings for current matter',{exact:true}).click();
  await panel.getByLabel('Treatment record gap (days)').fill('20');
  await panel.getByLabel('Billing record gap (days)').fill('30');
  await panel.getByRole('button',{name:'Save overnight review',exact:true}).click();
  await page.getByRole('status').getByText('Overnight review settings saved').waitFor();

  const list=async(cookie=h.owner,m)=>{
   const query=new URLSearchParams({from:date(Date.now()),to:date(Date.now()+30*DAY)});
   if(m)query.set('matter',m.id);
   return (await h.json('/agenda?'+query,undefined,cookie)).recommendations;
  };
  await h.scheduled(Date.now());
  assert.deepEqual(await list(),[],'The review starts on the next UTC day');
  const firstNight=Date.parse(date(Date.now()+2*DAY)+'T00:00:00Z');
  await h.scheduled(firstNight);
  const recommendations=await list();
  assert.deepEqual(recommendations.map(r=>r.kind),['limitation','records','treatment','billing','bill-total','task']);
  assert.deepEqual(recommendations.filter(r=>r.matterId===litigation.id).map(r=>r.owner),[email,email,email]);
  assert.deepEqual(await list(h.owner,screened),[]);
  const [gap,billing,difference]=recommendations.filter(r=>r.matterId===clinical.id);
  assert.match(gap.detail,/41 days/);assert.match(billing.detail,/69 days/);
  assert.equal(gap.owner,'owner@example.test');
  assert.deepEqual(gap.sources.map(s=>s.href),[1,2].map(n=>'/api/satchel/documents/'+original.id+'/file?version=1#page='+n));
  assert.equal(new URL(difference.sources[0].href,h.origin).searchParams.get('record'),draft.id);
  for(const citation of gap.sources){
   const response=await h.request(citation.href,undefined,h.owner);
   assert.equal(response.status,200);
   assert.deepEqual(Buffer.from(await response.arrayBuffer()),pdfBytes);
  }
  assert.deepEqual((await list(lawyer)).map(r=>r.kind),['limitation','records','task']);
  await h.json('/agenda/recommendations/'+gap.id+'/dismiss',{},lawyer,404);

  await page.reload();await agenda();
  const treatmentCard=panel.getByRole('article',{name:'Review treatment record gap for matter '+clinical.matter_number});
  await treatmentCard.getByRole('link',{name:'Visit packet.pdf, version 1, page 2'}).waitFor();
  await treatmentCard.getByText('Owner Principal').waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth),0);
  await panel.getByRole('link',{name:missing.title,exact:true}).click();
  await page.getByRole('article',{name:'Request '+missing.title,exact:true}).getByText('Open · due '+old,{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.activeElement?.id),'request-'+missing.id);
  await agenda();
  await treatmentCard.getByRole('button',{name:'Dismiss recommendation',exact:true}).click();
  await page.getByRole('status').getByText('Recommendation dismissed').waitFor();
  await treatmentCard.waitFor({state:'detached'});

  await h.scheduled(firstNight+15*60000);
  await h.scheduled(firstNight+DAY);
  const rerun=await list();
  assert.deepEqual(rerun.map(r=>r.id),recommendations.filter(r=>r.id!==gap.id).map(r=>r.id));
  assert.deepEqual(rerun.map(r=>r.reviewDay),Array(5).fill(date(firstNight+DAY)));
  assert.deepEqual((await h.json(base(litigation)+'/tasks',undefined,h.owner)).map(t=>t.id),[task.id]);

  await h.json('/document-requests/'+missing.id+'/receive',{documentId:retained.id},h.owner);
  await h.json('/tasks/'+task.id+'/complete',{evidence:'Reviewed task result'},h.owner);
  assert.deepEqual((await list(h.owner,litigation)).map(r=>r.kind),['limitation']);
  assert.equal(new URL((await list(h.owner,litigation))[0].sources[0].href,h.origin).searchParams.get('record'),limitation.id);
 }finally{await browser.close();await h.close();}
});
