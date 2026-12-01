// CLIENT-003: chase a document request to receipt. Staff ask for a specific record with instructions, an owner, a due
// date and acceptance criteria; the matter's portal readers upload; counsel accepts exactly one upload (filing it as
// the matter's retained original and closing that request) or explains the deficiency. Other requests stay open.
import {atomic,audit,digest,human,id,insist,matter,need,now,rows,stmt,text,date,type Actor,type Data} from './model';
import {matterGuard,decode,mediaType,documentSaveWrites} from './documents';
import {portalAccess,readerKinds} from './portal';
import {scanTextAttachment} from './portal-threads';
import {requestReminderState,stopRequestReminders,stopPortalEvidenceChase} from './request-reminders';
import {portalEvidenceGrant,portalEvidenceInterval,portalEvidenceReaders} from './agent-authority';
import {guard} from './trust-guards';
const requestJson=(q:Data,uploads:Data[],notes:Data[])=>({id:q.id,matterId:q.matter_id,title:q.title,instructions:q.instructions,criteria:q.criteria,owner:q.owner_email,dueDate:q.due_date,status:q.status,clientVisible:Boolean(q.client_visible),documentId:q.document_id,receivedAt:q.received_at,
 uploads:uploads.filter(u=>u.request_id===q.id).map(u=>({id:u.id,by:u.uploader_email,name:u.name,mime:u.mime,size:u.size,sha256:u.sha256,at:u.uploaded_at,review:u.review,reviewNote:u.review_note,reviewedBy:u.reviewed_by})),
 notes:notes.filter(n=>n.request_id===q.id).map(n=>({id:n.id,uploadId:n.upload_id,side:n.side,by:n.author_email,body:n.body,at:n.at}))});
const visibleRequest=`q.client_visible=1 AND ${portalAccess('q.matter_id',readerKinds)}
 AND (c.request_id IS NULL OR (c.recipient=? AND ${portalAccess('q.matter_id',portalEvidenceReaders,'c.recipient','c.portal_grant_id')}))`;
const joinedRequests='s_document_requests q LEFT JOIN s_portal_evidence_chases c ON c.request_id=q.id';
async function bundle(db:D1Database,matterId:string,onlyVisible:boolean,readerEmail?:string) {
 const list=await rows(db,`SELECT q.*,c.recipient,c.approved_by AS chase_approved_by,c.expires_at,c.max_contacts,c.contact_count,c.next_contact_at,c.status AS chase_status,c.escalated_at,c.escalation_reason,c.stop_reason,c.escalation_task_id,t.owner_email AS escalation_owner
 FROM ${joinedRequests} LEFT JOIN s_tasks t ON t.id=c.escalation_task_id
 WHERE q.matter_id=? ${onlyVisible?`AND ${visibleRequest}`:''} ORDER BY q.created_at,q.id`,matterId,...(onlyVisible?[readerEmail,readerEmail]:[])),ids=list.map(q=>q.id),marks=ids.map(()=>'?').join(',');
 const uploads=ids.length?await rows(db,`SELECT id,request_id,uploader_email,name,mime,size,sha256,uploaded_at,review,review_note,reviewed_by FROM s_request_uploads WHERE request_id IN (${marks}) ORDER BY uploaded_at,id`,...ids):[],notes=ids.length?await rows(db,`SELECT * FROM s_request_notes WHERE request_id IN (${marks}) ORDER BY at,id`,...ids):[];
 return Promise.all(list.map(async q=>({...requestJson(q,uploads,notes),reminders:await requestReminderState(db,q.id,readerEmail),
  portalChase:q.recipient?(onlyVisible?true:{recipient:q.recipient,approvedBy:q.chase_approved_by,expiresAt:q.expires_at,maxContacts:q.max_contacts,contactCount:q.contact_count,nextContactAt:q.chase_status==='active'?q.next_contact_at:null,status:q.chase_status,escalatedAt:q.escalated_at,escalationReason:q.escalation_reason,escalationTaskId:q.escalation_task_id,escalationOwner:q.escalation_owner,stopReason:q.stop_reason}):null})));
}
export async function requestState(db:D1Database,actor:Actor,matterId:string) {
 human(actor);need(actor,'owner','lawyer','assistant');const m=await matter(db,actor,matterId);return {requests:await bundle(db,m.id,false)};
}
export async function createRequest(db:D1Database,actor:Actor,matterId:string,body:Data) {
 human(actor);need(actor,'owner','lawyer','assistant');const m=await matter(db,actor,matterId),requestId=id(),at=now();
 const owner=body.owner?text(body.owner,'Owner',254).toLowerCase():actor.email;insist(await stmt(db,"SELECT 1 FROM s_members WHERE email=? AND active=1 AND role IN('lawyer','assistant') UNION SELECT 1 FROM oa_operators WHERE lower(email)=? AND role='owner' AND status='active'",owner,owner).first(),'Choose an active lawyer, assistant or the principal as owner');
 let chase=null;
 if(body.portalChase!==undefined){
  insist(body.portalChase&&typeof body.portalChase==='object'&&!Array.isArray(body.portalChase),'Specify the portal chase authority');
  chase=await portalEvidenceGrant(db,actor,m.id,body.portalChase,at);
 }
 const clientVisible=Boolean(chase)||body.clientVisible===true;
 const writes=[...matterGuard(db,actor,m.id),stmt(db,"INSERT INTO s_document_requests(id,matter_id,title,due_date,status,created_by,created_at,instructions,owner_email,criteria,client_visible) VALUES(?,?,?,?,'open',?,?,?,?,?,?)",requestId,m.id,text(body.title,'Requested record',200),body.dueDate?date(body.dueDate):null,actor.email,at,text(body.instructions,'Instructions for the client',2000),owner,text(body.criteria,'Acceptance criteria',2000),clientVisible?1:0),audit(db,actor,'document_request.created',requestId,JSON.stringify({matterId:m.id,owner,clientVisible}),{matterId:m.id})];
 if(chase)writes.push(...chase.writes,
  stmt(db,'INSERT INTO s_portal_evidence_chases(request_id,recipient,portal_grant_id,approved_by,approver_id,approver_role,expires_at,max_contacts,next_contact_at) VALUES(?,?,?,?,?,?,?,?,?)',requestId,chase.recipient,chase.grantId,actor.email,actor.id,actor.role,chase.expires,chase.maxContacts,new Date(Date.parse(at)+portalEvidenceInterval).toISOString()),
  audit(db,actor,'document_request.portal_authorized',requestId,JSON.stringify({matterId:m.id,owner,recipient:chase.recipient,channel:'portal',expiresAt:chase.expires,maxContacts:chase.maxContacts,contactCount:1}),{matterId:m.id}));
 await atomic(db,actor,writes);
 return requestState(db,actor,m.id);
}
export async function stopEvidenceChase(db:D1Database,actor:Actor,requestId:string){
 human(actor);need(actor,'owner','lawyer');
 const q=await stmt(db,'SELECT q.* FROM s_document_requests q JOIN s_portal_evidence_chases c ON c.request_id=q.id WHERE q.id=?',requestId).first<Data>();
 insist(q,'Portal evidence request not found',404);await matter(db,actor,q.matter_id);
 await atomic(db,actor,[...matterGuard(db,actor,q.matter_id),guard(db,"EXISTS(SELECT 1 FROM s_portal_evidence_chases WHERE request_id=? AND status='active')",q.id),
  stopPortalEvidenceChase(db,q.id,'Counsel stopped the portal chase'),audit(db,actor,'document_request.portal_stopped',q.id,JSON.stringify({matterId:q.matter_id}),{matterId:q.matter_id})]);
 return requestState(db,actor,q.matter_id);
}
export async function addNote(db:D1Database,actor:Actor,requestId:string,body:Data) {
 human(actor);need(actor,'owner','lawyer','assistant');const q=await stmt(db,'SELECT * FROM s_document_requests WHERE id=?',requestId).first<Data>();insist(q,'Request not found',404);await matter(db,actor,q.matter_id);insist(q.client_visible,'Share the request with the client before writing to them',409);
 await atomic(db,actor,[...matterGuard(db,actor,q.matter_id),stmt(db,'INSERT INTO s_request_notes(id,request_id,upload_id,side,author_email,body,at) VALUES(?,?,?,?,?,?,?)',id(),q.id,body.uploadId?text(body.uploadId,'Upload',100):null,'staff',actor.email,text(body.body,'Clarification',2000),now()),audit(db,actor,'document_request.clarified',q.id,'{}',{matterId:q.matter_id})]);
 return requestState(db,actor,q.matter_id);
}
export async function reviewUpload(db:D1Database,actor:Actor,requestId:string,body:Data) {
 human(actor);need(actor,'owner','lawyer');const q=await stmt(db,'SELECT * FROM s_document_requests WHERE id=?',requestId).first<Data>();insist(q,'Request not found',404);const m=await matter(db,actor,q.matter_id);
 insist(q.status==='open','This request is already received',409);
 const u=await stmt(db,"SELECT * FROM s_request_uploads WHERE id=? AND request_id=? AND review='submitted'",text(body.uploadId,'Upload',100),q.id).first<Data>();insist(u,'Submitted upload not found',404);
 scanTextAttachment(u.name,decode(u.content_base64));
 const note=body.note===undefined||body.note===''?'':text(body.note,'Note',2000),at=now();
 const reviewGuard=guard(db,"EXISTS(SELECT 1 FROM s_document_requests WHERE id=? AND status='open') AND EXISTS(SELECT 1 FROM s_request_uploads WHERE id=? AND review='submitted')",q.id,u.id);
 if(body.decision==='deficient'){
  insist(note,'Explain what is missing so the client can correct it');
  await atomic(db,actor,[...matterGuard(db,actor,m.id),reviewGuard,stmt(db,"UPDATE s_request_uploads SET review='deficient',reviewed_by=?,reviewed_at=?,review_note=? WHERE id=? AND review='submitted'",actor.email,at,note,u.id),stmt(db,'INSERT INTO s_request_notes(id,request_id,upload_id,side,author_email,body,at) VALUES(?,?,?,?,?,?,?)',id(),q.id,u.id,'staff',actor.email,note,at),audit(db,actor,'document_request.deficient',q.id,JSON.stringify({uploadId:u.id,note}),{matterId:m.id})]);
 }else{
  insist(body.decision==='accept','Choose accept or deficient');
  const {documentId,writes}=await documentSaveWrites(db,actor,m.id,{name:u.name,mime:u.mime,contentBase64:u.content_base64,visibility:'matter'});
  await atomic(db,actor,[reviewGuard,...writes,...stopRequestReminders(db,q.id,'accepted',at),stopPortalEvidenceChase(db,q.id,'Accepted'),
   stmt(db,"UPDATE s_request_uploads SET review='accepted',reviewed_by=?,reviewed_at=?,review_note=?,document_id=?,content_base64='' WHERE id=? AND review='submitted'",actor.email,at,note,documentId,u.id),
   stmt(db,"UPDATE s_document_requests SET status='received',document_id=?,received_version=1,received_by=?,received_at=? WHERE id=? AND status='open'",documentId,actor.email,at,q.id),audit(db,actor,'document_request.accepted',q.id,JSON.stringify({uploadId:u.id,documentId,sha256:u.sha256}),{matterId:m.id})]);
 }
 return requestState(db,actor,m.id);
}
// Portal side: a matter's readers (never a payer) see requests shared with them and upload originals.
async function reader(db:D1Database,actor:Actor,matterId:string) {
 human(actor);need(actor,'client');insist(await stmt(db,`SELECT ${portalAccess('?',readerKinds)} ok`,actor.email,matterId).first<Data>().then(r=>r?.ok),'Matter not found',404);
}
export async function portalRequests(db:D1Database,actor:Actor,matterId:string) {await reader(db,actor,matterId);return {requests:await bundle(db,matterId,true,actor.email)};}
async function visible(db:D1Database,actor:Actor,requestId:string) {
 human(actor);need(actor,'client');const q=await stmt(db,`SELECT q.* FROM ${joinedRequests} WHERE q.id=? AND ${visibleRequest}`,requestId,actor.email,actor.email).first<Data>();insist(q,'Request not found',404);return q;
}
export async function portalUpload(db:D1Database,actor:Actor,requestId:string,body:Data) {
 const q=await visible(db,actor,requestId);insist(q.status==='open','This request is already received',409);
 const bytes=decode(body.contentBase64),name=text(body.name,'File name',200),sha=await digest(bytes),at=now();
 scanTextAttachment(name,bytes);
 insist((await stmt(db,"SELECT COUNT(*) n FROM s_request_uploads WHERE request_id=?",q.id).first<Data>())!.n<10,'This request already has ten uploads; ask the firm to continue',409);
 await atomic(db,actor,[guard(db,`EXISTS(SELECT 1 FROM ${joinedRequests} WHERE q.id=? AND ${visibleRequest} AND q.status='open') AND (SELECT COUNT(*) FROM s_request_uploads WHERE request_id=?)<10`,q.id,actor.email,actor.email,q.id),
  stmt(db,'INSERT INTO s_request_uploads(id,request_id,uploader_email,name,mime,size,sha256,content_base64,uploaded_at) VALUES(?,?,?,?,?,?,?,?,?)',id(),q.id,actor.email,name,mediaType(bytes),bytes.length,sha,body.contentBase64,at),audit(db,actor,'document_request.uploaded',q.id,JSON.stringify({name,sha256:sha,size:bytes.length}),{matterId:q.matter_id})]);
 return portalRequests(db,actor,q.matter_id);
}
export async function portalNote(db:D1Database,actor:Actor,requestId:string,body:Data) {
 const q=await visible(db,actor,requestId);
 await atomic(db,actor,[guard(db,`EXISTS(SELECT 1 FROM ${joinedRequests} WHERE q.id=? AND ${visibleRequest})`,q.id,actor.email,actor.email),stmt(db,'INSERT INTO s_request_notes(id,request_id,upload_id,side,author_email,body,at) VALUES(?,?,?,?,?,?,?)',id(),q.id,null,'client',actor.email,text(body.body,'Message',2000),now()),audit(db,actor,'document_request.client_note',q.id,'{}',{matterId:q.matter_id})]);
 return portalRequests(db,actor,q.matter_id);
}
