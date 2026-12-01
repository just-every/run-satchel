import {proveMyCaseMove,proveMyCaseHistoryMove} from './mycase-migration-flow.mjs';
import {proveSmokeballMove,smokeballFixture} from './smokeball-migration-flow.mjs';
import {proveWholeFirmMove,proveMoveRefusals} from './migration-flow.mjs';
import {applyMove,clioTrustControls,commitMove,setupMove} from './migration-fixture.mjs';
import {designate} from './trust-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { harness, open } from './harness.mjs';

const importLawyer=['import-lawyer','example.test'].join('@');
const filename = 'clio-reviewed-matters.csv';
const csv = '\uFEFFid,display_number,description,client,adverse_party,source_note\r\n842,2019-0042,"Lease, review",Barton Workshop LLC,Riverbend Holdings LLC,Retain me\r\n843,2019-0043,Boundary dispute,Pine Studio,Cedar Property,Original note\r\n';
const preview = (h, contents = csv) => h.json('/matter-import/preview', { csv: contents, filename }, h.owner);
async function commit(h, plan, row, extra = {}, expected = 200) {
  const search = await h.json('/conflicts', { client: row.client, adverse: row.adverse }, h.owner);
  return h.json('/matter-import/commit', { csv, filename, fingerprint: plan.fingerprint, sourceId: row.sourceId, conflictId: search.id, confirmed: true, reviewNote: 'Principal reviewed the matches and obtained necessary clearance.', ...extra }, h.owner, expected);
}
async function archive(h) { return (await h.request('/api/satchel/backup', undefined, h.owner)).text(); }
function nativeRows(contents) {
  return contents.trim().split('\n').map(line => JSON.parse(line)).filter(row => row.kind === 'part').flatMap(part => part.items).filter(item => item.kind === 'row').map(item => JSON.stringify({ table: item.table, row: item.row })).sort();
}

test('MATTER-008 / MOVE-002 matter subset previews without writes, preserves source numbers and bytes, resumes after restore and replays without duplicates', async () => {
  const h = await harness(); let restored;
  try {
    const before = await archive(h), plan = await preview(h);
    const after=await archive(h),afterRows=nativeRows(after),priorIds=new Set(nativeRows(before).map(row=>JSON.parse(row).row.id));
    const custody=afterRows.map(JSON.parse).filter(item=>item.table==='s_audit'&&!priorIds.has(item.row.id));
    assert.equal(custody.length,1,'The measuring archive adds exactly its export custody action');assert.equal(custody[0].row.action,'firm.archive_exported');assert.equal(JSON.parse(custody[0].row.detail).sha256,createHash('sha256').update(before).digest('hex'));
    assert.deepEqual(afterRows.filter(row=>JSON.parse(row).row.id!==custody[0].row.id),nativeRows(before),'Preview changes no product row; the separately proven archive custody action is retained');
    assert.equal(plan.summary.pending, 2);
    assert.ok(plan.diagnostics.some(item => item.code === 'UNMAPPED_COLUMNS'));
    await commit(h, plan, plan.rows[0], { fingerprint: 'changed' }, 409);
    await commit(h, plan, plan.rows[0], { confirmed: false }, 400);
    assert.equal((await h.json('/matter-import', undefined, h.owner)).imports.length, 0);
    const first = await commit(h, plan, plan.rows[0]);
    assert.equal(first.matter.number, plan.rows[0].number);
    const replay = await h.json('/matter-import/resume', { csv, filename, fingerprint: plan.fingerprint, sourceId: plan.rows[0].sourceId }, h.owner);
    assert.equal(replay.matter.id, first.matter.id); assert.equal(replay.replayed, true);
    const journal = await h.json('/matter-import/status', { fingerprint: plan.fingerprint }, h.owner);
    assert.equal(Buffer.from(journal.original.original_base64, 'base64').toString('utf8'), csv);
    assert.equal(journal.original.sha256, createHash('sha256').update(csv).digest('hex'));
    assert.equal(JSON.parse(journal.rows[0].source_json).source_note, 'Retain me');
    assert.equal(journal.rows[0].conflict_id, first.matter.conflict_id);
    assert.equal(journal.rows[0].review_note, first.matter.review_note);
    assert.equal((await preview(h)).summary.imported, 1);
    const interrupted = await archive(h);
    restored = await harness();
    await restored.json('/restore', { archive: interrupted, confirm: 'RESTORE' }, restored.owner);
    const restoredPlan = await preview(restored);
    assert.equal(restoredPlan.summary.imported, 1);
    const existing = await restored.json('/matter-import/resume', { csv, filename, fingerprint: restoredPlan.fingerprint, sourceId: plan.rows[0].sourceId }, restored.owner);
    assert.equal(existing.matter.id, first.matter.id);
    const second = await commit(restored, restoredPlan, restoredPlan.rows[1]);
    assert.equal(second.matter.number, plan.rows[1].number);
    assert.equal((await restored.json('/state', undefined, restored.owner)).matters.length, 2);
    const restoredJournal = await restored.json('/matter-import/status', { fingerprint: plan.fingerprint }, restored.owner);
    assert.equal(restoredJournal.rows.length, 2);
    assert.equal(restoredJournal.original.original_base64, journal.original.original_base64);
    const numbering=await restored.json('/numbering',undefined,restored.owner);
    await restored.json('/numbering',{...numbering,pattern:'2019-{sequence}',start:42,padding:4,perClient:false},restored.owner);
    const native=await open(restored,'New native matter','Maple Client','Elm Adverse');
    assert.equal(native.matter_number,'2019-0044','New numbering skips both imported source numbers');
    const changedCsv = csv.replace('Lease, review', 'Changed description');
    const changed = await preview(restored, changedCsv);
    assert.ok(changed.diagnostics.some(item => item.code === 'SOURCE_CHANGED'));
    await restored.json('/matter-import/commit', { csv: changedCsv, filename, fingerprint: changed.fingerprint, sourceId: plan.rows[0].sourceId }, restored.owner, 409);
    assert.equal((await restored.json('/state', undefined, restored.owner)).matters.length, 3);
    await proveMyCaseMove(h);
    await proveWholeFirmMove(h);
    await proveMyCaseHistoryMove(h);
    await proveSmokeballMove(h);
  } finally { await restored?.close(); await h.close(); }
});

test('matter import requires principal authority and exact fresh human clearance, and refuses duplicate source rows and native number collisions', async () => {
  const h = await harness();
  try {
    await h.json('/matter-import/preview', { csv, filename }, '', 401);
    await h.json('/team', { email: importLawyer, name: 'Associate', role: 'lawyer' }, h.owner);
    await h.json('/team/invite', { email: importLawyer }, h.owner);
    const lawyer = await h.login(importLawyer);
    await h.json('/matter-import/preview', { csv, filename }, lawyer, 403);
    await h.json('/matter-import', undefined, lawyer, 403);
    const plan = await preview(h), row = plan.rows[0];
    const wrong = await h.json('/conflicts', { client: 'Other client', adverse: row.adverse }, h.owner);
    const body = { csv, filename, fingerprint: plan.fingerprint, sourceId: row.sourceId, conflictId: wrong.id, confirmed: true, reviewNote: 'Reviewed.' };
    await h.json('/matter-import/commit', body, h.owner, 409);
    const search = await h.json('/conflicts', { client: row.client, adverse: row.adverse }, h.owner);
    await open(h, 'Later opened matter', 'Different Client', 'Different Adverse');
    await h.json('/matter-import/commit', { ...body, conflictId: search.id }, h.owner, 409);
    const fresh = await h.json('/conflicts', { client: row.client, adverse: row.adverse }, h.owner);
    const attempts = await Promise.all([h.json('/matter-import/commit', { ...body, conflictId: fresh.id }, h.owner), h.json('/matter-import/commit', { ...body, conflictId: fresh.id }, h.owner)]);
    assert.equal(attempts[0].matter.id, attempts[1].matter.id);
    assert.equal((await h.json('/state', undefined, h.owner)).matters.length, 2);
    const duplicate = csv.replace('843,2019-0043', '842,2019-0043');
    const rejected = await preview(h, duplicate);
    assert.ok(rejected.diagnostics.some(item => item.code === 'DUPLICATE_ID'));
    const collision = csv.replace('842,2019-0042', 'another-source,2019-0042');
    const collisionPlan = await preview(h, collision);
    assert.ok(collisionPlan.diagnostics.some(item => item.code === 'NUMBER_TAKEN'));
    await h.json('/matter-import/commit', { ...body, csv: collision, fingerprint: collisionPlan.fingerprint, sourceId: 'another-source' }, h.owner, 409);
    await proveMoveRefusals(h,lawyer);
  } finally { await h.close(); }
});

test('MOVE-008 blocks Clio cutover on offsetting trust differences and signs the corrected controls', async () => {
  const h = await harness();
  try {
    const snapshot = await setupMove(h);
    snapshot.clientRepairs['missing-client']='client-1';
    await designate(h);
    const opening = await applyMove(h,snapshot,await commitMove(h,snapshot));
    const delta = {...snapshot,phase:'delta',previousFingerprint:opening.job.fingerprint,extractedAt:'2020-04-04T12:00:00.000Z',files:[],
      datasets:Object.fromEntries(Object.entries(snapshot.datasets).map(([kind,csv])=>[kind,csv.split('\r\n')[0]+'\r\n'])),
      trustControls:clioTrustControls(snapshot.trustAccountId,1250)};
    const preview=(p,status=200)=>h.json('/migration/preview',{package:p},h.owner,status);
    const [headers,...controlRows]=delta.trustControls.trimEnd().split('\r\n');
    const withExtraColumns=(currency)=>[headers+',"currency","statement_date"',...controlRows.map(row=>row+',"'+currency+'","2020-04-04"')].join('\r\n');
    assert.match(JSON.stringify(await preview({...delta,trustControls:withExtraColumns('CAD')},400)),/only USD is supported/);
    assert.match(JSON.stringify(await preview({...delta,currency:'CAD'},400)),/require USD/);
    delta.trustControls=withExtraColumns('USD');
    const plan=await preview(delta);
    assert.deepEqual(plan.trustControls.unmappedColumns,['statement_date']);
    assert.deepEqual(plan.trustControls.rows.map(r=>[r.sourceLine,r.sourceCents]),[[2,151251],[3,298753]]);
    const mismatched = await commitMove(h,delta);
    assert.equal(mismatched.job.state,'completed');
    const before = await h.json('/migration/reconcile',{id:mismatched.job.id},h.owner);
    assert.equal(before.report.sourceBalances.trustCents,450004);
    assert.deepEqual(before.report.nativeBalances,before.report.sourceBalances);
    assert.deepEqual(before.report.trustRows.map(r=>[r.clientId,r.matterId,r.bankAccountId,r.sourceCents,r.nativeCents,r.differenceCents,r.sourceReference]),[
      ['client-1','matter-1',snapshot.trustAccountId,151251,150001,-1250,'Final Clio trust report page 1'],
      ['client-2','matter-2',snapshot.trustAccountId,298753,300003,1250,'Final Clio trust report page 2'],
    ]);
    assert.equal(before.report.gaps.length,2);
    const sign=(job,fingerprint,status=200)=>h.json('/migration/cutover',{id:job.job.id,fingerprint,confirmed:true,declaration:'Reviewed the cumulative Clio trust report.'},h.owner,status);
    const blocked=await sign(mismatched,before.fingerprint,409);
    assert.match(JSON.stringify(blocked),/Reconcile every count, balance, file and coverage gap/);
    assert.equal((await h.json('/migration/status',{id:mismatched.job.id},h.owner)).cutover,null);

    const otherBank=await h.json('/trust/accounts',{name:'Synthetic Satchel second bank',kind:'trust',bankReference:'Source bank ending 5678'},h.owner);
    const misallocated=await commitMove(h,{...delta,previousFingerprint:mismatched.job.fingerprint,
      trustControls:clioTrustControls(snapshot.trustAccountId).replace(snapshot.trustAccountId,otherBank.id)});
    const bankCheck=await h.json('/migration/reconcile',{id:misallocated.job.id},h.owner);
    assert.equal(bankCheck.report.gaps.length,2);
    assert.ok(bankCheck.report.trustRows.some(r=>r.bankAccountId===otherBank.id&&r.nativeCents===null&&r.sourceReference==='Final Clio trust report page 1'));
    assert.ok(bankCheck.report.trustRows.some(r=>r.matterId==='matter-1'&&r.bankAccountId===snapshot.trustAccountId&&r.sourceCents===null));
    await sign(misallocated,bankCheck.fingerprint,409);

    const omitted={...delta,previousFingerprint:misallocated.job.fingerprint,datasets:{...delta.datasets,grow:snapshot.datasets.grow}};
    delete omitted.trustControls;
    const withoutControls=await applyMove(h,omitted,await commitMove(h,omitted));
    const missing=await h.json('/migration/reconcile',{id:withoutControls.job.id},h.owner);
    assert.deepEqual(missing.report.gaps,['Include the complete Clio trust controls in this package.']);
    await sign(withoutControls,missing.fingerprint,409);

    const correctedCsv=clioTrustControls(snapshot.trustAccountId,0,'Corrected Clio trust report');
    const corrected=await commitMove(h,{...delta,previousFingerprint:withoutControls.job.fingerprint,extractedAt:'2020-04-05T12:00:00.000Z',trustControls:correctedCsv});
    const after=await h.json('/migration/reconcile',{id:corrected.job.id},h.owner);
    assert.notEqual(after.fingerprint,before.fingerprint);
    assert.equal(after.report.trustControlDigest,createHash('sha256').update(correctedCsv).digest('hex'));
    assert.deepEqual(after.report.gaps,[]);
    assert.deepEqual(after.report.trustRows.map(r=>[r.ledgerId,r.nativeCents,r.differenceCents,r.sourceReference]),[
      [before.report.trustRows[0].ledgerId,150001,0,'Corrected Clio trust report page 1'],
      [before.report.trustRows[1].ledgerId,300003,0,'Corrected Clio trust report page 2'],
    ]);
    await sign(corrected,before.fingerprint,409);
    const superseded=await h.json('/migration/reconcile',{id:mismatched.job.id},h.owner);
    assert.ok(superseded.report.gaps.includes('Review and sign the latest completed Clio package.'));
    await sign(mismatched,superseded.fingerprint,409);
    const signed=await sign(corrected,after.fingerprint);
    assert.equal(signed.cutover.signed_by,snapshot.staff['staff-1']);
    assert.equal(signed.cutover.report_digest,after.fingerprint);
    assert.deepEqual(JSON.parse(signed.cutover.report_json).trustRows,after.report.trustRows);
    assert.equal((await sign(corrected,after.fingerprint)).cutover.id,signed.cutover.id);
    const archive=(await (await h.request('/api/satchel/backup',undefined,h.owner)).text()).trim().split('\n').map(JSON.parse);
    const chunks=archive.filter(r=>r.kind==='part').flatMap(p=>p.items).filter(i=>i.kind==='row'&&i.table==='s_move_package_chunks'&&i.row.job_id===mismatched.job.id);
    assert.equal(JSON.parse(chunks.sort((a,b)=>a.row.ordinal-b.row.ordinal).map(i=>i.row.body).join('')).trustControls,delta.trustControls);

    const otherSource=await smokeballFixture(h);
    delete otherSource.mappings.time;
    delete otherSource.mappings.expenses;
    await commitMove(h,otherSource);
    const collision={...snapshot,account:'smokeball:'+otherSource.sourceAccount};
    const collisionPlan=await preview(collision);
    assert.ok(collisionPlan.errors.some(error=>error.includes('another migration schema')));
    await h.json('/migration/commit',{package:collision,fingerprint:collisionPlan.fingerprint},h.owner,409);
    assert.deepEqual((await h.json('/migration/reconcile',{id:corrected.job.id},h.owner)).report,after.report);
  } finally { await h.close(); }
});
