import {exemptTaxReview} from './tax-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {harness,open} from './harness.mjs';
import {csvRows} from './report-fixture.mjs';
test('MATTER-008 and SAT-002 concurrent single-use reviews, atomic firm and per-client numbers, collision avoidance, fixed records and permissioned search',async()=>{
 const h=await harness();try{
  await h.json('/team',{email:'lawyer@example.test',name:'Marcus Lee',role:'lawyer'},h.owner);
  await h.json('/team/invite',{email:'lawyer@example.test'},h.owner);
  const lawyer=await h.login('lawyer@example.test');
  let settings=await h.json('/numbering',undefined,h.owner);
  await h.json('/numbering',{...settings,pattern:'{year}-{client}-{sequence}',start:1050,padding:4,perClient:false},lawyer,403);
  for(const bad of [{pattern:'{year}'},{pattern:'{unknown}-{sequence}'},{pattern:'{sequence}',perClient:true},{padding:0}])await h.json('/numbering',{...settings,...bad},h.owner,400);
  settings=await h.json('/numbering',{...settings,pattern:'{year}-{client}-{sequence}',start:1050,padding:4,perClient:false},h.owner);
  const first=await open(h,'Lease dispute','Barton Workshop LLC','Riverbend Holdings LLC');
  const search=()=>h.json('/conflicts',{client:'Barton Workshop LLC',adverse:'Riverbend Holdings LLC'},h.owner);
  const searches=await Promise.all([search(),search()]);
  const make=(conflictId,title)=>h.json('/matters',{title,conflictId,confirmed:true,reviewNote:'Reviewed unchanged parties; cleared'},h.owner);
  const parallel=await Promise.all(searches.map((s,i)=>make(s.id,'Concurrent '+i)));
  assert.deepEqual(parallel.map(m=>m.number_sequence).sort(),[1051,1052]);
  assert.equal(new Set(parallel.map(m=>m.matter_number)).size,2);
  for(const used of searches)await h.json('/matters',{title:'Reused review',conflictId:used.id,confirmed:true,reviewNote:'Reviewed'},h.owner,409);
  const older=await search(),contacts=await h.json('/contacts',undefined,h.owner),party=contacts.contacts.find(c=>c.name==='Riverbend Holdings LLC');
  await h.json('/contacts',{id:party.id,revision:contacts.revision,kind:'organization',name:party.name,aliases:[],formerNames:[],emails:[],phones:['+1 212 555 0190'],addresses:[]},h.owner);
  await h.json('/matters',{title:'Older review',conflictId:older.id,confirmed:true,reviewNote:'Reviewed'},h.owner,409);
  assert.equal(first.matter_number,`${new Date().getUTCFullYear()}-0001-1050`);
  const entry=await h.json('/matters/'+first.id+'/entries',{kind:'time',date:'2026-10-19',description:'Client advice',minutes:60,rateCents:30000},h.owner);
  let bill=await h.json('/matters/'+first.id+'/bills',{title:'Legal advice',date:'2026-10-19',entryIds:[entry.id]},h.owner);
  assert.equal(bill.snapshot.matterNumber,first.matter_number);
  bill=await h.json('/bills/'+bill.id+'/approve',{...({revision:bill.revision,reviewNote:'Reviewed exact services'}),taxReviewId:await exemptTaxReview(h,'/bills/'+bill.id+'/approve')},h.owner);
  const original=await(await h.request('/api/satchel/bills/'+bill.id+'/export',undefined,h.owner)).text();assert.ok(original.includes(first.matter_number));
  const doc=await h.json('/matters/'+first.id+'/documents',{name:'Advice.txt',mime:'text/plain',visibility:'matter',contentBase64:Buffer.from('Reviewed advice').toString('base64')},h.owner);
  const deadline=await h.json('/matters/'+first.id+'/deadlines',{title:'Serve notice',date:'2026-11-20',timezone:'America/New_York',source:'Lease clause 8'},h.owner);
  settings=await h.json('/numbering',{...settings,pattern:'C{client}/{sequence}',start:1,padding:3,perClient:true},h.owner);
  const later=await open(h,'Later matter','Barton Workshop LLC','Riverbend Holdings LLC');
  assert.equal(later.matter_number,'C0001/001');
  const next=await open(h,'Same client again','Barton Workshop LLC','Riverbend Holdings LLC');assert.equal(next.matter_number,'C0001/002');
  const otherSearch=await h.json('/conflicts',{client:'Pine Studio',adverse:'Riverbend Holdings LLC'},h.owner);
  const other=await h.json('/matters',{title:'New client',conflictId:otherSearch.id,confirmed:true,reviewNote:'Reviewed',clientNumber:'PINE'},h.owner);assert.equal(other.matter_number,'CPINE/001');
  settings=await h.json('/numbering',{...settings,pattern:'C{client}/{sequence}',start:1,padding:3,perClient:true},h.owner);
  const collision=await open(h,'No reused number','Barton Workshop LLC','Riverbend Holdings LLC');assert.equal(collision.matter_number,'C0001/003');
  assert.equal((await h.json('/matters/'+first.id,undefined,h.owner)).matter.matter_number,first.matter_number);
  assert.equal((await h.json('/matters/'+first.id+'/documents',undefined,h.owner)).find(d=>d.id===doc.id).matterNumber,first.matter_number);
  assert.equal((await h.json('/matters/'+first.id+'/deadlines',undefined,h.owner)).find(d=>d.id===deadline.id).matterNumber,first.matter_number);
  assert.equal(await(await h.request('/api/satchel/bills/'+bill.id+'/export',undefined,h.owner)).text(),original);
  assert.ok((await h.json('/state',undefined,h.owner)).matters.some(m=>m.matter_number===first.matter_number));
  assert.equal((await h.json('/state',undefined,lawyer)).matters.length,0);
 }finally{await h.close();}
});

test('A configured practice classifies new matters through opening, search and Case status export', async () => {
 const h = await harness();
 try {
  const before = await open(h);
  const content = await readFile(new URL('../../examples/atlas-robotics/firm-settings.json', import.meta.url), 'utf8');
  const [practice] = JSON.parse(content).settings.practiceAreas;
  await h.json('/firm/import', {name: 'atlas-firm-settings.json', content}, h.owner);
  const settings = await h.json('/numbering', undefined, h.owner);
  await h.json('/numbering', {...settings, pattern: '{practice}/{year}/{sequence}', start: 1, padding: 5, perClient: false}, h.owner);

  const conflict = await h.json('/conflicts', {client: 'Elbe Parcel Logistics', adverse: 'North Quay Integrators'}, h.owner);
  const reviewed = {title: 'Memphis pilot rollout', conflictId: conflict.id, reviewNote: 'Checked the installation records.', confirmed: true};
  await h.json('/matters', reviewed, h.owner, 400);
  const opened = await h.json('/matters', {...reviewed, practiceCode: practice.code}, h.owner);
  assert.equal(opened.matter_number, `${practice.code}/${opened.opened_at.slice(0, 4)}/00001`);
  const {matters} = await h.json('/state', undefined, h.owner);
  assert.equal(matters.find(m => m.id === opened.id).practice_code, practice.code);
  assert.equal(matters.find(m => m.id === before.id).matter_number, before.matter_number);

  for (const query of [practice.name, practice.code]) {
   const search = await h.json('/search?' + new URLSearchParams({q: query}), undefined, h.owner);
   const matching = search.groups.find(group => group.type === 'Matters').items;
   assert.deepEqual(matching.map(m => m.id), [opened.id]);
   assert.ok(matching[0].snippet.includes(practice.name));
  }
  const exported = await h.request('/api/satchel/reports/export?' + new URLSearchParams({dashboard: 'status', practice: practice.code}), undefined, h.owner);
  assert.equal(exported.status, 200);
  assert.deepEqual(csvRows(await exported.text()).map(r => [r.matterId, r.matterNumber, r.practiceCode]), [
   [opened.id, opened.matter_number, practice.code],
  ]);
 } finally {
  await h.close();
 }
});
