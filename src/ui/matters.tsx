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
import {useEffect,useRef,useState} from 'react';
import {api,Empty,Field,Form,type Row,type Run} from './common';
export function Matters({state,selected,choose,run,tick,go,sourceAnchor,view,setView,openBills}:{openBills:()=>void;view:string;setView:(page:string)=>void;sourceAnchor?:string;state:Row;selected:string;choose:(v:string)=>void;run:Run;tick:number;go:(tab:string)=>void}){
 const [search,setSearch]=useState<Row>(),[review,setReview]=useState<Row|null>(),[detail,setDetail]=useState<Row>(),[query,setQuery]=useState('');
 const [detailError,setDetailError]=useState('');
 const practiceNames=new Map<string,string>((state.practiceAreas??[]).map((practice:Row)=>[practice.code,practice.name]));
 const practiceLabel=(code:string)=>[code,practiceNames.get(code)].filter(Boolean).join(' · ');
 const needle=query.trim().toLowerCase();
 const matchingMatters=state.matters.filter((m:Row)=>[m.title,m.matter_number,m.client,m.practice_code,practiceNames.get(m.practice_code)].join(' ').toLowerCase().includes(needle));
 useEffect(()=>{let active=true;setDetail(undefined);setDetailError('');if(selected)api('/matters/'+selected).then(d=>{if(active)setDetail(d);}).catch(e=>{if(active)setDetailError(e.message);});return()=>{active=false;};},[selected,tick]);
 const staff=['owner','lawyer','assistant'].includes(state.actor.role);
 const counsel=['owner','lawyer'].includes(state.actor.role);
 const summary=useRef<HTMLElement>(null);
 const pages=['Register','Stages','Timeline & evidence','Workflows',...(staff?['Client work']:[]),'Contacts',...(state.actor.role!=='trust_officer'?['Intake']:[])];
 const registerSearch=useRef<HTMLInputElement>(null);
 // A phone can reach the end of the register before the selected detail arrives.
 useEffect(()=>{
  const panel=summary.current;
  if(panel&&document.activeElement===panel&&window.matchMedia('(max-width: 900px)').matches){
   panel.scrollIntoView({block:'start'});
  }
 },[detail]);
 const inspectMatch=(id:string)=>{
  choose(id);
  setView('Register');
  requestAnimationFrame(()=>summary.current?.focus());
 };
 const origin=useRef<HTMLButtonElement|null>(null);
 const backToRegister=()=>{
  const row=origin.current;
  if(row?.isConnected&&row.getAttribute('aria-current')==='true')row.focus();
  else registerSearch.current?.focus();
 };
 return <>
 <div className="view-switch" role="group" aria-label="Matter views">
  <label className="view-label">Matter view
  <select className="compact-view" value={view} onChange={e=>setView(e.target.value)}>
   {view==='Open'&&<option value="Open">Conflict search</option>}
   {pages.map(page=><option key={page}>{page}</option>)}
  </select></label>
  {pages.map(page=><button key={page} aria-pressed={view===page} onClick={()=>setView(page)}>{page}</button>)}
  {counsel&&<button className="open-matter" aria-pressed={view==='Open'} onClick={()=>setView('Open')}><span aria-hidden="true">+ </span>Open a matter</button>}
 </div>
 <div hidden={view!=='Register'}>
 <div className="case-desk">
 <section className="panel register">
  <div className="section-title"><h2>Matter register</h2><span className="badge" aria-live="polite">{needle?`${matchingMatters.length} of ${state.matters.length} shown`:`${matchingMatters.length} ${matchingMatters.length===1?'matter':'matters'}`}</span></div>
  <label>Find a matter<input ref={registerSearch} type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={`Name, matter number or ${practiceAreaLabel.toLowerCase()}`}/></label>
  <div className="matter-list">
  {matchingMatters.map((m:Row)=><button key={m.id} className={'record '+(selected===m.id?'current':'')} aria-current={selected===m.id?true:undefined} onClick={event=>{origin.current=event.currentTarget;inspectMatch(m.id);}}>
   <strong><b>{m.matter_number}</b> {m.title}</strong>
   <span>{m.client} · {m.adverse}</span>
   {m.practice_code&&<span>{practiceLabel(m.practice_code)}</span>}
  </button>)}
  {!matchingMatters.length&&<Empty>{state.matters.length?'No matters match your search.':'No matters yet. Start with a conflict search.'}</Empty>}
  </div>
 </section>
 <section className="panel case-summary" tabIndex={-1} ref={summary} aria-label="Selected matter">
  <p className="eyebrow">Current matter</p>
  {!selected&&<Empty>Choose a matter in the register.</Empty>}
  {selected&&!detail&&(detailError?<p role="alert">{detailError}</p>:<p aria-live="polite">Opening matter…</p>)}
  {detail&&detail.matter.id===selected&&<div className="detail"><h2>{detail.matter.title}</h2>
  <div className="case-links">
   <button className="quiet return-register" onClick={backToRegister}>Back to register</button>
   {['Documents','Tasks','Time & bills'].filter(t=>staff||t==='Time & bills'&&state.actor.role==='billing').map(t=>
    <button key={t} className="quiet" onClick={()=>go(t)}>{t}</button>)}
  </div><dl><dt>Matter number</dt><dd>{detail.matter.matter_number}</dd><dt>Client number</dt><dd>{detail.matter.client_number}</dd><dt>{practiceAreaLabel}</dt><dd>{practiceLabel(detail.matter.practice_code)||'—'}</dd><dt>Client</dt><dd>{detail.matter.client}</dd><dt>Adverse party</dt><dd>{detail.matter.adverse}</dd><dt>Conflict conclusion</dt><dd>{detail.matter.review_note}</dd><dt>Reviewed by</dt><dd>{detail.matter.opened_by}</dd></dl><section aria-label="Recorded engagement restrictions">{detail.conflictTerms?.restrictions?.length>0&&<><h4>Engagement restrictions</h4><ul>{detail.conflictTerms.restrictions.map((r:string,i:number)=><li key={i}>{r}</li>)}</ul><p>Acknowledged by {detail.conflictTerms.acknowledged_by}</p></>}{['owner','lawyer'].includes(state.actor.role)&&detail.exclusions?.map((e:Row)=><article className="record" key={e.email}><p>{e.email}: {e.restriction}</p><Form label="Remove exclusion" submit={d=>run(()=>api('/matters/'+selected+'/restrictions/remove',{...d,email:e.email}),'Engagement exclusion removed')}><Field label="Restriction removal reason" name="reason"/></Form></article>)}</section><details><summary>Recorded conflict search</summary><p>{detail.conflict.at}</p><ConflictReview search={detail.conflict} choose={inspectMatch}/></details>{state.actor.role==='owner'&&<details className="access"><summary>Matter access · {detail.access.length}</summary>{detail.access.map((a:Row)=><p key={a.email}>{a.email}{a.email!==state.actor.email&&<button className="quiet" onClick={()=>run(()=>api('/matters/'+selected+'/access',{email:a.email,remove:true}),'Access removed')}>Remove</button>}</p>)}<Form label="Grant access" submit={d=>run(()=>api('/matters/'+selected+'/access',d),'Matter access granted')}><Field label="Firm member" name="email"><select name="email" required>{state.members.filter((m:Row)=>m.active).map((m:Row)=><option key={m.email} value={m.email}>{m.name}</option>)}</select></Field></Form></details>}</div>}
 </section>
 </div>
 </div>
 <div hidden={view!=='Open'} className="opening">
 {['owner','lawyer'].includes(state.actor.role)&&<section className="panel"><h2>Open a matter</h2><SavedConflicts run={run} tick={tick} resume={(s,r)=>{setSearch(s);setReview(r);}}/><p>Search clients, adverse parties and known aliases. Review possible matches before recording your conclusion.</p><Form label="Run conflict search" submit={d=>run(async()=>setSearch(await api('/conflicts',d)),'Search recorded. Review the results below.')}><Field name="client" label="Client name"/><Field name="adverse" label="Adverse party name"/><Field name="aliases" label="Additional names or aliases (separate with ;)" required={false}/></Form>{search&&<div className="review"><ConflictReview search={search} choose={inspectMatch}/><ConflictDisposition search={search} run={run} onSaved={setReview}/><Form label="Open reviewed matter" submit={d=>run(async()=>{const m=await api('/matters',{...d,conflictId:search.id,confirmed:d.confirmed==='on',restrictionsAcknowledged:d.restrictionsAcknowledged==='on'});inspectMatch(m.id);setSearch(undefined);setQuery('');},'Matter opened with recorded conflict review')}>{Boolean(review?.restrictions?.length)&&<label className="check"><input type="checkbox" name="restrictionsAcknowledged" required/>I will comply with the recorded engagement restrictions.</label>}<Field name="title" label="Matter title"/><Field name="clientNumber" label="Client number (optional for a new client)" required={false}/><Field name="practiceCode" label={practiceAreaLabel}><select name="practiceCode" aria-label={practiceAreaLabel}><option value="">No practice area</option>{state.firm?.practiceAreas.map((p:Row)=><option key={p.code} value={p.code}>{p.code} · {p.name}</option>)}</select></Field><Field name="reviewNote" label="Review conclusion and any conflict clearance"/><label className="check"><input type="checkbox" name="confirmed" required/>I reviewed these results and am authorized to open this matter.</label></Form></div>}</section>}
 </div>
 <div hidden={view!=='Stages'}><div className="grid">
 <MatterBoard state={state} choose={choose} run={run} tick={tick}/><MatterStages matterId={selected} state={state} run={run} tick={tick}/><MatterFields matterId={selected} state={state} run={run} tick={tick}/><MatterLifecycle matterId={selected} actor={state.actor} run={run} tick={tick}/>
 </div></div>
 <div hidden={view!=='Timeline & evidence'}>
 {!selected&&<Empty>Choose a matter to see its timeline.</Empty>}
 <div className="grid">
 <MatterTimeline matterId={selected} state={state} run={run} tick={tick} go={tab=>{if(tab==='Time & bills')openBills();else go(tab);}}/><MatterEvidence key={selected} matterId={selected} actor={state.actor} run={run} tick={tick}/>{['owner','lawyer','assistant'].includes(state.actor.role)&&<ImportedMatterHistory matterId={selected} run={run} tick={tick}/>}
 </div></div>
 <div hidden={view!=='Client work'}>
 {!selected&&<Empty>Choose a matter to see client work.</Empty>}
 <div className="grid">
 <MatterUpdates matterId={selected} state={state} run={run} tick={tick} focusId={sourceAnchor?.startsWith('matter-update-')?sourceAnchor:undefined}/><ClientShares matterId={selected} state={state} run={run} tick={tick}/><StaffRequests matterId={selected} state={state} run={run} tick={tick}/><Correspondence focusId={sourceAnchor} matterId={selected} actor={state.actor} run={run} tick={tick}/><StaffThreads matterId={selected} state={state} run={run} tick={tick}/>
 </div></div>
 <div hidden={view!=='Workflows'}><Workflows matterId={selected} actor={state.actor} run={run} tick={tick}/></div>
 <div hidden={view!=='Contacts'}><Contacts run={run} tick={tick}/></div>
 <div hidden={view!=='Intake'}><div className="grid">
 <Leads state={state} run={run} tick={tick}/><IntakeAdmin state={state} run={run} tick={tick}/><Consultations state={state} run={run} tick={tick}/>{state.actor.role==='owner'&&<FollowupSettings run={run} tick={tick}/>}
 </div></div>
 </>;
}
