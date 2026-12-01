import { useEffect, useState } from 'react';
import { api, Empty, Field, Form, type Row, type Run } from './common';

export function MatterImport({ run, tick }: { run: Run; tick: number }) {
  const [csv, setCsv] = useState(''), [filename, setFilename] = useState('clio-matters.csv');
  const [source, setSource] = useState('clio');
  const [preview, setPreview] = useState<Row>(), [search, setSearch] = useState<Row>();
  const [imports, setImports] = useState<Row[]>([]), [journal, setJournal] = useState<Row>();
  useEffect(() => { api('/matter-import').then(result => setImports(result.imports)).catch(error => run(async () => { throw error; })); }, [tick]);
  function change(value: string, name = filename) { setCsv(value); setFilename(name); setPreview(undefined); setSearch(undefined); }
  const input = { csv, filename, source };
  async function refresh() { setPreview(await api('/matter-import/preview', input)); setSearch(undefined); }
  const panther = source === 'practicepanther';
  const blocked = !panther && preview?.summary.errors.length > 0;
  async function searchFor(row: Row, adverse: string) {
    const result = await api('/conflicts', { client: row.client, adverse });
    setSearch({ ...result, sourceId: row.sourceId });
  }
  return <section className="panel" style={{overflowWrap:'anywhere'}}>
    <h2>{panther ? 'PracticePanther matters' : 'Clio matters'}</h2>
    <label><span id="matter-csv-source-label">Matter CSV source</span><select aria-labelledby="matter-csv-source-label" value={source} onChange={event => {
      setSource(event.target.value); change('', `${event.target.value}-matters.csv`);
    }}><option value="clio">Clio</option><option value="practicepanther">PracticePanther</option></select></label>
    <p>{panther ? 'Upload a CSV from the PracticePanther Matters grid with Number, Matter, Contact and Status. Include Matter ID for source identity. Then enter the adverse party and review conflicts for each matter.' : 'Preserve each source matter number. Prepare the CSV columns described in IMPORTING.md, then review and open one matter at a time.'}</p>
    <label>Matters CSV<input key={source} type="file" accept=".csv,text/csv" onChange={event => {
      const file = event.target.files?.[0];
      if (file) run(async () => {
        const contents = panther ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer()) : await file.text();
        change(contents, file.name);
      });
    }} /></label>
    <label>Matter CSV contents<textarea rows={7} value={csv} onChange={event => change(event.target.value)} /></label>
    <button disabled={!csv} onClick={() => run(refresh, 'Matter preview complete; no matters were changed')}>Preview matters</button>
    {preview && <div className="review">
      <h3>Review source matters</h3>
      <p>{preview.summary.imported} already imported · {preview.summary.pending} pending · {preview.summary.total} source rows</p>
      {preview.diagnostics.map((diagnostic: Row, index: number) => <p key={index} role={diagnostic.severity === 'error' ? 'alert' : undefined}>{diagnostic.message}</p>)}
      {preview.rows.map((row: Row) => <article className="record" key={row.line}>
        <strong>{row.number} · {row.title}</strong>
        <p>{row.client}{panther ? ` · Source status: ${row.sourceStatus}${row.openedDate ? ' · Opened ' + row.openedDate : ''}${row.closedDate ? ' · Source close date ' + row.closedDate + ' (retained in provenance)' : ''}` : ` · Adverse party: ${row.adverse}`}</p>
        <small>{panther ? `Source row ${row.line}` : `Clio ID ${row.sourceId}`} · {row.status === 'imported' ? 'Imported; replay will keep the existing matter' : row.status}</small>
        {row.status === 'imported' ? <button className="quiet" disabled={blocked} onClick={() => run(async () => {
          await api('/matter-import/resume', { ...input, fingerprint: preview.fingerprint, sourceId: row.sourceId }); await refresh();
        }, 'Existing matter retained; no duplicate created')}>Verify existing import</button> : row.status === 'pending' && <>
          {panther ? <Form label={`Search conflicts for ${row.number}`} submit={data => run(() => searchFor(row, data.adverse), 'Search recorded. Review possible matches and record your conclusion.')}>
            <Field label={`Adverse party for ${row.number}`} name="adverse" />
          </Form> : <button disabled={blocked} onClick={() => run(() => searchFor(row, row.adverse), 'Search recorded. Review possible matches and record your conclusion.')}>Search conflicts for {row.number}</button>}
          {search && search.sourceId === row.sourceId && <div className="review">
            <h4>{search.matches.length} possible matches</h4>
            {panther && <p>Adverse party searched: {search.adverse}</p>}
            <p>This search covers firm records. The principal must assess conflicts and any required clearance.</p>
            {search.matches.map((match: Row) => <p key={match.id}><strong>{match.name}</strong> {match.aliases}</p>)}
            <Form label={`Import reviewed matter ${row.number}`} submit={data => run(async () => {
              await api('/matter-import/commit', { ...input, fingerprint: preview.fingerprint, sourceId: row.sourceId, conflictId: search.id, adverse: search.adverse, confirmed: data.confirmed === 'on', reviewNote: data.reviewNote });
              await refresh();
            }, 'Matter imported with its source number and recorded human review')}>
              <Field label="Conflict conclusion and any clearance" name="reviewNote" />
              <label className="check"><input type="checkbox" name="confirmed" required />I reviewed these results and am authorized to {panther ? 'import' : 'open'} this matter.</label>
            </Form>
          </div>}
        </>}
      </article>)}
    </div>}
    <h3>Matter import journal</h3>
    {!imports.length && <Empty>No matters imported yet.</Empty>}
    {imports.map(item => <article className="record" key={item.fingerprint}>
      <strong>{item.filename}</strong><p>{item.imported} / {item.total} rows first imported from this file</p>
      <button className="quiet" onClick={() => run(async () => {
        const result = await api('/matter-import/status', { fingerprint: item.fingerprint }); setJournal(result);
      }, 'Matter provenance opened')}>View matter provenance</button>
      <button className="quiet" onClick={() => run(async () => {
        const result = await api('/matter-import/status', { fingerprint: item.fingerprint });
        const bytes = Uint8Array.from(atob(result.original.original_base64), value => value.charCodeAt(0));
        const contents = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
        const originalSource = result.original.mapping_version.startsWith('practicepanther-') ? 'practicepanther' : 'clio';
        setSource(originalSource); change(contents, result.original.filename);
        setPreview(await api('/matter-import/preview', { csv: contents, filename: result.original.filename, source: originalSource }));
      }, 'Original CSV loaded. Review each remaining matter before importing.')}>Resume from original CSV</button>
    </article>)}
    {journal && <details open><summary>Source identities and reviews</summary>
      <p>{journal.original.filename} · SHA-256 {journal.original.sha256}</p>
      {journal.rows.map((row: Row) => {
        const sourceName = row.source_system === 'practicepanther' ? 'PracticePanther' : 'Clio';
        const sourceIdentity = row.source_system === 'practicepanther' && row.source_id === row.source_number
          ? sourceName : `${sourceName} ID ${row.source_id}`;
        return <article className="record" key={row.source_id}><strong>{row.source_number} · {sourceIdentity}</strong>
          <p>{row.review_note}</p><small>{row.reviewed_by} · {row.imported_at} · source row {row.source_line}</small>
        </article>;
      })}
    </details>}
  </section>;
}
