import {useEffect,useState} from 'react';
import {api,Field,Form,today,type Row,type Run} from './common';
import {CodingFields,coding} from './ledes';
import {checkWork,refreshSelection,SelectWork,workSelection,type Selection} from './prebill-time';

export function PrebillPreparation({matters,run,tick}:{matters:Row[];run:Run;tick:number}){
 const [selected,setSelected]=useState<string[]>([]),[data,setData]=useState<Record<string,Row>>({}),[planIds,setPlanIds]=useState<Record<string,string>>({}),[start,setStart]=useState(today().slice(0,7)+'-01'),[end,setEnd]=useState(today());
 // Keep only choices when switching matters. Always reopen against current entries.
 const [choices,setChoices]=useState<Record<string,Selection>>({});
 useEffect(()=>{
  let active=true;
  setData(current=>Object.fromEntries(selected.filter(id=>current[id]).map(id=>[id,current[id]])));
  void Promise.all(selected.map(async id=>{const [billing,ledes,plans]=await Promise.all([api('/matters/'+id+'/billing'),api('/matters/'+id+'/ledes'),api('/matters/'+id+'/fee-plans')]);return [id,{...billing,ledes,plans:plans.plans}] as const;})).then(entries=>{
   if(!active)return;
   setChoices(previous=>{
    const next={...previous};
    for(const [id,work] of entries)next[id]=refreshSelection(work.entries,previous[id]);
    return next;
   });
   setData(Object.fromEntries(entries));
  }).catch(e=>{if(active)void run(async()=>{throw e;});});
  return()=>{active=false;};
 },[selected.join(','),tick]);
 const linesFor=(id:string)=>workSelection(data[id].entries,choices[id],start,end).selected;
 const check=(id:string,line:Row,include:boolean)=>setChoices(current=>({
  ...current,[id]:checkWork(current[id],line,include)
 }));
 return <details><summary>Prepare a prebill run</summary><Form label="Prepare selected matters" submit={d=>run(()=>api('/prebill-runs',{title:d.title,date:d.date,items:selected.map(matterId=>{const current=data[matterId],lines=linesFor(matterId),choice=planIds[matterId]??'',existing=current.bills.find((b:Row)=>'existing:'+b.id===choice),plan=existing?.snapshot.feePlan??current.plans.find((p:Row)=>p.id===choice),nonhourly=plan&&['flat','retainer','milestone'].includes(plan.kind);return {matterId,payer:d['payer.'+matterId],periodStart:start,periodEnd:end,arrangement:plan?.kind??'hourly',...(existing?{existingBillId:existing.id,revision:existing.revision}:nonhourly?{feePlanId:plan.id,feePeriod:d['feePeriod.'+matterId]}:{entryIds:lines.map((e:Row)=>e.id),feePlanId:plan?.id,exceptionReason:d['exception.'+matterId]||undefined,...(current.ledes?.guideline?{coding:coding(d,lines)}:{})})};})}),'Prebill run prepared; sources reserved for exact review')}>
  <Field label="Prebill run title" name="title"/><Field label="Prebill date" name="date" type="date" value={today()}/>
  <div className="inline"><label>Period starts<input name="periodStart" type="date" required value={start} onChange={e=>setStart(e.target.value)}/></label><label>Period ends<input name="periodEnd" type="date" required value={end} onChange={e=>setEnd(e.target.value)}/></label></div>
  <fieldset><legend>Matters in this run</legend>{matters.map(m=><label key={m.id}><input type="checkbox" checked={selected.includes(m.id)} onChange={e=>setSelected(ids=>e.target.checked?[...ids,m.id]:ids.filter(id=>id!==m.id))}/>{m.matter_number} · {m.title}</label>)}</fieldset>
  {selected.map(id=>{const m=matters.find(m=>m.id===id)!,current=data[id],choice=planIds[id]??'',existing=current?.bills.find((b:Row)=>'existing:'+b.id===choice),plan=existing?.snapshot.feePlan??current?.plans.find((p:Row)=>p.id===choice),nonhourly=plan&&['flat','retainer','milestone'].includes(plan.kind);return <fieldset key={id}><legend>{m.matter_number} · {m.title}</legend>{!current?<p>Loading available work…</p>:<>
   <Field label={'Payer for '+m.matter_number} name={'payer.'+id} value={m.client}/>
   <Field label={'Arrangement for '+m.matter_number} name={'plan.'+id}><select aria-label={'Arrangement for '+m.matter_number} name={'plan.'+id} value={choice} onChange={e=>setPlanIds(current=>({...current,[id]:e.target.value}))}><option value="">Hourly work</option>{current.plans.map((p:Row)=><option key={p.id} value={p.id}>{p.title} · {p.kind}</option>)}{current.bills.filter((b:Row)=>b.status==='draft'&&!b.snapshot.prebill&&b.snapshot.feePlan&&['flat','retainer','milestone'].includes(b.snapshot.feePlan.kind)).map((b:Row)=><option key={b.id} value={'existing:'+b.id}>Retain existing occurrence · {b.snapshot.title}</option>)}</select></Field>
   {nonhourly&&(existing?<p>Retain the exact existing fee occurrence and its reservation.</p>:<Field label={'Fee occurrence period for '+m.matter_number} name={'feePeriod.'+id} type="date" value={start}/>)}
   <Field label={'Reviewed exception for '+m.matter_number} name={'exception.'+id} required={false}/>
   {!nonhourly&&<SelectWork entries={current.entries} start={start} end={end} checked={choices[id]} onCheck={(line,include)=>check(id,line,include)}/>}
   {!nonhourly&&current.ledes?.guideline&&<CodingFields entries={linesFor(id)}/>}
  </>}</fieldset>;})}
  {!selected.length&&<p>Check a matter to preview its hours without preparing a draft.</p>}
 </Form></details>;
}
