import {identity,workspaceLabel} from '../identity';
import {PrebillRuns} from './prebill-runs';
import {BulkWork} from './bulk-work';
import {Timesheet} from './timesheet';
import {Trust} from './trust';
import { useEffect,useState,useRef } from 'react';
import {useLocation} from '@tanstack/react-router';
import { api, type Row,type Run } from './common';
import { Matters } from './matters';
import { Billing } from './billing';
import { Documents } from './documents';
import { Deadlines } from './deadlines';
import { Calendar } from './calendar';
import { Agenda } from './agenda';
import { Tasks } from './tasks';
import { StaffReminderDefaults, StaffReminders } from './staff-reminders';
import { Workload } from './workload';
import { MoveIn } from './move-in';
import { Team } from './team';
import { Proposals } from './proposals';
import { Firm } from './firm';
import { Reports } from './reports';
import { ClientPortal } from './client-portal';
import { FirmSearch } from './search';
import { ReportSchedules } from './report-schedules';
const sourceTabs:Record<string,string>={request:'Matters',task:'Tasks',deadline:'Deadlines',chronology:'Documents'};
const groups=[
 ['Practice','Matters','Time & bills','Documents'],
 ['Schedule','Tasks','Deadlines','Calendar','Reminders'],
 ['Oversight','Preparations','Trust','Reports'],
 ['Administration','Firm','Team & safety','Move in'],
];
const tabs=groups.flatMap(([, ...items])=>items).filter(item=>item!=='Reports');
export function Workspace(){
 const [state,setState]=useState<Row>(),[tab,setTab]=useState('Matters'),[selected,setSelected]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[tick,setTick]=useState(0);
 const [searchCitation,setSearchCitation]=useState<Row>(),[sourceAnchor,setSourceAnchor]=useState('');
 const [matterView,setMatterView]=useState('Register'),[billingView,setBillingView]=useState('');
 const first=useRef(true),[client,setClient]=useState<Row>();
 const search=useLocation({select:location=>location.searchStr});
 const remindersLink=new URLSearchParams(search).get('reminders')==='1';
 const signInHref=remindersLink?'/signin?returnTo=%2Fapp%3Freminders%3D1':'/signin';
 const reload=async()=>{
  const me=await api('/me');
  if(me.role==='client'){setClient(me);return;}
  const data=await api('/state');
  const permittedMatter=(matter:string)=>data.matters.some((m:Row)=>m.id===matter);
  if(first.current){
   first.current=false;
   const query=new URLSearchParams(window.location.search),matter=query.get('matter')??'';
   const source=query.get('source')??'',record=query.get('record')??'';
   if(data.actor.role==='billing')setTab('Time & bills');
   if(!data.firm&&data.actor.role==='owner')setTab('Firm');
   if(remindersLink)setTab('Reminders');
   if(['owner','lawyer','assistant'].includes(data.actor.role)&&Object.hasOwn(sourceTabs,source)&&record&&permittedMatter(matter)){
    if(source==='request')setMatterView('Client work');
    setTab(sourceTabs[source]);setSelected(matter);
    const reveal=()=>{
     const target=document.getElementById(source+'-'+record);
     if(!target)return false;
     target.scrollIntoView({block:'start'});target.focus({preventScroll:true});return true;
    };
    if(!reveal()){
     const observer=new MutationObserver(()=>{if(reveal())observer.disconnect();});
     observer.observe(document.querySelector('main')!,{childList:true,subtree:true});
     window.setTimeout(()=>observer.disconnect(),5000);
    }
   }
  }
  setState(data);setSelected(previous=>permittedMatter(previous)?previous:(data.matters[0]?.id??''));setTick(t=>t+1);
 };
 useEffect(()=>{reload().catch(e=>setError(e.message));},[]);
 const run:Run=async(job,message='Saved')=>{setError('');setNotice('');setBusy(true);try{await job();await reload();setNotice(message);}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 const actor=state?.actor;
 const visibleTabs=actor&&['owner','lawyer'].includes(actor.role)?[...tabs,'Reports']:actor?.role==='billing'?['Matters','Time & bills','Reminders','Firm']:actor?.role==='accountant'?['Matters','Reminders','Trust']:tabs;
 const heading=useRef<HTMLHeadingElement>(null);
 const sections=useRef<HTMLDialogElement>(null);
 useEffect(()=>{
  const phone=window.matchMedia('(max-width:700px)');
  const resize=()=>{if(!phone.matches&&sections.current?.open){
   sections.current.close();
   heading.current?.focus();
  }};
  phone.addEventListener('change',resize);
  return ()=>phone.removeEventListener('change',resize);
 },[]);
 const openPromiseFollowup=(matterId:string,draftId:string)=>{
  setMatterView('Client work');setSelected(matterId);setSourceAnchor('matter-update-'+draftId);setTab('Matters');
 };
 const openSection=(section:string)=>{
  setTab(section);
  requestAnimationFrame(()=>heading.current?.focus());
 };
 const openBills=(id:string)=>{
  setSelected(id);
  setBillingView('Bills');
  openSection('Time & bills');
 };
 const billingOnly=actor?.role==='billing';
 const billingPage=billingView||(billingOnly?'Bills':'Time');
 const billingPages=[
  ...(!billingOnly?['Time']:[]),'Bills','Entries & expenses',
  ...(['owner','lawyer','billing'].includes(actor?.role)?['Prebill runs']:[]),
  'Rates & rules',...(['owner','lawyer','trust_officer'].includes(actor?.role)?['Settlements']:[]),
  ...(!billingOnly?['Import']:[])
 ];
 const sectionButton=(name:string)=>
  <button disabled={!state} className={name===tab?'selected':''} key={name} aria-current={name===tab?'page':undefined} onClick={()=>{
   setNotice('');setError('');setSourceAnchor('');setMatterView('Register');setBillingView('');
   if(sections.current?.open){
    sections.current.close();
    openSection(name);
   }else setTab(name);
  }}>{name}</button>;
 const sectionGroups=groups.map(([label,...items])=>{
  const links=items.filter(item=>visibleTabs.includes(item));
  return links.length>0&&<div className="nav-group" role="group" aria-label={label} key={label}>
   <span aria-hidden="true">{label}</span>
   {links.map(sectionButton)}
  </div>;
 });
 if(client)return <ClientPortal me={client}/>;
 return <div className="workspace" aria-busy={busy}><header><a className="brand" href="/app"><img src={identity.mark} alt=""/><span data-rer-name>{identity.deployment}</span></a><span>{workspaceLabel}</span>{state&&<FirmSearch matters={state.matters} tick={tick} open={item=>{if(item.matterId)setSelected(item.matterId);setSearchCitation(item.citation);setSourceAnchor(item.recordAnchor??'');if(item.tab==='Matters')setMatterView(item.recordAnchor?'Client work':item.type==='Contacts'?'Contacts':item.type==='Notes'?'Timeline & evidence':'Register');
  if(item.tab==='Time & bills')setBillingView('Bills');
  setTab(item.tab);setError('');setNotice(`Opened ${item.type}: ${item.title}`);}}/>}<a href={signInHref}>Sign in</a></header><div className="layout"><nav aria-label="Workspace">
 <div className="quick-sections">
  {visibleTabs.slice(0,2).map(sectionButton)}
  <button className="all-sections" disabled={!state} aria-haspopup="dialog" aria-controls="sections" onClick={()=>sections.current?.showModal()}>
   <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.6"><path d="M1 3h14M1 8h14M1 13h14"/></svg>
   All sections
  </button>
 </div>
 <dialog id="sections" ref={sections} aria-labelledby="sections-title">
  <div className="section-title"><h2 id="sections-title">All sections</h2>
   <button className="close-sections" onClick={()=>sections.current?.close()}>Close</button>
  </div>
  {sectionGroups}
 </dialog>
 <div className="sidebar-sections">{sectionGroups}</div>
 <p className="boundary">USD bill preparation.<br/>Trust records require officer review.</p></nav><main><div className="page-heading"><div><p className="eyebrow">YOUR FIRM</p><h1 ref={heading} tabIndex={-1}>{tab}</h1></div><div className="heading-tools">{actor&&<span className="badge">{actor.name} · {actor.role}</span>}{!state?null:!['Move in','Firm','Team & safety','Trust','Preparations','Reports','Reminders'].includes(tab)&&<label className="matter-picker">Current matter<select aria-label="Current matter" disabled={busy} value={selected} onChange={e=>setSelected(e.target.value)}><option value="">Choose a matter</option>{state.matters.map((m:Row)=><option key={m.id} value={m.id}>{m.matter_number} · {m.title}</option>)}</select></label>}</div></div>{error&&<p className="error" role="alert">{error}{error.includes('Sign in')&&<> <a href={signInHref}>Open sign in</a></>}</p>}{notice&&<p className="notice" role="status">{notice}</p>}{!state?<p>Opening your workspace…</p>:<fieldset disabled={busy} className="content">{tab==='Reports'&&actor&&['owner','lawyer'].includes(actor.role)&&<><Reports run={run} tick={tick} choose={setSelected} navigate={()=>setTab('Matters')}/><ReportSchedules state={state} run={run} tick={tick}/></>}{tab==='Trust'&&<Trust state={state} run={run} tick={tick}/>} {tab==='Matters'&&<Matters openBills={()=>openBills(selected)} view={matterView} setView={setMatterView} sourceAnchor={sourceAnchor} state={state} selected={selected} choose={setSelected} run={run} tick={tick} go={page=>{setBillingView('');openSection(page);}}/>} {tab==='Time & bills'&&<>
 <div className="view-switch" role="group" aria-label="Time and billing views">
  <label className="view-label">Time &amp; bills view
  <select className="compact-view" value={billingPage} onChange={e=>setBillingView(e.target.value)}>
   {billingPages.map(page=><option key={page}>{page}</option>)}
  </select></label>
  {billingPages.map(page=><button key={page} aria-pressed={billingPage===page} onClick={()=>setBillingView(page)}>{page}</button>)}
 </div>
 {!billingOnly&&<div hidden={billingPage!=='Time'}><Timesheet matter={state.matters.find((m:Row)=>m.id===selected)} matterId={selected} actor={actor} run={run} tick={tick}/></div>}
 <div hidden={billingPage!=='Prebill runs'}><PrebillRuns matters={state.matters} matterId={selected} actor={actor} run={run} tick={tick} choose={openBills}/></div>
 {!billingOnly&&<div hidden={billingPage!=='Import'}><BulkWork matterId={selected} actor={actor} run={run} tick={tick}/></div>}
 <Billing view={billingPage} switchView={setBillingView} matterId={selected} actor={actor} firm={state.firm} run={run} tick={tick}/>
 </>} {tab==='Documents'&&<Documents matterId={selected} actor={actor} run={run} tick={tick} citation={searchCitation} closeCitation={()=>setSearchCitation(undefined)}/>} {tab==='Deadlines'&&<Deadlines matterId={selected} actor={actor} firm={state.firm} run={run} tick={tick}/>} {tab==='Tasks'&&<><Tasks matterId={selected} actor={actor} members={state.members} run={run} tick={tick} openPromiseFollowup={openPromiseFollowup}/><Workload actor={actor} state={state} run={run} tick={tick}/></>} {tab==='Reminders'&&<StaffReminders run={run} tick={tick} openPromiseFollowup={openPromiseFollowup} matterOnly={['billing','accountant'].includes(actor.role)} open={(r,tab)=>{setSelected(r.matterId);setTab(tab);}}/>} {tab==='Calendar'&&<><Calendar matterId={selected} actor={actor} firm={state.firm} run={run} tick={tick}/><Agenda matterId={selected} actor={actor} members={state.members} run={run} tick={tick}/></>} {tab==='Preparations'&&<Proposals proposals={state.proposals} run={run}/>} {tab==='Move in'&&<MoveIn actor={actor} run={run} tick={tick}/>} {tab==='Firm'&&<><Firm state={state} run={run} tick={tick}/>{actor.role==='owner'&&<StaffReminderDefaults run={run} tick={tick}/>}</>} {tab==='Team & safety'&&<Team state={state} run={run} tick={tick}/>}</fieldset>}</main></div></div>;
}
