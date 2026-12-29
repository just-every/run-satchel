import type { AgentEvent, Principal, ResourceContext } from '../../modules/agent-door/index.ts'
import { authorizedDelegation } from '../agent-authority.ts'
import { gateGrants, requireArea } from '../role-areas.ts'
import { stmt } from '../model.ts'
import { actor } from './native.ts'
import { matterResource, proposalResource } from './tools.ts'

export const isDecisionEvent=(type:string)=>['approval.pending','approval.decided','review.flagged'].includes(type)

export async function savedDecision(db:D1Database,type:string,id:string){
 const review=type==='review.flagged'
 const table=review?'agent_door_reviews':'agent_door_approvals'
 const row=await stmt(db,`SELECT json_extract(r.saved,'$.principal') principal,
  json_extract(r.saved,'$.tool') tool,json_extract(r.saved,'$.decision_id') decisionId,
  b.kind,b.target_id targetId,b.matter_id matterId FROM ${table} r
  LEFT JOIN s_agent_decision_targets b ON b.family=? AND b.id=r.id
  WHERE r.id=? AND json_valid(r.saved) AND json_type(r.saved,'$.tombstone') IS NULL
  AND json_type(r.saved,'$.principal')='object'
  ${review?"AND json_type(r.saved,'$.reviewers')='array'":''}`,review?'review':'approval',id)
  .first<{principal:string,tool:string,decisionId:string,kind:string|null,targetId:string|null,matterId:string|null}>()
 if(!row || typeof row.tool!=='string' || !row.tool || !row.decisionId)return null
 const principal:Principal=JSON.parse(row.principal)
 if(!principal.person?.id || !principal.agent?.id || !Array.isArray(principal.scopes) || principal.scopes.some(scope=>typeof scope!=='string'))return null
 return {...row,principal}
}

// Base also checks approval/reviewer membership. A sponsor can have several
// agents, each admitted to different matters and sources.
export async function allowEvent(event:AgentEvent,ctx:ResourceContext){
 if(!isDecisionEvent(event.type))return true
 if(typeof event.uri!=='string')return false
 const id=event.uri.split('/').at(-1)
 if(!id || !event.uri.endsWith('/agents/'+(event.type==='review.flagged'?'reviews':'approvals')+'/'+id))return false
 const saved=await savedDecision(ctx.db,event.type,id)
 if(!saved || saved.decisionId!==event.decision_id || saved.principal.agent.id!==ctx.agent.id || saved.principal.person.id!==ctx.person.id)return false
 // A notification can contradict the native link, never supply a missing one.
 if(event.matterUri!==undefined && (!saved.matterId || event.matterUri!=='satchel://matters/'+saved.matterId))return false
 try{
  if(saved.tool==='resources/read'){
   // The binding identifies what to re-read. Only the native reader can
   // authorize it now, especially a proposal within a still-visible matter.
   const resource=saved.kind==='matter'?matterResource:saved.kind==='proposal'?proposalResource:null
   if(!resource || !saved.targetId || !ctx.scopes.includes(resource.scope))return false
   return !!await resource.read(resource.uriTemplate.replace('{id}',saved.targetId),ctx)
  }
  const who=await actor(ctx)
  const preparePrefix='satchel.proposal.prepare_'
  const preparing=saved.tool.startsWith(preparePrefix)
  // Settlement demands are delegation-bound too: re-check the delegation and the documents area as the tool does.
  const demand=saved.tool==='satchel.demand.prepare'?'write':saved.tool==='satchel.demand.read_source'?'read':null
  // Any other Satchel tool fails closed; Base's own tools keep Base's checks.
  if(saved.tool!=='satchel.matter.context' && !preparing && !demand)return !saved.kind && !saved.tool.startsWith('satchel.')
  const action=demand?'prepare-demand':preparing?'prepare-'+saved.tool.slice(preparePrefix.length):'context'
  if(!ctx.scopes.includes(demand==='write'||preparing?'satchel:prepare':'satchel:context'))return false
  if(!saved.targetId || (saved.kind!=='delegation' && saved.kind!=='argument'))return false
  const grant=await authorizedDelegation(ctx.db,who,saved.targetId,action)
  if(demand)requireArea(who,'documents',demand)
  gateGrants(who,'GET','/api/satchel/agent/matters/'+grant.matter_id)
  return true
 }catch(error){
  if(error instanceof Error && ('status' in error || error.name==='ToolRefusal'))return false
  throw error
 }
}
