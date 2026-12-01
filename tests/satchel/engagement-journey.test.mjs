import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {chromium} from '@playwright/test';
import {PDFDocument} from 'pdf-lib';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {harness} from './harness.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const engagementRows=archive=>archive.trim().split('\n').map(JSON.parse).filter(record=>record.kind==='part')
 .flatMap(part=>part.items).filter(item=>item.kind==='row'&&['s_engagements','s_engagement_artifacts'].includes(item.table));
const pdfText=async bytes=>{
 const task=getDocument({data:Uint8Array.from(bytes),useSystemFonts:false});
 try {
  const doc=await task.promise,content=[];
  for(let n=1;n<=doc.numPages;n++)content.push((await(await doc.getPage(n)).getTextContent()).items.map(i=>i.str).join(' '));
  return content.join(' ');
 } finally {await task.destroy();}
};

test('INTAKE-006 counsel sends an exact hourly letter, tracks two ordered signatures, and files one signed packet',async()=>{
 const origin='https://inkwell.example.test',credential=randomUUID(),envelopes=new Map(),attempts=[];
 let interrupted=false,tamper=false,providerRequests=0,onSend;
 const h=await harness({bindings:{INKWELL_ORIGIN:origin,INKWELL_API_KEY:credential},inkwellResponse:async request=>{
  providerRequests++;
  assert.ok(request.headers.get('authorization')==='Bearer '+credential);
  const {pathname}=new URL(request.url);
  if(request.method==='POST'){
   assert.equal(pathname,'/api/v1/envelopes');
   const b=await request.json();
   assert.equal(b.status,'sent');
   assert.equal(request.headers.get('idempotency-key'),b.commandId);
   assert.deepEqual(b.signers.map(s=>s.order),[1,2]);
   assert.deepEqual(b.fields.map(f=>[f.signer,f.type]),[[0,'signature'],[1,'signature']]);
   const original=Buffer.from(b.pdfBase64,'base64'),id=randomUUID(),signed=await PDFDocument.load(original),certificate=await PDFDocument.create();
   signed.addPage().drawText(b.signers.map(s=>s.name).join(' and '),{x:40,y:740});
   certificate.addPage().drawText('Inkwell completion certificate '+id,{x:40,y:740});
   const files={signed:Buffer.from(await signed.save()),certificate:Buffer.from(await certificate.save())};
   const record={id,title:b.title,originalSha256:sha(original),status:'awaiting_signature',signers:b.signers,
    signedSha256:sha(files.signed),certificateSha256:sha(files.certificate)};
   attempts.push({b,original,record,files});envelopes.set(id,{record,files});
   await onSend?.();
   return interrupted?new Response('',{status:503}):Response.json({ok:true,result:{id}});
  }
  const match=pathname.match(/^\/api\/v1\/envelopes\/([^/]+)(?:\/artifacts\/(signed|certificate))?$/);
  const envelope=match&&envelopes.get(match[1]);assert.ok(envelope);
  if(!match[2])return Response.json({envelope:envelope.record});
  return new Response(tamper&&match[2]==='certificate'?envelope.files.signed:envelope.files[match[2]],{headers:{'content-type':'application/pdf'}});
 }});
 const browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']});
 try {
  const address={line1:'200 Park Avenue',city:'New York',state:'NY',zip:'10166'};
  await h.json('/firm',{settings:{name:'Barton & Lee LLP',email:'office@example.test',phone:'212-555-0100',address,timezone:'America/New_York',
   billing:{defaultRateCents:30000,incrementMinutes:6,paymentTermsDays:30},fiscal:{yearStartMonth:1,basis:'cash'},
   offices:[{name:'Main',phone:'212-555-0100',timezone:'America/New_York',address}],practiceAreas:[{code:'LIT',name:'Litigation'}]}},h.owner);
  await h.json('/team',{email:'assistant@example.test',name:'Intake assistant',role:'assistant'},h.owner);
  await h.json('/team/invite',{email:'assistant@example.test'},h.owner);
  const assistant=await h.login('assistant@example.test');
  await h.json('/team',{email:'screened@example.test',name:'Screened lawyer',role:'lawyer'},h.owner);
  await h.json('/team/invite',{email:'screened@example.test'},h.owner);
  const screened=await h.login('screened@example.test');
  const newLead=(name,email)=>h.json('/leads',{name,email,summary:'Engagement inquiry',referralSource:'Website',assignedEmail:'assistant@example.test'},h.owner);
  const search=(lead,aliases)=>h.json('/conflicts',{client:lead.name,adverse:'Fresh Market LLC',aliases},h.owner);
  const disposition=(s,decision='no_conflict')=>h.json('/conflicts/'+s.id+'/disposition',{decision,note:'Counsel reviewed the parties.',
   ...(decision==='restrictions'?{restrictions:['No work outside the reviewed scope.'],excludedStaff:['assistant@example.test','screened@example.test']}: {})},h.owner);
  const open=(base,current,s,status,acknowledged=true)=>h.json(base+'/open',{agreementId:current.id,conflictId:s.id,title:'Home remodel dispute',
   reviewNote:'Counsel reviewed the current clearance.',confirmed:true,restrictionsAcknowledged:acknowledged},h.owner,status);
  const lead=await newLead('Avery Morgan','avery@example.test'),duplicate=await newLead('Avery R. Morgan','avery@example.test');
  const payer='Alex Morgan',additional='Remodel Cooperative',fullAliases=payer+'; '+additional,unreviewed=await search(lead,'');
  const base='/leads/'+lead.id+'/engagement';
  const input={title:'Home remodel dispute',clientEmail:lead.email,payerName:payer,payerEmail:'alex@example.test',
   attorneyRateCents:42500,paralegalRateCents:16500,scope:'Review the remodel contract and advise on the dispute.'};
  await h.json(base,undefined,'',401);
  await h.json(base,undefined,assistant,403);
  await disposition(unreviewed);
  await h.json(base,{...input,conflictId:unreviewed.id},h.owner,409);
  const reviewed=await search(lead,fullAliases);
  await h.json(base,{...input,conflictId:reviewed.id},h.owner,409);
  await disposition(reviewed,'restrictions');

  const context=await browser.newContext({viewport:{width:1440,height:900},ignoreHTTPSErrors:true});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(15_000);
  await page.goto(h.origin+'/signin');await page.getByLabel('Email',{exact:true}).fill('owner@example.test');
  await page.getByRole('button',{name:'Email a sign-in link'}).click();
  await page.getByText('a sign-in link is on its way').waitFor();
  const mail=h.mails.at(-1),link=(mail.text??mail.html).match(/https:\/\/[^\s"<]+\/auth\/confirm\?token=[^\s"&<]+/)[0];
  await page.goto(link);await page.getByRole('button',{name:'Confirm'}).click();
  await page.waitForURL(/\/setup|\/app/);
  if(page.url().includes('/setup')){
   await page.getByLabel('Your name').fill('Jordan Barton');await page.getByRole('checkbox').check();
   await page.getByRole('button',{name:'Finish setup'}).click();await page.waitForURL(/\/app/);
  }
  await page.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name:'Matters',exact:true}).click();
  const panel=page.getByRole('article',{name:'Lead Avery Morgan',exact:true});
  await panel.getByText('Engagement letter',{exact:true}).click();
  await panel.getByLabel('Recorded conflict search').selectOption(reviewed.id);
  await panel.getByLabel('Agreement title').fill(input.title);
  await panel.getByLabel('Payer name').fill(input.payerName);
  await panel.getByLabel('Payer email').fill(input.payerEmail);
  await panel.getByLabel('Attorney hourly rate (USD cents)').fill(String(input.attorneyRateCents));
  await panel.getByLabel('Paralegal hourly rate (USD cents)').fill(String(input.paralegalRateCents));
  await panel.getByLabel('Scope and additional terms').fill(input.scope);
  await panel.getByRole('button',{name:'Prepare letter for review'}).click();
  await panel.getByText('Draft for approval · Signed 0 of 2').waitFor();
  await panel.getByText('Hourly form v1 · $425.00 attorney · $165.00 paralegal').waitFor();
  const draft=(await h.json(base,undefined,h.owner)).agreements[0];
  const preview=await h.request('/api/satchel'+base+'/'+draft.id+'/preview',undefined,h.owner);
  assert.equal(preview.status,200);
  const approved=Buffer.from(await preview.arrayBuffer());
  assert.equal(preview.headers.get('cache-control'),'no-store');
  assert.equal(preview.headers.get('x-satchel-original-sha256'),sha(approved));
  assert.deepEqual((await h.json(base,undefined,screened)).agreements,[]);
  await h.json(base+'/'+draft.id+'/preview',undefined,screened,404);
  const approve={revision:draft.revision,confirmed:true,restrictionsAcknowledged:true};
  await h.json(base+'/send',{...approve,restrictionsAcknowledged:false},h.owner,409);
  await h.json(base+'/send',approve,h.owner,409);
  assert.equal(attempts.length,0,'no send without current clearance, restrictions and provider review');
  await h.json('/providers/inkwell/review',{termsUrl:origin+'/terms',confirmed:true},h.owner);
  await panel.getByLabel('I approve this exact letter, hourly rates, client and payer.').check();
  await panel.getByLabel('I will comply with any recorded engagement restrictions.').check();
  const sendReceipt=page.waitForResponse(r=>r.url().endsWith(base+'/send'));
  await panel.getByRole('button',{name:'Send for two signatures'}).click();
  const sent=await (await sendReceipt).json();
  assert.equal(attempts.length,1,'Provider requests '+providerRequests+': '+(sent.providerReply??sent.error??''));
  assert.equal(sent.status,'pending',sent.error??sent.providerReply);
  await panel.getByText('Pending signatures · Signed 0 of 2').waitFor();
  await h.json(base+'/check',{agreementId:draft.id},screened,404);
  await h.json(base+'/send',approve,h.owner,409);
  assert.equal(attempts.length,1);
  const first=attempts[0];
  assert.deepEqual(first.original,approved);
  const unsigned=await pdfText(first.original);
  assert.match(unsigned,/Attorney hourly rate · USD 425\.00/);
  assert.match(unsigned,/Paralegal hourly rate · USD 165\.00/);
  assert.match(unsigned,/Avery Morgan.*Alex Morgan/);

  await h.json('/leads/'+lead.id+'/merge',{revision:lead.revision,intoId:duplicate.id,intoRevision:duplicate.revision,
   reason:'Keep the other lead'},h.owner,409);
  first.record.signers[1].signedAt='2026-11-30T12:04:00.000Z';
  await h.json(base+'/check',{agreementId:draft.id},h.owner,502);
  first.record.signers[1].signedAt=null;
  first.record.signers[0].signedAt='2026-11-30T12:05:00.000Z';
  await panel.getByRole('button',{name:'Check Inkwell signatures'}).click();
  await panel.getByText('Pending signatures · Signed 1 of 2').waitFor();
  assert.equal(await panel.getByRole('button',{name:'Open engaged matter'}).count(),0);
  await open(base,draft,reviewed,409);
  await h.json('/matters',{title:'Bypass',conflictId:reviewed.id,confirmed:true,reviewNote:'Review recorded',restrictionsAcknowledged:true},h.owner,409);

  first.record.status='completed';
  await h.json(base+'/check',{agreementId:draft.id},h.owner,409);
  first.record.signers[1].signedAt='2026-11-30T12:10:00.000Z';
  tamper=true;
  await h.json(base+'/check',{agreementId:draft.id},h.owner,502);
  assert.equal((await h.json(base,undefined,h.owner)).agreements[0].status,'pending');
  tamper=false;
  const completion=await Promise.all(Array.from({length:2},()=>h.json(base+'/check',{agreementId:draft.id},h.owner)));
  assert.ok(completion.every(c=>c.status==='complete'&&c.signers.every(s=>s.signedAt)));

  const archive=await(await h.request('/api/satchel/backup',undefined,h.owner)).text();
  const archived=engagementRows(archive);
  assert.equal(archived.filter(item=>item.table==='s_engagements').length,1);
  assert.deepEqual(archived.filter(item=>item.table==='s_engagement_artifacts').map(item=>item.row.sha256).sort(),
   Object.values(first.files).map(sha).sort());
  assert.ok(!archive.includes(credential));
  const otherFirm=await harness();
  try {
   await otherFirm.json(base,undefined,otherFirm.owner,404);
   await otherFirm.json(base+'/check',{agreementId:draft.id},otherFirm.owner,404);
   assert.equal((await otherFirm.json('/restore',{archive,confirm:'RESTORE'},otherFirm.owner)).phase,'complete');
   assert.deepEqual((await otherFirm.json(base,undefined,otherFirm.owner)).agreements[0],completion[0]);
   const restored=await(await otherFirm.request('/api/satchel/backup',undefined,otherFirm.owner)).text();
   assert.deepEqual(engagementRows(restored),archived);
  } finally {await otherFirm.close();}

  await h.json('/leads/'+duplicate.id,{revision:duplicate.revision,nextAction:'Follow up'},h.owner);
  await open(base,draft,reviewed,409);
  const missingAlias=await search(lead,payer);
  await disposition(missingAlias,'restrictions');
  await open(base,draft,missingAlias,409);
  const missingRestrictions=await search(lead,fullAliases);
  await disposition(missingRestrictions);
  await open(base,draft,missingRestrictions,409);
  const refreshed=await search(lead,fullAliases);
  await disposition(refreshed,'restrictions');
  await panel.getByRole('button',{name:'Check Inkwell signatures'}).click();
  await panel.getByText('Ready to open · Signed 2 of 2').waitFor();
  await open(base,draft,refreshed,409,false);
  await panel.getByLabel('Recorded conflict search').selectOption(refreshed.id);
  await panel.getByLabel('Conflict review conclusion').fill('Reviewed all parties and the recorded restriction.');
  await panel.getByLabel('I reviewed the current clearance and authorize opening this matter.').check();
  await panel.getByLabel('I will comply with any recorded engagement restrictions.').check();
  await panel.getByRole('button',{name:'Open engaged matter'}).click();
  await page.getByRole('status').getByText('Matter opened and signed packet filed').waitFor();
  const filed=await h.json(base+'/check',{agreementId:draft.id},h.owner);
  assert.equal(filed.status,'filed');
  assert.deepEqual(await h.json(base+'/check',{agreementId:draft.id},h.owner),filed);
  await open(base,draft,reviewed,409);
  const converted=await h.json('/leads/'+lead.id,undefined,h.owner);
  assert.equal(converted.matterId,filed.matterId);
  const m='/matters/'+filed.matterId,files=await h.json(m+'/documents',undefined,h.owner);
  assert.equal(files.length,2);
  for(const [kind,fileId] of [['signed',filed.signedDocumentId],['certificate',filed.certificateDocumentId]]){
   const doc=files.find(d=>d.id===fileId);
   assert.equal(doc.versions.length,1);
   assert.equal(doc.versions[0].sha256,sha(first.files[kind]));
   const downloaded=await h.request('/api/satchel/documents/'+fileId+'/file?version=1',undefined,h.owner);
   assert.equal(downloaded.status,200);
   assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()),first.files[kind]);
  }
  assert.match(await pdfText(first.files.signed),/Attorney hourly rate · USD 425\.00/);
  await h.json(m+'/access',{email:'assistant@example.test'},h.owner,409);
  await h.json(m+'/documents',undefined,assistant,404);

  const declined=await newLead('Morgan Reed','morgan@example.test'),declinedSearch=await search(declined,payer);
  await disposition(declinedSearch);
  const declinedBase='/leads/'+declined.id+'/engagement',second=await h.json(declinedBase,{...input,clientEmail:declined.email,conflictId:declinedSearch.id},h.owner);
  interrupted=true;
  onSend=()=>h.json('/leads/'+declined.id,{revision:declined.revision,nextAction:'Check the provider receipt'},h.owner);
  const uncertain=await h.json(declinedBase+'/send',{...approve,revision:second.revision},h.owner);
  onSend=undefined;
  assert.equal(uncertain.status,'uncertain');
  await h.restart();
  await h.json(declinedBase+'/send',{...approve,revision:uncertain.revision},h.owner,409);
  await h.json(declinedBase+'/check',{agreementId:second.id,providerId:first.record.id},h.owner,409);
  assert.equal(attempts.length,2,'an uncertain send is never submitted again');
  const last=attempts.at(-1);
  last.record.status='expired';last.record.signers[0].signedAt='2026-11-30T12:05:00.000Z';
  assert.equal((await h.json(declinedBase+'/check',{agreementId:second.id,providerId:last.record.id},h.owner)).status,'expired');
  await open(declinedBase,second,declinedSearch,409);
  last.record.status='declined';
  const updatedLead=await h.json('/leads/'+declined.id,undefined,h.owner);
  await h.json('/leads/'+declined.id,{revision:updatedLead.revision,matterId:filed.matterId},h.owner,409);
  await h.json('/leads/'+declined.id,{revision:updatedLead.revision,lostReason:'Prospect declined the agreement'},h.owner);
  assert.equal((await h.json(declinedBase+'/check',{agreementId:second.id},h.owner)).status,'declined');
  await open(declinedBase,second,declinedSearch,409);
  assert.equal((await h.json('/state',undefined,h.owner)).matters.length,1);
  assert.deepEqual(errors,[]);
 } finally {await browser.close();await h.close();}
});
