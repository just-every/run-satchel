import test from 'node:test';
import assert from 'node:assert/strict';
import {harness,open} from './harness.mjs';
test('MATTER-003 dependent discovery tasks: owners, priorities, subtasks, recurrence, absent-assistant reassignment, prerequisite completion, blockers, notifications and bulk updates that never move a legal date',async()=>{
 const h=await harness();try{
  const staff=async(email,name,role)=>{await h.json('/team',{email,name,role},h.owner);await h.json('/team/invite',{email},h.owner);return h.login(email);};
  const lawyer=await staff('lawyer@example.test','Marcus Lee','lawyer'),dana=await staff('dana@example.test','Dana Ortiz','assistant'),eli=await staff('eli@example.test','Eli Brooks','assistant'),outsider=await staff('sam@example.test','Sam Park','assistant');
  const m=await open(h);for(const email of ['lawyer@example.test','dana@example.test','eli@example.test'])await h.json('/matters/'+m.id+'/access',{email},h.owner);
  let legal=await h.json('/matters/'+m.id+'/deadlines',{kind:'filing',title:'Discovery cutoff',date:'2026-12-15',timezone:'America/New_York',source:'Scheduling order ¶6'},h.owner);
  legal=await h.json('/deadlines/'+legal.id+'/confirm',{revision:legal.revision,note:'Checked order'},h.owner);
  const task=(body,who=lawyer)=>h.json('/matters/'+m.id+'/tasks',body,who);
  await h.json('/matters/'+m.id+'/tasks',{title:'Nope',ownerEmail:'sam@example.test'},lawyer,400);
  await h.json('/matters/'+m.id+'/tasks',{title:'Nope'},outsider,404);
  const draft=await task({title:'Draft interrogatories',ownerEmail:'dana@example.test',priority:'high',dueDate:'2026-11-20'});
  const exhibits=await task({title:'Collect exhibits',ownerEmail:'dana@example.test',parentId:draft.id,dueDate:'2026-11-18'});
  const serve=await task({title:'Serve interrogatories',ownerEmail:'lawyer@example.test',priority:'urgent',prerequisites:[draft.id],deadlineId:legal.id});
  const review=await task({title:'Review responses',ownerEmail:'eli@example.test',prerequisites:[serve.id,draft.id],dueDate:'2026-12-20'});
  const docket=await task({title:'Check docket',ownerEmail:'eli@example.test',recurrence:'monthly',dueDate:'2026-10-31'});
  await h.json('/matters/'+m.id+'/tasks',{title:'Both dates',deadlineId:legal.id,dueDate:'2026-12-01'},lawyer,400);
  let list=await h.json('/matters/'+m.id+'/tasks',undefined,lawyer);const get=title=>list.find(t=>t.title===title&&t.status==='open')??list.find(t=>t.title===title);
  assert.deepEqual(get('Serve interrogatories').blockers.map(b=>b.title),['Draft interrogatories']);assert.equal(get('Serve interrogatories').dueDate,'2026-12-15');assert.equal(get('Serve interrogatories').legalDate.deadlineId,legal.id);
  assert.deepEqual(get('Draft interrogatories').blockers.map(b=>[b.title,b.kind]),[['Collect exhibits','subtask']]);
  assert.deepEqual(get('Review responses').blockers.map(b=>b.title).sort(),['Draft interrogatories','Serve interrogatories']);
  // Keep the leave fixture active for the fixed discovery dates and for today,
  // even after 2026 or when this journey crosses a firm-calendar midnight.
  const leaveStart=new Date().toISOString().slice(0,10),tomorrow=new Date(leaveStart+'T00:00:00Z');
  tomorrow.setUTCDate(tomorrow.getUTCDate()+1);
  const leaveEnd=[tomorrow.toISOString().slice(0,10),'2026-12-31'].sort().at(-1);
  await h.json('/absences',{email:'dana@example.test',startDate:leaveStart,endDate:leaveEnd,reason:'Leave'},h.owner);
  list=await h.json('/matters/'+m.id+'/tasks',undefined,lawyer);assert.equal(get('Draft interrogatories').coverage.absent,'dana@example.test');
  await h.json('/tasks/'+draft.id+'/assign',{email:'sam@example.test',reason:'Dana is away'},lawyer,400);
  await h.json('/tasks/'+draft.id+'/assign',{email:'eli@example.test',reason:'Dana is away until January'},lawyer);
  await h.json('/tasks/'+exhibits.id+'/assign',{email:'eli@example.test',reason:'Dana is away until January'},lawyer);
  list=await h.json('/matters/'+m.id+'/tasks',undefined,lawyer);
  assert.deepEqual(get('Draft interrogatories').history.map(e=>[e.kind,e.detail.from??null,e.detail.to??null]),[['created',null,null],['reassigned','dana@example.test','eli@example.test']]);assert.equal(get('Draft interrogatories').coverage,null);
  await h.json('/tasks/'+draft.id+'/complete',{evidence:'Draft in DMS v2'},eli,409);
  await h.json('/tasks/'+exhibits.id+'/complete',{},eli,400);
  await h.json('/tasks/'+exhibits.id+'/complete',{evidence:'Exhibits A-F collected'},eli);
  const done=await h.json('/tasks/'+draft.id+'/complete',{evidence:'Interrogatories draft approved, DMS #4412'},eli);
  assert.deepEqual([done.status,done.completedBy,done.evidence],['done','eli@example.test','Interrogatories draft approved, DMS #4412']);
  await h.json('/tasks/'+draft.id+'/complete',{evidence:'Again'},eli,409);
  list=await h.json('/matters/'+m.id+'/tasks',undefined,lawyer);
  assert.deepEqual(get('Serve interrogatories').blockers,[]);assert.deepEqual(get('Review responses').blockers.map(b=>b.title),['Serve interrogatories']);
  const lawyerNotes=(await h.json('/notifications',undefined,lawyer)).map(n=>n.message),eliNotes=(await h.json('/notifications',undefined,eli)).map(n=>n.message);
  assert.ok(lawyerNotes.includes('Draft interrogatories is done; Serve interrogatories is ready to start'));
  assert.ok(eliNotes.includes('Draft interrogatories is done; Review responses is still blocked by Serve interrogatories'));
  assert.ok(eliNotes.includes('Reassigned to you: Draft interrogatories (Dana is away until January)'));
  const note=(await h.json('/notifications',undefined,eli))[0];await h.json('/notifications/'+note.id+'/read',{},eli);await h.json('/notifications/'+note.id+'/read',{},eli,409);await h.json('/notifications/'+(await h.json('/notifications',undefined,lawyer))[0].id+'/read',{},eli,409);
  await h.json('/tasks/'+docket.id+'/complete',{evidence:'Docket checked, no new entries'},eli);
  list=await h.json('/matters/'+m.id+'/tasks',undefined,lawyer);
  assert.deepEqual(list.filter(t=>t.title==='Check docket').map(t=>[t.status,t.dueDate,t.seriesId]),[['open','2026-11-30',docket.id],['done','2026-10-31',docket.id]],'Monthly recurrence clamps to the month end');
  const deadlinesBefore=await h.json('/matters/'+m.id+'/deadlines',undefined,h.owner);
  const bulk=await h.json('/matters/'+m.id+'/tasks/bulk',{taskIds:[serve.id,review.id],ownerEmail:'eli@example.test',priority:'urgent',shiftDays:7,reason:'Court extended discovery by a week'},lawyer);
  assert.deepEqual(bulk.skipped.map(s=>s.title),['Serve interrogatories']);
  assert.deepEqual(bulk.tasks.map(t=>[t.title,t.owner,t.priority,t.dueDate]).sort(),[['Review responses','eli@example.test','urgent','2026-12-27'],['Serve interrogatories','eli@example.test','urgent','2026-12-15']]);
  assert.deepEqual(await h.json('/matters/'+m.id+'/deadlines',undefined,h.owner),deadlinesBefore,'Bulk updates never silently change a confirmed legal date');
  assert.deepEqual(bulk.tasks.find(t=>t.title==='Review responses').history.at(-1).detail,{owner:null,priority:{from:'normal',to:'urgent'},due:{from:'2026-12-20',to:'2026-12-27'},reason:'Court extended discovery by a week'});
  await h.json('/matters/'+m.id+'/tasks/bulk',{taskIds:[draft.id],priority:'low',reason:'x'},lawyer,409);
  const trail=(await h.json('/audit?matterId='+m.id,undefined,h.owner)).records.map(r=>r.action);
  for(const action of ['task.created','task.reassigned','task.completed','task.bulk_updated'])assert.ok(trail.includes(action),action);
 }finally{await h.close();}
});

test('task lists omit deadlines and dependency references from private sources',async()=>{
 const h=await harness();try{
  await h.json('/team',{email:'assistant@example.test',name:'Assistant',role:'assistant'},h.owner);
  await h.json('/team/invite',{email:'assistant@example.test'},h.owner);const assistant=await h.login('assistant@example.test');
  const m=await open(h),base='/matters/'+m.id;
  await h.json(base+'/access',{email:'assistant@example.test'},h.owner);
  const doc=await h.json(base+'/documents',{name:'synthetic-satchel-1',mime:'text/plain',visibility:'private',contentBase64:Buffer.from('synthetic-satchel-1').toString('base64')},h.owner);
  const date=await h.json(base+'/deadlines',{title:'Private settlement acceptance',date:'2026-11-15',timezone:'UTC',source:'Private original',documentId:doc.id},h.owner);
  assert.ok(!(await h.json(base+'/deadlines',undefined,assistant)).some(d=>d.id===date.id));
  const hidden=await h.json(base+'/tasks',{title:'Review private acceptance',deadlineId:date.id},h.owner);
  const publicPrerequisite=await h.json(base+'/tasks',{title:'Gather public exhibits'},h.owner);
  const visible=await h.json(base+'/tasks',{title:'Prepare public correspondence',ownerEmail:'assistant@example.test',prerequisites:[hidden.id,publicPrerequisite.id],parentId:hidden.id},h.owner);
  const inside=await h.json(base+'/tasks',undefined,h.owner);assert.equal(inside.find(t=>t.id===hidden.id).legalDate.title,date.title);
  const outside=await h.json(base+'/tasks',undefined,assistant),publicTask=outside.find(t=>t.id===visible.id);
  assert.ok(publicTask);assert.deepEqual(publicTask.prerequisites.map(p=>p.id),[publicPrerequisite.id]);assert.equal(publicTask.parentId,null);
  for(const secret of [hidden.id,hidden.title,date.id,date.title,date.date])assert.ok(!JSON.stringify(outside).includes(secret),'Private source omitted: '+secret);
  await h.json('/tasks/'+publicPrerequisite.id+'/complete',{evidence:'Public exhibits collected'},h.owner);
  const notes=await h.json('/notifications',undefined,assistant);
  assert.ok(notes.some(n=>n.message==='Gather public exhibits is done; Prepare public correspondence is still blocked by a task with a private source'));
  assert.ok(!JSON.stringify(notes).includes(hidden.title));
 }finally{await h.close();}
});
