import {useEffect,useState} from 'react';
import {api,Field,Form,type Row,type Run} from './common';

const officeChecks=[
 {name:'records',label:'Missing records (days past due or requested)'},
 {name:'limitations',label:'Approaching limitations (days ahead)'},
 {name:'tasks',label:'Stalled tasks (days without activity)'},
];
const chronologyChecks=[
 {name:'treatment',label:'Treatment record gap (days)'},
 {name:'billing',label:'Billing record gap (days)'},
];

export function OvernightReview({matterId,actor,recommendations,run,tick}:{matterId:string;actor:Row;recommendations:Row[];run:Run;tick:number}){
 const [policy,setPolicy]=useState<Row>();
 const canRead=['owner','lawyer'].includes(actor.role)&&actor.grants?.documents!=='none';
 useEffect(()=>{
  if(!matterId||!canRead)return;
  let active=true;
  api('/matters/'+matterId+'/overnight-review').then(result=>{if(active)setPolicy({...result,matterId});})
   .catch(e=>{if(active)void run(async()=>{throw e;});});
  return()=>{active=false;};
 },[canRead,matterId,tick]);
 if(!canRead)return null;

 const current=policy?.matterId===matterId?policy:undefined;
 const inputs=actor.role==='owner'?[...officeChecks,...chronologyChecks]:officeChecks;
 return <section className="panel" aria-label="Overnight matter review">
  <h2>Overnight matter review</h2>
  {matterId&&<details><summary>Review settings for current matter</summary>
   {current&&!current.eligible&&<p>Review is available for open matters outside ethical walls.</p>}
   {current?.eligible&&!current.canConfigure&&<p>Ask the principal to update the review settings for this matter.</p>}
   {current?.eligible&&current.canConfigure&&<>
    <p>Each enabled check runs after midnight UTC. Enter 0 to turn a check off.</p>
    {actor.role==='owner'&&<p>Treatment and billing checks use the latest published chronology. The billing check also flags unreconciled totals.</p>}
    {current.lastReviewDay&&<p>Last reviewed {current.lastReviewDay} UTC.</p>}
    <Form key={matterId+':'+current.revision} label="Save overnight review" submit={data=>run(()=>api('/matters/'+matterId+'/overnight-review',{
     treatment:0,billing:0,...Object.fromEntries(inputs.map(({name})=>[name,Number(data[name])])),revision:current.revision,
    }),'Overnight review settings saved')}>
     {inputs.map(({name,label})=><Field key={name} name={name} label={label}>
      <input name={name} type="number" min="0" max="365" step="1" required defaultValue={current.settings[name]}/>
     </Field>)}
    </Form>
   </>}
  </details>}
  <h3>Recommendations</h3>
  {!recommendations.length&&<p>No overnight recommendations to review.</p>}
  {recommendations.map(r=><article className="record" key={r.id} aria-label={r.title+' for matter '+r.matterNumber}>
   <strong>{r.title}</strong><small>Matter {r.matterNumber} · {r.reviewDay} UTC</small>
   <p>{r.detail}</p><p>Owner {r.ownerName??r.owner}</p>
   <ul>{r.sources.map((source:Row,index:number)=><li key={index}><a href={source.href}>{source.label}</a></li>)}</ul>
   <button type="button" onClick={()=>run(()=>api('/agenda/recommendations/'+r.id+'/dismiss',{}),'Recommendation dismissed')}>Dismiss recommendation</button>
  </article>)}
 </section>;
}
