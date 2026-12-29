import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {request as httpsRequest} from 'node:https';
import {createInterface} from 'node:readline';
import {chromium} from '@playwright/test';
import {harness,open} from './harness.mjs';
import {authorizeAgent} from './agent-fixture.mjs';
import {autonomousPolicy,heldPolicy} from '../../src/modules/agent-door/conformance/crypto.mjs';
import {view} from './workspace-nav.mjs';

const uri=id=>'satchel://matters/'+id;
const rpc=(method,params)=>({jsonrpc:'2.0',id:1,method,params});
async function tool(h,key,name,args){
 const response=await h.request('/mcp',rpc('tools/call',{name,arguments:args}),'',{authorization:'Bearer '+key.key});
 assert.equal(response.status,200);
 const {result,error}=await response.json();
 assert.equal(error,undefined);
 assert.equal(result.isError,false);
 return result;
}
async function policy(h,document){
 const response=await h.raw('/agents/api/policy',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({document})},h.owner);
 assert.equal(response.status,200,await response.text());
}
async function listen(h,key,uris){
 const response=await new Promise((resolve,reject)=>{
  const request=httpsRequest(h.origin+'/mcp',{method:'POST',rejectUnauthorized:false,
   headers:{origin:h.origin,authorization:'Bearer '+key.key,'content-type':'application/json'}},resolve);
  request.on('error',reject);
  request.end(JSON.stringify(rpc('subscriptions/listen',{notifications:{resourceSubscriptions:uris}})));
 });
 assert.match(response.headers['content-type'],/text\/event-stream/);
 const lines=createInterface({input:response})[Symbol.asyncIterator]();
 async function next(timeout=10000){
  const deadline=setTimeout(()=>response.destroy(new Error('Timed out waiting for the live notification')),timeout);
  try{
   for(;;){
    const {value,done}=await lines.next();
    assert.equal(done,false,'Subscription ended unexpectedly');
    if(value.startsWith('data: '))return JSON.parse(value.slice(6));
   }
  }finally{clearTimeout(deadline);}
 }
 const ack=await next();
 assert.equal(ack.method,'notifications/subscriptions/acknowledged');
 return {uris:ack.params.notifications.resourceSubscriptions,next:async()=>{
  const {method,params}=await next();assert.equal(method,'notifications/resources/updated');
  return {uri:params.uri,id:params._meta['com.runeditrun/eventId']};
 },close:()=>response.destroy()};
}
async function editMilestone(page,h,matterId){
 await page.context().addCookies(h.owner.split('; ').map(cookie=>{
  const at=cookie.indexOf('=');return {url:h.origin,name:cookie.slice(0,at),value:cookie.slice(at+1)};
 }));
 page.setDefaultTimeout(12000);
 await page.goto(h.origin+'/app');
 if(new URL(page.url()).pathname==='/setup'){
  await page.getByRole('checkbox').check();
  await page.getByRole('button',{name:'Finish setup'}).click();
  await page.waitForURL('**/app');
 }
 const nav=page.getByRole('navigation',{name:'Workspace'});
 await nav.getByRole('button',{name:'Matters',exact:true}).click();
 await page.getByLabel('Current matter',{exact:true}).selectOption(matterId);await view(page,'Stages');
 const form=page.locator('form',{has:page.getByRole('button',{name:'Save matter milestones'})});
 await form.getByLabel('Next milestone',{exact:true}).fill('Counsel-only evidence review');
 return form.getByRole('button',{name:'Save matter milestones'});
}
export async function followMatterEvents(){
 const received=[];let httpStatus=422;
 const h=await harness({webhookResponse:async request=>{
  received.push({body:await request.text(),headers:request.headers});return new Response(null,{status:httpStatus});
 }});
 let stream,browser;
 try{
  const first=await open(h),second=await open(h,'Pine lease','Pine Works','West Holdings');
  const hidden=await open(h,'Unassigned matter','Elm Studio','Oak Estate');
  const key=await h.json('/keys',{label:'Docket assistant'},h.owner);
  const {delegation}=await authorizeAgent(h,key,first.id);
  await authorizeAgent(h,key,second.id);
  await h.json('/team',{email:'custodian@example.test',name:'Wall custodian',role:'lawyer'},h.owner);
  await h.json('/team/invite',{email:'custodian@example.test'},h.owner);
  const custodian=await h.login('custodian@example.test');
  await h.json('/matters/'+first.id+'/access',{email:'custodian@example.test'},h.owner);
  await policy(h,{...autonomousPolicy(),rules:[{id:'review',class:'*',do:'review'}],reviewers:['sponsor']});
  const integration=await h.json('/integrations',{label:'Docket receiver',matterIds:[first.id,second.id],
   scopes:['matters:read','proposals:prepare'],endpoint:'https://receiver.example.com/events',
   eventTypes:['matter.updated','proposal.decided','review.flagged']},h.owner);
  const list=async(after,limit=100)=>(await tool(h,key,'satchel.events.list',{after,limit})).structuredContent;
  const baseline=await list();assert.ok(baseline.cursor);
  assert.ok(!baseline.events.some(e=>e.uri===uri(hidden.id)));
  browser=await chromium.launch();const page=await browser.newPage({ignoreHTTPSErrors:true});
  const save=await editMilestone(page,h,first.id);
  stream=await listen(h,key,[uri(first.id),uri(second.id),uri(hidden.id)]);
  assert.deepEqual(stream.uris,[uri(first.id),uri(second.id)]);
  const started=performance.now();await save.click();
  const changed=await stream.next();
  assert.ok(performance.now()-started<10000,'UI edit must reach the open stream within ten seconds');
  assert.equal(changed.uri,uri(first.id));
  const firstPage=await list(baseline.cursor,1);
  assert.equal(firstPage.cursor,changed.id);
  assert.deepEqual(firstPage.events.map(e=>[e.type,e.id,e.actor.kind]),[['matter.updated',changed.id,'person']]);
  assert.ok(!JSON.stringify(firstPage.events).includes('Counsel-only evidence review'));

  const dispatch=()=>h.json('/integrations/'+integration.id+'/dispatch',{},h.owner);
  await dispatch();
  const journal=await h.json('/integrations/'+integration.id+'/journal',undefined,h.owner);
  assert.ok(journal.attempts.some(a=>a.event_id===changed.id && a.outcome==='failed'));
  httpStatus=204;await dispatch();
  const result=await tool(h,key,'satchel.proposal.prepare_matter',{delegationId:delegation.id,
   payload:{title:'Counsel-only proposed case',client:'Pine workshop',adverse:'East holdings'},idempotency_key:'docket-proposal'});
  const review=result._meta['com.runeditrun/review'];
  assert.equal((await h.request('/agents/api/reviews/'+review.id+'/flag',{},h.owner)).status,200);
  const flagged=await stream.next();assert.equal(flagged.uri,uri(first.id));
  await h.json('/proposals/'+result.structuredContent.id+'/decide',{decision:'decline',reason:'Private review instructions'},h.owner);
  const declined=await stream.next();assert.equal(declined.uri,uri(first.id));
  const decisions=await list(firstPage.cursor);
  assert.deepEqual((await list(firstPage.cursor)).events,decisions.events);
  assert.deepEqual(decisions.events.filter(e=>e.matterUri===uri(first.id)).map(e=>[e.type,e.id,e.decision]),
   [['review.flagged',flagged.id,'review'],['proposal.decided',declined.id,'declined']]);
  assert.ok(!JSON.stringify(decisions).includes('Private review instructions'));
  await dispatch();
  const delivered=received.map(({body,headers})=>{
   const event=JSON.parse(body);
   assert.equal(headers.get('satchel-event-id'),event.id);
   const digest=createHmac('sha256',integration.signingSecret).update(headers.get('satchel-timestamp')+'.'+event.id+'.'+body).digest('hex');
   assert.ok(headers.get('satchel-signature')==='sha256='+digest,'The receiver verifies the exact bytes and event ID');
   return event.id;
  });
  assert.deepEqual(delivered,[changed.id,changed.id,flagged.id,declined.id]);

  // Keep the same stream and credentials. The visible second matter is the
  // positive control after a custodian removes the sponsor from the first.
  await h.json('/matters/'+first.id+'/wall',{custodianEmail:'custodian@example.test',members:[],reason:'Separate representation',revision:null},h.owner);
  const edit=async(id,cookie)=>{
   const stage=await h.json('/matters/'+id+'/stage',undefined,cookie);
   await h.json('/matters/'+id+'/stage-profile',{revision:stage.profile.revision,milestone:'Subsequent review'},cookie);
  };
  await edit(first.id,custodian);await edit(second.id,h.owner);
  const visible=await stream.next();assert.equal(visible.uri,uri(second.id));
  const replay=await list(baseline.cursor);
  assert.deepEqual(replay.events.map(e=>e.id),[visible.id]);
  const before=received.length;await h.scheduled(Date.now());
  assert.deepEqual(received.slice(before).map(r=>JSON.parse(r.body).id),[visible.id]);
 }finally{stream?.close();await browser?.close();await h.close();}
}

export async function followApprovalDecisions(){
 const delivered=[];
 const h=await harness({webhookResponse:async r=>{delivered.push(await r.json());return new Response(null,{status:204});}});
 try{
  const m=await open(h),key=await h.json('/keys',{label:'Delegated coordinator'},h.owner);
  const doc=await h.json('/matters/'+m.id+'/documents',{name:'Private-source.txt',mime:'text/plain',visibility:'matter',
   contentBase64:Buffer.from('Private source content').toString('base64')},h.owner);
  const {delegation}=await authorizeAgent(h,key,m.id,{healthReference:'Reviewed processing terms',
   delegation:{actions:['context','prepare-matter','prepare-bill','prepare-deadline','prepare-demand'],sources:[{documentId:doc.id,version:1,kind:'health'}]}});
  const other=await h.json('/keys',{label:'Other coordinator'},h.owner);
  await authorizeAgent(h,other,m.id);
  await policy(h,heldPolicy());
  const integration=await h.json('/integrations',{label:'Decision receiver',matterIds:[m.id],scopes:['proposals:prepare'],
   endpoint:'https://receiver.example.com/events',eventTypes:['approval.pending','approval.decided']},h.owner);
  const resp=await h.request('/mcp',rpc('tools/call',{name:'satchel.proposal.prepare_matter',arguments:{
   delegationId:delegation.id,payload:{title:'Private preparation',client:'Pine Studio',adverse:'Oak estate'},idempotency_key:'approval-follow'
  }}),'',{authorization:'Bearer '+key.key});
  const {result}=await resp.json(),pending=result._meta['com.runeditrun/error'].approval;
  const {approval}=await (await h.request('/agents/api/approvals/'+pending.id,undefined,h.owner)).json();
  const rejected=await h.request('/agents/api/approvals/'+pending.id+'/reject',{revision:approval.revision,summary_sha256:approval.summary_sha256},h.owner);
  assert.equal(rejected.status,200);
  const changes=async k=>(await tool(h,k,'satchel.events.list',{})).structuredContent.events.filter(e=>e.uri===pending.url);
  const events=await changes(key);
  assert.deepEqual(events.map(e=>[e.type,e.decision,e.state]),[['approval.pending','approval',undefined],['approval.decided','approval','rejected']]);
  assert.deepEqual(events[0].classes,[{class:'standard'},{class:'sensitive'}]);
  assert.ok(!JSON.stringify(events).includes('Private preparation'));
  assert.deepEqual(await changes(other),[]);
  await h.json('/integrations/'+integration.id+'/dispatch',{},h.owner);
  assert.deepEqual(delivered.map(e=>e.id),events.map(e=>e.id));
  // A held settlement demand on the same delegation follows the same delegation fence.
  const demandResp=await h.request('/mcp',rpc('tools/call',{name:'satchel.demand.prepare',arguments:{
   delegationId:delegation.id,payload:{matterId:m.id,amountCents:100000,claims:[{text:'Private source content',source:{documentId:doc.id,version:1,page:1}}]},idempotency_key:'demand-follow'
  }}),'',{authorization:'Bearer '+key.key});
  const demandPending=(await demandResp.json()).result._meta['com.runeditrun/error'].approval;
  const demandEvents=async k=>(await tool(h,k,'satchel.events.list',{})).structuredContent.events.filter(e=>e.uri===demandPending.url);
  assert.deepEqual((await demandEvents(key)).map(e=>e.type),['approval.pending']);
  await h.json('/agent-delegations/'+delegation.id+'/revoke',{reason:'End the reviewed work'},h.owner);
  assert.deepEqual(await changes(key),[]);
  assert.deepEqual(await demandEvents(key),[]);
  const {approval:demandApproval}=await (await h.request('/agents/api/approvals/'+demandPending.id,undefined,h.owner)).json();
  await h.request('/agents/api/approvals/'+demandPending.id+'/reject',{revision:demandApproval.revision,summary_sha256:demandApproval.summary_sha256},h.owner);
  assert.deepEqual(await demandEvents(key),[],'a decision after revocation stays hidden');
  await h.json('/integrations/'+integration.id+'/dispatch',{},h.owner);
  await h.json('/integrations/'+integration.id+'/dispatch',{eventId:events[0].id},h.owner);
  assert.equal(delivered.length,2);
 }finally{await h.close();}
}

// Use the real door on both sides of the native migration. Only the smaller
// retained records (including unusable historical evidence) are SQL fixtures.
export async function followResourceDecisions(){
 const delivered=[];
 const h=await harness({beforeMigration:'0140_agent_decision_bindings.sql',
  webhookResponse:async r=>{delivered.push(await r.json());return new Response(null,{status:204});}});
 try{
  const m=await open(h),control=await open(h,'Pine lease','Pine Studio','East Holdings');
  const key=await h.json('/keys',{label:'Matter coordinator'},h.owner);
  const other=await h.json('/keys',{label:'Same sponsor, different agent'},h.owner);
  const doc=await h.json('/matters/'+m.id+'/documents',{name:'Source.txt',mime:'text/plain',visibility:'matter',
   contentBase64:Buffer.from('Confidential source passage').toString('base64')},h.owner);
  const source={documentId:doc.id,version:1,page:1};
  const first=await authorizeAgent(h,key,m.id,{healthReference:'Reviewed terms',delegation:{
   actions:['context','prepare-matter','prepare-demand'],sources:[{documentId:doc.id,version:1,kind:'health'}]}});
  const second=await authorizeAgent(h,key,m.id);
  await authorizeAgent(h,key,control.id);
  await authorizeAgent(h,other,m.id);
  const types=['review.flagged','approval.pending','approval.decided'];
  const connector=await h.json('/integrations',{label:'Matter reader',matterIds:[m.id],scopes:['proposals:prepare'],
   endpoint:'https://receiver.example.com/events',eventTypes:types},h.owner);
  const feed=async()=>(await h.json('/v1/events',undefined,'',200,{authorization:'Bearer '+connector.key})).items;
  const call=async(k,method,params)=>{
   const response=await h.request('/mcp',rpc(method,params),'',{authorization:'Bearer '+k.key});
   assert.equal(response.status,200);
   return response.json();
  };
  const prepare=async grant=>{
   const result=await tool(h,key,'satchel.proposal.prepare_matter',{delegationId:grant.delegation.id,
    payload:{title:'Confidential preparation',client:'Oak Workshop',adverse:'Fir Studio'},idempotency_key:crypto.randomUUID()});
   return 'satchel://proposals/'+result.structuredContent.id;
  };
  const mark=async(id,action)=>assert.equal((await h.request('/agents/api/reviews/'+id+'/'+action,{},h.owner)).status,200);
  const review=async(k,target,action='reviewed')=>{
   const {result}=await call(k,'resources/read',{uri:target});
   const {id}=result._meta['com.runeditrun/review'];
   await mark(id,action);
   return id;
  };
  const close=async({id},action='reject')=>{
   const path='/agents/api/approvals/'+id;
   const {approval}=await (await h.request(path,undefined,h.owner)).json();
   const {revision,summary_sha256}=approval;
   assert.equal((await h.request(path+'/'+action,{revision,summary_sha256},h.owner)).status,200);
   return id;
  };
  const reject=async target=>close((await call(key,'resources/read',{uri:target})).error.data.approval);
  const db=await h.db();
  await policy(h,autonomousPolicy());
  const proposal=await prepare(first);
  await policy(h,heldPolicy());
  const oldMatter=await review(key,uri(m.id),'flag');
  const oldProposal=await reject(proposal);
  const mismatched=await review(key,uri(m.id),'flag');
  await db.prepare("UPDATE agent_door_events SET event=json_set(event,'$.matterUri',?) WHERE uri=?")
   .bind(uri(control.id),h.origin+'/agents/reviews/'+mismatched).run();
  // An older context review can identify the delegation in arguments alone.
  const context=await tool(h,key,'satchel.matter.context',{delegationId:second.delegation.id,matterId:m.id});
  const argumentOnly=context._meta['com.runeditrun/review'].id;
  await mark(argumentOnly,'reviewed');
  await db.prepare("UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.nativeTarget') WHERE id=?").bind(argumentOnly).run();
  const readSource={name:'satchel.demand.read_source',arguments:{delegationId:first.delegation.id,matterId:m.id,source}};
  const page=await call(key,'tools/call',readSource);
  const oldPage=await close(page.result._meta['com.runeditrun/error'].approval,'approve');
  const pageText=db=>db.prepare("SELECT json_extract(result,'$.result.text') text FROM agent_door_approvals WHERE id=?").bind(oldPage).first('text');
  assert.equal(await pageText(db),'Confidential source passage');
  const missing=await reject(proposal),ambiguous=await reject(proposal);
  await db.prepare("UPDATE agent_door_approvals SET saved=json_remove(saved,'$.summary.uri') WHERE id=?").bind(missing).run();
  await db.prepare("UPDATE agent_door_approvals SET saved=json_set(saved,'$.args.uri',?) WHERE id=?").bind(uri(m.id),ambiguous).run();

  await h.upgrade();
  await policy(h,autonomousPolicy());
  const secondProposal=await prepare(second);
  await policy(h,{...heldPolicy(),rules:[{id:'all',class:'*',do:'review'}]});
  const newProposal=await review(key,secondProposal),unrelated=await review(other,uri(m.id)),kept=await review(key,uri(control.id));
  const pageReview=(await tool(h,key,readSource.name,readSource.arguments))._meta['com.runeditrun/review'].id;
  await mark(pageReview,'reviewed');
  const changed=await review(key,uri(m.id),'flag');
  await db.prepare(`UPDATE agent_door_reviews SET saved=json_set(saved,'$.principal.agent.id',
   (SELECT json_extract(saved,'$.principal.agent.id') FROM agent_door_reviews WHERE id=?)) WHERE id=?`).bind(unrelated,changed).run();
  await policy(h,{...heldPolicy(),rules:[heldPolicy().rules[0]]});
  const newMatter=await reject(uri(m.id));
  await policy(h,autonomousPolicy());

  // Closing a review can discard the preview before its flag event is written.
  await db.prepare("UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.uri','$.summary.arguments') WHERE state IN ('reviewed','flagged')").run();
  await db.prepare("UPDATE agent_door_approvals SET saved=json_remove(saved,'$.summary','$.args') WHERE state IN ('executed','rejected')").run();
  for(const id of [newProposal,unrelated,kept,pageReview,argumentOnly])await mark(id,'flag');
  await h.restart();
  const decisions=async k=>(await tool(h,k,'satchel.events.list',{})).structuredContent.events.filter(e=>types.includes(e.type));
  const ids=events=>events.map(e=>e.uri.split('/').at(-1));
  const mine=await decisions(key),theirs=await decisions(other);
  assert.deepEqual(ids(mine),[oldMatter,oldProposal,oldProposal,oldPage,oldPage,newMatter,newMatter,newProposal,kept,pageReview,argumentOnly]);
  assert.deepEqual(ids(theirs),[unrelated]);
  assert.deepEqual(mine.filter(e=>e.uri.endsWith(oldProposal)).map(e=>e.type),['approval.pending','approval.decided']);
  assert.ok(!JSON.stringify(mine).includes('Confidential'));
  const routed=mine.filter(e=>![kept,oldPage,pageReview,argumentOnly].some(id=>e.uri.endsWith(id))).concat(theirs);
  assert.ok(routed.every(e=>e.matterUri===uri(m.id)));
  // Connector pages are keyed by ID, while MCP replay follows journal order.
  assert.deepEqual((await feed()).map(e=>e.id),routed.map(e=>e.id).sort());
  await h.json('/integrations/'+connector.id+'/dispatch',{},h.owner);
  assert.deepEqual(delivered.map(e=>e.id),routed.map(e=>e.id));
  assert.ok(!JSON.stringify(delivered).includes('Confidential'));
  assert.deepEqual(await decisions(key),mine);
  const after=await h.db();
  const bindings=(await after.prepare('SELECT * FROM s_agent_decision_bindings').all()).results;
  assert.ok(!bindings.some(row=>[changed,missing,ambiguous].includes(row.id)));
  for(const value of ['Confidential','satchel://',doc.id,key.id])assert.ok(!JSON.stringify(bindings).includes(value));

  // This key still has a different active delegation on the very same matter.
  await h.json('/agent-delegations/'+second.delegation.id+'/revoke',{reason:'End the second preparation'},h.owner);
  assert.deepEqual(ids(await decisions(key)),ids(mine).filter(id=>id!==newProposal&&id!==argumentOnly));
  assert.ok(!(await feed()).some(e=>e.objectId===newProposal));
  await h.json('/integrations/'+connector.id+'/dispatch',{eventId:delivered.find(e=>e.objectId===newProposal).id},h.owner);
  assert.equal(delivered.length,routed.length);
  await h.json('/documents/'+doc.id+'/erase',{confirm:doc.title,reason:'Counsel approved disposal'},h.owner);
  assert.deepEqual(ids(await decisions(key)),[kept]);
  assert.deepEqual((await feed()).map(e=>e.objectId),[unrelated]);
  const erased=await after.prepare('SELECT state,result FROM agent_door_approvals WHERE id=?').bind(oldPage).first();
  assert.equal(erased.state,'expired');
  assert.ok(!erased.result.includes('Confidential'));
  // An approved page finishing its write after erasure cannot restore text.
  await after.prepare("UPDATE agent_door_approvals SET result=json_set(result,'$.result',json_object('text','Late passage')) WHERE id=?").bind(oldPage).run();
  assert.equal(await pageText(after),null);
  await after.prepare("UPDATE agent_door_reviews SET saved=json_object('tombstone',json_object('at',marked_at)) WHERE id=?").bind(unrelated).run();
  await after.prepare("UPDATE agent_door_approvals SET saved=json_object('tombstone',json_object('at',?)) WHERE id=?").bind(new Date().toISOString(),oldProposal).run();
  assert.deepEqual(await decisions(other),[]);
  assert.deepEqual(await feed(),[]);
  assert.equal(await after.prepare("SELECT 1 FROM s_agent_decision_bindings WHERE id IN (?,?)").bind(unrelated,oldProposal).first(),null);
  assert.deepEqual(ids(await decisions(key)),[kept]);
 }finally{await h.close();}
}
