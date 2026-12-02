import type { AgentEvent, ResourceContext } from '../../modules/agent-door/index.ts'
import { authorizedDelegation } from '../agent-authority.ts'
import { gateGrants, requireArea } from '../role-areas.ts'
import { stmt } from '../model.ts'
import { actor } from './native.ts'
import { matterResource, proposalResource } from './tools.ts'

export const isDecisionEvent=(type:string)=>['approval.pending','approval.decided','review.flagged'].includes(type)

export async function savedDecision(db:D1Database,type:string,id:string){
 const table=type==='review.flagged'?'agent_door_reviews':'agent_door_approvals'
 const row=await stmt(db,'SELECT saved FROM '+table+' WHERE id=?',id).first<{saved:string}>()
 return row && JSON.parse(row.saved)
}

// Base also checks approval/reviewer membership. A sponsor can have several
// agents, each admitted to different matters and sources.
export async function allowEvent(event:AgentEvent,ctx:ResourceContext){
 if(!isDecisionEvent(event.type))return true
 const saved=await savedDecision(ctx.db,event.type,event.uri.split('/').at(-1)!)
 if(!saved?.principal || saved.principal.agent.id!==ctx.agent.id || saved.principal.person.id!==ctx.person.id)return false
 try{
  const who=await actor(ctx)
  if(saved.tool==='resources/read'){
   const uri=saved.summary.uri
   const resource=[matterResource,proposalResource].find(r=>typeof uri==='string' && uri.startsWith(r.uriTemplate.split('{')[0]))
   return !!resource && ctx.scopes.includes(resource.scope) && !!await resource.read(uri,ctx)
  }
  const preparePrefix='satchel.proposal.prepare_'
  const preparing=saved.tool.startsWith(preparePrefix)
  // Settlement demands are delegation-bound too: re-check the delegation and the documents area as the tool does.
  const demand=saved.tool==='satchel.demand.prepare'?'write':saved.tool==='satchel.demand.read_source'?'read':null
  // Any other Satchel tool fails closed; Base's own tools keep Base's checks.
  if(saved.tool!=='satchel.matter.context' && !preparing && !demand)return !saved.tool.startsWith('satchel.')
  const action=demand?'prepare-demand':preparing?'prepare-'+saved.tool.slice(preparePrefix.length):'context'
  if(!ctx.scopes.includes(demand==='write'||preparing?'satchel:prepare':'satchel:context'))return false
  const id=saved.summary?.nativeTarget?.id ?? saved.args?.delegationId ?? saved.summary?.arguments?.delegationId
  if(!id)return false
  const grant=await authorizedDelegation(ctx.db,who,id,action)
  if(demand)requireArea(who,'documents',demand)
  gateGrants(who,'GET','/api/satchel/agent/matters/'+grant.matter_id)
  return true
 }catch(error){
  if(error instanceof Error && ('status' in error || error.name==='ToolRefusal'))return false
  throw error
 }
}
