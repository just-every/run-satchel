import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp,readFile,readdir,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {randomBytes} from 'node:crypto';
const require=createRequire(await realpath('node_modules/wrangler/package.json'));
const {Miniflare,convertV4MiniflareOptions}=require('miniflare');
const {unstable_splitSqlQuery:splitSql}=require('wrangler');
const databaseId='satchel-test';
const migrationRunner={
 name:'test-migrations',
 d1Databases:{DB:databaseId},
 modules:true,
 script:`export default {
  async fetch(request,{DB}){
   const {migrations,fixtureSql}=await request.json();
   for(const {file,statements} of migrations){
    try{await DB.batch(statements.map(sql=>DB.prepare(sql)));}
    catch(error){throw new Error('Migration failed: '+file,{cause:error});}
   }
   for(const sql of fixtureSql)await DB.prepare(sql).run();
   return new Response(null,{status:204});
  }
 };`,
};
async function migrate(mf,fixtureSql,include){
 const migrations=[];
 for(const file of (await readdir('migrations/core')).filter(f=>f.endsWith('.sql')&&include(f)).sort()){
  migrations.push({file,statements:splitSql(await readFile(join('migrations/core',file),'utf8'))});
 }
 // Run D1 transactions from workerd to avoid a Node-to-workerd RPC for every migration.
 const runner=await mf.getWorker(migrationRunner.name);
 const result=await runner.fetch('https://test-migrations.invalid',{method:'POST',body:JSON.stringify({
  migrations,fixtureSql:fixtureSql?splitSql(fixtureSql):[],
 })});
 assert.equal(result.status,204,await result.text());
}
const originFor=port=>`https://127.0.0.1:${port}`;
async function findPort(){
 const socket=createServer();
 await once(socket.listen(0,'127.0.0.1'),'listening');
 const port=socket.address().port;
 await new Promise(resolve=>socket.close(resolve));
 return port;
}
async function startRuntime(build,fixedPort){
 for(let attempt=1;;attempt++){
  const port=fixedPort??await findPort();
  const mf=new Miniflare(await build(port));
  try{await mf.ready;return {mf,port};}
  catch(error){
   // Miniflare reports the same startup error again after disposing.
   await mf.dispose().catch(cleanupError=>{if(cleanupError!==error)throw cleanupError;});
   // AUTH_ORIGIN needs the port before Workerd starts listening.
   // Another process can claim the port during that handoff.
   if(error.code!=='ERR_ADDRESS_IN_USE'||attempt===4)throw error;
   if(fixedPort!==undefined)await delay(50*attempt);
  }
 }
}
export async function harness(options={}){
 const config=JSON.parse(await readFile('dist/server/wrangler.json','utf8'));
 const directory=await mkdtemp(join(tmpdir(),'satchel-http-')),mails=[];
 const vars={AUTH_LOCAL:'false',OWNER_EMAIL:'owner@example.test',SESSION_SECRET:randomBytes(32).toString('hex'),SETUP_TOKEN:randomBytes(32).toString('hex'),MAIL_PROVIDER:'resend',MAIL_FROM:'auth@example.test',MAIL_API_KEY:'synthetic-satchel-1',...options.bindings};
 const build=async port=>({...convertV4MiniflareOptions({
  host:'127.0.0.1',port,https:true,workers:[{
  name:'satchel',modulesRoot:resolve('dist/server'),modules:[config.main,...(await readdir('dist/server/assets')).filter(f=>f.endsWith('.js')||f.endsWith('.wasm')).map(f=>'assets/'+f)].map(f=>({type:f.endsWith('.wasm')?'CompiledWasm':'ESModule',path:resolve('dist/server',f)})),
  compatibilityDate:config.compatibility_date,compatibilityFlags:config.compatibility_flags,
  assets:{directory:resolve('dist/client'),routerConfig:{has_user_worker:true}},d1Databases:{DB:databaseId},r2Buckets:{ORIGINALS:'satchel-originals-test'},bindings:{AUTH_ORIGIN:originFor(port),...vars},
  // Only paid/network boundaries are fake; the built application is unchanged.
  outboundService:async request=>{if(options.microsoftResponse&&['login.microsoftonline.com','graph.microsoft.com'].includes(new URL(request.url).hostname))return options.microsoftResponse(request);if(options.stripeResponse&&new URL(request.url).hostname==='api.stripe.com')return options.stripeResponse(request);if(options.sendgridResponse&&new URL(request.url).hostname==='api.sendgrid.com'){const wire=await request.clone().json();mails.push({to:wire.personalizations.flatMap(p=>p.to.map(a=>a.email)),subject:wire.subject,text:wire.content?.find(c=>c.type==='text/plain')?.value});return options.sendgridResponse(request);}if(options.webhookResponse&&request.url==='https://receiver.example.com/events')return options.webhookResponse(request);if(options.mailReadback&&request.method==='GET'&&request.url.startsWith('https://api.resend.com/emails/'))return options.mailReadback(request);assert.equal(request.url,'https://api.resend.com/emails');const message=await request.json();mails.push(message);return options.mailResponse?options.mailResponse(message,request):Response.json({id:'test-mail-'+mails.length});},
  },{...migrationRunner,compatibilityDate:config.compatibility_date}],
 }),resourcePersistencePath:join(directory,'state')});
 let mf;
 try{
  const {mf:runtime,port}=await startRuntime(build),origin=originFor(port);
  mf=runtime;
  const request=(path,body,cookie='',extra={})=>mf.dispatchFetch(origin+path,{redirect:'manual',method:body===undefined?'GET':'POST',headers:{origin,host:new URL(origin).host,'CF-Connecting-IP':'192.0.2.1',...(body===undefined?{}:{'content-type':'application/json'}),...(cookie?{cookie}:{}),...extra},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const json=async(path,body,cookie,expected=200,extra={})=>{const r=await request('/api/satchel'+path,body,cookie,extra);const b=await r.json();assert.equal(r.status,expected,JSON.stringify(b));return b;};
  async function login(email){
   assert.equal((await request('/auth/magic-link',{email})).status,202);
   const message=mails.toReversed().find(m=>m.to.includes(email));
   assert.ok(message,'Provider accepted a confirmation link');
   const token=(message.text??message.html).match(/\/auth\/confirm\?token=([^\s"&<]+)/)?.[1];
   assert.ok(token,'Mail includes a confirmation token');
   const result=await request('/auth/confirm',{token});assert.equal(result.status,303);
   return result.headers.getSetCookie().map(s=>s.split(';')[0]).join('; ');
  }
  await migrate(mf,options.fixtureSql,file=>!options.beforeMigration||file<options.beforeMigration);
  assert.equal((await request('/health')).status,200);
  const boot=await request('/auth/bootstrap',{token:vars.SETUP_TOKEN,displayName:'Principal'});assert.equal(boot.status,303,await boot.text());
  const owner=await login(vars.OWNER_EMAIL);
  const raw=async(path,init={},cookie='')=>{const request=new Request(origin+path,{...init,headers:{origin,host:new URL(origin).host,'CF-Connecting-IP':'192.0.2.1',...(cookie?{cookie}:{}),...init.headers}});return mf.dispatchFetch(request.url,{redirect:'manual',method:request.method,headers:Object.fromEntries(request.headers),...(request.body?{body:await request.arrayBuffer()}: {})});};
  return {origin,owner,request,raw,json,login,mails,
   db:()=>mf.getD1Database('DB'),
   upgrade:()=>migrate(mf,undefined,file=>file>=options.beforeMigration),
   scheduled:async at=>(await mf.getWorker()).scheduled({scheduledTime:typeof at==='number'?at:Date.parse(at),cron:'*/15 * * * *'}),restart:async(bindings={})=>{await mf.dispose();Object.assign(vars,bindings);({mf}=await startRuntime(build,port));},close:async()=>{await mf.dispose();await rm(directory,{recursive:true,force:true});}};
 }catch(e){await mf?.dispose();await rm(directory,{recursive:true,force:true});throw e;}
}
export async function open(h,title='Barton lease review',client='Barton Workshop LLC',adverse='Riverbend Holdings LLC'){
 const search=await h.json('/conflicts',{client,adverse},h.owner);
 return h.json('/matters',{title,conflictId:search.id,reviewNote:'Reviewed firm records and obtained conflict clearance.',confirmed:true},h.owner);
}
