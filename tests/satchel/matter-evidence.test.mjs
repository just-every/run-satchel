import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from '@playwright/test';
import {harness,open} from './harness.mjs';
import {readablePdf} from './document-text-fixture.mjs';
import {section,view} from './workspace-nav.mjs';

test('AGENT-001 missing claim evidence stays open until counsel accepts an exact, readable page',async()=>{
 const h=await harness();
 try{
  const m=await open(h),other=await open(h,'Cedar equipment dispute','Cedar Mill','Aspen Supply');
  const base='/matters/'+m.id+'/evidence-plan';
  const lawyerEmail='evidence-lawyer@example.test';
  await h.json('/team',{email:lawyerEmail,name:'Reviewing counsel',role:'lawyer'},h.owner);
  await h.json('/team/invite',{email:lawyerEmail},h.owner);
  const lawyer=await h.login(lawyerEmail);
  await h.json(base,undefined,'',401);
  await h.json(base,undefined,lawyer,404);
  await h.json('/matters/'+m.id+'/access',{email:lawyerEmail},h.owner);

  const upload=(matter,name,bytes,extra={})=>h.json('/matters/'+matter.id+'/documents',{
   name,mime:'application/pdf',contentBase64:bytes.toString('base64'),visibility:'matter',...extra,
  },h.owner);
  const claim={title:'Delivery of the equipment',evidenceNeeded:'A signed statement from a witness who saw the delivery.',searchPhrase:'witness statement'};
  const entry=await h.json(base,claim,lawyer);
  const bank=await h.json(base,{title:'Payment of the deposit',evidenceNeeded:'A bank record showing payment.',searchPhrase:'bank record'},lawyer);
  const plan=()=>h.json(base,undefined,lawyer);
  const item=async id=>(await plan()).items.find(x=>x.id===id);
  const noEvidence=async id=>{
   const current=await item(id);
   assert.equal(current.status,'open');
   assert.equal(current.evidenceMissing,true);
   assert.deepEqual(current.suggestions,[]);
   assert.equal(current.completion,null);
  };
  await noEvidence(entry.id);
  const edit={...claim,revision:entry.revision,searchPhrase:'signed witness statement'};
  const updated=await h.json(base+'/'+entry.id+'/edit',edit,lawyer);
  await h.json(base+'/'+entry.id+'/edit',edit,lawyer,409);
  const unrelated=await upload(m,'Signed witness statement.pdf',await readablePdf(['An unrelated equipment maintenance schedule.']));
  const remote=await upload(other,'Witness statement.pdf',await readablePdf(['Signed witness statement from the other matter.']));
  await upload(m,'Private witness statement.pdf',await readablePdf(['Signed witness statement in the principal’s private file.']),{visibility:'private'});
  await noEvidence(entry.id);
  await noEvidence(bank.id);

  const accept=(source,overrides={})=>h.json(base+'/'+entry.id+'/accept',{
   revision:updated.revision,documentId:source.id,version:source.currentVersion,
   sha256:source.versions.at(-1).sha256,page:1,...overrides,
  },lawyer,409);
  await accept(unrelated);
  await accept(remote);
  const first=await upload(m,'Delivery statement.pdf',await readablePdf(['Delivery exhibit cover','Signed witness statement confirms delivery at the north gate.']));
  const oldSuggestion=(await item(entry.id)).suggestions[0];
  assert.equal(oldSuggestion.page,2);
  const bytes=await readablePdf(['Updated delivery exhibit cover','SIGNED WITNESS STATEMENT confirms delivery at the south gate.']);
  const second=await upload(m,'Delivery statement revised.pdf',bytes,{documentId:first.id,revision:first.revision});
  await accept(first,{page:2});
  await accept(second,{page:1});
  const current=await item(entry.id);
  assert.equal(current.status,'open');
  assert.equal(current.evidenceMissing,false);
  assert.equal(current.completion,null);
  assert.equal(current.suggestions.length,1);
  const [{documentId,version,sha256,page,url}]=current.suggestions;
  assert.deepEqual({documentId,version,sha256,page},{documentId:first.id,version:2,sha256:second.versions.at(-1).sha256,page:2});
  const suggestedPage=await h.request(url+'&format=json',undefined,lawyer);
  assert.equal(suggestedPage.status,200);
  assert.match((await suggestedPage.json()).body,/south gate/);
  await h.json(base+'/'+entry.id+'/accept',{revision:current.revision,documentId,version,sha256,page},lawyer);

  const closed=await item(entry.id),completion=closed.completion;
  assert.equal(closed.status,'accepted');
  assert.equal(completion.acceptedBy,lawyerEmail);
  assert.deepEqual(completion.citation,{
   documentId,version,sha256,page,title:'Delivery statement revised.pdf',unit:'page',
   url:'/api/satchel'+base+'/'+entry.id+'/source',
  });
  await noEvidence(bank.id);
  await upload(m,'Delivery statement third version.pdf',await readablePdf(['A later version with different page content.']),{documentId,revision:second.revision});
  assert.deepEqual((await item(entry.id)).completion,completion);
  assert.equal((await h.request(url,undefined,lawyer)).status,409,'A suggestion from an old version must be refreshed');
  const citedPage=await h.request(completion.citation.url+'?format=json',undefined,lawyer);
  assert.equal(citedPage.status,200);
  const cited=await citedPage.json();
  assert.deepEqual({documentId:cited.documentId,version:cited.version,sha256:cited.sha256,page:cited.page},{documentId,version,sha256,page});
  assert.match(cited.body,/south gate/);
  const original=await h.request(cited.sourceUrl,undefined,lawyer);
  assert.equal(original.status,200);
  assert.deepEqual(Buffer.from(await original.arrayBuffer()),bytes);

  const audit=await h.json('/audit?matterId='+m.id,undefined,h.owner);
  assert.equal(audit.records.filter(r=>r.action==='matter_evidence.accepted').length,1);
  await h.json('/matters/'+m.id+'/access',{email:lawyerEmail,remove:true},h.owner);
  await h.json(base,undefined,lawyer,404);
  assert.equal((await h.request(completion.citation.url,undefined,lawyer)).status,404);
  const backup=await h.request('/api/satchel/backup',undefined,h.owner);
  assert.equal(backup.status,200);
  const archive=await backup.text(),restored=await harness();
  try{
   assert.equal((await restored.json('/restore',{archive,confirm:'RESTORE'},restored.owner)).phase,'complete');
   assert.deepEqual(await restored.json(base,undefined,restored.owner),await h.json(base,undefined,h.owner));
   const restoredPage=await restored.request(completion.citation.url+'?format=json',undefined,restored.owner);
   assert.equal(restoredPage.status,200);
   assert.deepEqual(await restoredPage.json(),cited);
  }finally{await restored.close();}
  await h.json('/documents/'+documentId+'/erase',{confirm:'Delivery statement.pdf',reason:'Approved disposal of the original'},h.owner);
  const erased=(await h.json(base,undefined,h.owner)).items.find(x=>x.id===entry.id);
  assert.equal(erased.status,'accepted');
  assert.equal(erased.completion.citation,null);
  assert.equal((await h.request(completion.citation.url,undefined,h.owner)).status,404);
 }finally{await h.close();}
});

test('AGENT-001 counsel can add, review and close an evidence item from the matter workspace',async()=>{
 const h=await harness();
 let browser;
 try{
  const matter=await open(h);
  await h.json('/matters/'+matter.id+'/documents',{
   name:'Interview exhibit.pdf',mime:'application/pdf',visibility:'matter',
   contentBase64:(await readablePdf(['Interview cover','The signed witness statement confirms delivery.'])).toString('base64'),
  },h.owner);
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,args:['--no-sandbox','--use-mock-keychain','--password-store=basic']});
  const context=await browser.newContext({ignoreHTTPSErrors:true});
  await context.addCookies(h.owner.split('; ').map(pair=>{
   const i=pair.indexOf('=');
   return {name:pair.slice(0,i),value:pair.slice(i+1),url:h.origin,secure:true};
  }));
  const page=await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(h.origin+'/app');
  if(new URL(page.url()).pathname==='/setup'){
   await page.getByLabel('Your name').fill('Reviewing principal');
   await page.getByRole('checkbox').check();
   await page.getByRole('button',{name:'Finish setup'}).click();
   await page.waitForURL(/\/app$/);
  }
  await section(page,'Matters');await view(page,'Timeline & evidence');
  const plan=page.getByRole('region',{name:'Claim evidence plan'});
  await plan.getByText('Add claim element',{exact:true}).click();
  await plan.getByLabel('Claim element',{exact:true}).fill('Delivery of equipment');
  await plan.getByLabel('Evidence needed',{exact:true}).fill('A witness account of delivery');
  await plan.getByLabel('Search phrase in the document text').fill('signed witness statement');
  await plan.getByRole('button',{name:'Add to evidence plan'}).click();
  await plan.getByText('Open · review suggested evidence').waitFor();
  await plan.getByRole('link',{name:'Interview exhibit.pdf · page 2 · version 1'}).waitFor();
  await plan.getByRole('button',{name:'Accept page 2'}).click();
  await plan.getByText('Accepted by owner@example.test').waitFor();
  const [source]=await Promise.all([
   page.waitForEvent('popup'),
   plan.getByRole('link',{name:'Interview exhibit.pdf · page 2 · version 1'}).click(),
  ]);
  await source.getByText('The signed witness statement confirms delivery.').waitFor();
  assert.match(await source.locator('body').innerText(),/Version 1 · page 2/);
 }finally{await browser?.close();await h.close();}
});
