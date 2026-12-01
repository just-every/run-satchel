import {Buffer} from 'node:buffer';
import {documentByteLimit,mediaType} from './documents';
import {Fault,digest,insist,type Data} from './model';

export type InkwellBindings = {INKWELL_ORIGIN?:string; INKWELL_API_KEY?:string};
export type InkwellConnection = {origin:string; credential:string};
const envelopes='/api/v1/envelopes';

export function inkwellConnection(env:InkwellBindings):InkwellConnection {
 let url:URL;
 try {url=new URL(env.INKWELL_ORIGIN??'');} catch {throw new Fault('Ask the principal to configure the self-hosted Inkwell connection',409);}
 insist(url.protocol==='https:'&&!url.username&&!url.password&&url.href===url.origin+'/'&&env.INKWELL_API_KEY,
  'Configure an HTTPS Inkwell origin and a scoped Inkwell API credential',409);
 return {origin:url.origin,credential:env.INKWELL_API_KEY};
}

async function request(connection:InkwellConnection,path:string,body?:Data) {
 try {
  return await fetch(connection.origin+path,{
   method:body?'POST':'GET',redirect:'manual',signal:AbortSignal.timeout(15_000),
   headers:{authorization:'Bearer '+connection.credential,...(body?{'content-type':'application/json','idempotency-key':body.commandId}:{})},
   ...(body?{body:JSON.stringify(body)}:{})
  });
 } catch {
  throw new Fault('Inkwell could not be reached',502);
 }
}

async function readBytes(response:Response,limit:number) {
 const reader=response.body?.getReader();
 insist(reader,'Inkwell returned an empty response',502);
 const buffer=new Uint8Array(limit);
 let length=0;
 try {
  for(;;) {
   const {done,value}=await reader.read();
   if(done)break;
   insist(length+value.length<=limit,'Inkwell response exceeds Satchel’s file limit',502);
   buffer.set(value,length);
   length+=value.length;
  }
 } finally {await reader.cancel().catch(()=>{});}
 return buffer.slice(0,length);
}

async function json(response:Response):Promise<Data> {
 try {
  const value=JSON.parse(new TextDecoder().decode(await readBytes(response,documentByteLimit)));
  insist(value&&typeof value==='object'&&!Array.isArray(value),'Invalid Inkwell record',502);
  return value;
 } catch {
  throw new Fault('Inkwell returned an unreadable record',502);
 }
}
export function providerId(value:unknown):string {
 insist(typeof value==='string'&&/^[a-z0-9-]{1,100}$/i.test(value),'Use the Inkwell envelope ID');
 return value;
}

export async function sendEnvelope(connection:InkwellConnection,body:Data) {
 const response=await request(connection,envelopes,body);
 if(!response.ok) {
  await response.body?.cancel().catch(()=>{});
  return {http:response.status};
 }
 const result=await json(response);
 insist(result.ok===true&&result.result?.id,'Inkwell did not confirm an envelope ID',502);
 return {http:response.status,id:providerId(result.result.id)};
}

export async function readEnvelope(connection:InkwellConnection,externalId:string) {
 const response=await request(connection,envelopes+'/'+externalId);
 insist(response.ok,'Inkwell could not read the envelope (HTTP '+response.status+')',502);
 const {envelope}=await json(response);
 insist(envelope?.id===externalId,'Inkwell returned a different envelope',502);
 return envelope as Data;
}

export type InkwellArtifact={kind:'signed'|'certificate';size:number;sha256:string;contentBase64:string};
export async function downloadArtifact(connection:InkwellConnection,externalId:string,kind:InkwellArtifact['kind'],expected:unknown):Promise<InkwellArtifact> {
 insist(typeof expected==='string'&&/^[a-f0-9]{64}$/.test(expected),'Inkwell has not supplied the packet fingerprints',502);
 const response=await request(connection,envelopes+'/'+externalId+'/artifacts/'+kind);
 insist(response.ok,'Inkwell could not download the '+kind+' PDF (HTTP '+response.status+')',502);
 const bytes=await readBytes(response,documentByteLimit);
 const sha256=await digest(bytes);
 insist(mediaType(bytes)==='application/pdf'&&sha256===expected,'Inkwell '+kind+' PDF failed its fingerprint check',502);
 return {kind,size:bytes.length,sha256,contentBase64:Buffer.from(bytes).toString('base64')};
}
