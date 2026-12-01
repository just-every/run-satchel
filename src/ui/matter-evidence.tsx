import {useEffect,useState} from 'react';
import {api,Empty,Field,Form,type Row,type Run} from './common';
import type {matterEvidencePlan} from '../satchel/matter-evidence';

type Plan=Awaited<ReturnType<typeof matterEvidencePlan>>;
type Item=Plan['items'][number];
type Citation=Item['suggestions'][number];

function EvidenceFields({item}:{item?:Item}){
 return <>
  <Field label="Claim element" name="title" value={item?.title}/>
  <Field label="Evidence needed" name="evidenceNeeded" value={item?.evidenceNeeded}/>
  <Field label="Search phrase in the document text" name="searchPhrase" value={item?.searchPhrase}/>
 </>;
}

function SourceCitation({source}:{source:Citation}){
 return <a href={source.url} target="_blank" rel="noreferrer">{source.title} · {source.unit} {source.page} · version {source.version}</a>;
}

export function MatterEvidence({matterId,actor,run,tick}:{matterId:string;actor:Row;run:Run;tick:number}){
 const [plan,setPlan]=useState<Plan>(),[error,setError]=useState('');
 const documents=actor.grants?.documents;
 const allowed=['owner','lawyer'].includes(actor.role)&&documents!=='none';
 const path='/matters/'+encodeURIComponent(matterId)+'/evidence-plan';
 useEffect(()=>{
  if(!matterId||!allowed)return;
  let active=true;
  setError('');
  api(path).then(data=>{if(active)setPlan(data);}).catch(e=>{if(active){setPlan(undefined);setError(e.message);}});
  return ()=>{active=false;};
 },[matterId,path,allowed,tick]);
 if(!matterId||!allowed)return null;
 const editable=plan?.editable&&documents!=='read';
 return <section className="panel" aria-label="Claim evidence plan">
  <h2>Claim evidence plan</h2>
  {error&&<p className="error" role="alert">{error}</p>}
  {!plan&&!error&&<p>Checking matter evidence…</p>}
  {plan?.items.length===0&&<Empty>No claim elements recorded.</Empty>}
  {plan?.items.map(item=><article className="record" key={item.id}>
   <h3>{item.title}</h3>
   <p>{item.evidenceNeeded}</p>
   {item.completion?<div>
    <p>Accepted by {item.completion.acceptedBy}</p>
    {item.completion.citation?<SourceCitation source={item.completion.citation}/>:<p>Accepted source unavailable.</p>}
   </div>:<>
    <p>{item.evidenceMissing?'Open · evidence missing':'Open · review suggested evidence'}</p>
    {item.evidenceMissing&&<p>No indexed page matches “{item.searchPhrase}”.</p>}
    {item.suggestions.length>0&&<ul>{item.suggestions.map(source=><li key={source.url}>
     <SourceCitation source={source}/>
     {editable&&<> <button type="button" className="quiet" onClick={()=>run(()=>api(path+'/'+item.id+'/accept',{
      revision:item.revision,documentId:source.documentId,version:source.version,sha256:source.sha256,page:source.page,
     }),'Evidence accepted and claim element closed')}>Accept {source.unit} {source.page}</button></>}
    </li>)}</ul>}
    {editable&&<details><summary>Edit claim element</summary>
     <Form label="Save claim element" submit={data=>run(()=>api(path+'/'+item.id+'/edit',{...data,revision:item.revision}),'Claim element updated')}>
      <EvidenceFields key={item.revision} item={item}/>
     </Form>
    </details>}
   </>}
  </article>)}
  {editable&&<details><summary>Add claim element</summary>
   <Form label="Add to evidence plan" submit={data=>run(()=>api(path,data),'Claim element added')}>
    <EvidenceFields key={plan.items.length}/>
   </Form>
  </details>}
 </section>;
}
