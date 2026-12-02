import {useEffect,useState} from 'react';
import {api,dollars,Empty,Field,Form,type Row,type Run} from './common';
import type {DemandClaim,DemandLocation} from '../satchel/demand-sources';

type Source=Omit<DemandLocation,'page'>&{name:string};
type Revision={id:string;number:number;sha256:string;client:string;recipient:string;matterTitle:string;amountCents:number;
 claims:DemandClaim[];agentLabel:string|null;createdBy:string;missingAuthority:boolean;approved:{by:string;at:string}|null};
type Draft={id:string;sources:Source[];revisions:Revision[]};
type EditableClaim={id:number;text:string;documentId:string;page:number};

function DemandEditor({base,draft,revision,run,close}:{base:string;draft:Draft;revision:Revision;run:Run;close:()=>void}){
 const [claims,setClaims]=useState<EditableClaim[]>(()=>revision.claims.map((c,id)=>({id,text:c.text,documentId:c.citation?.documentId??'',page:c.citation?.page??1})));
 function change(id:number,update:Partial<EditableClaim>){setClaims(list=>list.map(c=>c.id===id?{...c,...update}:c));}
 return <Form label="Save demand revision" submit={values=>run(async()=>{
  await api(base+'/revise',{expectedRevisionId:revision.id,expectedSha256:revision.sha256,amountCents:Number(values.amountCents),claims:claims.map(c=>{
   const selected=draft.sources.find(s=>s.documentId===c.documentId);
   return {text:c.text,source:selected?{documentId:selected.documentId,version:selected.version,page:c.page}:null};
  })});
  close();
 },'Demand revision saved')}>
  <Field label="Settlement amount (USD cents)" name="amountCents" type="number" value={revision.amountCents}/>
  {claims.map((c,index)=><fieldset key={c.id}>
   <legend>Claim {index+1}</legend>
   <label>Statement<textarea value={c.text} onChange={e=>change(c.id,{text:e.target.value})} maxLength={600} required/></label>
   <label>Source version<select value={c.documentId} onChange={e=>change(c.id,{documentId:e.target.value,page:1})}>
    <option value="">No source</option>{draft.sources.map(s=><option value={s.documentId} key={s.documentId}>{s.name} · version {s.version}</option>)}
   </select></label>
   {c.documentId&&<label>Source page<input type="number" min="1" step="1" value={c.page||''} required onChange={e=>change(c.id,{page:Number(e.target.value)})}/></label>}
   <button className="quiet" type="button" disabled={claims.length===1} onClick={()=>setClaims(list=>list.filter(x=>x.id!==c.id))}>Remove claim {index+1}</button>
  </fieldset>)}
  <div className="actions">
   <button type="button" className="quiet" disabled={claims.length>=12} onClick={()=>setClaims(list=>[...list,{id:Math.max(...list.map(c=>c.id))+1,text:'',documentId:'',page:1}])}>Add claim</button>
   <button type="button" className="quiet" onClick={close}>Cancel revision</button>
  </div>
 </Form>;
}

function DemandReview({draft,path,counsel,run}:{draft:Draft;path:string;counsel:boolean;run:Run}){
 const [selected,setSelected]=useState(''),[editing,setEditing]=useState(false),[acknowledged,setAcknowledged]=useState(false);
 const latest=draft.revisions.at(-1)!,revision=draft.revisions.find(r=>r.id===selected)??latest,base=path+'/'+draft.id;
 const current=latest.id===revision.id;
 const blocked=revision.claims.some(c=>c.issue);
 return <article className="record">
  <h3>{revision.client} · demand to {revision.recipient}</h3>
  <label>Demand revision<select value={revision.id} onChange={e=>{setSelected(e.target.value===latest.id?'':e.target.value);setEditing(false);setAcknowledged(false);}}>
   {draft.revisions.map(r=><option key={r.id} value={r.id}>Revision {r.number}{r.approved?' · approved':''}</option>)}
  </select></label>
  <p>Revision {revision.number} · {revision.agentLabel?'Prepared by '+revision.agentLabel:'Revised by '+revision.createdBy}</p>
  <div className="review">
   <p>To {revision.recipient}</p>
   <p>On behalf of {revision.client}, we propose settling {revision.matterTitle} for {dollars(revision.amountCents)}.</p>
   <p>The matter records include the following statements.</p>
   <ol>{revision.claims.map((c,i)=><li key={i}>
    <p>{c.issue?c.text:<q>{c.text}</q>}</p>
    {c.citation&&<a href={'/api/satchel'+base+'/revisions/'+revision.id+'/claims/'+(i+1)+'/source'} target="_blank" rel="noopener noreferrer">{c.citation.name} · version {c.citation.version} · page {c.citation.page}</a>}
    {c.issue&&<p className="notice">Unsupported claim. {c.issue==='uncited'?'No source page was supplied.':'The statement was not found on the cited page.'}</p>}
   </li>)}</ol>
   <p>Please contact counsel for {revision.client} to discuss this proposal.</p>
  </div>
  {revision.missingAuthority&&<p className="notice">Missing legal authority. Counsel must review the legal basis for the demand.</p>}
  {revision.approved&&<p>Approved for internal review by {revision.approved.by}.</p>}
  {!current&&<p>Only the current revision can be approved.</p>}
  {current&&!counsel&&<p>Counsel approval required.</p>}
  {current&&counsel&&<>{editing?<DemandEditor key={revision.id} base={base} draft={draft} revision={revision} run={run} close={()=>setEditing(false)}/>:<>
   <button type="button" className="quiet" onClick={()=>{setEditing(true);setAcknowledged(false);}}>Revise demand</button>
   {!revision.approved&&(blocked?<p>Resolve every unsupported claim before approval.</p>:<Form label="Approve factual draft" submit={()=>run(()=>api(base+'/approve',{revisionId:revision.id,sha256:revision.sha256,acknowledgedMissingAuthority:acknowledged}),'Factual draft approved')}>
    <label><input type="checkbox" checked={acknowledged} required onChange={e=>setAcknowledged(e.target.checked)}/>I acknowledge the missing legal authority and reviewed the cited facts.</label>
   </Form>)}
  </>}</>}
 </article>;
}

export function SettlementDemands({matterId,actor,run,tick}:{matterId:string;actor:Row;run:Run;tick:number}){
 const [drafts,setDrafts]=useState<Draft[]>(),[error,setError]=useState('');
 const path='/matters/'+matterId+'/demands',counsel=['owner','lawyer'].includes(actor.role);
 useEffect(()=>{
  let active=true;
  api(path).then(result=>{if(active){setDrafts(result.drafts);setError('');}}).catch(e=>{if(active){setDrafts(undefined);setError(e.message);}});
  return ()=>{active=false;};
 },[path,tick]);
 return <section className="panel" aria-label="Settlement demands">
  <h2>Settlement demands</h2>
  {error?<p role="alert">{error}</p>:!drafts?<p role="status">Loading settlement demands…</p>:drafts.length===0?<Empty>No settlement demand drafts. Authorize the matter agent to prepare a demand using selected originals.</Empty>:drafts.map(draft=><DemandReview key={draft.id+':'+draft.revisions.at(-1)!.id} draft={draft} path={path} counsel={counsel} run={run}/>)}
 </section>;
}
