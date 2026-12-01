import {documentText,documentTextCitation,normalizeText} from './document-text-index';
import {documentAccess} from './documents';
import {atomic,audit,Fault,human,id,insist,integer,matter,need,now,rows,stmt,text,type Actor,type Data} from './model';
import {accessGuard,guard} from './trust-guards';

function phrase(value:string){
 return ' '+(normalizeText(value).match(/[\p{L}\p{N}]+/gu)??[]).join(' ')+' ';
}

function citation(documentId:string,title:string,version:number,sha256:string,page:number,unit:string){
 const path='/api/satchel/documents/'+encodeURIComponent(documentId)+'/text';
 return {documentId,title,version,sha256,page,unit,url:path+'?'+new URLSearchParams({version:String(version),sha256,page:String(page)})};
}

async function counsel(db:D1Database,actor:Actor,matterId:string){
 human(actor);
 need(actor,'owner','lawyer');
 return matter(db,actor,matterId);
}

async function evidenceItem(db:D1Database,matterId:string,itemId:string){
 const item=await stmt(db,'SELECT * FROM s_matter_evidence_items WHERE matter_id=? AND id=?',matterId,itemId).first<Data>();
 insist(item,'Evidence item not found',404);
 return item;
}

function openItemGuard(db:D1Database,matterId:string,itemId:string,revision:string){
 return guard(db,'EXISTS(SELECT 1 FROM s_matter_evidence_items WHERE matter_id=? AND id=? AND revision=? AND accepted_at IS NULL)',matterId,itemId,revision);
}

function evidenceWriteGuards(db:D1Database,actor:Actor,matterId:string){
 return [accessGuard(db,actor,matterId),guard(db,"EXISTS(SELECT 1 FROM s_matters WHERE id=? AND lifecycle_status='open')",matterId)];
}

export async function matterEvidencePlan(db:D1Database,actor:Actor,matterId:string){
 await counsel(db,actor,matterId);
 const access=documentAccess(actor);
 const items=await rows(db,`SELECT e.*,v.name AS source_name FROM s_matter_evidence_items e
  LEFT JOIN s_documents d ON d.id=e.source_document_id AND d.matter_id=e.matter_id AND d.erased_at IS NULL AND ${access.sql}
  LEFT JOIN s_document_versions v ON v.document_id=d.id AND v.version=e.source_version
   AND v.sha256=e.source_sha256 AND v.content_base64 IS NOT NULL
  WHERE e.matter_id=? ORDER BY e.created_at,e.id`,...access.params,matterId);
 const pending=items.filter(item=>!item.accepted_at).map(item=>({item,query:phrase(item.search_phrase),suggestions:[] as ReturnType<typeof citation>[]}));
 const suggestions=new Map(pending.map(entry=>[entry.item.id,entry.suggestions]));
 if(pending.length){
  const documents=await rows(db,`SELECT d.id,v.name,v.version,v.sha256 FROM s_documents d
   JOIN s_document_versions v ON v.document_id=d.id AND v.version=d.current_version AND v.content_base64 IS NOT NULL
   WHERE d.matter_id=? AND d.erased_at IS NULL AND ${access.sql} ORDER BY d.updated_at DESC,d.id`,matterId,...access.params);
  for(const d of documents){
   if(pending.every(entry=>entry.suggestions.length>=5))break;
   const extracted=await documentText(db,actor,d.id).catch(error=>{
    if(error instanceof Fault&&[404,409].includes(error.status))return null;
    throw error;
   });
   if(!extracted||extracted.index.version!==d.version||extracted.index.sha256!==d.sha256)continue;
   for(const page of extracted.pages){
    const body=phrase(page.body);
    for(const entry of pending){
     if(entry.suggestions.length<5&&body.includes(entry.query)){
      entry.suggestions.push(citation(d.id,d.name,d.version,d.sha256,page.page,extracted.index.unit));
     }
    }
   }
  }
 }
 // Text extraction can outlast a matter grant or exceptional wall approval.
 const currentMatter=await matter(db,actor,matterId);
 return {
  editable:currentMatter.lifecycle_status==='open',
  items:items.map(item=>{
   const matches=suggestions.get(item.id)??[];
   return {
    id:item.id,title:item.title,evidenceNeeded:item.evidence_needed,searchPhrase:item.search_phrase,revision:item.revision,
    status:item.accepted_at?'accepted':'open',evidenceMissing:!item.accepted_at&&!matches.length,suggestions:matches,
    completion:item.accepted_at?{
     acceptedBy:item.accepted_by,acceptedAt:item.accepted_at,
     citation:item.source_name?{
      ...citation(item.source_document_id,item.source_name,item.source_version,item.source_sha256,item.source_page,item.source_unit),
      url:'/api/satchel/matters/'+encodeURIComponent(matterId)+'/evidence-plan/'+encodeURIComponent(item.id)+'/source',
     }:null,
    }:null,
   };
  }),
 };
}

export async function saveEvidenceItem(db:D1Database,actor:Actor,matterId:string,body:Data,itemId?:string){
 await counsel(db,actor,matterId);
 const title=text(body.title,'Claim element',200),evidenceNeeded=text(body.evidenceNeeded,'Evidence needed',1000);
 const searchPhrase=text(body.searchPhrase,'Search phrase',200);
 insist(phrase(searchPhrase).trim(),'Search phrase must contain a letter or number');
 const item=itemId?await evidenceItem(db,matterId,itemId):null;
 const itemKey=item?.id??id(),revision=id(),guards=evidenceWriteGuards(db,actor,matterId);
 const write=item?[
  openItemGuard(db,matterId,itemKey,text(body.revision,'Evidence item revision',100)),
  stmt(db,'UPDATE s_matter_evidence_items SET title=?,evidence_needed=?,search_phrase=?,revision=? WHERE id=?',title,evidenceNeeded,searchPhrase,revision,itemKey),
 ]:[
  stmt(db,'INSERT INTO s_matter_evidence_items(id,matter_id,title,evidence_needed,search_phrase,revision,created_at) VALUES(?,?,?,?,?,?,?)',itemKey,matterId,title,evidenceNeeded,searchPhrase,revision,now()),
 ];
 await atomic(db,actor,[...guards,...write,audit(db,actor,item?'matter_evidence.edited':'matter_evidence.added',itemKey,'',{matterId,revision})]);
 return {id:itemKey,revision};
}

export async function acceptEvidence(db:D1Database,actor:Actor,matterId:string,itemId:string,body:Data){
 await counsel(db,actor,matterId);
 const item=await evidenceItem(db,matterId,itemId),reviewed=text(body.revision,'Evidence item revision',100);
 insist(!item.accepted_at&&item.revision===reviewed,'This evidence item changed. Refresh the plan and try again.',409);
 const documentId=text(body.documentId,'Document ID',100),version=integer(body.version,'Version',1);
 const sha256=text(body.sha256,'Source hash',64),page=integer(body.page,'Page or section',1);
 const access=documentAccess(actor);
 const currentSource=`FROM s_documents d JOIN s_document_versions v ON v.document_id=d.id AND v.version=d.current_version
  WHERE d.matter_id=? AND d.id=? AND v.version=? AND v.sha256=? AND v.content_base64 IS NOT NULL AND d.erased_at IS NULL AND ${access.sql}`;
 const params=[matterId,documentId,version,sha256,...access.params];
 insist(await stmt(db,'SELECT 1 '+currentSource,...params).first(),'This source is unavailable or has changed. Refresh the plan and try again.',409);
 const extracted=await documentText(db,actor,documentId);
 insist(extracted.index.version===version&&extracted.index.sha256===sha256,'This source changed. Refresh the plan and try again.',409);
 const matched=extracted.pages.find(p=>p.page===page);
 insist(matched&&phrase(matched.body).includes(phrase(item.search_phrase)),'Choose a suggested page for this evidence item',409);
 const unit=extracted.index.unit,at=now(),revision=id();
 await atomic(db,actor,[
  ...evidenceWriteGuards(db,actor,matterId),openItemGuard(db,matterId,itemId,reviewed),
  guard(db,`EXISTS(SELECT 1 ${currentSource} AND EXISTS(SELECT 1 FROM s_document_text_indexes i
   JOIN s_document_text_pages p ON p.document_id=i.document_id
   WHERE i.document_id=d.id AND i.version=v.version AND i.sha256=v.sha256 AND p.page=?))`,...params,page),
  stmt(db,`UPDATE s_matter_evidence_items SET revision=?,accepted_by=?,accepted_at=?,source_document_id=?,
   source_version=?,source_sha256=?,source_page=?,source_unit=? WHERE id=?`,revision,actor.email,at,documentId,version,sha256,page,unit,itemId),
  audit(db,actor,'matter_evidence.accepted',itemId,'',{matterId,revision}),
 ]);
 return {id:itemId,revision};
}

export async function acceptedEvidenceSource(db:D1Database,actor:Actor,matterId:string,itemId:string,asData:boolean){
 await counsel(db,actor,matterId);
 const item=await evidenceItem(db,matterId,itemId);
 insist(item.accepted_at,'Accepted source not found',404);
 return documentTextCitation(db,actor,item.source_document_id,item.source_version,item.source_sha256,item.source_page,asData,matterId);
}
