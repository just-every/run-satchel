import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { chromium } from '@playwright/test';
import { harness } from './harness.mjs';
import {section} from './workspace-nav.mjs';

const filename = 'filevine-list-of-projects.csv';
const fixture = await readFile(new URL('../../fixtures/' + filename, import.meta.url), 'utf8');
const valid = fixture.replaceAll('\n', '\r\n');
const invalid = fixture + [
  fixture.split('\n')[1],
  'Harbor & Pine Law,78434015,PI-2025-057,Incorrect loss file date,Beatriz Silva,2/30/2025,Intake,,Personal Injury,',
  'Harbor & Pine Law,78434016,PRO-2025-046,Petition to reopen,,9/8/2025,Intake,,Probate,',
].join('\n');
const report = (csv, archivedPhases) => ({
  schema: 'satchel-filevine-projects-v1',
  filevine: { filename, csv, archivedPhases },
});

test('Filevine project CSV previews source rows, imports reviewed native matters, and isolates replay and originals by firm', async () => {
  const firm = await harness();
  let other;
  const asOwner = (op, body, status) => firm.json('/migration/' + op, body, firm.owner, status);
  const preview = (csv, archivedPhases) => asOwner('preview', { package: report(csv, archivedPhases) });
  try {
    const address={line1:'200 Park Avenue',city:'New York',state:'NY',zip:'10166'};
    const timezone='America/New_York';
    await firm.json('/firm',{settings:{name:'Harbor & Pine Law',email:'office@example.test',phone:'212-555-0100',
      address,timezone,billing:{defaultRateCents:30000,incrementMinutes:6,paymentTermsDays:30},
      fiscal:{yearStartMonth:1,basis:'cash'},offices:[{name:'Main',phone:'212-555-0100',timezone,address}],
      practiceAreas:[{code:'LIT',name:'Litigation'}]}},firm.owner);
    const rejected = await preview(invalid);
    assert.ok(rejected.errors.some(error => /line 17: Duplicate Project ID/.test(error)));
    assert.ok(rejected.errors.some(error => /line 18: Create Date must be a valid Filevine date/.test(error)));
    assert.ok(rejected.errors.some(error => /line 19: Client Full Name is required/.test(error)));
    await asOwner('commit', { package: report(invalid), fingerprint: rejected.fingerprint }, 409);
    const mixedOrg = await preview(valid.replace('Harbor & Pine Law,78434002', 'Another Filevine Org,78434002'));
    assert.ok(mixedOrg.errors.some(error => /line 3: Export one Filevine organization/.test(error)));

    const customArchive = await preview(valid.replaceAll(',Archived,', ',Inactive Cases,'), ['Inactive Cases']);
    assert.equal(customArchive.rows.find(row => row.sourceId === '78434002').statusAtSource, 'closed');
    const plan = await preview(valid);
    assert.equal(plan.provider, 'Filevine');
    assert.deepEqual(plan.errors, []);
    assert.deepEqual(plan.filevineRetainedFields, ['Org Name', 'Project ID', 'Phase Date', 'Project Type', 'Intake Summary']);
    assert.equal(plan.counts.matters.package, 14);
    assert.equal(plan.rows.find(row => row.sourceId === '78434003').number, 'FV-78434003');
    assert.deepEqual(plan.sourceFiles, [{ name: filename, size: Buffer.byteLength(valid), sha256: createHash('sha256').update(valid).digest('hex') }]);
    assert.equal((await firm.json('/migration', undefined, firm.owner)).jobs.length, 0);
    assert.equal((await firm.json('/state', undefined, firm.owner)).matters.length, 0);
    await firm.json('/migration/preview', { package: report(valid) }, '', 401);
    const staffEmail = ['filevine-staff', 'example.test'].join('@');
    await firm.json('/team', { email: staffEmail, name: 'Associate', role: 'lawyer' }, firm.owner);
    await firm.json('/team/invite', { email: staffEmail }, firm.owner);
    const lawyer = await firm.login(staffEmail);
    await firm.json('/migration/preview', { package: report(valid) }, lawyer, 403);
    await asOwner('commit', { package: report(valid.replace('Storefront fall', 'Changed title')), fingerprint: plan.fingerprint }, 409);
    let checkpoint = await asOwner('commit', { package: report(valid), fingerprint: plan.fingerprint });
    const id = checkpoint.job.id;
    while (checkpoint.next?.kind === 'contacts') checkpoint = await asOwner('resume', { id });
    await firm.restart();
    checkpoint = await asOwner('status', { id });
    assert.equal(checkpoint.next.sourceId, '78434001');
    await asOwner('resume', { id }, 400);

    const wrong = await firm.json('/conflicts', { client: 'Unrelated client', adverse: 'Horizon Transit Co.' }, firm.owner);
    const review = { confirmed: true, reviewNote: 'Reviewed client and adverse party against the source project.' };
    const searchProject = (sourceId, selection, status) => asOwner('conflicts', { id, sourceId, ...selection }, status);
    await searchProject(checkpoint.next.sourceId, {}, 400);
    await searchProject(checkpoint.next.sourceId, { adverse: 'Horizon Transit Co.', noAdverse: true }, 400);
    const wrongClient = await asOwner('resume', { id, review: { ...review, sourceId: checkpoint.next.sourceId, conflictId: wrong.id } }, 409);
    assert.match(wrongClient.error, /fresh conflict search/);
    const unrelated = await firm.json('/conflicts', { client: checkpoint.next.client, adverse: 'Horizon Transit Co.' }, firm.owner);
    const unrelatedReview = await asOwner('resume', { id, review: { ...review, sourceId: checkpoint.next.sourceId, conflictId: unrelated.id } }, 409);
    assert.match(unrelatedReview.error, /current Filevine project/);
    let priorReview;
    while (checkpoint.next) {
      if (priorReview) {
        const stale = await asOwner('resume', { id, review: priorReview }, 409);
        assert.match(stale.error, /current Filevine project/);
      }
      const sourceId = checkpoint.next.sourceId;
      const selection = sourceId === '78434002' ? { noAdverse: true } : { adverse: 'Horizon Transit Co.' };
      const search = await searchProject(sourceId, selection);
      if (selection.noAdverse) {
        assert.deepEqual(search.queries, [checkpoint.next.client]);
        await firm.json('/matters', { title: 'Unrelated native matter', ...review, conflictId: search.id }, firm.owner, 409);
      }
      priorReview = { ...review, sourceId, conflictId: search.id };
      checkpoint = await asOwner('resume', { id, review: priorReview });
    }
    assert.equal(checkpoint.job.state, 'completed');
    const native = (await firm.json('/state', undefined, firm.owner)).matters;
    assert.equal(native.length, 14);
    const first = native.find(row => row.matter_number === 'PI-2024-011');
    assert.equal(first.title, 'Ramos, bicycle collision');
    assert.equal(first.client, 'Lucía Ramos');
    assert.equal(first.opened_at, '2024-02-29T17:00:00.000Z');
    const cases=await firm.json('/reports?from=2024-02-29&to=2024-02-29',undefined,firm.owner);
    assert.equal(cases.dashboards.find(dashboard=>dashboard.id==='status').rows.find(row=>row.id===first.id)?.date,'2024-02-29');
    const clearance=await firm.json('/conflicts/'+first.conflict_id+'/review',undefined,firm.owner);
    assert.ok(clearance.review.created_at>=clearance.search.at,'The review uses its actual timestamp, separate from the source opening date');
    assert.equal(first.adverse, 'Horizon Transit Co.');
    const closed = native.find(row => row.matter_number === 'EST-2023-052');
    assert.equal(closed.lifecycle_status, 'closed');
    assert.equal(closed.adverse, '');
    assert.equal(native.find(row => row.matter_number === 'EMP-2025-004').title, 'O’Connor "on-call" claim');
    assert.equal(native.find(row => row.matter_number === 'FV-78434003').client, 'Mason & Finch, LLC');
    const history = await firm.json('/matters/' + first.id + '/migration', undefined, firm.owner);
    const row = JSON.parse(history.sources.find(source => source.kind === 'matters').source_json);
    assert.equal(JSON.parse(row.source_cells)['Intake Summary'], 'Client called from "La Estrella", the repair shop.');
    assert.equal((await asOwner('source', { id })).source.csv, valid);
    await firm.json('/matters/' + first.id + '/access', { email: staffEmail }, firm.owner);
    const staffHistory = await firm.json('/matters/' + first.id + '/migration', undefined, lawyer);
    assert.equal(JSON.parse(staffHistory.sources[0].source_json).source_cells, undefined);
    await firm.json('/migration/source', { id }, lawyer, 403);

    const replay = await preview(valid);
    assert.ok(replay.rows.every(row => row.status === 'imported'));
    assert.equal((await asOwner('commit', { package: report(valid), fingerprint: replay.fingerprint })).job.id, id);
    assert.equal((await asOwner('resume', { id })).job.state, 'completed');
    assert.equal((await firm.json('/state', undefined, firm.owner)).matters.length, 14);
    const changed = await preview(valid.replace('Ramos, bicycle collision', 'Changed project name'));
    assert.ok(changed.errors.some(error => /line 2 .*source changed/.test(error)));
    assert.ok((await asOwner('reconcile', { id })).report.gaps.length, 'A project report cannot approve a whole-firm cutover');

    other = await harness({ bindings: { OWNER_EMAIL: ['other-firm', 'example.test'].join('@') } });
    await firm.json('/migration/source', { id }, other.owner, 401);
    await other.json('/migration/source', { id }, other.owner, 404);
    await other.json('/matters/' + first.id + '/migration', undefined, other.owner, 404);
    const otherPlan = await other.json('/migration/preview', { package: report(valid) }, other.owner);
    assert.deepEqual(otherPlan.errors, []);
    assert.ok(otherPlan.rows.every(row => row.status === 'pending'));
    assert.equal((await other.json('/state', undefined, other.owner)).matters.length, 0);

    await firm.json('/matters/' + first.id + '/wall', { custodianEmail: staffEmail, members: [], reason: 'Confidential project', revision: null }, firm.owner);
    await asOwner('source', { id }, 403);
    await asOwner('status', { id }, 403);
  } finally {
    await other?.close();
    await firm.close();
  }
});

test('the Move in screen uploads, reviews and downloads a Filevine report', async () => {
  const firm = await harness();
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.goto(firm.origin + '/signin');
    const ownerEmail = ['owner', 'example.test'].join('@');
    await page.getByLabel('Email').fill(ownerEmail);
    await page.getByRole('button', { name: 'Email a sign-in link' }).click();
    await page.getByText('a sign-in link is on its way').waitFor();
    const mail = firm.mails.toReversed().find(message => message.to.includes(ownerEmail));
    const link = (mail.text ?? mail.html).match(/https:\/\/[^\s"<]+\/auth\/confirm\?token=[^\s"&<]+/)[0];
    await page.goto(link);
    await page.getByRole('button', { name: 'Confirm' }).click();
    await page.getByLabel('Your name').fill('Test Principal');
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Finish setup' }).click();
    await section(page, 'Move in');

    const csv = valid.split('\r\n').slice(0, 2).join('\r\n') + '\r\n';
    await page.getByLabel('Filevine List of Projects CSV').setInputFiles({ name: filename, mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await page.getByRole('button', { name: 'Preview whole firm move' }).click();
    const projects = page.getByRole('table', { name: 'Filevine projects' });
    await projects.getByRole('cell', { name: 'Lucía Ramos' }).waitFor();
    await projects.getByRole('cell', { name: '2024-02-29' }).waitFor();
    await page.getByText('Source fields kept in history only', { exact: false }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await page.getByRole('button', { name: 'Commit reviewed package' }).click();
    await page.getByRole('button', { name: 'Apply next source record' }).click();
    await page.getByLabel('The project file names no adverse party.').check();
    await page.getByRole('button', { name: 'Search conflicts for next matter' }).click();
    await page.getByLabel('Conflict conclusion and clearance').fill('Reviewed source project and firm conflicts.');
    await page.getByRole('checkbox', { name: 'I reviewed the source matter, every match and my authority to open it.' }).check();
    await page.getByRole('button', { name: 'Import reviewed source matter' }).click();
    await page.getByText('completed · 2 of 2 records').waitFor();
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download original Filevine CSV' }).click();
    const download = await downloading;
    assert.equal(download.suggestedFilename(), filename);
    assert.equal(await readFile(await download.path(), 'utf8'), csv);
  } finally {
    await browser?.close();
    await firm.close();
  }
});
