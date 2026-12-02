import { type Row, type Run } from './common';

export type FilevineReport = { filename: string; csv: string };

export function FilevineReportInput({ run, change }: { run: Run; change: (report: FilevineReport) => void }) {
  return <label>Filevine List of Projects CSV
    <input type="file" accept=".csv,text/csv" onChange={event => {
      const input = event.currentTarget;
      const file = input.files?.[0];
      input.value = '';
      if (file) run(async () => {
        if (file.size > 1_000_000) throw new Error('The Filevine CSV must be at most 1 MB.');
        const csv = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
        change({ filename: file.name, csv });
      });
    }} />
  </label>;
}

export function FilevineProjects({ preview }: { preview: Row }) {
  return <><p>These counts cover this CSV. A project report cannot reconcile a whole-firm cutover.</p>
  <p>Source fields kept in history only: {preview.filevineRetainedFields.join(', ')}.</p>
  <div className="table-scroll"><table>
    <caption>Filevine projects</caption>
    <thead><tr><th scope="col">Matter</th><th scope="col">Client</th><th scope="col">Opened</th><th scope="col">Filevine phase</th><th scope="col">Satchel status</th><th scope="col">Import</th></tr></thead>
    <tbody>{preview.rows.filter((row: Row) => row.kind === 'matters').map((row: Row) => <tr key={row.sourceId}>
      <th scope="row">{row.number} · {row.title}</th>
      <td>{row.client}</td><td>{row.openedAt.slice(0, 10)}</td><td>{row.sourcePhase}</td><td>{row.statusAtSource}</td><td>{row.status}</td>
    </tr>)}</tbody>
  </table></div></>;
}

export function downloadFilevineReport(report: FilevineReport) {
  const url = URL.createObjectURL(new Blob([report.csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = report.filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
