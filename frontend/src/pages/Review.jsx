import { useState, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getAllBatches, updateBatch, seedBatches } from '../db';
import { useAuth } from '../contexts/AuthContext';
import DTRPagePreview from '../components/DTRPagePreview';
import { exportToDocx } from '../utils/exportDocx';
import { exportToPdfDirect } from '../utils/exportPdf';
import { fetchBatches, updateServerBatch } from '../hooks/useSync';
import { FileText, Download, Save, Info, Printer, Loader2 } from 'lucide-react';

export default function Review({ isOnline }) {
  const { settings } = useAuth();
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState('');
  const [batch, setBatch] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  const { data: batches = [] } = useQuery({
    queryKey: ['batches', { isOnline }],
    queryFn: async () => {
      // 1. Read from IndexedDB immediately — instant render
      const all = await getAllBatches();
      const sorted = all.sort((a, b) => b.createdAt - a.createdAt);

      // 2. Sync from server in background
      if (isOnline) {
        fetchBatches()
          .then(list => seedBatches(list))
          .then(() => queryClient.invalidateQueries({ queryKey: ['batches'] }))
          .catch(() => { });
      }

      return sorted;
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

  function selectBatch(id) {
    setSelectedId(id);
    const b = batches.find(x => String(x.id) === id);
    setBatch(b || null);
  }

  function handleEmpChange(ei, newEmpData) {
    setBatch(prev => {
      const employees = [...prev.employees];
      employees[ei] = newEmpData;
      return { ...prev, employees };
    });
  }

  async function saveEdits() {
    if (!batch) return;
    if (isOnline) {
      try {
        await updateServerBatch(batch.id, { employees: batch.employees });
      } catch (e) {
        await updateBatch(batch);
      }
    } else {
      await updateBatch(batch);
    }
    alert('Changes saved!');
  }

  async function doExport() {
    if (!batch) return;
    setExporting(true);
    try {
      await exportToDocx(batch, settings);
    } catch (e) {
      alert('Export failed: ' + e.message);
    } finally {
      setExporting(false);
    }
  }

  async function doExportPdf(singleIndex = null) {
    if (!batch) return;
    setExportingPdf(true);
    try {
      await exportToPdfDirect(batch, singleIndex);
    } catch (e) {
      alert('PDF Export failed: ' + e.message);
    } finally {
      setExportingPdf(false);
    }
  }

  return (
    <div>
      <div className="card">
        <div className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Printer size={18} /> Review & Export DTRs
        </div>
        <div className="form-group">
          <label className="form-label">Select DTR Batch</label>
          <select className="form-select" value={selectedId} onChange={e => selectBatch(e.target.value)}>
            <option value="">-- Select a batch --</option>
            {batches.map(b => (
              <option key={b.id} value={b.id}>{b.label} ({(b.employees || []).length} emp)</option>
            ))}
          </select>
        </div>

        {batch && (
          <div className="btn-row">
            {/* <button className="btn btn-secondary" onClick={() => doExportPdf()} disabled={exportingPdf} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {exportingPdf ? <><Loader2 size={16} className="login-spinner" /> Generating PDF…</> : <><Download size={16} /> Export to PDF</>}
            </button> */}
            <button className="btn btn-success" onClick={doExport} disabled={exporting} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {exporting ? <><Loader2 size={16} className="login-spinner" /> Generating .docx…</> : <><Download size={16} /> Export to Word (.docx)</>}
            </button>
            <button className="btn btn-primary" onClick={saveEdits} style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Save size={16} /> Save Edits</button>
          </div>
        )}
      </div>

      {batch && (
        <div>
          <div className="alert alert-info" style={{ marginBottom: 12, display: 'flex', gap: 6, alignItems: 'flex-start' }}>
            <Info size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              Time values are editable — click any cell in the preview strips below.
              Each employee is shown as <strong>3 side-by-side strips</strong> (matching the template exactly).
            </div>
          </div>

          {(batch.employees || []).map((empData, ei) => (
            <div className="review-emp-block" key={ei}>
              <div className="review-emp-header">
                {empData.emp.name}
                <span className={`badge badge-${empData.emp.duty.toLowerCase()}`} style={{ marginLeft: 8 }}>{empData.emp.duty}</span>
              </div>
              <div className="dtr-print-area">
                <DTRPagePreview empData={empData} batch={batch} editable onChange={d => handleEmpChange(ei, d)} settings={settings} />
              </div>
            </div>
          ))}

          <div className="btn-row">
            <button className="btn btn-secondary" onClick={() => doExportPdf()} disabled={exportingPdf} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {exportingPdf ? <><Loader2 size={16} className="login-spinner" /> Generating PDF…</> : <><Download size={16} /> Export All to PDF</>}
            </button>
            <button className="btn btn-success" onClick={doExport} disabled={exporting} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {exporting ? <><Loader2 size={16} className="login-spinner" /> Generating .docx…</> : <><Download size={16} /> Export All to Word (.docx)</>}
            </button>
          </div>
        </div>
      )}

      {!batch && batches.length === 0 && (
        <div className="empty-state">
          <div className="empty-icon"><FileText size={32} color="#94a3b8" /></div>
          <div className="empty-msg">No DTR batches found. Generate a DTR first.</div>
        </div>
      )}
    </div>
  );
}
