import {authorizeAgent} from './agent-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {harness,open} from './harness.mjs';
test('CAL-008 firm agenda shows overlapping hearings, an unconfirmed limitation date, owners and absence coverage, and exports source and confirmation columns',async()=>{
 const h=await harness();try{
  const staff=async(email,name,role)=>{await h.json('/team',{email,name,role},h.owner);await h.json('/team/invite',{email},h.owner);return h.login(email);};
  const lawyer=await staff('lawyer@example.test','Marcus Lee','lawyer'),second=await staff('priya@example.test','Priya Shah','lawyer'),assistant=await staff('assistant@example.test','Dana Ortiz','assistant');
  const m=await open(h),m2=await open(h,'Pine Studio lease','Pine Studio','Cedar Property');
  for(const email of ['lawyer@example.test','assistant@example.test'])await h.json('/matters/'+m.id+'/access',{email},h.owner);
  await h.json('/matters/'+m2.id+'/access',{email:'lawyer@example.test'},h.owner);
  const once={frequency:'once',durationMinutes:60,timezone:'America/New_York',attendees:['lawyer@example.test']};
  await h.json('/matters/'+m.id+'/appointments',{...once,title:'Motion hearing',date:'2026-11-16',time:'09:30'},h.owner);
  await h.json('/matters/'+m2.id+'/appointments',{...once,title:'Deposition hearing',date:'2026-11-16',time:'10:00'},h.owner);
  const limitation=await h.json('/matters/'+m.id+'/deadlines',{kind:'limitation',title:'Statute of limitations',date:'2027-02-01',timezone:'America/New_York',source:'Injury date 2024-02-01; CPLR 214'},assistant);
  await h.json('/matters/'+m.id+'/deadlines',{kind:'appeal',title:'Bad kind',date:'2027-02-01',timezone:'America/New_York',source:'x'},assistant,400);
  let filing=await h.json('/matters/'+m.id+'/deadlines',{kind:'filing',title:'File opposition',date:'2026-11-17',timezone:'America/New_York',source:'Scheduling order ¶4'},h.owner);
  filing=await h.json('/deadlines/'+filing.id+'/confirm',{revision:filing.revision,note:'Checked order'},h.owner);
  await h.json('/deadlines/'+filing.id+'/owner',{email:'priya@example.test'},h.owner,400);
  await h.json('/deadlines/'+filing.id+'/owner',{email:'lawyer@example.test'},assistant,403);
  await h.json('/deadlines/'+filing.id+'/owner',{email:'lawyer@example.test'},h.owner);
  const range='from=2026-11-01&to=2027-02-28';
  let view=await h.json('/agenda?'+range,undefined,lawyer);
  const by=title=>view.items.find(i=>i.title===title);
  assert.deepEqual(by('Motion hearing').conflicts.map(c=>[c.title,c.matterNumber,c.people]),[['Deposition hearing',m2.matter_number,['owner@example.test','lawyer@example.test']]]);
  assert.equal(by('Deposition hearing').nextAction,'Resolve conflict with Motion hearing');
  assert.deepEqual([by('Statute of limitations').confirmation,by('Statute of limitations').nextAction,by('Statute of limitations').owner],['unconfirmed (proposed; needs lawyer confirmation)','Confirm the date against its source',null]);
  assert.deepEqual(view.limitations.map(l=>[l.id,l.date,l.confirmation]),[[limitation.id,'2027-02-01','unconfirmed']]);
  assert.deepEqual([by('File opposition').owner,by('File opposition').confirmation,by('File opposition').nextAction],['lawyer@example.test','confirmed by owner@example.test','Prepare and complete']);
  await h.json('/absences',{email:'lawyer@example.test',startDate:'2026-11-17',endDate:'2026-11-18',reason:'Medical leave'},assistant,403);
  const absence=await h.json('/absences',{startDate:'2026-11-17',endDate:'2026-11-18',reason:'Medical leave'},lawyer);
  assert.equal(absence.email,'lawyer@example.test');
  view=await h.json('/agenda?'+range,undefined,lawyer);assert.equal(by('File opposition').nextAction,'Assign coverage for Marcus Lee');
  assert.equal((await h.json('/absences',undefined,assistant)).absences[0].reason,undefined,'Absence reasons stay with the principal and the absent person');
  assert.equal((await h.json('/absences',undefined,h.owner)).absences[0].reason,'Medical leave');
  await h.json('/absences/'+absence.id+'/coverage',{email:'priya@example.test'},assistant,403);
  await h.json('/absences/'+absence.id+'/coverage',{email:'lawyer@example.test'},h.owner,400);
  await h.json('/absences/'+absence.id+'/coverage',{email:'priya@example.test'},lawyer);
  view=await h.json('/agenda?'+range,undefined,h.owner);
  assert.deepEqual([by('File opposition').coverage.coveredBy,by('File opposition').coverage.coverCanSee,by('File opposition').nextAction],['priya@example.test',false,'Grant priya@example.test matter access or reassign the owner']);
  assert.ok(!(await h.json('/agenda?'+range,undefined,second)).items.some(i=>i.matterId===m.id),'Coverage alone grants no matter access');
  await h.json('/matters/'+m.id+'/access',{email:'priya@example.test'},h.owner);
  view=await h.json('/agenda?'+range,undefined,second);assert.deepEqual([by('File opposition').coverage.coveredByName,by('File opposition').nextAction],['Priya Shah','Prepare and complete']);
  const scoped=await h.json('/agenda?'+range+'&matter='+m.id,undefined,assistant);
  assert.deepEqual(scoped.items.map(i=>i.title),['Motion hearing','File opposition','Statute of limitations']);assert.deepEqual(scoped.items[0].conflicts,[],'No conflict detail from a matter the viewer cannot see');
  assert.ok(!(await h.json('/agenda?'+range,undefined,assistant)).items.some(i=>i.matterId===m2.id));
  await h.json('/agenda?'+range+'&matter='+m2.id,undefined,assistant,404);
  const response=await h.request('/api/satchel/agenda/export?'+range,undefined,lawyer);assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/text\/csv/);
  const csv=(await response.text()).trim().split('\r\n');
  assert.equal(csv[0],'Date,Time,Timezone,Kind,Matter,Title,Source,Owner,Confirmation,Coverage,Conflicts,Next action');
  assert.deepEqual(csv.slice(1).map(l=>l.split(',').slice(0,2).concat(l.split(',')[5])),[['2026-11-16','09:30','Motion hearing'],['2026-11-16','10:00','Deposition hearing'],['2026-11-17','','File opposition'],['2027-02-01','','Statute of limitations']]);
  assert.ok(csv[3].includes('Scheduling order ¶4')&&csv[3].includes('confirmed by owner@example.test')&&csv[3].includes('lawyer@example.test absent; covered by priya@example.test'));
  assert.ok(csv[4].includes('unconfirmed (proposed; needs lawyer confirmation)')&&!csv[4].includes(',confirmed'));
  assert.ok((await h.json('/audit?action=agenda.exported',undefined,h.owner)).records.some(r=>r.actor.email==='lawyer@example.test'));
  const key=await h.json('/keys',{label:'Docket reader'},h.owner),{auth}=await authorizeAgent(h,key,m2.id);
  const prepared=await h.json('/agent/prepare-deadline',{matterId:m2.id,kind:'limitation',title:'Extracted limitation',date:'2027-01-15',timezone:'America/New_York',source:'Lease clause 19 (agent extraction)'},'',200,auth);
  await h.json('/proposals/'+prepared.id+'/decide',{decision:'approve'},h.owner);
  view=await h.json('/agenda?'+range,undefined,lawyer);
  assert.match(by('Extracted limitation').confirmation,/^unconfirmed/);assert.equal(by('Extracted limitation').nextAction,'Confirm the date against its source');
  assert.equal(view.limitations.find(l=>l.title==='Extracted limitation').confirmation,'unconfirmed','An extracted date never appears as confirmed');
  // Upcoming dates outside the agenda range obey the source original's visibility too.
  const source=await h.json('/matters/'+m.id+'/documents',{name:'Private limitation source.txt',mime:'text/plain',visibility:'private',contentBase64:Buffer.from('Private limitation evidence').toString('base64')},lawyer);
  const privateDates=[];
  for(const date of ['2027-02-10','2028-03-01']){
   privateDates.push(await h.json('/matters/'+m.id+'/deadlines',{kind:'limitation',title:'Private limitation '+date,date,timezone:'America/New_York',source:'Private source paragraph 2',documentId:source.id},lawyer));
  }
  for(const who of [h.owner,lawyer]){
   const allowed=await h.json('/agenda?'+range,undefined,who);
   assert.ok(privateDates.every(d=>allowed.limitations.some(l=>l.id===d.id)),'Principal and source creator retain upcoming limitations beyond the range end');
   assert.ok(allowed.items.some(i=>i.id===privateDates[0].id));
  }
  for(const scope of ['', '&matter='+m.id]){
   const denied=await h.json('/agenda?'+range+scope,undefined,assistant);
   assert.ok(!JSON.stringify(denied).includes('Private limitation'),'Matter access alone exposes no private-source title, date or identifier');
   assert.ok(privateDates.every(d=>!denied.limitations.some(l=>l.id===d.id)&&!denied.items.some(i=>i.id===d.id)));
   assert.ok(denied.limitations.some(l=>l.id===limitation.id),'A visible source-free limitation remains available');
   const exported=await (await h.request('/api/satchel/agenda/export?'+range+scope,undefined,assistant)).text();
   assert.ok(!exported.includes('Private limitation'));
   assert.ok(exported.includes('Statute of limitations'));
  }
 }finally{await h.close();}
});

test('CAL-006 reviews cited trial offsets and replaces only selected dates in Agenda and linked tasks',async()=>{
 const h=await harness();try{
  const m=await open(h),other=await open(h,'Other litigation','Cedar Studio','Pine Property'),base='/matters/'+m.id;
  const order=await h.json(base+'/documents',{name:'Scheduling order.txt',mime:'text/plain',visibility:'matter',
   contentBase64:Buffer.from('Trial on 2027-03-20. Witness lists 14 calendar days before trial. Exhibits 7 calendar days before trial.').toString('base64')},h.owner);
  const withSource={timezone:'America/New_York',documentId:order.id};
  const confirm=async body=>{
   const proposed=await h.json(base+'/deadlines',{...withSource,...body},h.owner);
   return h.json('/deadlines/'+proposed.id+'/confirm',{revision:proposed.revision},h.owner);
  };
  const trial=await confirm({kind:'hearing',title:'Trial',date:'2027-03-20',source:'Scheduling order ¶1'});
  const link={trialId:trial.id,kind:'filing'};
  const witnesses=await confirm({...link,title:'File witness lists',trialOffsetDays:-14,source:'Scheduling order ¶2'});
  const exhibits=await confirm({...link,title:'Exchange exhibits',trialOffsetDays:-7,source:'Scheduling order ¶3'});
  await h.json('/deadlines/'+witnesses.id+'/owner',{email:'owner@example.test',revision:witnesses.revision},h.owner);
  await h.json('/matters/'+other.id+'/deadlines',{...link,title:'Cross-matter link',timezone:'UTC',trialOffsetDays:0,source:'Another order'},h.owner,404);
  const task=await h.json(base+'/tasks',{title:'Prepare witness lists',deadlineId:witnesses.id},h.owner);
  const otherTask=await h.json(base+'/tasks',{title:'Prepare exhibits',deadlineId:exhibits.id},h.owner);
  const finished=await h.json(base+'/tasks',{title:'Collect witness names',deadlineId:witnesses.id},h.owner);
  await h.json('/tasks/'+finished.id+'/complete',{revision:finished.revision,evidence:'Names collected'},h.owner);
  const range='/agenda?from=2027-03-01&to=2027-05-01&matter='+m.id;
  const agenda=async()=> (await h.json(range,undefined,h.owner)).items;
  const dates=items=>items.map(d=>[d.id,d.date]);
  const original=[[witnesses.id,'2027-03-06'],[exhibits.id,'2027-03-13'],[trial.id,'2027-03-20']];
  assert.deepEqual(dates(await agenda()),original);

  const move='/deadlines/'+trial.id+'/trial-move',date='2027-04-10';
  const preview=await h.json(move+'/preview',{date},h.owner);
  assert.deepEqual([preview.trial.oldDate,preview.trial.proposedDate,preview.trial.citation],['2027-03-20',date,'Scheduling order ¶1']);
  assert.deepEqual(preview.changes.map(d=>[d.id,d.oldDate,d.proposedDate,d.offsetDays,d.citation,d.documentId,d.version,d.tasks]),[
   [witnesses.id,'2027-03-06','2027-03-27',-14,'Scheduling order ¶2',order.id,1,[{id:task.id,title:task.title,oldDate:'2027-03-06',proposedDate:'2027-03-27'}]],
   [exhibits.id,'2027-03-13','2027-04-03',-7,'Scheduling order ¶3',order.id,1,[{id:otherTask.id,title:otherTask.title,oldDate:'2027-03-13',proposedDate:'2027-04-03'}]],
  ]);
  await h.json('/team',{email:'assistant@example.test',name:'Dana Ortiz',role:'assistant'},h.owner);
  await h.json('/team/invite',{email:'assistant@example.test'},h.owner);
  const assistant=await h.login('assistant@example.test');
  await h.json(base+'/access',{email:'assistant@example.test'},h.owner);
  const approval={date,review:preview.review,deadlineIds:[witnesses.id]};
  await h.json(move+'/preview',{date},assistant,403);
  await h.json(move+'/approve',approval,assistant,403);
  await h.json(move+'/approve',{...approval,date:'2027-04-11'},h.owner,409);
  await h.json(move+'/approve',{...approval,deadlineIds:[trial.id]},h.owner,400);
  assert.deepEqual(dates(await agenda()),original,'Preview and refused approvals change no Agenda dates');
  await h.json('/tasks/'+task.id+'/assign',{revision:task.revision,email:'owner@example.test',reason:'Counsel will prepare the witness lists'},h.owner);
  await h.json(move+'/approve',approval,h.owner,409);
  const reviewed=await h.json(move+'/preview',{date},h.owner);
  const applied=await h.json(move+'/approve',{...approval,review:reviewed.review},h.owner);
  assert.equal(applied.replacements.length,1);
  const [replacement]=applied.replacements;
  assert.equal(replacement.previousId,witnesses.id);
  await h.json(move+'/approve',approval,h.owner,409);

  await h.restart();
  const entries=await agenda();
  assert.deepEqual(dates(entries),[[exhibits.id,'2027-03-13'],[replacement.id,'2027-03-27'],[applied.trialId,date]]);
  const moved=entries.find(d=>d.id===replacement.id);
  assert.deepEqual([moved.owner,moved.source,moved.confirmation],['owner@example.test','Scheduling order ¶2','confirmed by owner@example.test']);
  const audit=await h.json('/audit?action=deadline.trial_move_confirmed&matterId='+m.id,undefined,h.owner);
  assert.deepEqual(audit.records.map(r=>r.objectId).sort(),[replacement.id,applied.trialId].sort());
  assert.equal((await h.json('/audit?action=deadline.source_superseded&matterId='+m.id,undefined,h.owner)).total,0);
  const tasks=await h.json(base+'/tasks',undefined,h.owner);
  const due=id=>{const t=tasks.find(t=>t.id===id);return [t.legalDate.deadlineId,t.dueDate];};
  assert.deepEqual(due(task.id),[replacement.id,'2027-03-27']);
  assert.deepEqual(due(otherTask.id),[exhibits.id,'2027-03-13']);
  assert.deepEqual(due(finished.id),[witnesses.id,'2027-03-06']);
  await h.json(base+'/tasks',{title:'Stale attachment',deadlineId:witnesses.id},h.owner,409);
  const next=await h.json('/deadlines/'+applied.trialId+'/trial-move/preview',{date},h.owner);
  assert.deepEqual(next.changes.map(d=>[d.id,d.oldDate,d.proposedDate]),[[exhibits.id,'2027-03-13','2027-04-03'],[replacement.id,'2027-03-27','2027-03-27']]);
 }finally{await h.close();}
});
