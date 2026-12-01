import {human,insist,matter,need,stmt,type Actor,type Data} from './model';
import {accessGuard,guard} from './trust-guards';
import {documentAccess,visibleDocument} from './documents';
import {parseGrants} from './custom-roles';
import {allows,gateGrants} from './role-areas';

export async function responsibleUpdateCounsel(db:D1Database,actor:Actor,matterId:string){
 human(actor);need(actor,'owner','lawyer');await matter(db,actor,matterId);
 gateGrants(actor,'POST','/api/satchel/matters/'+matterId+'/matter-updates');
 insist(await stmt(db,'SELECT 1 FROM s_matter_stage_profiles WHERE matter_id=? AND lawyer_email=?',matterId,actor.email).first(),'Only current responsible counsel may approve or schedule a matter update',403);
}
export function responsibleUpdateCounselGuards(db:D1Database,actor:Actor,matterId:string){
 return [
  guard(db,`EXISTS(SELECT 1 FROM oa_operators o LEFT JOIN s_members m ON m.email=o.email
   LEFT JOIN s_custom_roles r ON r.id=m.custom_role_id WHERE o.id=? AND o.email=? AND o.status='active'
    AND (o.role='owner' OR (m.active=1 AND m.role='lawyer' AND (m.custom_role_id IS NULL OR
     (json_extract(r.permissions,'$.contacts')='write' AND json_extract(r.permissions,'$.documents')='write'
      AND json_extract(r.permissions,'$.billing')='write')))))`,actor.id,actor.email),
  guard(db,'EXISTS(SELECT 1 FROM s_matter_stage_profiles WHERE matter_id=? AND lawyer_email=?)',matterId,actor.email)
 ];
}
export async function currentUpdateCounsel(db:D1Database,u:Data):Promise<Actor>{
 const o=await stmt(db,'SELECT o.*,m.role member_role,m.active,r.permissions FROM oa_operators o LEFT JOIN s_members m ON m.email=o.email LEFT JOIN s_custom_roles r ON r.id=m.custom_role_id WHERE o.id=?',u.approved_counsel_id).first<Data>();
 insist(o?.status==='active'&&(o.role==='owner'||o.active===1),'Approving counsel is no longer active',409);
 const actor:Actor={id:o.id,email:o.email,name:o.display_name,role:o.role==='owner'?'owner':o.member_role,channel:'person',...(o.role!=='owner'&&o.permissions?{grants:parseGrants(o.permissions)}:{})};
 insist(u.approved_by===actor.email,'The approving identity changed',409);await responsibleUpdateCounsel(db,actor,u.matter_id);return actor;
}
export async function visibleMatterUpdate(db:D1Database,actor:Actor,updateId:string){
 human(actor);need(actor,'owner','lawyer','assistant');
 const u=await stmt(db,'SELECT * FROM s_matter_updates WHERE id=?',updateId).first<Data>();insist(u,'Matter update not found',404);
 await matter(db,actor,u.matter_id);await visibleDocument(db,actor,u.source_document_id);
 if(u.previous_deadline_id){const previous=await stmt(db,'SELECT document_id FROM s_deadlines WHERE id=?',u.previous_deadline_id).first<Data>();if(previous?.document_id)await visibleDocument(db,actor,previous.document_id);}
 return u;
}
export function updateVisibleSources(actor:Actor){
 const access=documentAccess(actor);
 if(!['owner','lawyer','assistant'].includes(actor.role)||!allows(actor,'contacts','read')||!allows(actor,'documents','read')||!allows(actor,'billing','read'))return {sql:'0',params:[]};
 return {sql:`EXISTS(SELECT 1 FROM s_documents d WHERE d.id=u.source_document_id AND ${access.sql})
  AND (u.previous_deadline_id IS NULL OR EXISTS(SELECT 1 FROM s_deadlines p LEFT JOIN s_documents d ON d.id=p.document_id
   WHERE p.id=u.previous_deadline_id AND (p.document_id IS NULL OR (${access.sql}))))`,params:[...access.params,...access.params]};
}
export function updateSourceGuards(db:D1Database,actor:Actor,u:Data){
 const access=documentAccess(actor);
 const checks=[accessGuard(db,actor,u.matter_id),guard(db,"EXISTS(SELECT 1 FROM s_matters WHERE id=? AND lifecycle_status='open')",u.matter_id)];
 if(u.cited_deadline_revision){
  // A promise follow-up cites the order as it appeared in the earlier approved
  // update. The order may have changed or its deadline been completed since then.
  checks.push(guard(db,`EXISTS(SELECT 1 FROM s_matter_update_promise_slips s
   JOIN s_matter_update_promises p ON p.id=s.promise_id
   JOIN s_matter_updates original ON original.id=p.update_id
   WHERE s.draft_id=? AND original.status='approved' AND original.matter_id=? AND original.deadline_id=?
    AND original.source_revision=? AND original.source_document_id=? AND original.source_version=?
    AND original.source_digest=? AND original.source_citation=?)`,u.id,u.matter_id,u.deadline_id,
   u.cited_deadline_revision,u.source_document_id,u.source_version,u.source_digest,u.source_citation));
 }else{
  checks.push(guard(db,"EXISTS(SELECT 1 FROM s_deadlines WHERE id=? AND revision=? AND status='confirmed')",u.deadline_id,u.source_revision));
 }
 const currentVersion=u.cited_deadline_revision?'':'AND d.current_version=v.version';
 checks.push(guard(db,`EXISTS(SELECT 1 FROM s_documents d JOIN s_document_versions v ON v.document_id=d.id
  WHERE d.id=? AND d.matter_id=? AND v.version=? AND v.sha256=? AND v.content_base64 IS NOT NULL
   AND d.erased_at IS NULL ${currentVersion} AND ${access.sql})`,u.source_document_id,u.matter_id,u.source_version,u.source_digest,...access.params));
 if(u.previous_deadline_id)checks.push(guard(db,`EXISTS(SELECT 1 FROM s_deadlines t LEFT JOIN s_documents d ON d.id=t.document_id WHERE t.id=? AND t.matter_id=? AND t.confirmed_at IS NOT NULL AND (t.document_id IS NULL OR (${access.sql})))`,u.previous_deadline_id,u.matter_id,...access.params));
 return checks;
}
export function updateAuthorityGuards(db:D1Database,actor:Actor,u:Data){return [...updateSourceGuards(db,actor,u),...responsibleUpdateCounselGuards(db,actor,u.matter_id),guard(db,"EXISTS(SELECT 1 FROM s_matter_updates WHERE id=? AND status='approved' AND approved_counsel_id=? AND revision=?)",u.id,actor.id,u.revision)];}
