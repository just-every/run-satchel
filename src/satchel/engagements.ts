import {decode,filingOriginalStatements} from './documents';
import {matterStorageGuard} from './document-uploads';
import {gateEngagement,savedConflictSearches} from './conflict-dispositions';
import {hourlyAgreement,hourlyVersion,type EngagementSigner} from './engagement-pdf';
import {downloadArtifact,inkwellConnection,providerId,readEnvelope,sendEnvelope,type InkwellBindings} from './inkwell';
import {engagementConversion,visibleLead,visibleLeadSql,visibleParams} from './leads';
import {atomic,audit,digest,Fault,human,id,insist,integer,need,now,rows,stmt,text,type Actor,type Data} from './model';
import {requireProviderReview} from './providers';
import {requireArea} from './role-areas';
import {guard} from './trust-guards';

type Store=InkwellBindings & {DB:D1Database};
const replaceable=['draft','declined','expired','voided'];
const sameName=(a:string,b:string)=>a.trim().replace(/\s+/g,' ').toLowerCase()===b.trim().replace(/\s+/g,' ').toLowerCase();
const latest=(db:D1Database,leadId:string)=>stmt(db,'SELECT * FROM s_engagements WHERE lead_id=? ORDER BY version DESC LIMIT 1',leadId).first<Data>();
const scopedLead=(db:D1Database,actor:Actor,leadId:string,revision:string)=>guard(db,
 `EXISTS(SELECT 1 FROM s_leads l WHERE l.id=? AND l.revision=? AND ${visibleLeadSql})`,leadId,revision,...visibleParams(actor));
const latestIs=(db:D1Database,leadId:string,revision:string|null)=>guard(db,
 '(SELECT revision FROM s_engagements WHERE lead_id=? ORDER BY version DESC LIMIT 1) IS ?',leadId,revision);
const envelopeTitle=(row:Data)=>row.title+' ['+row.id+']';
const checkable=(row:Data)=>row.status==='uncertain'||(row.status==='sending'&&Date.now()-Date.parse(row.sent_at)>20_000);
const unusedSearch='NOT EXISTS(SELECT 1 FROM s_matters WHERE conflict_id=?)';
const permittedLetter=`(e.matter_id IS NOT NULL OR NOT EXISTS(
 SELECT 1 FROM (
  SELECT json_extract(e.terms,'$.sendRestrictions.excludedStaff') AS excluded
  UNION ALL
  SELECT r.excluded_staff FROM s_conflict_reviews r WHERE r.id=(
   SELECT id FROM s_conflict_reviews WHERE search_id=e.conflict_id ORDER BY sequence DESC LIMIT 1)
  UNION ALL
  SELECT d.excluded_staff FROM s_conflict_routes r JOIN s_conflict_route_decisions d ON d.id=(
   SELECT id FROM s_conflict_route_decisions WHERE referral_id=r.id ORDER BY sequence DESC LIMIT 1) WHERE r.search_id=e.conflict_id
 ) policy JOIN json_each(policy.excluded) staff WHERE staff.value=?))`;

async function requireLetterAccess(db:D1Database,actor:Actor,agreementId:string) {
 insist(await stmt(db,`SELECT 1 FROM s_engagements e WHERE e.id=? AND ${permittedLetter}`,agreementId,actor.email).first(),
  'Engagement letter not found',404);
}
function counsel(actor:Actor,write=false) {
 human(actor);need(actor,'owner','lawyer');
 requireArea(actor,'contacts',write?'write':'read');
 requireArea(actor,'documents',write?'write':'read');
 requireArea(actor,'rates','all');
}

function view(row:Data) {
 const {attorneyRateCents,paralegalRateCents,scope}=JSON.parse(row.terms);
 const signedAt=JSON.parse(row.signed_at);
 return {id:row.id,revision:row.revision,version:row.version,templateVersion:row.template_version,title:row.title,
  status:checkable(row)?'uncertain':row.status,conflictId:row.conflict_id,preparedBy:row.prepared_by,
  attorneyRateCents,paralegalRateCents,scope,signers:JSON.parse(row.signers).map((s:EngagementSigner,i:number)=>({...s,signedAt:signedAt[i]})),
  providerId:row.provider_id,providerReply:row.provider_reply,checkedAt:row.checked_at,matterId:row.matter_id,
  signedDocumentId:row.signed_document_id,certificateDocumentId:row.certificate_document_id};
}

function reviewedParties(search:Data,lead:Data,payerName:string) {
 insist(sameName(search.client,lead.name),'The reviewed client must match the lead',409);
 insist((JSON.parse(search.queries) as string[]).slice(2).some(q=>sameName(q,payerName)),
  'Include the payer name among the additional names in the conflict search',409);
}

async function clearance(db:D1Database,actor:Actor,lead:Data,searchId:string,payerName:string) {
 const search=await stmt(db,'SELECT * FROM s_conflicts WHERE id=? AND actor=?',searchId,actor.email).first<Data>();
 insist(search,'Choose a conflict search you reviewed',404);
 insist((await stmt(db,'SELECT '+unusedSearch+' AS available',searchId).first<Data>())?.available,
  'This conflict search already cleared another matter. Run a new search.',409);
 const result=await gateEngagement(db,actor,search);
 reviewedParties(search,lead,payerName);
 insist(result.reviewId,'Record counsel disposition on the conflict search first',409);
 insist(!result.excludedStaff.includes(actor.email),'The engagement restriction excludes you from this matter',403);
 return {search,...result};
}

function clearanceGuards(db:D1Database,c:Awaited<ReturnType<typeof clearance>>) {
 return [...c.guards,
  guard(db,unusedSearch,c.search.id),
  guard(db,'(SELECT party_revision FROM s_meta WHERE id=1)=? AND NOT EXISTS(SELECT 1 FROM s_conflict_policy_disposals WHERE search_id=?)',
   c.search.party_revision,c.search.id),
  guard(db,`EXISTS(SELECT 1 FROM s_conflict_reviews r WHERE r.id=(SELECT id FROM s_conflict_reviews WHERE search_id=? ORDER BY sequence DESC LIMIT 1)
   AND r.id=? AND NOT EXISTS(SELECT 1 FROM s_conflict_disposals WHERE waiver_id=r.waiver_id))`,c.search.id,c.reviewId)];
}

async function approvedRestrictions(c:Awaited<ReturnType<typeof clearance>>) {
 return {
  restrictions:await Promise.all(c.restrictions.map(digest)),
  excludedStaff:c.excludedStaff,
  screened:Boolean(c.screenCustodian),
 };
}

function signer(name:string,value:unknown):EngagementSigner {
 const email=text(value,'Signer email',254).toLowerCase();
 insist(/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email),'Use a valid address for each signer');
 return {name,email};
}

export async function engagementState(db:D1Database,actor:Actor,leadId:string) {
 counsel(actor);const lead=await visibleLead(db,actor,leadId);
 const versions=await rows(db,`SELECT e.* FROM s_engagements e WHERE e.lead_id=? AND ${permittedLetter} ORDER BY e.version DESC`,leadId,actor.email);
 const {searches}=lead.status==='open'?await savedConflictSearches(db,actor,true):{searches:[]};
 return {agreements:versions.map(view),searches:searches.filter(s=>sameName(s.client,lead.name))};
}

export async function prepareEngagement(env:Store,actor:Actor,leadId:string,b:Data) {
 counsel(actor,true);
 const db=env.DB,lead=await visibleLead(db,actor,leadId),previous=await latest(db,leadId);
 if(previous)await requireLetterAccess(db,actor,previous.id);
 insist(lead.status==='open'&&(!previous||replaceable.includes(previous.status)),'This lead already has an active engagement letter',409);
 insist((b.revision??null)===(previous?.revision??null),'The engagement letter changed. Review the current version.',409);
 const title=text(b.title,'Agreement title',150);
 const signers=[signer(lead.name,b.clientEmail),signer(text(b.payerName,'Payer name',200),b.payerEmail)];
 insist(signers[0].email!==signers[1].email,'Use distinct addresses for the two signers');
 const terms={attorneyRateCents:integer(b.attorneyRateCents,'Attorney hourly rate',1),
  paralegalRateCents:integer(b.paralegalRateCents,'Paralegal hourly rate'),scope:text(b.scope,'Scope and additional terms',6000)};
 const c=await clearance(db,actor,lead,text(b.conflictId,'Conflict search'),signers[1].name);
 const firm=(await stmt(db,'SELECT name FROM s_firm WHERE id=1').first<Data>())?.name;
 insist(firm,'Set your firm name before preparing an engagement letter',409);
 const connection=inkwellConnection(env),agreementId=id(),version=(previous?.version??0)+1,at=now();
 const {pdfBase64,fields}=await hourlyAgreement(title,firm,c.search.adverse,signers,terms,at,agreementId);
 const originalSha256=await digest(decode(pdfBase64));
 await atomic(db,actor,[scopedLead(db,actor,leadId,lead.revision),latestIs(db,leadId,previous?.revision??null),...clearanceGuards(db,c),
  stmt(db,`INSERT INTO s_engagements(id,lead_id,version,template_version,conflict_id,prepared_by,created_at,title,terms,signers,original_sha256,original_base64,provider_origin,status,revision)
   VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'draft',?)`,agreementId,leadId,version,hourlyVersion,c.search.id,actor.email,at,title,JSON.stringify({...terms,fields}),JSON.stringify(signers),originalSha256,pdfBase64,connection.origin,id()),
  ...(previous?.status==='draft'?[stmt(db,'UPDATE s_engagements SET original_base64=NULL WHERE id=?',previous.id)]:[]),
  audit(db,actor,'engagement.prepared',agreementId,JSON.stringify({leadId,version,originalSha256,conflictId:c.search.id}))]);
 return view((await latest(db,leadId))!);
}

export async function engagementPreview(db:D1Database,actor:Actor,leadId:string,agreementId:string) {
 counsel(actor);await visibleLead(db,actor,leadId);
 const row=await stmt(db,`SELECT e.original_base64,e.original_sha256 FROM s_engagements e WHERE e.lead_id=? AND e.id=? AND ${permittedLetter}`,
  leadId,agreementId,actor.email).first<Data>();
 insist(row?.original_base64,'Engagement preview is unavailable',404);
 const bytes=decode(row.original_base64);
 insist(await digest(bytes)===row.original_sha256,'The agreement preview failed its fingerprint check',503);
 return new Response(bytes,{headers:{'content-type':'application/pdf','content-disposition':'attachment; filename="engagement-letter.pdf"',
  'cache-control':'no-store','x-content-type-options':'nosniff','content-security-policy':"sandbox; default-src 'none'",
  'x-satchel-original-sha256':row.original_sha256}});
}

export async function requestEngagement(env:Store,actor:Actor,leadId:string,b:Data) {
 counsel(actor,true);
 const db=env.DB,lead=await visibleLead(db,actor,leadId),row=await latest(db,leadId);
 insist(row?.status==='draft'&&lead.status==='open'&&b.revision===row.revision,'Review the current draft before requesting signatures',409);
 insist(row.prepared_by===actor.email,'Only the counsel who prepared this draft can send it',403);
 insist(b.confirmed===true,'Approve the exact engagement letter and both signers');
 const c=await clearance(db,actor,lead,row.conflict_id,JSON.parse(row.signers)[1].name);
 insist(!c.restrictions.length||b.restrictionsAcknowledged===true,'Acknowledge the recorded engagement restrictions before sending',409);
 await requireProviderReview(db,'inkwell');
 const connection=inkwellConnection(env);
 insist(connection.origin===row.provider_origin,'The Inkwell installation changed. Prepare a new version.',409);
 insist(await digest(decode(row.original_base64))===row.original_sha256,'The approved PDF failed its fingerprint check',503);
 const attempt=id(),at=now(),policy=await approvedRestrictions(c);
 await atomic(db,actor,[scopedLead(db,actor,leadId,lead.revision),latestIs(db,leadId,row.revision),...clearanceGuards(db,c),
  stmt(db,"UPDATE s_engagements SET status='sending',sent_at=?,provider_reply=NULL,revision=?,terms=json_set(terms,'$.sendRestrictions',json(?)) WHERE id=?",
   at,attempt,JSON.stringify(policy),row.id),
  audit(db,actor,'engagement.send_claimed',row.id,JSON.stringify({reviewId:c.reviewId,originalSha256:row.original_sha256}))]);
 let externalId:string|null=null,reply='No confirmed response',status='uncertain';
 try {
  const response=await sendEnvelope(connection,{commandId:row.id,status:'sent',title:envelopeTitle(row),filename:'engagement-letter.pdf',
   pdfBase64:row.original_base64,
   signers:(JSON.parse(row.signers) as EngagementSigner[]).map((s,i)=>({...s,order:i+1})),
   fields:JSON.parse(row.terms).fields});
  externalId=response.id??null;
  reply='HTTP '+response.http;
  if(externalId)status='pending';
  else if([400,401,403,404,422,429].includes(response.http))status='draft';
 } catch(error) {
  // A lost or invalid receipt may have followed a successful send.
  if(error instanceof Fault)reply=error.message;
 }
 await atomic(db,actor,[latestIs(db,leadId,attempt),
  stmt(db,'UPDATE s_engagements SET provider_id=?,status=?,provider_reply=?,revision=? WHERE id=?',externalId,status,reply,id(),row.id),
  audit(db,actor,'engagement.send_result',row.id,JSON.stringify({leadId,providerId:externalId,status,reply}))]);
 await visibleLead(db,actor,leadId);
 return view((await latest(db,leadId))!);
}

export async function checkEngagement(env:Store,actor:Actor,leadId:string,b:Data) {
 counsel(actor,true);
 const db=env.DB,lead=await visibleLead(db,actor,leadId),row=await latest(db,leadId);
 insist(row&&row.id===b.agreementId,'Choose the current engagement letter',409);
 await requireLetterAccess(db,actor,row.id);
 if(['complete','filed','declined','voided'].includes(row.status))return view(row);
 insist(['open','lost'].includes(lead.status)&&(row.status==='pending'||row.status==='expired'||checkable(row)),
  'Send the approved agreement before checking signatures',409);
 await requireProviderReview(db,'inkwell');
 const connection=inkwellConnection(env);
 insist(connection.origin===row.provider_origin,'Reconnect the original Inkwell installation to check this envelope',409);
 const externalId=row.provider_id??providerId(b.providerId);
 const record=await readEnvelope(connection,externalId),expected:EngagementSigner[]=JSON.parse(row.signers);
 insist(record.originalSha256===row.original_sha256&&record.title===envelopeTitle(row)&&Array.isArray(record.signers)&&
  record.signers.length===expected.length&&expected.every((s,i)=>s.email===record.signers[i]?.email&&s.name===record.signers[i]?.name),
  'Inkwell returned a different agreement or signer list',409);
 const signedAt=record.signers.map((s:Data)=>s.signedAt??null),known=JSON.parse(row.signed_at);
 insist(signedAt.every((v:unknown,i:number)=>(v===null||typeof v==='string'&&Number.isFinite(Date.parse(v)))&&(!known[i]||v===known[i])),
  'Inkwell returned inconsistent signature evidence',502);
 insist(!signedAt[1]||(signedAt[0]&&Date.parse(signedAt[0])<=Date.parse(signedAt[1])),
  'Inkwell returned signatures out of the approved order',502);
 const status=record.status==='completed'?'complete':['declined','expired','voided'].includes(record.status)?record.status:'pending';
 insist(status!=='pending'||['prepared','awaiting_signature','in_progress'].includes(record.status),'Inkwell returned an unknown envelope status',502);
 if(status==='complete')insist(signedAt.every(Boolean),'Both Inkwell signers must sign before completion',409);
 const artifacts=status==='complete'?await Promise.all([
  downloadArtifact(connection,externalId,'signed',record.signedSha256),
  downloadArtifact(connection,externalId,'certificate',record.certificateSha256)
 ]):[];
 const checked=now();
 try {
  await atomic(db,actor,[scopedLead(db,actor,leadId,lead.revision),latestIs(db,leadId,row.revision),
   stmt(db,'UPDATE s_engagements SET provider_id=?,status=?,signed_at=?,checked_at=?,provider_reply=?,completed_at=?,revision=? WHERE id=?',
    externalId,status,JSON.stringify(signedAt),checked,record.status,status==='complete'?checked:null,id(),row.id),
   ...artifacts.map(a=>stmt(db,'INSERT INTO s_engagement_artifacts VALUES(?,?,?,?,?)',row.id,a.kind,a.size,a.sha256,a.contentBase64)),
   audit(db,actor,'engagement.checked',row.id,JSON.stringify({leadId,providerId:externalId,status,signedAt,files:artifacts.map(({kind,sha256})=>({kind,sha256}))}))]);
 } catch(error) {
  if(!(error instanceof Fault)||error.status!==409)throw error;
  await visibleLead(db,actor,leadId);
  const current=await latest(db,leadId);
  if(current&&current.id===row.id&&current.revision!==row.revision)return view(current);
  throw error;
 }
 return view((await latest(db,leadId))!);
}

export async function engagementOpening(db:D1Database,actor:Actor,b:Data,search:Data,matterId:string,at:string) {
 const unengaged=guard(db,'NOT EXISTS(SELECT 1 FROM s_engagements WHERE conflict_id=? AND status<>\'filed\')',search.id);
 if(b.engagementLeadId===undefined) {
  insist(!await stmt(db,"SELECT 1 FROM s_engagements WHERE conflict_id=? AND status<>'filed'",search.id).first(),
   'Open this engaged matter from its lead after both signatures are complete',409);
  return {before:[unengaged],after:[]};
 }
 counsel(actor,true);
 const lead=await visibleLead(db,actor,text(b.engagementLeadId,'Engagement lead'));
 const row=await latest(db,lead.id);
 insist(row&&row.id===b.agreementId&&row.status==='complete'&&lead.status==='open',
  'Both signatures and the verified completion packet are required to open an engaged matter',409);
 await requireLetterAccess(db,actor,row.id);
 const c=await clearance(db,actor,lead,search.id,JSON.parse(row.signers)[1].name);
 const original=await stmt(db,'SELECT adverse,queries FROM s_conflicts WHERE id=?',row.conflict_id).first<Data>();
 const freshNames=JSON.parse(c.search.queries) as string[];
 insist(original&&sameName(search.adverse,original.adverse)&&
  (JSON.parse(original.queries) as string[]).every(name=>freshNames.some(fresh=>sameName(name,fresh))),
  'The current search must cover the same adverse party and every name reviewed for the signed engagement',409);
 const approved=JSON.parse(row.terms).sendRestrictions as Awaited<ReturnType<typeof approvedRestrictions>>|undefined;
 if(approved){
  const current=await approvedRestrictions(c);
  insist(approved.restrictions.every(r=>current.restrictions.includes(r))&&
   approved.excludedStaff.every(email=>current.excludedStaff.includes(email))&&(!approved.screened||current.screened),
   'The current clearance must carry forward the restrictions approved before sending',409);
 }
 const artifacts=await rows(db,'SELECT * FROM s_engagement_artifacts WHERE engagement_id=?',row.id);
 insist(artifacts.length===2,'The signed PDF and certificate are required',409);
 const files=await Promise.all(artifacts.map(async a=>{
  const bytes=decode(a.content_base64);
  insist(bytes.length===a.size&&await digest(bytes)===a.sha256,'The retained Inkwell packet failed its fingerprint check',503);
  return {id:id(),name:a.kind==='signed'?'Signed engagement letter.pdf':'Engagement completion certificate.pdf',
   kind:a.kind,size:a.size,sha256:a.sha256,contentBase64:a.content_base64};
 }));
 return {before:[scopedLead(db,actor,lead.id,lead.revision),latestIs(db,lead.id,row.revision),...clearanceGuards(db,c)],after:[
  matterStorageGuard(db,matterId,files.reduce((sum,f)=>sum+f.size,0)),
  ...files.flatMap(file=>filingOriginalStatements(db,actor,matterId,file,at,{source:'inkwell',engagementId:row.id,providerId:row.provider_id})),
  ...engagementConversion(db,actor,lead,matterId,at),
  stmt(db,`UPDATE s_engagements SET status='filed',matter_id=?,signed_document_id=?,certificate_document_id=?,original_base64=NULL,
   terms=json_remove(terms,'$.fields','$.scope','$.sendRestrictions'),revision=? WHERE id=?`,matterId,files.find(f=>f.kind==='signed')!.id,files.find(f=>f.kind==='certificate')!.id,id(),row.id),
  stmt(db,'DELETE FROM s_engagement_artifacts WHERE engagement_id=?',row.id),
  audit(db,actor,'engagement.filed',row.id,JSON.stringify({leadId:lead.id,providerId:row.provider_id,files:files.map(({id,kind,sha256})=>({id,kind,sha256}))}),{matterId})
 ]};
}
