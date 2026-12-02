import {matterGuard} from './documents';
import {guard} from './trust-guards';
import {atomic,audit,human,id,insist,need,matter,now,rows,stmt,text,type Actor,type Data} from './model';
// FIRM-002 client role: a client member reaches only the matters the principal explicitly shares with them.
// CLIENT-001: each grant has a kind. Clients and co-clients read what is shared; a payer reads only issued invoices; a
// delegate acts for one named client and has access only while that client's grant and their own are both active.
export const portalKinds=['client','co_client','payer','delegate'] as const;
export const readerKinds=['client','co_client','delegate'];
const representedKinds=['client','co_client'];
const activeClient="EXISTS(SELECT 1 FROM s_members WHERE email=? AND role='client' AND active=1)";
const activeDelegate="EXISTS(SELECT 1 FROM s_portal_grants WHERE id=? AND kind='delegate' AND revoked_at IS NULL)";
const latestReplacement=(formerGrant:string)=>`FROM s_portal_replacements r WHERE r.former_grant_id=${formerGrant}
 ORDER BY r.revision DESC,r.recorded_at DESC,r.id DESC LIMIT 1`;

function eligibleGrant(fromMatter:string,kinds:readonly string[],emailSql='?',grantIdSql?:string,allowLegacyGrant=false){
 return `FROM s_portal_grants g JOIN s_matters portal_matter ON portal_matter.id=g.matter_id
  JOIN s_members reader ON reader.email=g.email AND reader.active=1 AND reader.role='client'
  WHERE g.email=${emailSql} ${fromMatter} ${grantIdSql?`AND g.id=${grantIdSql}`:''} AND g.revoked_at IS NULL
  ${allowLegacyGrant?`AND NOT EXISTS(SELECT 1 FROM s_portal_grants previous
   WHERE previous.matter_id=g.matter_id AND previous.email=g.email AND previous.revoked_at IS NOT NULL)`:''}
  AND g.kind IN (${kinds.map(k=>`'${k}'`).join(',')})
  AND (g.kind<>'delegate' OR EXISTS(
   SELECT 1 FROM s_portal_grants p JOIN s_members represented ON represented.email=p.email AND represented.active=1 AND represented.role='client'
   WHERE p.email=g.delegate_of AND p.matter_id=g.matter_id AND p.revoked_at IS NULL AND p.kind IN('client','co_client')
  ))
  AND NOT EXISTS(SELECT 1 FROM s_ethical_walls w WHERE w.matter_id=portal_matter.id AND w.dissolved_at IS NULL)`;
}
export function portalAccess(matterSql:string,kinds:readonly string[],emailSql='?',grantIdSql?:string){
 return `EXISTS(SELECT 1 ${eligibleGrant('AND g.matter_id='+matterSql,kinds,emailSql,grantIdSql)})`;
}
export function sharedItemAccess(matterSql:string,grantId?:string){
 // A pre-upgrade URL can only act under an uninterrupted grant. After any
 // withdrawal, the client must open the item from the current portal view.
 return `EXISTS(SELECT 1 ${eligibleGrant('AND g.matter_id='+matterSql,readerKinds,'?',grantId===undefined?undefined:'?',grantId===undefined)})`;
}
export async function currentReaderGrant(db:D1Database,actor:Actor,matterId:string,grantId?:string){
 const grant=await stmt(db,`SELECT g.id ${eligibleGrant('AND g.matter_id=?',readerKinds,'?',grantId===undefined?undefined:'?')}`,
  actor.email,matterId,...(grantId===undefined?[]:[grantId])).first<{id:string}>();
 insist(grant,'Matter not found',404);
 return grant.id;
}
export async function portalState(db:D1Database,actor:Actor){
 human(actor);need(actor,'client');
 return {grants:await rows(db,`SELECT g.id,g.matter_id matterId,g.kind,g.granted_at grantedAt,
  CASE WHEN g.kind<>'payer' THEN portal_matter.matter_number END matterNumber,CASE WHEN g.kind<>'payer' THEN portal_matter.title END title,
  CASE WHEN g.kind<>'payer' THEN portal_matter.lifecycle_status END status
  ${eligibleGrant('',portalKinds)} ORDER BY g.granted_at,g.id`,actor.email)};
}
export async function matterPortal(db:D1Database,actor:Actor,matterId:string){
 human(actor);need(actor,'owner');await matter(db,actor,matterId);
 const grants=await rows(db,`SELECT id,email,kind,delegate_of delegateOf,granted_by grantedBy,granted_at grantedAt,reason,
  revoked_by revokedBy,revoked_at revokedAt,revoke_reason revokeReason,
  CASE WHEN revoked_at IS NULL THEN (SELECT json_object('id',r.id,'delegateOf',r.delegate_of,'reason',r.reason)
   ${latestReplacement('g.id')}) END replacement
  FROM s_portal_grants g WHERE matter_id=? ORDER BY granted_at,id`,matterId);
 return {grants:grants.map(g=>({...g,replacement:g.replacement?JSON.parse(g.replacement):null}))};
}
export async function grantPortal(db:D1Database,actor:Actor,matterId:string,body:Data){
 human(actor);need(actor,'owner');const m=await matter(db,actor,matterId),email=text(body.email,'Client email',254).toLowerCase(),reason=text(body.reason,'Reason for sharing',1000);
 insist(await stmt(db,`SELECT ${activeClient} ok`,email).first<Data>().then(r=>r?.ok),'Choose an active client member of the firm',404);
 const kind=body.kind===undefined?'client':String(body.kind);insist((portalKinds as readonly string[]).includes(kind),'Choose client, co-client, payer or delegate');
 let delegateOf:string|null=null;
 if(kind==='delegate'){delegateOf=text(body.delegateOf,'Client the delegate acts for',254).toLowerCase();insist(delegateOf!==email,'A delegate acts for someone else');insist(await stmt(db,"SELECT 1 FROM s_portal_grants WHERE email=? AND matter_id=? AND revoked_at IS NULL AND kind IN('client','co_client')",delegateOf,m.id).first(),'A delegate acts for a client who holds an active grant on this matter',404);}
 else insist(body.delegateOf===undefined||body.delegateOf===null||body.delegateOf==='','Only a delegate acts for another client');
 const grantId=id();
 await atomic(db,actor,[...matterGuard(db,actor,m.id),guard(db,activeClient,email),...(delegateOf?[guard(db,portalAccess('?',representedKinds),delegateOf,m.id)]:[]),stmt(db,'INSERT INTO s_portal_grants(id,email,matter_id,granted_by,granted_at,reason,kind,delegate_of) VALUES(?,?,?,?,?,?,?,?)',grantId,email,m.id,actor.email,now(),reason,kind,delegateOf),audit(db,actor,'portal.granted',grantId,JSON.stringify({email,matterId:m.id,kind,delegateOf}),{matterId:m.id})]);
 return matterPortal(db,actor,m.id);
}

export async function recordPortalReplacement(db:D1Database,actor:Actor,grantId:string,body:Data){
 human(actor);need(actor,'owner');
 const former=await stmt(db,"SELECT * FROM s_portal_grants WHERE id=? AND kind='delegate' AND revoked_at IS NULL",grantId).first<Data>();
 insist(former,'Active delegate grant not found',404);
 const m=await matter(db,actor,former.matter_id);
 const delegateOf=text(body.delegateOf,'Client the delegate will act for',254).toLowerCase();
 const reason=text(body.reason,'Reason for replacing access',1000),replacementId=id();
 insist(delegateOf!==former.email,'A delegate acts for someone else');
 insist(await stmt(db,`SELECT ${portalAccess('?',representedKinds)} ok`,delegateOf,m.id).first<Data>().then(r=>r?.ok),
  'A delegate acts for a client who holds an active grant on this matter',404);
 await atomic(db,actor,[
  ...matterGuard(db,actor,m.id),guard(db,activeDelegate,grantId),guard(db,activeClient,former.email),
  guard(db,portalAccess('?',representedKinds),delegateOf,m.id),
  stmt(db,`INSERT INTO s_portal_replacements(id,former_grant_id,delegate_of,reason,recorded_by,recorded_at,revision)
   SELECT ?,?,?,?,?,?,COALESCE(MAX(revision),0)+1 FROM s_portal_replacements WHERE former_grant_id=?`,
   replacementId,grantId,delegateOf,reason,actor.email,now(),grantId),
  audit(db,actor,'portal.replacement_recorded',grantId,JSON.stringify({replacementId,delegateOf,reason}),{matterId:m.id}),
 ]);
 return matterPortal(db,actor,m.id);
}

export async function grantPortalReplacement(db:D1Database,actor:Actor,replacementId:string,body:Data){
 human(actor);need(actor,'owner');
 const reviewed=await stmt(db,`SELECT r.former_grant_id,r.delegate_of,r.reason,g.email,g.matter_id,g.revoked_at
  FROM s_portal_replacements r JOIN s_portal_grants g ON g.id=r.former_grant_id WHERE r.id=?`,replacementId).first<Data>();
 insist(reviewed,'Recorded replacement not found',404);
 const m=await matter(db,actor,reviewed.matter_id);
 insist(body.confirmed===true,'Confirm the reviewed replacement before granting access');
 insist(!reviewed.revoked_at,'The former grant is no longer active',409);
 const formerId=reviewed.former_grant_id,successorId=id(),at=now();
 const detail={replacementId,formerId,successorId,email:reviewed.email,matterId:m.id,kind:'delegate',delegateOf:reviewed.delegate_of};
 await atomic(db,actor,[
  ...matterGuard(db,actor,m.id),guard(db,activeDelegate,formerId),guard(db,activeClient,reviewed.email),
  guard(db,portalAccess('?',representedKinds),reviewed.delegate_of,m.id),
  guard(db,`?=(SELECT r.id ${latestReplacement('?')})`,replacementId,formerId),
  stmt(db,'UPDATE s_portal_grants SET revoked_by=?,revoked_at=?,revoke_reason=? WHERE id=?',
   actor.email,at,'Replaced by a reviewed delegate grant',formerId),
  stmt(db,"INSERT INTO s_portal_grants(id,email,matter_id,granted_by,granted_at,reason,kind,delegate_of) VALUES(?,?,?,?,?,?,'delegate',?)",
   successorId,reviewed.email,m.id,actor.email,at,reviewed.reason,reviewed.delegate_of),
  audit(db,actor,'portal.revoked',formerId,JSON.stringify(detail),{matterId:m.id}),
  audit(db,actor,'portal.granted',successorId,JSON.stringify(detail),{matterId:m.id}),
 ]);
 return matterPortal(db,actor,m.id);
}
export async function revokePortal(db:D1Database,actor:Actor,grantId:string,body:Data){
 human(actor);need(actor,'owner');const g=await stmt(db,'SELECT * FROM s_portal_grants WHERE id=? AND revoked_at IS NULL',grantId).first<Data>();insist(g,'Active portal grant not found',404);
 await matter(db,actor,g.matter_id);const reason=text(body.reason,'Reason for withdrawing',1000);
 await atomic(db,actor,[
  ...matterGuard(db,actor,g.matter_id),
  guard(db,'EXISTS(SELECT 1 FROM s_portal_grants WHERE id=? AND revoked_at IS NULL)',g.id),
  stmt(db,'UPDATE s_portal_grants SET revoked_by=?,revoked_at=?,revoke_reason=? WHERE id=?',actor.email,now(),reason,g.id),
  audit(db,actor,'portal.revoked',g.id,JSON.stringify({email:g.email,matterId:g.matter_id}),{matterId:g.matter_id}),
 ]);
 return matterPortal(db,actor,g.matter_id);
}
