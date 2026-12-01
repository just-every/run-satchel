import { date, insist } from '../model';

export const practicePantherVersion = 'practicepanther-matters-v1';

export function practicePantherColumns(headers: string[]) {
  // The Matters grid can export the visible columns or all columns.
  const byName = new Map(headers.map(header => [header.toLowerCase(), header]));
  const find = (...names: string[]) => names.map(name => byName.get(name)).find(Boolean);
  const number = find('matter number', 'number');
  const title = find('matter name', 'matter', 'name');
  const client = find('contact', 'contact name', 'client', 'client name', 'primary contact');
  const status = find('status', 'matter status');
  const opened = find('open date', 'date opened');
  const closed = find('close date', 'date closed');
  insist(title && client && status, 'The PracticePanther Matters CSV needs the Matter Name (or Matter), Contact and Status columns');
  return { number, title, client, status, opened, closed };
}

function sourceDate(value: string) {
  if (!value) return '';
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  const iso = us ? `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}` : value;
  return date(iso);
}

export function practicePantherMatter(
  raw: Record<string, string>,
  columns: ReturnType<typeof practicePantherColumns>,
  fail: (code: string, message: string) => void,
) {
  const cell = (header: string | undefined) => header ? raw[header].trim() : '';
  let title = cell(columns.title);
  let number = cell(columns.number);
  const combined = /^(.+?)\s+-\s+(.+)$/.exec(title);
  if (combined && (!columns.number || (columns.title.toLowerCase() === 'matter' && combined[1] === number))) {
    number = combined[1];
    title = combined[2];
  }
  if (!number) fail('MISSING_NUMBER', 'Include a Matter Number column or export the Matter column with the Number - Matter name display setting');
  const client = cell(columns.client);
  const status = cell(columns.status).toLowerCase();
  if (status !== 'open' && status !== 'closed') {
    fail('UNSUPPORTED_STATUS', 'Only Open and Closed matters can be imported from this export');
  }
  const readDate = (column: string | undefined) => {
    try {
      return sourceDate(cell(column));
    } catch {
      fail('INVALID_DATE', `${column} must be blank or a valid MM/DD/YYYY or YYYY-MM-DD date`);
      return '';
    }
  };
  const opened = readDate(columns.opened), closed = readDate(columns.closed);
  if (opened && closed && closed < opened) fail('INVALID_DATE', 'Close Date precedes Open Date');
  return { sourceId: number, number, title, client, adverse: '', caseNumber: '',
    sourceStatus: status, openedAt: opened ? opened + 'T00:00:00.000Z' : null, closedDate: closed };
}
