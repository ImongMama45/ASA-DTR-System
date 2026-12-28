import { useState, useEffect, Fragment } from 'react';
import { SkelTable } from './Skeleton';
import { Users, ChevronLeft, ChevronRight, RefreshCw, ChevronDown, ChevronUp, Sun, Moon, Calendar, Clock, UserX } from 'lucide-react';
import LaCard from './LaCard';

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');
const PH_TZ = 'Asia/Manila';

function getCurrentCutoff() {
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: PH_TZ }));
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    cutoff: now.getDate() <= 15 ? 1 : 2,
  };
}

function cutoffLabel(year, month, cutoff) {
  const monthName = new Date(year, month - 1, 1).toLocaleString('en-PH', { month: 'long' });
  const days = cutoff === 1 ? '1–15' : '16–31';
  return `${monthName} ${year} (${days})`;
}

function prevCutoff(year, month, cutoff) {
  if (cutoff === 2) return { year, month, cutoff: 1 };
  if (month === 1) return { year: year - 1, month: 12, cutoff: 2 };
  return { year, month: month - 1, cutoff: 2 };
}

function nextCutoff(year, month, cutoff) {
  if (cutoff === 1) return { year, month, cutoff: 2 };
  if (month === 12) return { year: year + 1, month: 1, cutoff: 1 };
  return { year, month: month + 1, cutoff: 1 };
}

function isCurrentCutoff(year, month, cutoff) {
  const cur = getCurrentCutoff();
  return cur.year === year && cur.month === month && cur.cutoff === cutoff;
}

const DAILY_STATUS_CONFIG = {
  blank:  { bg: 'transparent', color: '#cbd5e1', dot: 'transparent', label: '—' },
  ontime: { bg: '#f0fdf4', color: '#166534', dot: '#22c55e', label: 'On Time' },
  late:   { bg: '#fff7ed', color: '#9a3412', dot: '#f97316', label: 'Late' },
  absent: { bg: '#fef2f2', color: '#991b1b', dot: '#ef4444', label: 'Absent' },
};

// Lates thresholds: 0 → green, 1-2 → orange, 3+ → red
function lateStatusCfg(count) {
  if (count === 0) return { bg: '#f0fdf4', color: '#166534', dot: '#22c55e', label: 'Good' };
  if (count <= 2)  return { bg: '#fff7ed', color: '#9a3412', dot: '#f97316', label: 'Warning' };
  return { bg: '#fef2f2', color: '#991b1b', dot: '#ef4444', label: 'Critical' };
}

// Absences thresholds (stricter): 0 → green, 1 → orange, 2+ → red
function absentStatusCfg(count) {
  if (count === 0) return { bg: '#f0fdf4', color: '#166534', dot: '#22c55e', label: 'Good' };
  if (count === 1) return { bg: '#fff7ed', color: '#9a3412', dot: '#f97316', label: 'Warning' };
  return { bg: '#fef2f2', color: '#991b1b', dot: '#ef4444', label: 'Critical' };
}

export default function TardinessStatusCard() {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(false);
  const [period, setPeriod] = useState(getCurrentCutoff());
  const [expanded, setExpanded] = useState(true);
  const [expandedDetailsMap, setExpandedDetailsMap] = useState({});
  const [activeTab, setActiveTab] = useState('lates'); // 'lates' | 'absences'

  const isCurrent = isCurrentCutoff(period.year, period.month, period.cutoff);

  function fetchData(p) {
    setLoading(true);
    const token = localStorage.getItem('access_token');
    fetch(`${API_BASE}/attendance/tardiness/?year=${p.year}&month=${p.month}&cutoff=${p.cutoff}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then(r => r.json())
      .then(d => { setData(Array.isArray(d) ? d : []); setLoading(false); })
      .catch(() => setLoading(false));
  }

  useEffect(() => { fetchData(period); }, [period]);
  // Reset detail expansions when switching tabs
  useEffect(() => { setExpandedDetailsMap({}); }, [activeTab]);

  const counts = { blank: 0, ontime: 0, late: 0, absent: 0 };
  data.forEach(e => {
    if (e.daily_status && counts[e.daily_status] !== undefined) {
      counts[e.daily_status]++;
    } else if (!e.daily_status) {
      counts.blank++;
    }
  });

  const goNext = () => {
    if (!isCurrentCutoff(period.year, period.month, period.cutoff)) {
      setPeriod(nextCutoff(period.year, period.month, period.cutoff));
    }
  };

  const toggleDetail = (empId) => {
    setExpandedDetailsMap(prev => ({ ...prev, [empId]: !prev[empId] }));
  };

  const amDuty = data.filter(e => e.duty === 'AM');
  const pmDuty = data.filter(e => e.duty === 'PM');

  const detailBtn = (empId, open) => (
    <button type="button" className="la-btn la-btn-sm" aria-expanded={open} onClick={() => toggleDetail(empId)}>
      {open ? 'Hide' : 'Days'} {open ? <ChevronUp size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
    </button>
  );
  const levelTag = (cfg) => (
    <span className={`la-tag ${cfg.label === 'Good' ? 'la-tag--in' : cfg.label === 'Warning' ? 'la-tag--late' : 'la-tag--bad'}`}>{cfg.label}</span>
  );
  const todayTag = (status) => {
    if (status === 'ontime') return <span className="la-tag la-tag--in">On time</span>;
    if (status === 'late') return <span className="la-tag la-tag--late">Late</span>;
    if (status === 'absent') return <span className="la-tag la-tag--bad">Absent</span>;
    return <span className="dash">—</span>;
  };

  const renderScheduleTable = (list, title, Icon, timeLabel) => {
    const isAbsences = activeTab === 'absences';
    return (
      <div className="la-sched">
        <div className="la-sched-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Icon size={15} aria-hidden="true" style={{ color: 'var(--la-navy)' }} />
            <strong>{title}</strong>
            <span>starts {timeLabel}</span>
          </div>
          <span>{list.length} {list.length === 1 ? 'person' : 'people'}</span>
        </div>

        {list.length === 0 ? (
          <div className="la-empty" style={{ padding: 20, fontSize: 13 }}>No one on this duty.</div>
        ) : (
          <div className="la-table-wrap">
            <table className="la-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  {isAbsences ? <th className="r">Absences</th> : <><th className="r">Lates</th><th className="r">Minutes</th></>}
                  <th>{isAbsences ? 'Standing' : 'Today'}</th>
                  <th className="r"><span className="sr-only">Details</span></th>
                </tr>
              </thead>
              <tbody>
                {list.map(e => {
                  const open = !!expandedDetailsMap[e.employee_id];
                  if (isAbsences) {
                    const n = e.absent_count ?? 0;
                    return (
                      <Fragment key={e.employee_id}>
                        <tr className="la-row">
                          <td className="la-emp">{e.name}</td>
                          <td className="r num" style={{ fontWeight: 700, color: n > 0 ? 'var(--la-bad)' : 'var(--la-muted)' }}>{n}</td>
                          <td>{levelTag(absentStatusCfg(n))}</td>
                          <td className="r">{n > 0 ? detailBtn(e.employee_id, open) : null}</td>
                        </tr>
                        {open && n > 0 && (
                          <tr className="la-subrow">
                            <td colSpan={4}>
                              <div className="la-detail">
                                {(e.absent_details ?? []).map((d, i) => (
                                  <div key={i} className="la-detail-line"><Calendar size={12} aria-hidden="true" /><strong>{d}</strong><span style={{ color: 'var(--la-muted)' }}>no arrival scan</span></div>
                                ))}
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  }
                  const hasLates = (e.late_count ?? 0) > 0 || (e.late_details && e.late_details.length > 0);
                  return (
                    <Fragment key={e.employee_id}>
                      <tr className="la-row">
                        <td className="la-emp">{e.name}</td>
                        <td className="r num" style={{ fontWeight: 700, color: e.late_count > 0 ? 'var(--la-late)' : 'var(--la-muted)' }}>{e.late_count}</td>
                        <td className="r num" style={{ color: 'var(--la-muted)' }}>{e.minutes_late_total > 0 ? e.minutes_late_total : <span className="dash">—</span>}</td>
                        <td>{todayTag(e.daily_status)}</td>
                        <td className="r">{hasLates ? detailBtn(e.employee_id, open) : null}</td>
                      </tr>
                      {open && hasLates && (
                        <tr className="la-subrow">
                          <td colSpan={5}>
                            {e.late_details && e.late_details.length > 0 ? (
                              <div className="la-detail">
                                {e.late_details.map((d, i) => (
                                  <div key={d.id || i} className="la-detail-line">
                                    <Calendar size={12} aria-hidden="true" /><strong>{d.date}</strong> at <strong>{d.time}</strong>
                                    <span className="la-tag la-tag--late no-dot">{d.reason}</span>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div className="la-detail" style={{ color: 'var(--la-muted)' }}>{e.late_count} late arrival(s) recorded for this cutoff.</div>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  };

  return (
    <LaCard
      id="la-tardy" icon={Users} title="Tardiness and absences"
      sub={loading && !data.length ? 'Loading…' : `Today: ${counts.ontime} on time, ${counts.late} late, ${counts.absent} absent`}
      open={expanded} onToggle={() => setExpanded(!expanded)}
      actions={
        <>
          <div className="la-cutoff" role="group" aria-label="Cutoff period">
            <button type="button" className="la-icon-btn" aria-label="Previous cutoff" onClick={() => setPeriod(prevCutoff(period.year, period.month, period.cutoff))}><ChevronLeft size={16} /></button>
            <span className="la-cutoff-label">{cutoffLabel(period.year, period.month, period.cutoff)}{isCurrent ? ', current' : ''}</span>
            <button type="button" className="la-icon-btn" aria-label="Next cutoff" onClick={goNext} disabled={isCurrent}><ChevronRight size={16} /></button>
          </div>
          <button type="button" className="la-icon-btn" aria-label="Refresh" title="Refresh" onClick={() => fetchData(period)}><RefreshCw size={15} /></button>
        </>
      }
    >
      <div className="la-card-body">
        <div className="la-seg" role="tablist" aria-label="Show" style={{ marginBottom: 14 }}>
          <button type="button" role="tab" aria-selected={activeTab === 'lates'} onClick={() => setActiveTab('lates')}><Clock size={14} aria-hidden="true" /> Lates</button>
          <button type="button" role="tab" aria-selected={activeTab === 'absences'} onClick={() => setActiveTab('absences')}><UserX size={14} aria-hidden="true" /> Absences</button>
        </div>
        {loading ? (
          <div className="la-sched-grid"><SkelTable rows={6} cols={4} label="Loading this cutoff" /><SkelTable rows={6} cols={4} label="" /></div>
        ) : data.length === 0 ? (
          <div className="la-empty">No records for this cutoff.</div>
        ) : (
          <div className="la-sched-grid">
            {renderScheduleTable(amDuty, 'AM duty', Sun, '8:00 AM')}
            {renderScheduleTable(pmDuty, 'PM duty', Moon, '1:00 PM')}
          </div>
        )}
      </div>
    </LaCard>
  );
}

