import type {Bindings} from '../auth.server';
import {documentGuard,visibleDocument} from './documents';
import {atomic,audit,human,id,insist,integer,now,stmt,type Actor,type Data} from './model';
import {guard} from './trust-guards';

type Scanner = Pick<Bindings,'DB'|'ORIGINALS'|'DOCUMENT_SCANNER_URL'|'DOCUMENT_SCANNER_KEY'>;
type Verdict = 'clean'|'flagged'|'failed';
export const scanReceiptJoin = `LEFT JOIN s_document_scan_receipts s ON s.document_id=v.document_id AND s.version=v.version
 AND s.object_key=v.object_key AND s.sha256=v.sha256`;

function scannerUrl(env:Scanner){
 const url=URL.parse(env.DOCUMENT_SCANNER_URL??'');
 insist(url?.protocol==='https:'&&!url.username&&!url.password&&!url.search&&!url.hash&&env.DOCUMENT_SCANNER_KEY,
  'The firm’s malware scanner is unavailable. Ask the principal to check its configuration.',503);
 return url.href;
}

async function requestVerdict(env:Scanner,url:string,original:Data):Promise<Verdict>{
 try{
  const object=await env.ORIGINALS.get(original.object_key);
  if(!object)return 'failed';
  if(object.size!==original.size){await object.body.cancel();return 'failed';}
  const response=await fetch(url,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(300_000),body:object.body,
   headers:{authorization:`Bearer ${env.DOCUMENT_SCANNER_KEY}`,'content-type':'application/octet-stream',
    'x-original-size':String(original.size),'x-original-sha256':original.sha256,'cache-control':'no-store'}});
  const verdict=response.headers.get('x-scan-verdict');
  await response.body?.cancel();
  if(response.status===204&&response.headers.get('x-original-sha256')===original.sha256&&(verdict==='clean'||verdict==='flagged'))return verdict;
 }catch{/* Connection, timeout and scanner errors all keep the original quarantined. */}
 return 'failed';
}

export async function scanDocumentVersion(env:Scanner,actor:Actor,documentId:string,version:number){
 human(actor);integer(version,'Version',1);
 const db=env.DB,document=await visibleDocument(db,actor,documentId);
 insist(!document.erased_at,'Document version not found',404);
 insist(actor.role==='owner'||document.created_by===actor.email,'Only the document author or principal can scan a version',403);
 const original=await stmt(db,`SELECT v.*,s.verdict FROM s_document_r2_versions v ${scanReceiptJoin}
  WHERE v.document_id=? AND v.version=? AND v.object_key IS NOT NULL`,documentId,version).first<Data>();
 insist(original,'Document version not found',404);
 if(original.verdict==='clean'||original.verdict==='flagged')return {version,scanStatus:original.verdict};

 const url=scannerUrl(env),attempt=id(),at=now(),until=new Date(Date.now()+360_000).toISOString();
 const currentOriginal=()=>guard(db,`EXISTS(SELECT 1 FROM s_document_r2_versions
  WHERE document_id=? AND version=? AND object_key=? AND sha256=?)`,documentId,version,original.object_key,original.sha256);
 const currentAttempt=()=>guard(db,`EXISTS(SELECT 1 FROM s_document_scan_receipts
  WHERE document_id=? AND version=? AND attempt_id=? AND verdict IS NULL AND lease_until>?)`,documentId,version,attempt,now());
 const currentAccess=()=>documentGuard(db,actor,document,true,false);
 await atomic(db,actor,[...currentAccess(),currentOriginal(),stmt(db,`INSERT INTO s_document_scan_receipts
  (document_id,version,object_key,sha256,attempt_id,lease_until) VALUES(?,?,?,?,?,?)
  ON CONFLICT(document_id,version) DO UPDATE SET attempt_id=excluded.attempt_id,lease_until=excluded.lease_until,verdict=NULL
  WHERE s_document_scan_receipts.verdict='failed' OR (s_document_scan_receipts.verdict IS NULL AND s_document_scan_receipts.lease_until<=?)`,
 documentId,version,original.object_key,original.sha256,attempt,until,at),currentAttempt()]);

 const verdict=await requestVerdict(env,url,original);
 await atomic(db,actor,[...currentAccess(),currentOriginal(),currentAttempt(),stmt(db,`UPDATE s_document_scan_receipts SET verdict=?
  WHERE document_id=? AND version=? AND attempt_id=?`,verdict,documentId,version,attempt),
 audit(db,actor,'document.scan_finished',documentId,JSON.stringify({version,sha256:original.sha256,verdict}))]);
 return {version,scanStatus:verdict};
}
