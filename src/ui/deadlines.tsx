import {DeadlineReminders} from './reminders';
import {useEffect,useState} from 'react';
import {api,Empty,Field,Form,today,type Row,type Run} from './common';
export function Deadlines({matterId,actor,firm,run,tick}:{matterId:string;actor:Row;firm?:Row|null;run:Run;tick:number}){
 const [items,setItems]=useState<Row[]>([]),[docs,setDocs]=useState<Row[]>([]);
 useEffect(()=>{setItems([]);setDocs([]);},[matterId]);
 useEffect(()=>{if(matterId)Promise.all([api('/matters/'+matterId+'/deadlines'),api('/matters/'+matterId+'/documents')]).then(([d,f])=>{setItems(d);setDocs(f.filter((v:Row)=>!v.erasedAt));}).catch(e=>run(async()=>{throw e;}));},[matterId,tick]);
 if(!matterId)return <Empty>Choose or open a matter first.</Empty>;
 return <>{['owner','lawyer'].includes(actor.role)&&<OrderComparison key={matterId} matterId={matterId} docs={docs} zone={firm?.timezone??'America/New_York'} run={run}/>}<div className="grid"><section className="panel"><h2>Dates to act on</h2><p>Only confirmed deadlines are active. Dates and timezones are recorded exactly as reviewed.</p>{!items.length&&<Empty>No deadlines yet.</Empty>}{items.map(d=><article className="record" key={d.id}><strong>{d.title}</strong><small>Matter {d.matterNumber}</small><p>{d.date} · {d.timezone} · {d.kind}<br/>Owner: {d.owner??'unassigned'}<br/><span className="badge">{d.status}</span></p><p>{d.source}</p>{d.documentId&&<small>Source document version {d.version}</small>}{['owner','lawyer'].includes(actor.role)&&d.status==='proposed'&&<Form label="Confirm deadline" submit={b=>run(()=>api('/deadlines/'+d.id+'/confirm',{...b,revision:d.revision}),'Deadline confirmed by a person')}><Field name="note" label="Review note"/></Form>}{['owner','lawyer'].includes(actor.role)&&d.status==='confirmed'&&<Form label="Mark complete" submit={b=>run(()=>api('/deadlines/'+d.id+'/complete',{...b,revision:d.revision}),'Completion recorded')}><Field name="evidence" label="What was done (evidence or reference)"/></Form>}{d.status!=='proposed'&&<DeadlineReminders deadline={d} actor={actor} members={[]} run={run} tick={tick}/>}<details><summary>Decision history</summary>{d.events.map((e:Row,i:number)=><p key={i}>{e.action} · {e.actor} · {e.at}</p>)}</details></article>)}</section><section className="panel"><h2>Propose a deadline</h2><p>Record the source and have a lawyer confirm it. Satchel does not calculate court deadlines or provide legal advice.</p><Form label="Propose deadline" submit={d=>run(()=>api('/matters/'+matterId+'/deadlines',{...d,documentId:d.documentId||undefined}),'Deadline proposed for human review')}><Field label="Deadline title" name="title"/><Field label="Kind" name="kind"><DeadlineKind/></Field><Field label="Date" name="date" type="date" value={today()}/><Field label="Timezone" name="timezone" value={firm?.timezone??'America/New_York'}/><Field label="Source and citation" name="source"/><Field label="Source document (optional)" name="documentId"><select name="documentId"><option value="">External source / no uploaded document</option>{docs.map(d=><option key={d.id} value={d.id}>{d.title} · version {d.currentVersion}</option>)}</select></Field></Form></section></div></>;
}

function OrderPassage({label,passage}:{label:string;passage:Row|null}){
 return <div><strong>{label}</strong>{passage?<><blockquote>{passage.text}</blockquote><a href={'/api/satchel/documents/'+encodeURIComponent(passage.documentId)+'/file?version='+passage.version+'&sha256='+passage.sha256}>
  {passage.name} · version {passage.version} · {passage.unit} {passage.page}
 </a></>:<p>No matching date passage found.</p>}</div>;
}

function OrderComparison({matterId,docs,zone,run}:{matterId:string;docs:Row[];zone:string;run:Run}){
 const [comparison,setComparison]=useState<Row|null>(null);
 const versionOptions=(current:boolean)=>docs.flatMap(d=>d.versions.filter((v:Row)=>!current||v.version===d.currentVersion).map((v:Row)=>
  <option key={d.id+'/'+v.version} value={d.id+'/'+v.version}>{v.name} · version {v.version}</option>
 ));
 const selection=(value:string)=>{const [documentId,version]=value.split('/');return {documentId,version:Number(version)};};
 const decide=(row:Row,decision:'approve'|'decline',values:Row)=>run(async()=>{
  const result=await api('/proposals/'+row.id+'/decide',{...values,decision});
  setComparison(current=>current&&({...current,rows:current.rows.map((candidate:Row)=>candidate.id===row.id
   ?{...candidate,status:decision==='approve'?'approved':'declined',reviewedDate:result.date}:candidate)}));
 },decision==='approve'?'Approved date added to Calendar':'Date proposal rejected');
 return <section className="panel"><h2>Review an amended order</h2>
  <p>Compare retained orders from this matter. Review each proposed date against the originals before adding it to Calendar.</p>
  <Form label="Compare orders" submit={values=>run(async()=>{
   setComparison(null);
   setComparison(await api('/matters/'+matterId+'/order-comparison',{earlier:selection(values.earlier),amended:selection(values.amended)}));
  })}>
   <div className="grid">
    <Field name="earlier" label="Earlier order"><select name="earlier" required defaultValue=""><option value="">Choose a version</option>{versionOptions(false)}</select></Field>
    <Field name="amended" label="Amended order"><select name="amended" required defaultValue=""><option value="">Choose a version</option>{versionOptions(true)}</select></Field>
   </div>
  </Form>
  {comparison?.extractionNeedsReview&&<p>Check the originals for OCR errors and missing text.</p>}
  {comparison&&!comparison.rows.length&&<Empty>No proposed dates found in the amendment.</Empty>}
  {!!comparison?.unmatchedEarlier.length&&<details><summary>Earlier date passages without a match</summary>
   {comparison.unmatchedEarlier.map((passage:Row,index:number)=><article key={index} className="record"><OrderPassage label="Earlier passage" passage={passage}/></article>)}
  </details>}
  {comparison?.rows.map((row:Row)=><article key={row.id} className="record" aria-label={'Date proposal '+row.expression}>
   <p><strong>{row.expression}</strong>{row.uncertain&&<span className="badge">Uncertain · review required</span>}</p>
   <div className="grid"><OrderPassage label="Earlier passage" passage={row.earlier}/><OrderPassage label="Amended passage" passage={row.amended}/></div>
   {row.status==='pending'?<div className="grid">
    <details><summary>Approve date</summary>
     <Form label="Approve and add to Calendar" submit={values=>decide(row,'approve',values)}>
      <Field name="title" label="Deadline title"/>
      <Field name="kind" label="Kind"><DeadlineKind/></Field>
      <Field name="date" label="Reviewed date" type="date" value={row.uncertain?undefined:row.suggestedDate}/>
      <Field name="timezone" label="Timezone" value={zone}/>
      <Field name="note" label="Review note"/>
     </Form>
    </details>
    <details><summary>Reject date</summary><Form label="Reject date proposal" submit={values=>decide(row,'decline',values)}>
     <Field name="reason" label="Reason"/>
    </Form></details>
   </div>:<p><span className="badge">{row.status==='approved'?'Approved for Calendar':'Rejected'}</span>{row.reviewedDate&&' · '+row.reviewedDate}{row.decidedBy&&' · '+row.decidedBy}</p>}
  </article>)}
 </section>;
}

function DeadlineKind(){
 return <select name="kind" defaultValue="deadline"><option value="deadline">Deadline</option><option value="limitation">Limitation</option><option value="hearing">Hearing</option><option value="filing">Filing</option></select>;
}
