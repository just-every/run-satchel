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
