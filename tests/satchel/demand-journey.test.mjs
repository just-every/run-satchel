import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument,StandardFonts} from 'pdf-lib';
import {chromium} from '@playwright/test';
import {harness,open} from './harness.mjs';
import {authorizeAgent} from './agent-fixture.mjs';

const payment='The owner paid the contractor $18,500 on March 3.';
const inspection='The inspector recorded failed framing on July 9.';
const damage='The contractor admitted causing the damage.';
async function inspectionPDF(secondPage){
 const pdf=await PDFDocument.create(),font=await pdf.embedFont(StandardFonts.Helvetica);
 for(const line of ['Inspection report cover sheet.',secondPage])pdf.addPage().drawText(line,{x:50,y:720,font,size:14});
 return Buffer.from(await pdf.save());
}

test('AGENT-004 an agent drafts a cited demand that counsel can revise and approve in Documents',async()=>{
 const h=await harness();let browser;
 try{
  const m=await open(h,'Remodel dispute','Martinez Workshop','Reed Construction'),base='/matters/'+m.id,demands=base+'/demands';
  const other=await open(h,'Unrelated matter','Maple Workshop','Juniper Builders');
  const upload=(name,mime,bytes,visibility='matter')=>({name,mime,contentBase64:Buffer.from(bytes).toString('base64'),visibility});
  const receipt=await h.json(base+'/documents',upload('Payment receipt.txt','text/plain',payment),h.owner);
  const original=await inspectionPDF(inspection);
  const report=await h.json(base+'/documents',upload('Inspection report.pdf','application/pdf',original),h.owner);
  const unrelated=await h.json('/matters/'+other.id+'/documents',upload('Other evidence.txt','text/plain',inspection),h.owner);
  const key=await h.json('/keys',{label:'Matter agent'},h.owner);
  const {auth,delegation}=await authorizeAgent(h,key,m.id,{delegation:{actions:['context','prepare-demand'],maxJobs:2,sources:[
   {documentId:receipt.id,version:1,kind:'matter'},{documentId:report.id,version:1,kind:'matter'}
  ]}});
  const source=(d,page=1,version=1)=>({documentId:d.id,version,page});
  const claim=(text,d,page,version)=>({text,source:source(d,page,version)});
  const pdfPage=source(report,2);
  const read=(location,expected=200)=>h.json('/agent'+base+'/demand-source?'+new URLSearchParams(location),undefined,'',expected,auth);
  const prepare=(claims,expected=200)=>h.json('/agent/prepare-demand',{matterId:m.id,amountCents:1850000,claims},'',expected,auth);
  await h.json(base+'/documents',{...upload('Inspection report.pdf','application/pdf',await inspectionPDF('The updated report concerns a different inspection.')),documentId:report.id,revision:report.revision},h.owner);
  const readback=await read(pdfPage);
  assert.deepEqual(readback.citation,{...pdfPage,name:report.title,sha256:report.versions[0].sha256});
  assert.equal(readback.text,inspection);
  assert.equal(readback.trust,'untrusted_content');
  await read(source(report,2,2),404);
  await read(source(report,3),404);
  await read(source(unrelated),404);
  await prepare([claim(inspection,unrelated)],404);
  await h.json('/agent/prepare-demand',{matterId:other.id,amountCents:1850000,claims:[{text:damage}]},'',403,auth);

  const first=await prepare([claim(payment,receipt),claim(inspection,report,2),claim(inspection,report,1),{text:damage}]);
  assert.equal(first.unsupportedClaims,2);
  const draft=demands+'/'+first.draftId,approve=draft+'/approve';
  const decide=(r,acknowledgedMissingAuthority=true)=>({revisionId:r.revisionId,sha256:r.sha256,acknowledgedMissingAuthority});
  const refusing=await h.json(approve,decide(first),h.owner,409);
  assert.match(refusing.error,/unsupported claim/);
  await h.json(approve,decide(first),'',401,auth);
  await h.json('/matters/'+other.id+'/demands/'+first.draftId+'/approve',decide(first),h.owner,404);

  await h.json('/team',{email:'assistant@example.test',name:'Case assistant',role:'assistant'},h.owner);
  await h.json('/team/invite',{email:'assistant@example.test'},h.owner);
  const assistant=await h.login('assistant@example.test');
  await h.json(demands,undefined,assistant,404);
  await h.json(base+'/access',{email:'assistant@example.test'},h.owner);
  assert.equal((await h.json(demands,undefined,assistant)).drafts[0].revisions[0].approved,null);

  browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']});
  const context=await browser.newContext({ignoreHTTPSErrors:true}),page=await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(h.origin+'/signin');
  await page.getByLabel('Email',{exact:true}).fill('owner@example.test');
  await page.getByRole('button',{name:'Email a sign-in link'}).click();
  await page.getByText('a sign-in link is on its way').waitFor();
  const mail=h.mails.at(-1);
  await page.goto((mail.text??mail.html).match(/https:\/\/[^\s"<]+\/auth\/confirm\?token=[^\s"&<]+/)[0]);
  await page.getByRole('button',{name:'Confirm',exact:true}).click();
  await page.waitForURL(/\/setup/);
  await page.getByLabel('Your name').fill('Avery Barton');
  await page.getByRole('checkbox').check();
  await page.getByRole('button',{name:'Finish setup'}).click();
  await page.waitForURL(/\/app/);
  await page.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name:'Documents',exact:true}).click();
  await page.getByLabel('Current matter').selectOption(m.id);
  const panel=page.getByRole('region',{name:'Settlement demands'});
  await panel.getByText(/propose settling Remodel dispute for \$18,500.00/).waitFor();
  await panel.getByText(/Missing legal authority/,{exact:false}).filter({hasText:/Counsel must review/}).waitFor();
  await panel.getByText(/No source page was supplied/).waitFor();
  await panel.getByText(/The statement was not found on the cited page/).waitFor();
  assert.equal(await panel.getByRole('button',{name:'Approve factual draft'}).count(),0);
  for(const [label,statement,number] of [['Inspection report.pdf',inspection,2],['Payment receipt.txt',payment,1]]){
   const link=panel.getByRole('link',{name:label+' · version 1 · page '+number,exact:true});
   const [popup]=await Promise.all([page.waitForEvent('popup'),link.click()]);
   await popup.getByRole('heading',{name:label,exact:true}).waitFor();
   await popup.getByText('Version 1 · Page '+number,{exact:false}).waitFor();
   await popup.getByText(statement,{exact:true}).waitFor();
   if(number===2){
    assert.equal(await popup.getByText('Inspection report cover sheet.',{exact:true}).count(),0);
    const url=await popup.getByRole('link',{name:'Download exact original'}).getAttribute('href');
    assert.match(url,new RegExp('version=1&sha256='+readback.citation.sha256+'#page=2$'));
    assert.deepEqual(Buffer.from(await(await h.request(url,undefined,h.owner)).arrayBuffer()),original);
   }
   await popup.close();
  }
  const sent=h.mails.length;
  await panel.getByRole('button',{name:'Revise demand',exact:true}).click();
  await panel.getByRole('button',{name:'Remove claim 4',exact:true}).click();
  await panel.getByRole('button',{name:'Remove claim 3',exact:true}).click();
  await panel.getByRole('button',{name:'Save demand revision',exact:true}).click();
  await page.getByRole('status').getByText('Demand revision saved',{exact:true}).waitFor();
  await panel.getByRole('button',{name:'Approve factual draft',exact:true}).waitFor();

  const reviewed=(await h.json(demands,undefined,h.owner)).drafts[0].revisions.at(-1);
  const current={revisionId:reviewed.id,sha256:reviewed.sha256};
  assert.equal(reviewed.number,2);
  assert.equal(reviewed.claims.length,2);
  await h.json(approve,decide(first),h.owner,409);
  await h.json(draft+'/revise',{expectedRevisionId:first.revisionId,expectedSha256:first.sha256,amountCents:1800000,claims:[claim(payment,receipt)]},h.owner,409);
  await h.json(approve,decide(current,false),h.owner,409);
  await h.json(approve,decide(current),assistant,403);
  await h.json(approve,decide(current),'',401,auth);
  await panel.getByRole('checkbox',{name:/I acknowledge the missing legal authority/}).check();
  await panel.getByRole('button',{name:'Approve factual draft',exact:true}).click();
  await page.getByRole('status').getByText('Factual draft approved',{exact:true}).waitFor();
  await panel.getByText(/Approved for internal review by/).waitFor();
  assert.equal(h.mails.length,sent);
  const [earlier,approved]=(await h.json(demands,undefined,h.owner)).drafts[0].revisions;
  assert.equal(earlier.approved,null);
  assert.equal(approved.approved.by,'owner@example.test');
  assert.equal(approved.approved.acknowledgedMissingAuthority,true);

  const privateOriginal=await h.json(base+'/documents',upload('Private notes.txt','text/plain',damage,'private'),h.owner);
  const privateGrant=await authorizeAgent(h,key,m.id,{delegation:{actions:['prepare-demand'],sources:[{documentId:privateOriginal.id,version:1,kind:'matter'}]}});
  await h.json('/agent/prepare-demand',{matterId:m.id,amountCents:1850000,claims:[{text:damage}]},'',200,privateGrant.auth);
  assert.equal((await h.json(demands,undefined,h.owner)).drafts.length,2);
  assert.equal((await h.json(demands,undefined,assistant)).drafts.length,1);
  const {delegations}=await h.json('/agent-controls',undefined,h.owner);
  assert.equal(delegations.find(d=>d.id===delegation.id).used_jobs,1);
  await h.json('/documents/'+report.id+'/erase',{confirm:report.title,reason:'Approved fixture disposal'},h.owner);
  const erased=await h.json(demands,undefined,h.owner);
  assert.ok(erased.drafts.every(value=>value.id!==first.draftId));
  await h.json(draft+'/revisions/'+current.revisionId+'/claims/2/source',undefined,h.owner,404);
 }finally{await browser?.close();await h.close();}
});
