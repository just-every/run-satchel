import {nativePdfPageText} from './chronology-pdf-text';
import {decode,documentAccess} from './documents';
import {digest,Fault,insist,integer,stmt,text,type Actor,type Data} from './model';

export type DemandLocation={documentId:string;version:number;page:number};
export type DemandCitation=DemandLocation&{name:string;sha256:string};
export type DemandClaim={text:string;citation:DemandCitation|null;issue:'uncited'|'no_match'|null};

export function demandLocation(raw:unknown):DemandLocation{
 insist(raw&&typeof raw==='object'&&!Array.isArray(raw),'Supply an exact source location');
 const b=raw as Data;
 return {documentId:text(b.documentId,'Source document',100),version:integer(b.version,'Source version',1),page:integer(b.page,'Source page',1)};
}

const eligible="s.kind IN ('matter','health') AND v.mime IN ('application/pdf','text/plain') AND COALESCE(v.declared_mime,'')<>'message/rfc822' AND lower(v.name) NOT LIKE '%.eml'";
const versionJoin='JOIN s_document_versions v ON v.document_id=s.document_id AND v.version=s.version AND v.sha256=s.sha256 AND v.content_base64 IS NOT NULL';

export async function demandSources(db:D1Database,actor:Actor,delegationId:string,matterId:string){
 const access=documentAccess(actor);
 const result=await stmt(db,`SELECT s.document_id documentId,s.version,v.name,(${eligible}) eligible
  FROM s_agent_sources s LEFT JOIN s_documents d ON d.id=s.document_id AND d.matter_id=? AND d.erased_at IS NULL AND ${access.sql}
  LEFT JOIN s_document_versions v ON v.document_id=d.id AND v.version=s.version AND v.sha256=s.sha256 AND v.content_base64 IS NOT NULL
  WHERE s.delegation_id=? ORDER BY v.name,s.document_id`,matterId,...access.params,delegationId).all<Data>();
 insist(result.results.every(s=>s.name),'A demand source is no longer available',404);
 return result.results.filter(s=>s.eligible).map(s=>({documentId:s.documentId as string,version:s.version as number,name:s.name as string}));
}

export function demandSourceFence(actor:Actor,delegationId:string,matterId:string){
 const access=documentAccess(actor);
 return {sql:`NOT EXISTS(SELECT 1 FROM s_agent_sources s WHERE s.delegation_id=? AND NOT EXISTS(
  SELECT 1 FROM s_documents d ${versionJoin} WHERE d.id=s.document_id AND d.matter_id=? AND d.erased_at IS NULL AND ${access.sql}))`,
  values:[delegationId,matterId,...access.params]};
}

export async function readDemandPage(db:D1Database,actor:Actor,delegationId:string,matterId:string,location:DemandLocation){
 const access=documentAccess(actor),{documentId,version,page}=location;
 const v=await stmt(db,`SELECT v.* FROM s_agent_sources s JOIN s_documents d ON d.id=s.document_id ${versionJoin}
  WHERE s.delegation_id=? AND d.id=? AND s.version=? AND d.matter_id=? AND d.erased_at IS NULL AND (${eligible}) AND ${access.sql}`,
  delegationId,documentId,version,matterId,...access.params).first<Data>();
 insist(v,'Choose a delegated version of a text original or PDF in this matter',404);
 const bytes=decode(v.content_base64);
 insist(bytes.length===v.size&&await digest(bytes)===v.sha256,'Stored original failed its integrity check',503);
 let body:string|undefined;
 try{
  body=v.mime==='application/pdf'?(await nativePdfPageText(bytes,page)).lines.join('\n'):new TextDecoder('utf-8',{fatal:true}).decode(bytes).split('\f')[page-1];
 }catch(error){
  if(error instanceof Fault&&error.status===404)throw error;
  insist(false,'This exact original cannot be read locally',422);
 }
 insist(body!==undefined,'Source page not found',404);
 const citation:DemandCitation={documentId,version,page,name:v.name,sha256:v.sha256};
 return {citation,body};
}

const normalize=(body:string)=>body.normalize('NFC').replace(/\s+/gu,' ').trim();

export async function demandClaims(db:D1Database,actor:Actor,delegationId:string,matterId:string,input:unknown):Promise<DemandClaim[]>{
 insist(Array.isArray(input)&&input.length>=1&&input.length<=12,'Supply 1–12 factual statements');
 const claims:DemandClaim[]=[],pages=new Map<string,Awaited<ReturnType<typeof readDemandPage>>>();
 for(const raw of input){
  const statement=text(raw?.text,'Factual statement',600);
  if(raw.source==null){claims.push({text:statement,citation:null,issue:'uncited'});continue;}
  const location=demandLocation(raw.source),key=JSON.stringify(location);
  let source=pages.get(key);
  if(!source){source=await readDemandPage(db,actor,delegationId,matterId,location);pages.set(key,source);}
  // The draft attributes this text to a source. Counsel decides whether the
  // passage supports the position in context.
  const issue=normalize(source.body).includes(normalize(statement))?null:'no_match';
  claims.push({text:statement,citation:source.citation,issue});
 }
 return claims;
}

export function demandPageResponse(citation:DemandCitation,body:string){
 const escape=(value:string)=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
 const title=escape(citation.name),label=`Version ${citation.version} · Page ${citation.page}`;
 const original=`/api/satchel/documents/${encodeURIComponent(citation.documentId)}/file?version=${citation.version}&amp;sha256=${citation.sha256}#page=${citation.page}`;
 return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · ${label}</title><style>body{font:16px Georgia,serif;margin:24px auto;padding:0 20px;max-width:900px;overflow-wrap:anywhere}pre{font:inherit;white-space:pre-wrap;line-height:1.6}</style><h1>${title}</h1><p>${label} · SHA-256 ${citation.sha256}</p><a href="${original}">Download exact original</a><h2>Extracted page text</h2><pre>${escape(body)}</pre></html>`,{
  headers:{'content-type':'text/html; charset=utf-8','cache-control':'private, no-store','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",'x-content-type-options':'nosniff','referrer-policy':'no-referrer'}
 });
}
