import { useState, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getAllBatches, updateBatch, seedBatches } from '../db';
import { useAuth } from '../contexts/AuthContext';
import DTRPagePreview from '../components/DTRPagePreview';
import { exportToDocx } from '../utils/exportDocx';
import { describeApiError, fetchBatches, isNetworkError, updateServerBatch } from '../hooks/useSync';
import { FileText, FileType2, Loader2, Printer, Save } from 'lucide-react';
import ConfirmModal from '../components/ConfirmModal';
import Toast from '../components/Toast';
import { PageHero } from '../components/PageKit';
import { Loading, Skel } from '../components/Skeleton';
import './Pages.css';

export default function Review({ isOnline }) {
  const { settings } = useAuth();
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState('');
  const [batch, setBatch] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [zoom, setZoom] = useState(null); // shared by every sheet; null = fit

  // The PDF writer is large: load it here in the background, which also keeps it for offline use.
  useEffect(() => { import('../utils/exportPdf').catch(() => {}); }, []);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [pendingId, setPendingId] = useState(null); // batch picked while edits are unsaved
  const [search, setSearch] = useState('');
  const [toast, setToast] = useState(null);
  const notify = (message, type = 'success') => setToast({ type, message, key: Date.now() });

  const { data: batches = [], isLoading } = useQuery({
    queryKey: ['batches', { isOnline }],
    networkMode: 'always', // the saved copy must load offline too
    queryFn: async () => {
      const read = async () => (await getAllBatches()).sort((a, b) => b.createdAt - a.createdAt);
      const local = await read();
      if (!isOnline) return local;
      const fresh = fetchBatches().then(list => seedBatches(list)).then(read);
      // Nothing on this device yet: wait for the server instead of showing an empty page.
      if (!local.length) return fresh.catch(() => local);
      fresh.then(list => queryClient.setQueryData(['batches', { isOnline }], list)).catch(() => { });
      return local;
    },
    staleTime: 1000 * 60 * 5,
  });

  // Auto-select first batch when the list first loads
  useEffect(() => {
    if (batches.length > 0 && !selectedId) {
      setSelectedId(String(batches[0].id));
      setBatch(batches[0]);
    }
  }, [batches]);

  function selectBatch(id, force = false) {
    if (dirty && !force) { setPendingId(id); return; }
    setDirty(false);
    setPendingId(null);
    setSelectedId(id);
    const b = batches.find(x => String(x.id) === id);
    setBatch(b || null);
  }

  function handleEmpChange(ei, newEmpData) {
    setDirty(true);
    setBatch(prev => {
      const employees = [...prev.employees];
      employees[ei] = newEmpData;
      return { ...prev, employees };
    });
  }

  async function saveEdits() {
    if (!batch || saving) return;
    setSaving(true);
    try {
      let onServer = false;
      if (isOnline) {
        try {
          await updateServerBatch(batch.id, { employees: batch.employees });
          onServer = true;
        } catch (e) {
          // Only a lost connection is safe to queue; a refusal would fail again later.
          if (!isNetworkError(e)) throw e;
        }
      }
      if (!onServer) await updateBatch(batch);
      setDirty(false);
      queryClient.invalidateQueries({ queryKey: ['batches'] });
      notify(onServer ? 'Changes saved.' : 'Saved on this device. It will upload when you are back online.');
    } catch (e) {
      notify(describeApiError(e, 'The changes could not be saved.'), 'error');
    } finally {
      setSaving(false);
    }
  }

  async function doExport() {
    if (!batch) return;
    setExporting(true);
    try {
      await exportToDocx(batch, settings);
    } catch (e) {
      notify(`The Word file could not be created: ${e.message}`, 'error');
    } finally {
      setExporting(false);
    }
  }

  async function doExportPdf() {
    if (!batch) return;
    setExportingPdf(true);
    try {
      const { exportToPdf } = await import('../utils/exportPdf');
      exportToPdf(batch, settings);
    } catch (e) {
      notify(`The PDF could not be created: ${e.message}`, 'error');
    } finally {
      setExportingPdf(false);
    }
  }

  const people = batch?.employees || [];
  const q = search.trim().toLowerCase();

  return (
    <div className="pg">
      <PageHero
        title="Review & export"
        sub={batch ? `${batch.label}, ${people.length} employee${people.length !== 1 ? 's' : ''}` : 'Check each DTR, correct the times, then download it.'}
      />

      {batches.length > 0 && (
        <div className="card rv-bar no-print">
          <label className="form-group">
            <span className="form-label">DTR batch</span>
            <select className="form-select" value={selectedId} onChange={e => selectBatch(e.target.value)}>
              <option value="">Choose a batch</option>
              {batches.map(b => (
                <option key={b.id} value={b.id}>{b.label} ({(b.employees || []).length} employees)</option>
              ))}
            </select>
          </label>
          {batch && (
            <>
              <label className="form-group" style={{ flex: '1 1 180px' }}>
                <span className="form-label">Find an employee</span>
                <input type="search" className="form-input" placeholder="Search by name" value={search} onChange={e => setSearch(e.target.value)} />
              </label>
              {dirty && <span className="rv-dirty">Unsaved changes</span>}
              <button type="button" className={`btn ${dirty ? 'btn-primary' : 'btn-outline'}`} onClick={saveEdits} disabled={!dirty || saving}>
                {saving ? <Loader2 size={16} className="spin" /> : <Save size={16} />} {saving ? 'Saving…' : 'Save changes'}
              </button>
              <button type="button" className="btn btn-outline" onClick={() => doExportPdf()} disabled={exportingPdf}>
                {exportingPdf ? <Loader2 size={16} className="spin" /> : <FileType2 size={16} />} {exportingPdf ? 'Creating PDF…' : 'PDF'}
              </button>
              <button type="button" className="btn btn-outline" onClick={() => window.print()}><Printer size={16} /> Print</button>
              <button type="button" className="btn btn-primary" onClick={doExport} disabled={exporting}>
                {exporting ? <Loader2 size={16} className="spin" /> : <FileText size={16} />} {exporting ? 'Creating file…' : 'Word'}
              </button>
            </>
          )}
        </div>
      )}

      {batch && (
        <>
          <p className="pg-muted no-print">Select any time in the preview to change it. Each employee prints as three identical strips on one page.</p>
          {people.map((empData, ei) => {
            const hidden = q && !empData.emp.name.toLowerCase().includes(q);
            return (
              <div className={`review-emp-block${hidden ? ' is-filtered' : ''}`} key={ei}>
                <div className="review-emp-header">
                  {empData.emp.name}
                  <span className={`badge badge-${empData.emp.duty.toLowerCase()}`}>{empData.emp.duty} duty</span>
                </div>
                <div className="dtr-print-area">
                  <DTRPagePreview empData={empData} batch={batch} onChange={d => handleEmpChange(ei, d)} settings={settings} zoom={zoom} onZoom={setZoom} />
                </div>
              </div>
            );
          })}
          {q && !people.some(p => p.emp.name.toLowerCase().includes(q)) && <div className="card empty-state">No one in this batch matches “{search}”.</div>}
        </>
      )}

      {!batch && isLoading && (
        <div className="card">
          <Loading label="Loading DTR batches"><Skel w={80} h={12} /><Skel w={420} h={40} r={8} style={{ marginTop: 9 }} /></Loading>
        </div>
      )}
      {!batch && !isLoading && batches.length === 0 && (
        <div className="card empty-state">
              <p style={{ marginBottom: 14 }}>No DTRs yet. Generate one first, then it shows up here.</p>
              <button type="button" className="btn btn-primary" onClick={() => window.dispatchEvent(new CustomEvent('navigate-to', { detail: 'generator' }))}>Generate DTR</button>
        </div>
      )}

      <ConfirmModal
        isOpen={pendingId !== null}
        title="Leave unsaved changes?"
        message="The times you changed in this batch have not been saved. If you open another batch now, they are lost."
        confirmLabel="Discard changes" cancelLabel="Stay here"
        onConfirm={() => selectBatch(pendingId, true)}
        onCancel={() => setPendingId(null)}
      />
      {toast && <Toast key={toast.key} type={toast.type} message={toast.message} onClose={() => setToast(null)} />}
    </div>
  );
}
