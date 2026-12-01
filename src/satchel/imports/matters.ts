import {allWallsAllow, requireWholeFirmWallAccess} from '../wall-doors';
import { Buffer } from 'node:buffer';
import { openMatter } from '../matters';
import { caseNumber, importedCaseNumber } from '../matter-fields';
import { audit, digest, human, id, insist, need, now, rows, stmt, text, type Actor, type Data } from '../model';
import { localInstant } from '../reminder-time';
import { parseCsv } from './csv';
import { legacyPracticePantherVersion, practicePantherColumns, practicePantherMatter, practicePantherVersion } from './practicepanther';

const clioVersion = 'clio-matters-v2';
const rowTables = { clio: 's_matter_import_rows', practicepanther: 's_practicepanther_matter_import_rows' } as const;
const COLUMNS = ['id', 'display_number', 'description', 'client', 'adverse_party'];
// Optional mapped columns (MATTER-001): a present, non-empty case number is recorded on the matter.
const OPTIONAL = ['case_number'];
type Diagnostic = { severity: 'error' | 'warning'; code: string; message: string; line?: number };
type ImportRow = { sourceId: string; number: string; caseNumber: string; title: string; client: string; adverse: string; line: number; digest: string; raw: Record<string, string>; status: string; sourceStatus?: string; openedDate?: string; closedDate?: string; matterId?: string };

async function owner(db: D1Database, actor: Actor) {
  human(actor); need(actor, 'owner');await requireWholeFirmWallAccess(db,actor);
  insist(await stmt(db, "SELECT 1 FROM oa_operators WHERE id=? AND email=? AND role='owner' AND status='active'", actor.id, actor.email).first(), 'Only the active principal can import matters', 403);
}

async function source(csv: unknown, filename: unknown, requestedSource: unknown) {
  insist(requestedSource === undefined || requestedSource === 'clio' || requestedSource === 'practicepanther', 'Choose Clio or PracticePanther as the source');
  const system = requestedSource === 'practicepanther' ? 'practicepanther' : 'clio';
  const label = system === 'practicepanther' ? 'PracticePanther' : 'Clio';
  const mappingVersion = system === 'practicepanther' ? practicePantherVersion : clioVersion;
  insist(typeof csv === 'string' && csv.length > 0, `Choose a ${label} matters CSV`);
  const bytes = Buffer.from(csv, 'utf8');
  insist(bytes.length <= 1_000_000, 'The matters CSV must be at most 1 MB');
  insist(!csv.includes('\0'), 'The CSV contains a NUL character');
  const name = filename === undefined ? `${system}-matters.csv` : text(filename, 'CSV filename', 200);
  const parsed = parseCsv(csv);
  const panther = system === 'practicepanther' ? practicePantherColumns(parsed.headers) : undefined;
  if (!panther) {
    const missing = COLUMNS.filter(column => !parsed.headers.includes(column));
    insist(!missing.length, `The CSV is missing required columns: ${missing.join(', ')}`);
  }
  insist(parsed.rows.length > 0 && parsed.rows.length <= 1000, 'Import between 1 and 1,000 matters per file');
  const diagnostics: Diagnostic[] = [], seen = new Set<string>(), numbers = new Set<string>();
  const mappedColumns = panther ? [panther.sourceId, panther.number, panther.title, panther.client, panther.status, panther.opened] : [...COLUMNS, ...OPTIONAL];
  const ignoredColumns = parsed.headers.filter(column => !mappedColumns.includes(column));
  if (ignoredColumns.length) diagnostics.push({ severity: 'warning', code: 'UNMAPPED_COLUMNS', message: `Columns retained in provenance only: ${ignoredColumns.join(', ')}` });
  const importedRows: ImportRow[] = await Promise.all(parsed.rows.map(async ({ line, value: raw }) => {
    let invalid = false;
    const fail = (code: string, message: string) => {
      invalid = true;
      diagnostics.push({ severity: 'error', code, message: `Row ${line}: ${message}`, line });
    };
    const fields = panther ? practicePantherMatter(raw, panther, fail) : {
      sourceId: raw.id.trim(), number: raw.display_number.trim(), caseNumber: (raw.case_number ?? '').trim(),
      title: raw.description.trim(), client: raw.client.trim(), adverse: raw.adverse_party.trim(),
    };
    const row: ImportRow = { ...fields, line, raw, digest: '', status: 'pending' };
    const required = panther
      ? [['sourceId', 'Matter ID or Number', 300], ['number', 'Number', 200], ['title', 'Matter', 200], ['client', 'Contact', 200]] as const
      : [['sourceId', 'id', 300], ['number', 'display_number', 200], ['title', 'description', 200], ['client', 'client', 200], ['adverse', 'adverse_party', 200]] as const;
    for (const [key, label, max] of required) {
      if (!row[key] || row[key].length > max || /[\u0000-\u001f\u007f]/.test(row[key])) fail('INVALID_FIELD', `${label} must contain 1–${max} characters without control characters`);
    }
    if (row.caseNumber) { try { caseNumber(row.caseNumber); } catch { fail('INVALID_FIELD', 'case_number must contain at most 100 characters without control characters'); } }
    if (panther) {
      if (invalid) row.status = 'invalid';
    } else {
      if (seen.has(row.sourceId)) fail('DUPLICATE_ID', 'this source matter id appears more than once');
      if (numbers.has(row.number)) fail('DUPLICATE_NUMBER', 'this source display number appears more than once');
      seen.add(row.sourceId); numbers.add(row.number);
    }
    // Exact cell content, including unmapped cells, is part of source identity.
    row.digest = await digest(JSON.stringify(Object.fromEntries(Object.keys(raw).sort().map(key => [key, raw[key]]))));
    return row;
  }));
  if (panther) {
    const firstById = new Map<string, ImportRow>(), firstByNumber = new Map<string, ImportRow>();
    for (const row of importedRows) {
      const sameId = firstById.get(row.sourceId), sameNumber = firstByNumber.get(row.number);
      if (row.sourceId && !sameId) firstById.set(row.sourceId, row);
      if (row.number && !sameNumber) firstByNumber.set(row.number, row);
      const first = sameId ?? sameNumber;
      if (!first) continue;
      if (first.digest === row.digest) {
        row.status = 'duplicate';
        diagnostics.push({ severity: 'warning', code: 'DUPLICATE_ROW', line: row.line, message: `Row ${row.line}: identical to row ${first.line}; skipped` });
        continue;
      }
      row.status = 'invalid';
      if (sameId && sameId.number !== row.number) {
        sameId.status = 'invalid';
        diagnostics.push({ severity: 'error', code: 'DUPLICATE_ID', line: row.line, message: `Rows ${sameId.line} and ${row.line}: the same Matter ID has different source values; reconcile these rows` });
      }
      if (sameNumber) {
        sameNumber.status = 'invalid';
        diagnostics.push({ severity: 'error', code: 'DUPLICATE_NUMBER', line: row.line, message: `Rows ${sameNumber.line} and ${row.line}: the same matter number has different source values; reconcile these rows` });
      }
    }
  }
  const sha256 = await digest(bytes);
  const fingerprint = await digest(JSON.stringify([mappingVersion, 'main', 'role:owner', name, sha256]));
  return { fingerprint, system, label, table: rowTables[system], mappingVersion, filename: name, sha256, originalBase64: bytes.toString('base64'), rows: importedRows, diagnostics, ignoredColumns };
}

async function preview(db: D1Database, plan: Awaited<ReturnType<typeof source>>) {
  const ids = JSON.stringify(plan.rows.flatMap(row => plan.system === 'practicepanther' ? [row.sourceId, row.number] : [row.sourceId]));
  const existing = await rows(db, `SELECT source_id,source_digest,source_number,matter_id FROM ${plan.table} WHERE source_id IN (SELECT value FROM json_each(?))`, ids);
  const numbered = await rows(db, 'SELECT id,matter_number AS number FROM s_matters WHERE matter_number IN (SELECT value FROM json_each(?))', JSON.stringify(plan.rows.map(row => row.number)));
  const byId = new Map(existing.map(row => [row.source_id, row])), byNumber = new Map(numbered.map(row => [row.number, row]));
  for (const row of plan.rows) {
    if (row.status !== 'pending') continue;
    // The first PracticePanther mapping used the number even when an ID was in the file.
    const legacy = plan.system === 'practicepanther' ? byId.get(row.number) : undefined;
    const old = byId.get(row.sourceId) ?? (legacy?.source_number === row.number && legacy?.source_digest === row.digest ? legacy : undefined);
    const collision = byNumber.get(row.number);
    if (old) {
      row.sourceId = old.source_id;
      row.matterId = old.matter_id;
      row.status = old.source_digest === row.digest ? 'imported' : 'conflict';
      if (row.status === 'conflict') plan.diagnostics.push({ severity: 'error', code: 'SOURCE_CHANGED', line: row.line, message: `Row ${row.line}: this source identity was already imported with different content. Reconcile it with the principal; no overwrite is allowed.` });
    } else if (collision) {
      row.status = 'conflict';
      plan.diagnostics.push({ severity: 'error', code: 'NUMBER_TAKEN', line: row.line, message: `Row ${row.line}: this display number already belongs to a matter. Reconcile the source identity before importing.` });
    }
  }
  return { fingerprint: plan.fingerprint, mappingVersion: plan.mappingVersion, filename: plan.filename, rows: plan.rows.map(({ raw, ...row }) => row), diagnostics: plan.diagnostics, summary: { total: plan.rows.length, imported: plan.rows.filter(row => row.status === 'imported').length, pending: plan.rows.filter(row => row.status === 'pending').length, ignoredColumns: plan.ignoredColumns, errors: plan.diagnostics.filter(d => d.severity === 'error').map(d => d.message) } };
}

export async function matterImport(db: D1Database, actor: Actor, op: string, body: Data) {
  await owner(db, actor);
  insist(body && typeof body === 'object' && !Array.isArray(body), 'Supply an import JSON object');
  if (op === 'status') {
    const fingerprint = text(body.fingerprint, 'Import fingerprint', 64);
    const original = await stmt(db, 'SELECT * FROM s_matter_import_files WHERE fingerprint=?', fingerprint).first<Data>();
    insist(original, 'Matter import not found', 404);
    const system = [practicePantherVersion, legacyPracticePantherVersion].includes(original.mapping_version) ? 'practicepanther' : 'clio';
    const journal = await rows(db, `SELECT *, ? AS source_system FROM ${rowTables[system]} WHERE fingerprint=? ORDER BY source_line`, system, fingerprint);
    await owner(db, actor);
    return { original, rows: journal };
  }
  insist(['preview', 'commit', 'resume'].includes(op), 'Unknown matter import action', 404);
  const plan = await source(body.csv, body.filename, body.source), review = await preview(db, plan);
  await owner(db, actor);
  if (op === 'preview') return review;
  insist(body.fingerprint === plan.fingerprint, 'The file changed since preview; preview it again before committing', 409);
  if (plan.system === 'clio') insist(review.summary.errors.length === 0, 'Resolve the CSV and reconciliation errors before importing', 409);
  const sourceId = text(body.sourceId, 'Source matter id', 300);
  const row = plan.rows.find(candidate => candidate.sourceId === sourceId && ['pending', 'imported'].includes(candidate.status))
    ?? plan.rows.find(candidate => candidate.sourceId === sourceId);
  insist(row, 'Source matter not found in this file', 404);
  insist(row.status === 'pending' || row.status === 'imported', `Resolve the CSV and reconciliation errors for row ${row.line} before importing`, 409);
  const replay = async () => {
    const old = await stmt(db, `SELECT source_digest,matter_id,source_number FROM ${plan.table} WHERE source_id=?`, row.sourceId).first<Data>();
    if (!old) return undefined;
    await owner(db, actor);
    insist(old.source_digest === row.digest, 'This source matter was already imported with different content; reconcile it before proceeding', 409);
    return { replayed: true, matter: { id: old.matter_id, number: old.source_number }, sourceId: row.sourceId, fingerprint: plan.fingerprint };
  };
  const previous = await replay();
  if (previous) return previous;
  const conflictId = text(body.conflictId, 'Conflict search', 100);
  const adverse = row.adverse || text(body.adverse, 'Adverse party', 200);
  const conflict = await stmt(db, 'SELECT client,adverse FROM s_conflicts WHERE id=? AND actor=?', conflictId, actor.email).first<Data>();
  insist(conflict && conflict.client === row.client && conflict.adverse === adverse, 'Run and review a fresh conflict search for this row’s exact client and adverse party', 409);
  const matterId = `${plan.system}-matter:${await digest(row.sourceId)}`, at = now(), guard = id();
  const timezone = row.openedDate ? (await stmt(db, 'SELECT timezone FROM s_firm WHERE id=1').first<string>('timezone') ?? 'UTC') : null;
  const openedAt = row.openedDate && timezone ? new Date(localInstant(row.openedDate, '12:00', timezone,
    `Row ${row.line}: Opened Date does not exist in the firm timezone`)).toISOString() : null;
  const statements = [
    stmt(db, `INSERT INTO s_guard(id,ok) VALUES(?,CASE WHEN EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND email=? AND role='owner' AND status='active') AND ${allWallsAllow('?')}
      AND (? IS NULL OR COALESCE((SELECT timezone FROM s_firm WHERE id=1),'UTC')=?) THEN 1 ELSE 0 END)`, guard, actor.id, actor.email, actor.email, timezone, timezone),
    // Keep the historical opening date separate from the current conflict review time.
    ...(plan.system === 'practicepanther'
      ? [stmt(db, 'UPDATE s_matters SET opened_at=COALESCE(?,opened_at), lifecycle_status=? WHERE id=?', openedAt, row.sourceStatus, matterId)] : []),
    stmt(db, 'INSERT OR IGNORE INTO s_matter_import_files(fingerprint,mapping_version,filename,sha256,original_base64,total,imported_by,imported_at) VALUES(?,?,?,?,?,?,?,?)', plan.fingerprint, plan.mappingVersion, plan.filename, plan.sha256, plan.originalBase64, plan.rows.length, actor.email, at),
    stmt(db, `INSERT INTO ${plan.table}(source_id,source_digest,source_number,matter_id,fingerprint,source_line,source_json,conflict_id,review_note,reviewed_by,imported_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`, row.sourceId, row.digest, row.number, matterId, plan.fingerprint, row.line, JSON.stringify(row.raw), conflictId, text(body.reviewNote, 'Conflict review conclusion', 2000), actor.email, at),
    audit(db, actor, 'matter.imported', matterId, `${plan.label} ${row.sourceId}; source number ${row.number}; file ${plan.sha256}; reviewed fingerprint ${plan.fingerprint}`),
    stmt(db, 'DELETE FROM s_guard WHERE id=?', guard),
    ...(row.caseNumber ? importedCaseNumber(db, actor, matterId, row.caseNumber, { system: plan.system, sourceId: row.sourceId, column: 'case_number', line: row.line, fingerprint: plan.fingerprint, mappingVersion: plan.mappingVersion }) : []),
  ];
  try {
    const matter = await openMatter(db, actor, { title: row.title, conflictId, confirmed: body.confirmed, reviewNote: body.reviewNote }, matterId, { number: row.number, statements });
    await owner(db, actor);
    return { replayed: false, matter, sourceId: row.sourceId, fingerprint: plan.fingerprint };
  } catch (error) {
    // A competing identical commit may have won. Its durable row is sufficient
    // to acknowledge success without creating another review or native matter.
    const concurrent = await replay();
    if (concurrent) return concurrent;
    throw error;
  }
}

export async function matterImportState(db: D1Database, actor: Actor) {
  await owner(db, actor);
  const imports = await rows(db, `SELECT f.fingerprint,f.mapping_version AS mappingVersion,f.filename,f.sha256,f.total,f.imported_by,f.imported_at,
    (SELECT COUNT(*) FROM s_matter_import_rows r WHERE r.fingerprint=f.fingerprint) +
    (SELECT COUNT(*) FROM s_practicepanther_matter_import_rows r WHERE r.fingerprint=f.fingerprint) AS imported
    FROM s_matter_import_files f ORDER BY f.imported_at DESC`);
  await owner(db, actor);
  return { imports };
}
