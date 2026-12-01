import {useEffect,useState} from 'react';
import {api,dollars,Field,Form,type Row,type Run} from './common';
import {OperatingReceipt,ReceiptDetails} from './revenue';

export function InvoicePayerSplit({bill,actor,run,tick}:{bill:Row;actor:Row;run:Run;tick:number}){
 const canReview=actor.channel!=='agent'&&['owner','lawyer','billing'].includes(actor.role)&&
  (!actor.grants||(actor.grants.billing!=='none'&&actor.grants.rates==='all'));
 const [state,setState]=useState<Row>(),[error,setError]=useState(''),[mode,setMode]=useState('fixed');
 const path='/bills/'+bill.id+'/payer-split',visible=canReview&&!bill.correctsBillId&&(bill.payerSplit||(!bill.issue&&bill.status==='approved'));
 useEffect(()=>{
  if(!visible)return;
  let active=true;
  api(path).then(value=>{if(active){setState(value);setError('');}}).catch(e=>{if(active)setError(e.message);});
  return()=>{active=false;};
 },[path,visible,tick,bill.revision,bill.issue?.bill_id]);
 if(!visible)return null;
 if(error)return <p role="alert">{error}</p>;
 if(!state)return null;
 const shares=state.shares as Row[],unit=mode==='fixed'?'USD cents':'%';
 return <details aria-label="Invoice payer shares">
  <summary>{state.split?'Approved payer shares':'Split invoice between client and insurer'}</summary>
  {state.split?<section>
   <p>{state.split.mode==='fixed'?'Fixed amounts':'Percentages'} · {state.split.reference} · Approved by {state.split.approved_by}</p>
   <ul>{shares.map(share=><li key={share.recipient}>
    {share.kind==='client'?'Client':'Insurer'} · {share.name} ({share.recipient}) · {dollars(share.cents)}
    {share.basisPoints!==undefined&&' ('+share.basisPoints/100+'%)'} · {dollars(share.paidCents)} paid · {dollars(share.dueCents)} due
   </li>)}</ul>
   {bill.issue&&bill.status!=='void'&&['owner','billing'].includes(actor.role)&&
    (!actor.grants||(actor.grants.billing==='write'&&actor.grants.bank==='full'))&&
    <OperatingReceipt state={state} targets={shares.map(share=>({billId:bill.id,payer:share.recipient,title:share.name,dueCents:share.dueCents}))} run={run} tick={tick}/>}
   {state.receipts?.map((receipt:Row)=><ReceiptDetails key={receipt.id} receiptId={receipt.id} billId={bill.id} tick={tick} run={run}
    summary={receipt.reference+' · '+receipt.payer+' · '+dollars(receipt.cents)}/>)}
  </section>:(!actor.grants||actor.grants.billing==='write')&&<>
   <p>Split the reviewed {dollars(bill.snapshot.totalCents)} total. Each payer needs a linked contact and active invoice portal access. Issue with an approved template to publish both payer copies.</p>
   <Form label="Approve payer shares" submit={d=>run(async()=>{
    const share=(value:string)=>mode==='fixed'?Number(value):Math.round(Number(value)*100);
    const split=await api(path,{...d,revision:bill.revision,mode,clientShare:share(d.clientShare),insurerShare:share(d.insurerShare),approve:d.approve==='on'});
    setState({split,shares:split.shares.map((s:Row)=>({...s,paidCents:0,dueCents:s.cents})),accounts:[]});
   },'Payer shares approved for this invoice')}>
    <Field label="Share calculation" name="mode"><select name="mode" value={mode} onChange={e=>setMode(e.target.value)}><option value="fixed">Fixed amounts</option><option value="percentage">Percentages</option></select></Field>
    <p>{mode==='fixed'?'The amounts must add up to the invoice total in cents.':'The shares must add up to 100%. Use up to two decimal places.'}</p>
    {['Client','Insurer'].map(payer=>{
     const name=payer.toLowerCase();
     return <div className="inline" key={payer}><Field label={payer+' portal email'} name={name+'Email'} type="email"/>
      <Field label={payer+' share ('+unit+')'} name={name+'Share'}>
       <input key={mode} name={name+'Share'} type="number" min={mode==='fixed'?1:0.01}
        step={mode==='fixed'?1:0.01} max={mode==='fixed'?bill.snapshot.totalCents:99.99} required/>
      </Field></div>;
    })}
    <Field label="Reviewed agreement reference" name="reference"/>
    <label><input type="checkbox" name="approve" required/>I approve these exact payer shares</label>
   </Form>
  </>}
 </details>;
}
