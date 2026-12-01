import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {connect,createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

export const flaggedOriginal=Buffer.from('Synthetic Satchel scanner fixture: flag this original.');
export const originalHash=bytes=>createHash('sha256').update(bytes).digest('hex');

async function stop(child){
 if(child&&child.exitCode===null&&child.signalCode===null){
  const exited=once(child,'exit');child.kill();await exited;
 }
}

async function waitForSocket(options,child){
 for(let i=0;i<100&&!child.killed&&child.exitCode===null;i++){
  const socket=connect(options);
  try{await once(socket,'connect');return;}catch{await delay(100);}finally{socket.destroy();}
 }
 throw new Error('Local document scanner did not start');
}

export async function documentScanner(){
 const key=randomUUID(),url='https://scanner.example.test/scan';
 const bindings={DOCUMENT_SCANNER_URL:url,DOCUMENT_SCANNER_KEY:key};
 let available=true,clamd,bridge,restart,close=async()=>{},calls=0;
 let endpoint;
 if(process.env.SATCHEL_CLAMD){
  const directory=await mkdtemp(join(tmpdir(),'satchel-scan-'));
  const socket=join(directory,'clamd.sock'),config=join(directory,'clamd.conf'),signatures=join(directory,'test.ndb');
  close=async()=>{await stop(bridge);await stop(clamd);await rm(directory,{recursive:true,force:true});};
  try{
   await writeFile(signatures,`Satchel.Synthetic.Test:0:*:${flaggedOriginal.toString('hex')}\n`);
   await writeFile(config,`Foreground yes\nLocalSocket ${socket}\nFixStaleSocket yes\nDatabaseDirectory ${directory}\nStreamMaxLength 500M\nMaxFileSize 500M\nMaxScanSize 1G\nAlertExceedsMax yes\n`);
   restart=async()=>{
    clamd=spawn(process.env.SATCHEL_CLAMD,['--config-file',config],{stdio:'ignore'});
    clamd.on('error',()=>{});
    await waitForSocket({path:socket},clamd);
   };
   await restart();
   const listener=createServer();listener.listen(0,'127.0.0.1');await once(listener,'listening');
   const {port}=listener.address();await new Promise((resolve,reject)=>listener.close(error=>error?reject(error):resolve()));
   bridge=spawn(process.execPath,['scripts/document-scanner.mjs'],{env:{...process.env,DOCUMENT_SCANNER_KEY:key,CLAMD_SOCKET:socket,DOCUMENT_SCANNER_PORT:String(port)},stdio:'ignore'});
   await waitForSocket({host:'127.0.0.1',port},bridge);
   endpoint=`http://127.0.0.1:${port}/scan`;
  }catch(error){await close();throw error;}
 }
 return {bindings,close,live:Boolean(endpoint),calls:()=>calls,
  offline:async()=>{available=false;await stop(clamd);},
  online:async()=>{await restart?.();available=true;},
  scannerResponse:async request=>{
   calls++;
   if(endpoint)return fetch(endpoint,{method:'POST',headers:request.headers,body:request.body,duplex:'half'});
   const bytes=Buffer.from(await request.arrayBuffer()),sha256=originalHash(bytes);
   assert.ok(request.headers.get('authorization')===`Bearer ${key}`,'Scanner requires the configured authorization');
   assert.equal(request.headers.get('x-original-sha256'),sha256);
   assert.equal(Number(request.headers.get('x-original-size')),bytes.length);
   if(!available)return new Response(null,{status:503});
   return new Response(null,{status:204,headers:{'x-original-sha256':sha256,'x-scan-verdict':bytes.equals(flaggedOriginal)?'flagged':'clean'}});
  },
 };
}
