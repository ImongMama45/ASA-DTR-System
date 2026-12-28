import React, { useState, useEffect } from 'react';
import { SkelTable } from './Skeleton';
import { ChevronDown, ChevronUp, Eye, X } from 'lucide-react';

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');
const PH_TZ = 'Asia/Manila';

const SCAN_TYPE_LABELS = {
  AM_ARRIVAL: 'AM In', AM_DEPARTURE: 'AM Out',
  PM_ARRIVAL: 'PM In', PM_DEPARTURE: 'PM Out',
};

function fmtTimePHT(iso) {
  if (!iso) return '--';
  return new Date(iso).toLocaleTimeString('en-PH', {
    timeZone: PH_TZ, hour: 'numeric', minute: '2-digit', hour12: true,
  });
}

function fmtDateLabel(dateStr) {
  return new Date(dateStr + 'T00:00:00').toLocaleDateString('en-PH', {
    timeZone: PH_TZ, weekday: 'short', month: 'short', day: 'numeric',
  });
}

function getDateRange(period, selectedDate) {
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: PH_TZ }));
  const pad = (n) => String(n).padStart(2, '0');
  const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  if (period === 'day') return { start: selectedDate, end: selectedDate };
  if (period === 'week') { const s = new Date(now); s.setDate(now.getDate() - 6); return { start: fmt(s), end: fmt(now) }; }
  if (period === 'month') { const s = new Date(now); s.setDate(now.getDate() - 29); return { start: fmt(s), end: fmt(now) }; }
  const s = new Date(now); s.setDate(now.getDate() - 364); return { start: fmt(s), end: fmt(now) };
}

export default function LiveAttendanceHistory({ period, selectedDate }) {
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(false);
  const [expandedEmployee, setExpandedEmployee] = useState(null);
  const [proofModal, setProofModal] = useState({ isOpen: false, imageUrl: null, adminNotes: null });

  useEffect(() => {
    const { start, end } = getDateRange(period, selectedDate);
    setLoading(true);
    setExpandedEmployee(null);
    const token = localStorage.getItem('access_token');
    fetch(`${API_BASE}/attendance/history/?start_date=${start}&end_date=${end}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then(r => r.json())
      .then(data => { setRecords(data.records || []); setLoading(false); })
      .catch(() => setLoading(false));
  }, [period, selectedDate]);

  const byEmployee = {};
  records.forEach(r => {
    if (!byEmployee[r.employee]) byEmployee[r.employee] = { name: r.employee_name, scans: [] };
    byEmployee[r.employee].scans.push(r);
  });

  const buildDayLog = (scans) => {
    const m = {};
    scans.forEach(s => { m[s.scan_type] = s; });
    return m;
  };

  const label = period === 'day' ? null : { week: 'last 7 days', month: 'last 30 days', year: 'last 12 months' }[period];

  return (
    <div>
      {loading ? (
        <SkelTable rows={7} cols={6} label="Loading records" />
      ) : records.length === 0 ? (
        <div className="la-empty">No scans recorded {period === 'day' ? `on ${fmtDateLabel(selectedDate)}` : `in the ${label}`}.</div>
      ) : (
        <div className="la-table-wrap">
          <table className="la-table">
            <thead>
              <tr>
                <th className="col-emp">Employee <span style={{ fontWeight: 400 }}>· {Object.keys(byEmployee).length}</span></th>
                {['AM in', 'AM out', 'PM in', 'PM out'].map(h => <th key={h}>{period === 'day' ? h : `${h} scans`}</th>)}
                <th className="r">Scans</th>
                {period === 'day' && <th className="r"><span className="sr-only">Details</span></th>}
              </tr>
            </thead>
            <tbody>
              {Object.entries(byEmployee).map(([eid, { name, scans }]) => {
                const dayLog = buildDayLog(scans);
                const isExpanded = expandedEmployee === eid;
                return (
                  <React.Fragment key={eid}>
                    <tr className="la-row">
                      <td><span className="la-emp">{name}</span></td>
                      {['AM_ARRIVAL', 'AM_DEPARTURE', 'PM_ARRIVAL', 'PM_DEPARTURE'].map(st => (
                        <td key={st} className="num">
                          {period === 'day'
                            ? (dayLog[st] ? <span className="la-time">{fmtTimePHT(dayLog[st].timestamp)}</span> : <span className="dash">—</span>)
                            : (scans.filter(s => s.scan_type === st).length || <span className="dash">—</span>)}
                        </td>
                      ))}
                      <td className="r num">{scans.length}</td>
                      {period === 'day' && (
                        <td className="r">
                          <button type="button" className="la-btn la-btn-sm" aria-expanded={isExpanded} onClick={() => setExpandedEmployee(isExpanded ? null : eid)}>
                            {isExpanded ? <><ChevronUp size={14} aria-hidden="true" /> Hide log</> : <><ChevronDown size={14} aria-hidden="true" /> Full log</>}
                          </button>
                        </td>
                      )}
                    </tr>
                    {isExpanded && period === 'day' && (
                      <tr className="la-subrow">
                        <td colSpan={7} style={{ padding: '4px 16px 12px 32px' }}>
                          <table className="la-table" style={{ fontSize: 13 }}>
                            <thead>
                              <tr>
                                <th style={{ position: 'static', background: 'transparent' }}>Scan</th>
                                <th style={{ position: 'static', background: 'transparent' }}>Time</th>
                                <th style={{ position: 'static', background: 'transparent' }}>Source</th>
                                <th style={{ position: 'static', background: 'transparent' }}>Scanned by</th>
                              </tr>
                            </thead>
                            <tbody>
                              {[...scans].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp)).map(s => (
                                <tr key={s.id}>
                                  <td style={{ background: 'transparent' }}>{SCAN_TYPE_LABELS[s.scan_type] || s.scan_type}</td>
                                  <td style={{ background: 'transparent' }} className="la-time">{fmtTimePHT(s.timestamp)}</td>
                                  <td style={{ background: 'transparent' }}>
                                    {s.source === 'MANUAL' ? (
                                      <button type="button" className="la-proof"
                                        onClick={() => s.proof_image ? setProofModal({ isOpen: true, imageUrl: s.proof_image, adminNotes: s.admin_notes }) : alert('No proof image available.')}>
                                        <Eye size={12} aria-hidden="true" /> Manual, view photo
                                      </button>
                                    ) : 'QR scan'}
                                  </td>
                                  <td style={{ background: 'transparent' }}>{s.scanned_by_name || <span className="dash">—</span>}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Proof Modal */}
      {proofModal.isOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100 }}>
          <div style={{ background: '#fff', padding: 24, borderRadius: 12, maxWidth: 500, width: '100%', position: 'relative' }}>
            <button
              onClick={() => setProofModal({ isOpen: false, imageUrl: null, adminNotes: null })}
              style={{ position: 'absolute', top: 16, right: 16, background: 'none', border: 'none', cursor: 'pointer' }}
            >
              <X size={20} color="#64748b" />
            </button>
            <h3 style={{ marginTop: 0, marginBottom: 16, fontSize: 18, color: '#0f172a' }}>Manual Entry Proof</h3>
            
            {proofModal.imageUrl ? (
              <img src={proofModal.imageUrl} alt="Proof" style={{ width: '100%', borderRadius: 8, maxHeight: 400, objectFit: 'contain', background: '#f8fafc' }} />
            ) : (
              <div style={{ padding: 40, textAlign: 'center', background: '#f8fafc', borderRadius: 8, color: '#94a3b8' }}>
                No image provided
              </div>
            )}
            
            {proofModal.adminNotes && (
              <div style={{ marginTop: 16, padding: 12, background: '#f1f5f9', borderRadius: 8, fontSize: 13, color: '#334155' }}>
                <strong>Admin Notes:</strong><br />
                {proofModal.adminNotes}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
