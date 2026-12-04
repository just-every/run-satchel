import {practiceAreaLabel} from '../identity';
import {ImportedMatterHistory} from './migration';
import {Correspondence} from './correspondence';
import {MatterUpdates} from './matter-updates';
import {MatterEvidence} from './matter-evidence';
import {SavedConflicts} from './saved-conflicts';
import {ConflictDisposition} from './conflict-disposition';
import {ConflictReview} from './conflict-review';
import {MatterLifecycle} from './matter-lifecycle';
import {Workflows} from './workflows';
import {IntakeAdmin} from './intake-admin';
import {starterIntakePath} from '../satchel/intake-link';
import {Consultations} from './consultations';
import {MatterTimeline} from './timeline';
import {ClientShares} from './client-shares';
import {StaffThreads} from './portal-threads';
import {StaffRequests} from './client-requests';
import {FollowupSettings} from './followups';
import {Leads} from './leads';
import {MatterBoard} from './matter-board';
import {MatterStages} from './matter-stages';
import {MatterFields} from './matter-fields';
import {Contacts} from './contacts';
import {useEffect,useState} from 'react';
import {api,Empty,Field,Form,type Row,type Run} from './common';
export function Matters({state,selected,choose,run,tick,go,sourceAnchor}:{sourceAnchor?:string;state:Row;selected:string;choose:(v:string)=>void;run:Run;tick:number;go?:(tab:string)=>void}){
 const [search,setSearch]=useState<Row>(),[review,setReview]=useState<Row|null>(),[detail,setDetail]=useState<Row>(),[query,setQuery]=useState('');
 const practiceNames=new Map<string,string>((state.practiceAreas??[]).map((practice:Row)=>[practice.code,practice.name]));
 const practiceLabel=(code:string)=>[code,practiceNames.get(code)].filter(Boolean).join(' · ');
 const needle=query.trim().toLowerCase();
 const matchingMatters=state.matters.filter((m:Row)=>[m.title,m.matter_number,m.client,m.practice_code,practiceNames.get(m.practice_code)].join(' ').toLowerCase().includes(needle));
 useEffect(()=>{let active=true;setDetail(undefined);if(selected)api('/matters/'+selected).then(d=>{if(active)setDetail(d);}).catch(()=>{});return()=>{active=false;};},[selected,tick]);
 return <div className="grid">
  {state.starterIntake&&<section className="panel"><h2>New client inquiries</h2><p><a href={starterIntakePath}>Open public inquiry form</a> · <a href="#lead-pipeline">Review leads</a></p></section>}
  <section className="panel"><h2>Matter register</h2><label>Find a matter<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={`Name, matter number or ${practiceAreaLabel.toLowerCase()}`}/></label>
  {matchingMatters.map((m:Row)=><button key={m.id} className={'record '+(selected===m.id?'current':'')} onClick={()=>choose(m.id)}>
   <strong>{m.matter_number} · {m.title}</strong>
   <span>{m.client} · {m.adverse}</span>
   {m.practice_code&&<span>{practiceLabel(m.practice_code)}</span>}
  </button>)}
  {!matchingMatters.length&&<Empty>{state.matters.length?'No matters match your search.':'No matters yet. Start with a conflict search.'}</Empty>}{detail&&<div className="detail"><h3>{detail.matter.title}</h3><dl><dt>Matter number</dt><dd>{detail.matter.matter_number}</dd><dt>Client number</dt><dd>{detail.matter.client_number}</dd><dt>{practiceAreaLabel}</dt><dd>{practiceLabel(detail.matter.practice_code)||'—'}</dd><dt>Client</dt><dd>{detail.matter.client}</dd><dt>Adverse party</dt><dd>{detail.matter.adverse}</dd><dt>Conflict conclusion</dt><dd>{detail.matter.review_note}</dd><dt>Reviewed by</dt><dd>{detail.matter.opened_by}</dd></dl><section aria-label="Recorded engagement restrictions">{detail.conflictTerms?.restrictions?.length>0&&<><h4>Engagement restrictions</h4><ul>{detail.conflictTerms.restrictions.map((r:string,i:number)=><li key={i}>{r}</li>)}</ul><p>Acknowledged by {detail.conflictTerms.acknowledged_by}</p></>}{['owner','lawyer'].includes(state.actor.role)&&detail.exclusions?.map((e:Row)=><article className="record" key={e.email}><p>{e.email}: {e.restriction}</p><Form label="Remove exclusion" submit={d=>run(()=>api('/matters/'+selected+'/restrictions/remove',{...d,email:e.email}),'Engagement exclusion removed')}><Field label="Restriction removal reason" name="reason"/></Form></article>)}</section><details><summary>Recorded conflict search</summary><p>{detail.conflict.at}</p><ConflictReview search={detail.conflict} choose={choose}/></details>{state.actor.role==='owner'&&<><h3>Matter access</h3>{detail.access.map((a:Row)=><p key={a.email}>{a.email}{a.email!==state.actor.email&&<button className="quiet" onClick={()=>run(()=>api('/matters/'+selected+'/access',{email:a.email,remove:true}),'Access removed')}>Remove</button>}</p>)}<Form label="Grant access" submit={d=>run(()=>api('/matters/'+selected+'/access',d),'Matter access granted')}><Field label="Firm member" name="email"><select name="email" required>{state.members.filter((m:Row)=>m.active).map((m:Row)=><option key={m.email} value={m.email}>{m.name}</option>)}</select></Field></Form></>}</div>}</section>{['owner','lawyer'].includes(state.actor.role)&&<section className="panel"><h2>Open a matter</h2><SavedConflicts run={run} tick={tick} resume={(s,r)=>{setSearch(s);setReview(r);}}/><p>Search clients, adverse parties and known aliases. Review possible matches before recording your conclusion.</p><Form label="Run conflict search" submit={d=>run(async()=>setSearch(await api('/conflicts',d)),'Search recorded. Review the results below.')}><Field name="client" label="Client name"/><Field name="adverse" label="Adverse party name"/><Field name="aliases" label="Additional names or aliases (separate with ;)" required={false}/></Form>{search&&<div className="review"><ConflictReview search={search} choose={choose}/><ConflictDisposition search={search} run={run} onSaved={setReview}/><Form label="Open reviewed matter" submit={d=>run(async()=>{const m=await api('/matters',{...d,conflictId:search.id,confirmed:d.confirmed==='on',restrictionsAcknowledged:d.restrictionsAcknowledged==='on'});choose(m.id);setSearch(undefined);},'Matter opened with recorded conflict review')}>{Boolean(review?.restrictions?.length)&&<label className="check"><input type="checkbox" name="restrictionsAcknowledged" required/>I will comply with the recorded engagement restrictions.</label>}<Field name="title" label="Matter title"/><Field name="clientNumber" label="Client number (optional for a new client)" required={false}/><Field name="practiceCode" label={practiceAreaLabel}><select name="practiceCode" aria-label={practiceAreaLabel}><option value="">No practice area</option>{state.firm?.practiceAreas.map((p:Row)=><option key={p.code} value={p.code}>{p.code} · {p.name}</option>)}</select></Field><Field name="reviewNote" label="Review conclusion and any conflict clearance"/><label className="check"><input type="checkbox" name="confirmed" required/>I reviewed these results and am authorized to open this matter.</label></Form></div>}</section>}{['owner','lawyer','assistant'].includes(state.actor.role)&&<ImportedMatterHistory matterId={selected} run={run} tick={tick}/>}<MatterBoard state={state} choose={choose} run={run} tick={tick}/><MatterStages matterId={selected} state={state} run={run} tick={tick}/><MatterFields matterId={selected} state={state} run={run} tick={tick}/><MatterLifecycle matterId={selected} actor={state.actor} run={run} tick={tick}/><MatterTimeline matterId={selected} state={state} run={run} tick={tick} go={go}/><MatterEvidence key={selected} matterId={selected} actor={state.actor} run={run} tick={tick}/><MatterUpdates matterId={selected} state={state} run={run} tick={tick} focusId={sourceAnchor?.startsWith('matter-update-')?sourceAnchor:undefined}/><ClientShares matterId={selected} state={state} run={run} tick={tick}/><StaffRequests matterId={selected} state={state} run={run} tick={tick}/><Correspondence focusId={sourceAnchor} matterId={selected} actor={state.actor} run={run} tick={tick}/><StaffThreads matterId={selected} state={state} run={run} tick={tick}/><Workflows matterId={selected} actor={state.actor} run={run} tick={tick}/><IntakeAdmin state={state} run={run} tick={tick}/><Consultations state={state} run={run} tick={tick}/>{state.actor.role==='owner'&&<FollowupSettings run={run} tick={tick}/>}<Leads state={state} run={run} tick={tick}/><Contacts run={run} tick={tick}/></div>;
}
