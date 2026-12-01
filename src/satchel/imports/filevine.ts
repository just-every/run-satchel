import { canonicalJson, sha256 } from '../../modules/import-kit/src/d1/index';
import { date, insist, text } from '../model';
import { parseCsv } from './csv';
import type { Kind, MovePackage } from './package';

export const filevineSchema = 'satchel-filevine-projects-v1';
export const filevineAccount = 'filevine:projects';
const required = ['Org Name', 'Project ID', 'Name', 'Client Full Name', 'Create Date', 'Phase', 'Phase Date'];
const promoted = new Set(['Project Number', 'Name', 'Client Full Name', 'Create Date', 'Phase']);
type FilevineSource = { filename: string; csv: string; archivedPhases: string[] };

function field(value: unknown, label: string, limit = 200) {
  const result = text(value, label, limit);
  insist(!/[\u0000-\u001f\u007f]/.test(result), `${label} contains a control character`);
  return result;
}

function reportDate(value: string, label: string) {
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(?:0?[1-9]|1[0-2]):[0-5]\d(?::[0-5]\d)? [AP]M)?$/i.exec(value);
  const iso = /^\d{4}-\d{2}-\d{2}(?:(?:T| )(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/.test(value);
  try {
    return date(us ? `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}` : iso ? value.slice(0, 10) : '') + 'T00:00:00.000Z';
  } catch {
    throw new Error(`${label} must be a valid Filevine date (M/D/YYYY or ISO)`);
  }
}

function csvRow(values: string[]) {
  return values.map(value => '"' + value.replaceAll('"', '""') + '"').join(',');
}

export function filevinePackage(input: unknown, columns: Record<Kind, string[]>) {
  insist(input && typeof input === 'object' && !Array.isArray(input), 'Supply a Filevine report');
  const source = input as Partial<FilevineSource>;
  const filename = field(source.filename, 'Filevine CSV filename');
  insist(!/[\\/]/.test(filename), 'Use a filename without a path');
  const csv = source.csv;
  insist(typeof csv === 'string' && !csv.includes('\0'), 'Supply the Filevine CSV as UTF-8 text without NUL characters');
  const size = new TextEncoder().encode(csv).length;
  insist(size > 0 && size <= 1_000_000, 'The Filevine CSV must be between 1 byte and 1 MB');
  const archiveLabels = source.archivedPhases ?? ['Archived'];
  insist(Array.isArray(archiveLabels) && archiveLabels.length > 0 && archiveLabels.length <= 50, 'Supply 1–50 Filevine archived phase names');
  const archivedPhases = [...new Set(archiveLabels.map(label => field(label, 'Archived phase name').toLowerCase()))].sort();
  const archived = new Set(archivedPhases);
  const parsed = parseCsv(csv);
  const missing = required.filter(name => !parsed.headers.includes(name));
  insist(!missing.length, `Filevine List of Projects is missing columns: ${missing.join(', ')}`);
  insist(parsed.rows.length > 0 && parsed.rows.length <= 500, 'Upload 1–500 Filevine projects per CSV');

  const errors: string[] = [], ids = new Set<string>(), numbers = new Set<string>();
  const matterColumns = [...columns.matters, 'closed_at', 'source_org', 'source_phase', 'source_project_type', 'source_line', 'source_cells'];
  const contacts = [csvRow(columns.contacts)], matters = [csvRow(matterColumns)];
  let org = '';
  for (const { line, value } of parsed.rows) {
    try {
      const rowOrg = field(value['Org Name'], 'Org Name');
      org ||= rowOrg;
      insist(rowOrg === org, 'Export one Filevine organization per CSV');
      const projectId = value['Project ID'].trim();
      insist(/^[1-9]\d{0,29}$/.test(projectId), 'Project ID must be a positive whole number');
      insist(!ids.has(projectId), 'Duplicate Project ID');
      ids.add(projectId);
      const number = field(value['Project Number']?.trim() || `FV-${projectId}`, 'Project Number');
      insist(!numbers.has(number), 'Duplicate Project Number');
      numbers.add(number);
      const title = field(value.Name, 'Name');
      const client = field(value['Client Full Name'], 'Client Full Name');
      const phase = field(value.Phase, 'Phase');
      const openedAt = reportDate(value['Create Date'].trim(), 'Create Date');
      const closed = archived.has(phase.toLowerCase());
      const closedAt = closed ? reportDate(value['Phase Date'].trim(), 'Archived project Phase Date') : '';
      insist(!closed || closedAt >= openedAt, 'Archived project Phase Date precedes Create Date');
      const sourceCells = canonicalJson(value);
      insist(new TextEncoder().encode(sourceCells).length <= 100_000, 'Project row exceeds 100 KB. Export fewer columns for this report.');
      const clientId = `project-client:${projectId}`;
      contacts.push(csvRow([clientId, client]));
      matters.push(csvRow([projectId, number, title, clientId, '', closed ? 'closed' : 'open', openedAt, closedAt,
        rowOrg, phase, value['Project Type'] ?? '', String(line), sourceCells]));
    } catch (error) {
      errors.push(`Filevine CSV line ${line}: ${(error as Error).message}`);
    }
  }

  const datasets = {} as MovePackage['datasets'], counts = {} as MovePackage['counts'], coverage: MovePackage['coverage'] = {};
  for (const kind of Object.keys(columns) as Kind[]) {
    datasets[kind] = kind === 'contacts' ? contacts.join('\n') : kind === 'matters' ? matters.join('\n') : csvRow(columns[kind]);
    counts[kind] = kind === 'contacts' || kind === 'matters' ? matters.length - 1 : 0;
    coverage[kind] = 'partial';
  }
  const movePackage: MovePackage = {
    schema: filevineSchema, account: filevineAccount, sourceAccount: org, phase: 'snapshot',
    files: [], staff: {}, clientRepairs: {}, datasets, counts, coverage,
    balances: { billedCents: 0, unbilledCents: 0, arCents: 0, trustCents: 0 },
    filevine: { filename, csv, archivedPhases }, filevineErrors: errors,
    sourceFiles: [{ name: filename, sha256: sha256(csv), size }],
  };
  return { movePackage, retainedFields: parsed.headers.filter(header => !promoted.has(header)) };
}
