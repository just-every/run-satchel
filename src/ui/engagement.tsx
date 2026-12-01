import {useEffect,useState} from 'react';
import {api,dollars,Field,Form,type Row,type Run} from './common';

const labels:Record<string,string>={
 draft:'Draft for approval',sending:'Sending to Inkwell',uncertain:'Send outcome unknown',pending:'Pending signatures',
 declined:'Declined',expired:'Expired',voided:'Voided',complete:'Ready to open',filed:'Filed with matter'
};

function ConflictSearchField({searches,selected}:{searches:Row[];selected?:string}) {
 return <Field label="Recorded conflict search" name="conflictId"><select name="conflictId" defaultValue={selected??''} required>
  <option value="">Choose a conflict search</option>
  {searches.map(s=><option key={s.id} value={s.id}>{s.client} · {s.adverse} · {s.at.replace('T',' ')}</option>)}
 </select></Field>;
}

function RestrictionsAcknowledgment() {
 return <label className="check"><input type="checkbox" name="restrictionsAcknowledged" required/>I will comply with any recorded engagement restrictions.</label>;
}

export function LeadEngagement({lead,run,tick,choose}:{lead:Row;run:Run;tick:number;choose:(id:string)=>void}) {
 const [expanded,setExpanded]=useState(false),[data,setData]=useState<Row>(),[loadError,setLoadError]=useState('');
 const path='/leads/'+encodeURIComponent(lead.id)+'/engagement';
 useEffect(()=>{
  if(!expanded)return;
  let active=true;
  api(path).then(result=>{if(active){setData(result);setLoadError('');}}).catch(error=>{if(active)setLoadError(error.message);});
  return()=>{active=false;};
 },[expanded,path,tick]);
 const agreements=data?.agreements??[],current=agreements[0],searches=data?.searches??[];
 const prepare=lead.status==='open'&&(!current||['draft','declined','expired','voided'].includes(current.status));
 const check=()=>api(path+'/check',{agreementId:current.id});
 return <details onToggle={e=>setExpanded(e.currentTarget.open)}><summary>Engagement letter</summary>
  {loadError&&<p role="alert">{loadError}</p>}
  {expanded&&!data&&!loadError&&<p>Opening the engagement letter…</p>}
  {current&&<div className="review">
   <h4>{current.title} · Version {current.version}</h4>
   <p>{labels[current.status]} · Signed {current.signers.filter((s:Row)=>s.signedAt).length} of 2</p>
   <p>Hourly form v{current.templateVersion} · {dollars(current.attorneyRateCents)} attorney · {dollars(current.paralegalRateCents)} paralegal</p>
   <ul>{current.signers.map((s:Row,i:number)=><li key={s.email}>{i===0?'Client':'Payer'} · {s.name} ({s.email}) · {s.signedAt?'Signed '+s.signedAt:'Awaiting signature'}</li>)}</ul>
   {current.providerId&&<p>Inkwell envelope {current.providerId}{current.checkedAt?' · Checked '+current.checkedAt:''}</p>}
   {current.status==='draft'&&<>
    <a href={'/api/satchel'+path+'/'+current.id+'/preview'}>Download exact letter for review</a>
    {current.providerReply&&<p>Inkwell refused the request ({current.providerReply}). Review the connection and send policy before trying again.</p>}
    {lead.status==='open'&&<Form label="Send for two signatures" submit={f=>run(()=>api(path+'/send',{revision:current.revision,confirmed:f.confirmed==='on',restrictionsAcknowledged:f.restrictionsAcknowledged==='on'}),'Inkwell send attempt recorded')}>
     <label className="check"><input type="checkbox" name="confirmed" required/>I approve this exact letter, hourly rates, client and payer.</label>
     <RestrictionsAcknowledgment/>
    </Form>}
   </>}
   {current.status==='sending'&&<button type="button" className="quiet" onClick={()=>run(async()=>setData(await api(path)),'Engagement send status refreshed')}>Refresh send status</button>}
   {['pending','expired'].includes(current.status)&&['open','lost'].includes(lead.status)&&<button type="button" className="quiet" onClick={()=>run(check,'Inkwell signatures checked')}>Check Inkwell signatures</button>}
   {current.status==='uncertain'&&['open','lost'].includes(lead.status)&&<>
    <p>Find this agreement in Inkwell before reconciling. Reference {current.id}.</p>
    <Form label="Reconcile Inkwell envelope" submit={f=>run(()=>api(path+'/check',{agreementId:current.id,providerId:f.providerId}),'Inkwell envelope reconciled')}>
     <Field label="Inkwell envelope ID" name="providerId"/>
    </Form>
   </>}
   {current.status==='complete'&&lead.status==='open'&&<Form label="Open engaged matter" submit={f=>run(async()=>{
    const matter=await api(path+'/open',{agreementId:current.id,conflictId:f.conflictId,title:f.title,reviewNote:f.reviewNote,
     practiceCode:lead.practiceCode,confirmed:f.confirmed==='on',restrictionsAcknowledged:f.restrictionsAcknowledged==='on'});
    choose(matter.id);
   },'Matter opened and signed packet filed')}>
    <ConflictSearchField searches={searches} selected={current.conflictId}/>
    {searches.length===0&&<p>Run a fresh conflict search and record its disposition before opening.</p>}
    <Field label="Engaged matter title" name="title" value={current.title}/>
    <Field label="Conflict review conclusion" name="reviewNote"/>
    <label className="check"><input type="checkbox" name="confirmed" required/>I reviewed the current clearance and authorize opening this matter.</label>
    <RestrictionsAcknowledgment/>
   </Form>}
   {current.status==='filed'&&<ul>
    <li><a href={'/api/satchel/documents/'+current.signedDocumentId+'/file?version=1'}>Signed engagement letter PDF</a></li>
    <li><a href={'/api/satchel/documents/'+current.certificateDocumentId+'/file?version=1'}>Inkwell completion certificate PDF</a></li>
   </ul>}
  </div>}
  {agreements.length>1&&<ul aria-label="Earlier engagement versions">{agreements.slice(1).map((v:Row)=>
   <li key={v.id}>Version {v.version} · {v.title} · {v.status==='draft'?'Replaced draft':labels[v.status]}{v.providerId?' · '+v.providerId:''}</li>)}</ul>}
  {data&&prepare&&(searches.length===0?<p>Record a current conflict search and its disposition for this client. Include the payer among the additional names.</p>:
   <details open={!current}><summary>{current?'Prepare a new version':'Prepare hourly agreement'}</summary>
    <Form key={current?.id??lead.id} label="Prepare letter for review" submit={f=>run(()=>api(path,{
     ...f,revision:current?.revision,attorneyRateCents:Number(f.attorneyRateCents),paralegalRateCents:Number(f.paralegalRateCents)
    }),'Hourly engagement letter prepared')}>
     <ConflictSearchField searches={searches} selected={current?.conflictId}/>
     <Field label="Agreement title" name="title" value={current?.title}/>
     <Field label="Client email" name="clientEmail" type="email" value={current?.signers[0].email??lead.email}/>
     <Field label="Payer name" name="payerName" value={current?.signers[1].name}/>
     <Field label="Payer email" name="payerEmail" type="email" value={current?.signers[1].email}/>
     <Field label="Attorney hourly rate (USD cents)" name="attorneyRateCents" type="number" value={current?.attorneyRateCents}/>
     <Field label="Paralegal hourly rate (USD cents)" name="paralegalRateCents" type="number" value={current?.paralegalRateCents}/>
     <Field label="Scope and additional terms" name="scope"><textarea name="scope" defaultValue={current?.scope} required maxLength={6000}/></Field>
    </Form>
   </details>)}
 </details>;
}
