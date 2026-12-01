import assert from 'node:assert/strict';
import {test} from 'node:test';
import {harness,open} from './harness.mjs';
import {exemptTaxReview} from './tax-fixture.mjs';

test('AGENT-006 reports confirmed work until a live invoice covers it and reopens it on void',async()=>{
 const h=await harness();
 try{
  const m=await open(h),other=await open(h,'Other matter','Other client','Other party'),path='/matters/'+m.id;
  const input={kind:'time',date:'2026-10-01',description:'Review client correspondence',minutes:60,rateCents:25000};
  const entry=await h.json(path+'/entries',input,h.owner);
  await h.json(path+'/entries',{...input,description:'Nonbillable administration',billable:false},h.owner);
  await h.json('/matters/'+other.id+'/entries',{...input,description:'Work for the other client'},h.owner);
  const review=async()=>(await h.json(path+'/billing',undefined,h.owner)).workToCash.unbilledWork;
  const gap={entryId:entry.id,date:input.date,description:input.description,billId:null};
  assert.deepEqual(await review(),[gap]);

  const draft=await h.json(path+'/bills',{title:'October work',date:input.date,entryIds:[entry.id]},h.owner);
  assert.deepEqual(await review(),[{...gap,billId:draft.id}]);
  const approve='/bills/'+draft.id+'/approve';
  const approved=await h.json(approve,{revision:draft.revision,reviewNote:'Counsel confirmed the exact work',taxReviewId:await exemptTaxReview(h,approve)},h.owner);
  assert.deepEqual(await review(),[]);

  await h.json('/bills/'+draft.id+'/void',{revision:approved.revision,reason:'Rebill to the correct payer'},h.owner);
  assert.deepEqual(await review(),[gap]);
 }finally{await h.close();}
});
