import test from 'node:test';
import assert from 'node:assert/strict';
import {harness,open} from './harness.mjs';
import {scheme,draft,reviewed} from './invoice-numbering-fixture.mjs';
test('CLIENT-001 two co-clients, a payer and a delegate each reach only their own portal doors, direct file URLs obey every identity, and staff preview what each sees',async()=>{
 const h=await harness();
 try{
  const m=await open(h),base='/matters/'+m.id,people={};
  const roster=[['lawyer@example.test','lawyer'],['assistant@example.test','assistant'],['client@example.test','client'],['cocl@example.test','client'],['payer@example.test','client'],['deleg@example.test','client'],['stranger@example.test','client'],['second@example.test','client']];
  for(const [email,role] of roster){await h.json('/team',{email,name:email.split('@')[0],role},h.owner);await h.json('/team/invite',{email},h.owner);people[email]=await h.login(email);}
  const [lawyer,assistant,client,coclient,payer,delegate,stranger,second]=roster.map(([e])=>people[e]);
  await h.json(base+'/access',{email:'lawyer@example.test'},h.owner);
  // Identities: only the principal grants; a delegate needs a client to act for; kinds are checked.
  const grant=(body,cookie=h.owner,expected=200)=>h.json(base+'/portal',{reason:'Follows the lease review',...body},cookie,expected);
  await grant({email:'client@example.test'},lawyer,403);await grant({email:'payer@example.test',kind:'owner'},h.owner,400);await grant({email:'deleg@example.test',kind:'delegate',delegateOf:'client@example.test'},h.owner,404);
  await grant({email:'client@example.test'});await grant({email:'cocl@example.test',kind:'co_client'});await grant({email:'second@example.test',kind:'co_client'});await grant({email:'payer@example.test',kind:'payer'});
  await grant({email:'deleg@example.test',kind:'delegate',delegateOf:'deleg@example.test'},h.owner,400);await grant({email:'deleg@example.test',kind:'delegate',delegateOf:'payer@example.test'},h.owner,404);await grant({email:'stranger@example.test',kind:'client',delegateOf:'client@example.test'},h.owner,400);
  const delegated=await grant({email:'deleg@example.test',kind:'delegate',delegateOf:'client@example.test'});assert.deepEqual(delegated.grants.map(g=>g.kind).sort(),['client','co_client','co_client','delegate','payer']);
  for(const [cookie,kind] of [[client,'client'],[coclient,'co_client'],[second,'co_client'],[payer,'payer'],[delegate,'delegate']])assert.deepEqual((await h.json('/portal',undefined,cookie)).grants.map(g=>g.kind),[kind]);
  assert.deepEqual((await h.json('/portal',undefined,stranger)).grants,[]);
  const payerIndex=(await h.json('/portal',undefined,payer)).grants[0];
  for(const field of ['title','status','matterNumber'])assert.equal(payerIndex[field],null,'Payer bootstrap reveals no matter metadata');
  assert.ok(!JSON.stringify(payerIndex).includes(m.title),'Payer reads issued invoices without a matter title');

  // One release is shared; an internal document and a private one are not.
  const release=await h.json(base+'/documents',{name:'Settlement release.txt',mime:'text/plain',visibility:'matter',contentBase64:Buffer.from('Release of all claims, v1.').toString('base64')},h.owner);
  const privateDoc=await h.json(base+'/documents',{name:'Privileged draft.txt',mime:'text/plain',visibility:'private',contentBase64:Buffer.from('Privileged').toString('base64')},h.owner);
  await h.json(base+'/client-shares',{kind:'document',recordId:privateDoc.id,instructions:'x'},lawyer,404);await h.json(base+'/client-shares',{kind:'document',recordId:release.id,instructions:'Review and tell us if you agree.'},assistant,403);
  await h.json(base+'/client-shares',{kind:'document',recordId:release.id,instructions:'Review and tell us if you agree.'},lawyer);
  const links=new Map();
  const getLink=async cookie=>(await h.json('/portal/matters/'+m.id+'/shares',undefined,cookie)).items.find(i=>i.kind==='document').fileUrl;
  for(const reader of [client,coclient,second,delegate])links.set(reader,await getLink(reader));
  const file=(cookie)=>h.request(links.get(cookie)??links.get(client),undefined,cookie);
  // Direct file URLs: clients and a live delegate read the exact original; the payer, a stranger and staff are refused.
  for(const cookie of [client,coclient,second,delegate]){const r=await file(cookie);assert.equal(r.status,200);assert.equal(await r.text(),'Release of all claims, v1.');assert.equal(r.headers.get('cache-control'),'no-store');}
  assert.equal((await h.request(links.get(client),undefined,coclient)).status,404,'A link belongs to the grant that issued it');
  for(const cookie of [payer,stranger,lawyer,'']){assert.ok([401,403,404].includes((await file(cookie)).status),'refused');}
  assert.equal((await file(payer)).status,404);assert.equal((await file(stranger)).status,404);
  await h.json('/portal/matters/'+m.id+'/shares',undefined,payer,404);await h.json('/portal/matters/'+m.id+'/timeline',undefined,payer,404);await h.json('/portal/matters/'+m.id+'/shares',undefined,stranger,404);
  // The payer reads issued invoices and their PDFs, and nothing else; co-clients see the same issued invoices as clients; delegates do not.
  await h.json('/invoice-numbering',scheme(),h.owner);const bill=await draft(h,m);
  assert.deepEqual((await h.json('/portal/matters/'+m.id+'/invoices',undefined,payer)).invoices,[],'A payer cannot see an unissued draft invoice');
  assert.equal((await h.request('/api/satchel/portal/invoices/'+bill.id+'/pdf',undefined,payer)).status,404,'A draft PDF is refused by direct URL');
  const approved=await reviewed(h,m,bill);
  assert.deepEqual((await h.json('/portal/matters/'+m.id+'/invoices',undefined,payer)).invoices,[],'Approval alone does not expose an unissued invoice to the payer');
  assert.equal((await h.request('/api/satchel/portal/invoices/'+approved.id+'/pdf',undefined,payer)).status,404,'An approved but unissued PDF is refused by direct URL');
  const issued=await h.json('/invoices/issue',{bills:[{id:approved.id,revision:approved.revision}]},h.owner);
  const invoices=await h.json('/portal/matters/'+m.id+'/invoices',undefined,payer);assert.equal(invoices.invoices.length,1);assert.equal(invoices.invoices[0].number,issued.issues[0].number);assert.equal(invoices.invoices[0].totalCents,37500);
  const pdf=await h.request('/api/satchel'+invoices.invoices[0].pdfUrl.replace('/api/satchel',''),undefined,payer);assert.equal(pdf.status,200);assert.equal(pdf.headers.get('content-type'),'application/pdf');assert.match(Buffer.from(await pdf.arrayBuffer()).subarray(0,5).toString(),/%PDF-/);
  assert.equal((await h.json('/portal/matters/'+m.id+'/invoices',undefined,client)).invoices.length,1);for(const reader of [coclient,second])assert.deepEqual(await h.json('/portal/matters/'+m.id+'/invoices',undefined,reader),await h.json('/portal/matters/'+m.id+'/invoices',undefined,client),'A co-client sees the same issued invoices as the client');await h.json('/portal/matters/'+m.id+'/invoices',undefined,delegate,404);await h.json('/portal/matters/'+m.id+'/invoices',undefined,stranger,404);
  assert.equal((await h.request('/api/satchel/portal/invoices/'+approved.id+'/pdf',undefined,stranger)).status,404);for(const reader of [client,coclient,second]){const original=await h.request('/api/satchel/portal/invoices/'+approved.id+'/pdf',undefined,reader);assert.equal(original.status,200);assert.match(Buffer.from(await original.arrayBuffer()).subarray(0,5).toString(),/%PDF-/,'Client and co-client open the exact issued PDF');}
  const thread=(await h.json(base+'/threads',{subject:'Release discussion',body:'Please review the shared release.',assignedTo:'lawyer@example.test'},lawyer)).threads[0];
  // Staff preview each identity through that identity's own doors; the preview is audited and staff-only.
  const seen=async email=>h.json(base+'/portal-preview?email='+email,undefined,lawyer);
  const pClient=await seen('client@example.test'),pPayer=await seen('payer@example.test'),pDelegate=await seen('deleg@example.test');
  assert.equal(pClient.shares.items.some(i=>i.title==='Settlement release.txt'),true);assert.equal(pClient.invoices.invoices.length,1);assert.equal(pPayer.shares,null);assert.equal(pPayer.timeline,null);assert.equal(pPayer.invoices.invoices.length,1);assert.equal(pDelegate.invoices,null);assert.equal(pDelegate.identity.delegateOf,'client@example.test');
  for(const [email,cookie] of [['client@example.test',client],['cocl@example.test',coclient],['second@example.test',second],['deleg@example.test',delegate]]){const preview=await seen(email);assert.deepEqual(preview.threads,await h.json('/portal/matters/'+m.id+'/threads',undefined,cookie));assert.deepEqual(preview.requests,await h.json('/portal/matters/'+m.id+'/requests',undefined,cookie));assert.equal(preview.threads.threads.find(t=>t.id===thread.id).unread,1,'Preview does not mark client messages read');}
  assert.equal(pPayer.threads,null);assert.equal(pPayer.requests,null);
  // Exercise the direct thread door in each identity's own session, beyond list and preview checks.
  const openThread=(cookie,expected=200)=>h.json('/portal/threads/'+thread.id+'/open',{},cookie,expected);
  for(const reader of [client,coclient,second,delegate])assert.equal((await openThread(reader)).threads[0].messages[0].body,'Please review the shared release.');
  for(const [cookie,status] of [[payer,404],[stranger,404],[lawyer,403],[assistant,403],[h.owner,403],['',401]])await openThread(cookie,status);

  assert.ok(!JSON.stringify([pClient,pPayer,pDelegate]).includes('Privileged'));await h.json(base+'/portal-preview?email=stranger@example.test',undefined,lawyer,404);await h.json(base+'/portal-preview?email=client@example.test',undefined,assistant,403);await h.json(base+'/portal-preview?email=client@example.test',undefined,client,403);
  const previews=(await h.json('/audit?action=portal.previewed',undefined,h.owner)).records;assert.ok(previews.length>=3);assert.ok(previews.every(r=>r.actor.email==='lawyer@example.test'&&Number.isFinite(Date.parse(r.at))),'The principal sees every staff preview with actor and time');
  for(const cookie of [client,coclient,second,payer,delegate])await h.json('/search?q=Privileged',undefined,cookie,403);
  // Deactivating the represented client closes the delegate too, including the audited preview.
  await h.json('/team',{email:'client@example.test',name:'client',role:'client',active:false},h.owner);
  await openThread(client,403);await openThread(delegate,404);
  assert.equal((await file(delegate)).status,404);assert.deepEqual((await h.json('/portal',undefined,delegate)).grants,[]);assert.equal((await seen('deleg@example.test')).shares,null);
  await h.json('/team',{email:'client@example.test',name:'client',role:'client',active:true},h.owner);
  assert.equal((await file(delegate)).status,200);
  // Revoking the delegate closes their URLs at once and leaves the client; revoking the client also closes any delegate.
  const grants=(await h.json(base+'/portal',undefined,h.owner)).grants,byEmail=e=>grants.find(g=>g.email===e&&!g.revokedAt);
  await h.json('/portal-grants/'+byEmail('deleg@example.test').id+'/revoke',{reason:'Delegate no longer acts for the client'},h.owner);
  await openThread(delegate,404);
  assert.equal((await file(delegate)).status,404);assert.equal((await file(client)).status,200);assert.deepEqual((await h.json('/portal',undefined,delegate)).grants,[]);
  await grant({email:'deleg@example.test',kind:'delegate',delegateOf:'client@example.test'});
  assert.equal((await file(delegate)).status,404,'A new grant does not revive the original URL');
  links.set(delegate,await getLink(delegate));assert.equal((await file(delegate)).status,200);
  await h.json('/portal-grants/'+byEmail('client@example.test').id+'/revoke',{reason:'Engagement ended'},h.owner);
  await openThread(client,404);await openThread(delegate,404);
  assert.equal((await file(client)).status,404);assert.equal((await file(delegate)).status,404,'A delegate has no access once the client’s grant is withdrawn');assert.equal((await file(coclient)).status,200,'A co-client keeps their own grant');
  for(const action of ['portal.granted','portal.revoked']){
   const records=(await h.json('/audit?action='+action,undefined,h.owner)).records;
   assert.ok(records.length>0,'Grant and revocation audit rows exist');
   assert.ok(records.every(r=>r.actor.email==='owner@example.test'&&Number.isFinite(Date.parse(r.at))),'Grant and revocation audit rows name the actor and time');
   assert.ok(records.some(r=>r.objectId===byEmail('client@example.test').id),'The original client grant is retained in the audit');
  }
  await h.json('/portal/matters/'+m.id+'/requests',undefined,payer,404);
  for(const path of [base+'/timeline',base+'/documents',base+'/threads','/state','/search?q=release'])await h.json(path,undefined,payer,403);
  const archive=await(await h.request('/api/satchel/backup',undefined,h.owner)).text();assert.ok(archive.includes('co_client'));
  // An ethical wall closes every portal read door even when the person retains a grant.
  await h.json(base+'/wall',{custodianEmail:'lawyer@example.test',members:[],reason:'Separate conflicting representation',revision:null},h.owner);
  for(const cookie of [client,coclient,second,payer,delegate]){
   await openThread(cookie,404);
   assert.deepEqual((await h.json('/portal',undefined,cookie)).grants,[],'A wall hides the matter itself from every portal identity');
   for(const door of ['shares','timeline','threads','requests','invoices'])await h.json('/portal/matters/'+m.id+'/'+door,undefined,cookie,404);
  }
  assert.equal((await file(coclient)).status,404,'A wall closes a previously authorized shared-file URL');
  assert.equal((await h.request('/api/satchel/portal/invoices/'+approved.id+'/pdf',undefined,payer)).status,404,'A wall closes an issued-invoice PDF URL');
  for(const email of ['cocl@example.test','second@example.test','payer@example.test']){
   const preview=await seen(email);
   for(const door of ['shares','timeline','threads','requests','invoices'])assert.equal(preview[door],null,'The custodian preview obeys the same wall as the portal identity');
  }
  await h.json(base+'/portal-preview?email=cocl@example.test',undefined,h.owner,404);
 }finally{await h.close();}
});

test('CLIENT-011 a reviewed delegate replacement revokes its old download links without side effects and grants new links',async()=>{
 const h=await harness();
 try{
  const m=await open(h),base='/matters/'+m.id;
  const original='original-client@example.test',represented='successor-client@example.test',email='delegate@example.test';
  for(const [member,role] of [[original,'client'],[represented,'client'],[email,'client'],['lawyer@example.test','lawyer']]){
   await h.json('/team',{email:member,name:member.split('@')[0],role},h.owner);
   await h.json('/team/invite',{email:member},h.owner);
  }
  const delegate=await h.login(email),lawyer=await h.login('lawyer@example.test');
  await h.json(base+'/access',{email:'lawyer@example.test'},h.owner);
  for(const [clientEmail,kind] of [[original,'client'],[represented,'co_client']]){
   await h.json(base+'/portal',{email:clientEmail,kind,reason:'Current matter client'},h.owner);
  }
  const grants=async()=>(await h.json(base+'/portal',undefined,h.owner)).grants;
  await h.json(base+'/portal',{email,kind:'delegate',delegateOf:original,reason:'Original delegate authority'},h.owner);
  const former=(await grants()).find(g=>g.email===email);
  const files=[['Initial release.txt','Confidential initial release bytes.'],['Current release.txt','Confidential successor release bytes.']];
  for(const [name,content] of files){
   const doc=await h.json(base+'/documents',{name,mime:'text/plain',visibility:'matter',contentBase64:Buffer.from(content).toString('base64')},h.owner);
   await h.json(base+'/client-shares',{kind:'document',recordId:doc.id,instructions:'Review this release.'},h.owner);
  }
  const items=async()=>(await h.json('/portal'+base+'/shares',undefined,delegate)).items;
  const download=async name=>(await items()).find(i=>i.title===name).fileUrl;
  const oldUrl=await download(files[0][0]);
  const legacyUrl=oldUrl.split('?')[0];
  const shareId=(await items()).find(i=>i.title===files[0][0]).id;
  const checkBytes=async(url,content)=>{
   const response=await h.request(url,undefined,delegate);
   assert.equal(response.status,200);
   assert.deepEqual(Buffer.from(await response.arrayBuffer()),Buffer.from(content));
  };
  await checkBytes(oldUrl,files[0][1]);
  await checkBytes(legacyUrl,files[0][1]);
  const documents=()=>h.json(base+'/documents',undefined,h.owner);
  const beforeReplacement=await documents();

  const record='/portal-grants/'+former.id+'/replacements',proposal={delegateOf:represented,reason:'Updated authorisation for the same delegate'};
  await h.json(record,proposal,lawyer,403);
  await h.json(record,proposal,delegate,403);
  await h.json(record,{...proposal,delegateOf:email},h.owner,400);
  await h.json(record,{...proposal,delegateOf:'unrelated@example.test'},h.owner,404);
  const prior=(await h.json(record,{delegateOf:original,reason:'Earlier proposed terms'},h.owner)).grants.find(g=>g.id===former.id).replacement;
  await h.json(record,proposal,h.owner);
  const reviewed=(await grants()).find(g=>g.id===former.id).replacement;
  assert.deepEqual(reviewed,{id:reviewed.id,...proposal});
  const approve='/portal-replacements/'+reviewed.id+'/grant';
  await h.json('/portal-replacements/'+prior.id+'/grant',{confirmed:true},h.owner,409);
  await h.json(approve,{confirmed:true},lawyer,403);
  await h.json(approve,{confirmed:false},h.owner,400);
  await checkBytes(oldUrl,files[0][1]);

  const approveOnce=()=>h.request('/api/satchel'+approve,{confirmed:true},h.owner);
  const decisions=await Promise.all([approveOnce(),approveOnce()]);
  assert.deepEqual(decisions.map(r=>r.status).sort(),[200,409],'Concurrent approval produces one successor');
  const after=await grants(),withdrawn=after.find(g=>g.id===former.id),current=after.filter(g=>g.email===email&&!g.revokedAt);
  assert.equal(current.length,1);
  assert.notEqual(current[0].id,former.id);
  assert.equal(current[0].delegateOf,represented);
  assert.equal(current[0].reason,proposal.reason);
  assert.equal(withdrawn.revokedAt,current[0].grantedAt);
  assert.equal(withdrawn.delegateOf,original);
  const grantId=current[0].id;
  assert.deepEqual((await h.json('/portal',undefined,delegate)).grants.map(g=>g.id),[grantId]);
  const snapshot=async()=>({
   grants:await grants(),
   documents:await documents(),
   shares:await h.json(base+'/client-shares',undefined,h.owner),
   audit:await h.json('/audit?matterId='+m.id,undefined,h.owner),
  });
  const beforeRefusal=await snapshot();
  assert.deepEqual(beforeRefusal.documents,beforeReplacement);
  const refused=await h.request(oldUrl,undefined,delegate);
  assert.equal(refused.status,404);
  assert.equal(refused.headers.get('content-disposition'),null);
  assert.deepEqual(await refused.json(),{error:'Item not found'});
  assert.deepEqual(await snapshot(),beforeRefusal,'A refused former link changes no portal, document, share or audit state');
  await h.json('/portal'+base+'/shares?grant='+former.id,undefined,delegate,404);
  await h.json('/portal/shares/'+shareId+'/acknowledge?grant='+former.id,{},delegate,404);
  assert.deepEqual(await snapshot(),beforeRefusal,'A stale portal view cannot record an acknowledgment under the successor');
  assert.equal((await h.request(legacyUrl,undefined,delegate)).status,404,'A legacy link cannot use a successor grant');
  await h.json('/portal/shares/'+shareId+'/acknowledge',{},delegate,404);
  assert.deepEqual(await snapshot(),beforeRefusal);
  for(const action of ['portal.granted','portal.revoked']){
   const records=beforeRefusal.audit.records.filter(r=>r.action===action&&r.detail.replacementId===reviewed.id);
   assert.equal(records.length,1);
   assert.equal(records[0].detail.formerId,former.id);
   assert.equal(records[0].detail.successorId,grantId);
  }
  const newUrl=await download(files[1][0]);
  assert.equal(new URL(newUrl,h.origin).searchParams.get('grant'),grantId);
  await checkBytes(newUrl,files[1][1]);
  await checkBytes(await download(files[0][0]),files[0][1]);
  const acknowledged=await h.json('/portal/shares/'+shareId+'/acknowledge?grant='+grantId,{},delegate);
  assert.ok(acknowledged.items.find(i=>i.id===shareId).acknowledgedAt);
  assert.ok(acknowledged.items.every(i=>new URL(i.fileUrl,h.origin).searchParams.get('grant')===grantId));

  const recordNext=async reason=>(await h.json('/portal-grants/'+grantId+'/replacements',{delegateOf:original,reason},h.owner))
   .grants.find(g=>g.id===grantId).replacement;
  const superseded=await recordNext('Superseded change');
  const next=await recordNext('Another reviewed change');
  const backup=async firm=>{
   const response=await firm.request('/api/satchel/backup',undefined,firm.owner);
   assert.equal(response.status,200);
   return response.text();
  };
  const portalRows=archive=>archive.trim().split('\n').map(JSON.parse).filter(r=>r.kind==='part')
   .flatMap(p=>p.items).filter(i=>i.kind==='row'&&['s_portal_grants','s_portal_replacements'].includes(i.table));
  const archive=await backup(h),archived=portalRows(archive);
  const revisions=archived.filter(i=>i.table==='s_portal_replacements'&&i.row.former_grant_id===grantId).map(i=>i.row);
  assert.equal(revisions.find(r=>r.id===superseded.id).revision,1);
  assert.equal(revisions.find(r=>r.id===next.id).revision,2);
  const target=await harness();
  try{
   const grantNext='/portal-replacements/'+next.id+'/grant';
   await target.json(grantNext,{confirmed:true},target.owner,404);
   assert.equal((await target.request(newUrl,undefined,delegate)).status,401,'A session from another firm is refused');
   assert.equal((await target.json('/restore',{archive,confirm:'RESTORE'},target.owner)).phase,'complete');
   assert.deepEqual(portalRows(await backup(target)),archived,'Every field of the grants and replacement history survives restore');
   assert.deepEqual((await target.json(base+'/portal',undefined,target.owner)).grants.find(g=>g.id===grantId).replacement,next);
   assert.equal((await target.request(newUrl,undefined,delegate)).status,401,'Restore never copies native sessions');
   await target.json('/team/invite',{email},target.owner);
   const restoredDelegate=await target.login(email);
   assert.equal((await target.request(oldUrl,undefined,restoredDelegate)).status,404);
   assert.equal(await (await target.request(newUrl,undefined,restoredDelegate)).text(),files[1][1]);
   const other=await open(target,'Separate matter','Other firm client','Other adverse party');
   const otherGrant=(await target.json('/matters/'+other.id+'/portal',{email,kind:'client',reason:'Separate matter access'},target.owner)).grants[0];
   const wrongMatter=new URL(newUrl,target.origin);wrongMatter.searchParams.set('grant',otherGrant.id);
   assert.equal((await target.request(wrongMatter.pathname+wrongMatter.search,undefined,restoredDelegate)).status,404);
   await target.json('/portal-replacements/'+superseded.id+'/grant',{confirmed:true},target.owner,409);
   await target.json(grantNext,{confirmed:true},target.owner);
   assert.equal((await target.request(newUrl,undefined,restoredDelegate)).status,404);
   await checkBytes(newUrl,files[1][1]);
  }finally{await target.close();}
  const [grantDecision,withdrawal]=await Promise.all([
   h.request('/api/satchel/portal-replacements/'+next.id+'/grant',{confirmed:true},h.owner),
   h.request('/api/satchel/portal-grants/'+grantId+'/revoke',{reason:'Withdraw current authority'},h.owner),
  ]);
  assert.equal([grantDecision,withdrawal].filter(r=>r.status===200).length,1,'Only one decision can retire the current grant');
  const revoked=(await h.json('/audit?matterId='+m.id+'&action=portal.revoked',undefined,h.owner)).records;
  assert.equal(revoked.filter(r=>r.objectId===grantId).length,1);
  assert.equal((await h.request(newUrl,undefined,delegate)).status,404);
 }finally{await h.close();}
});
