import { useState, useEffect, useRef } from 'react';
import { getAllEmployees, getAllBatches } from '../db';
import {
  fetchDashboardStats, fetchDashboardAnalytics, fetchOnlineUsers, sendHeartbeat, fetchTreasurySummary,
} from '../hooks/useSync';
import {
  Users, FileText, WifiOff, FileSpreadsheet, Server, ChevronDown, Sun, Moon, Clock, Wallet, UserCheck, RefreshCw,
} from 'lucide-react';
import CountUp from '../components/CountUp';
import { Skel, SkelChart, SkelKpis, SkelLines, SkelPeople, Loading } from '../components/Skeleton';
import AttendanceStatsCard from '../components/AttendanceStatsCard';
import HistoricalAttendanceTable from '../components/HistoricalAttendanceTable';
import ListOfSAsModal from '../components/ListOfSAsModal';
import {
  C, DutyBar, TrendChart, ArrivalChart, OfficeChart, LateLeaders, FundChart, ChartCard, peso, pct,
} from '../components/DashboardCharts';
import './Dashboard.css';

const ROLE_COLORS = {
  SuperAdmin: '#7c3aed', President: '#1d4ed8', 'Vice President': '#0369a1', Secretary: '#0f766e',
  Treasurer: '#b45309', Auditor: '#c2410c', PIO: '#15803d', Member: '#374151',
};
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function cutoffLabel(c) {
  if (!c) return '';
  const last = new Date(c.year, c.month, 0).getDate();
  return `${MONTHS[c.month - 1]} ${c.cutoff === 1 ? '1–15' : `16–${last}`}`;
}

function initialsOf(name = '') {
  const [last, first = ''] = name.split(',');
  return `${(last.trim()[0] || '')}${(first.trim()[0] || last.trim()[1] || '')}`.toUpperCase() || '?';
}

export default function Dashboard({ isOnline, setPage }) {
  const [batches, setBatches] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [serverStats, setServerStats] = useState(null);
  const [analytics, setAnalytics] = useState(null);
  const [analyticsError, setAnalyticsError] = useState(false);
  const [onlineUsers, setOnlineUsers] = useState(null); // null until the first answer
  const [treasury, setTreasury] = useState(null);
  const [loading, setLoading] = useState(true);
  const [moreOpen, setMoreOpen] = useState(false);
  const [showSAsModal, setShowSAsModal] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const heartbeatRef = useRef(null);
  const pollRef = useRef(null);

  // ── Local data ─────────────────────────────────────────────────────────────
  useEffect(() => {
    (async () => {
      const [emps, bats] = await Promise.all([getAllEmployees(), getAllBatches()]);
      setEmployees(emps);
      setBatches(bats.sort((a, b) => b.createdAt - a.createdAt));
      setLoading(false);
    })();
  }, []);

  // ── Server data (when online) ──────────────────────────────────────────────
  useEffect(() => {
    if (!isOnline) {
      setOnlineUsers([]);
      clearInterval(heartbeatRef.current);
      clearInterval(pollRef.current);
      return;
    }
    loadServer();
    loadOnlineUsers();

    // Heartbeat every 10 s keeps our own last_seen fresh, even when hidden.
    heartbeatRef.current = setInterval(() => { sendHeartbeat().catch(() => { }); }, 10_000);

    // Poll every 30 s, only while the tab is visible (saves Render free-plan hits).
    pollRef.current = setInterval(() => {
      if (!document.hidden) loadServer().then(() => setTimeout(() => { if (!document.hidden) loadOnlineUsers(); }, 1_000));
    }, 30_000);

    const onVisible = () => { if (!document.hidden) { loadServer(); loadOnlineUsers(); } };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(heartbeatRef.current);
      clearInterval(pollRef.current);
      document.removeEventListener('visibilitychange', onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline]);

  async function loadServer() {
    // Sequential, to avoid request bursts on the free plan.
    try { setAnalytics(await fetchDashboardAnalytics()); setAnalyticsError(false); } catch { setAnalyticsError(true); }
    try { setServerStats(await fetchDashboardStats()); } catch { /* offline */ }
    try { setTreasury(await fetchTreasurySummary()); } catch { /* offline */ }
  }

  async function loadOnlineUsers() {
    try {
      const users = await fetchOnlineUsers();
      setOnlineUsers(Array.isArray(users) ? users : []);
    } catch { setOnlineUsers(prev => prev || []); }
  }

  async function refreshNow() {
    setRefreshing(true);
    await loadServer();
    await loadOnlineUsers();
    setRefreshing(false);
  }

  const a = analytics;
  const firstLoad = isOnline && !a && !analyticsError;
  const am = a?.by_duty?.AM || { total: 0, on_time: 0, late: 0, wrong_shift: 0, not_in: 0 };
  const pm = a?.by_duty?.PM || { total: 0, on_time: 0, late: 0, wrong_shift: 0, not_in: 0 };
  const presentToday = am.on_time + am.late + pm.on_time + pm.late;
  const lateToday = am.late + pm.late;
  const activeTotal = a?.active_total ?? employees.filter(e => e.is_active !== false).length;
  const punctTotal = (a?.punctuality.on_time || 0) + (a?.punctuality.late || 0);
  const onTimeRate = pct(a?.punctuality.on_time || 0, punctTotal);
  const hours = a?.hours;
  const hoursDelta = hours ? Math.round((hours.current - hours.previous_same_point) * 10) / 10 : 0;
  const fundRate = a ? pct(a.funds.paid_this_cutoff, a.funds.active_total) : 0;
  const todayLabel = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

  return (
    <div className="db">
      {!isOnline && (
        <div className="alert alert-warning" style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
          <WifiOff size={16} /> You are offline. Analytics come back when you reconnect; changes are saved on this device.
        </div>
      )}

      {/* ── Hero: today ─────────────────────────────────────────────────── */}
      {firstLoad && <DashboardSkeleton />}
      {isOnline && analyticsError && !a && (
        <div className="alert alert-danger" style={{ margin: 0 }}>Could not load analytics. They will retry in 30 seconds.</div>
      )}
      {a && (
        <section className="db-hero" aria-label="Today's attendance">
          <div>
            <p className="db-hero-date">{todayLabel} · Cutoff {cutoffLabel(a.cutoff)}</p>
            <div className="db-hero-figure">
              <span className="db-hero-num"><CountUp value={presentToday} /></span>
              <span className="db-hero-of">of {activeTotal} in today</span>
            </div>
            <p className="db-hero-caption">
              {presentToday === 0
                ? 'No one has scanned in yet today.'
                : <><strong>{pct(presentToday, activeTotal)}%</strong> present · {lateToday} late</>}
            </p>
          </div>

          <div className="db-hero-duties">
            <DutyBar label="AM" icon={<Sun size={14} />} d={am} />
            <DutyBar label="PM" icon={<Moon size={14} />} d={pm} />
            <div className="db-seg-legend">
              <span><span className="db-dot" style={{ background: C.ontime }} />On time {am.on_time + pm.on_time}</span>
              <span><span className="db-dot" style={{ background: C.late }} />Late {lateToday}</span>
              {(am.wrong_shift + pm.wrong_shift) > 0 && <span><span className="db-dot" style={{ background: C.wrong }} />Wrong shift {am.wrong_shift + pm.wrong_shift}</span>}
              <span><span className="db-dot" style={{ background: 'rgba(255,255,255,0.25)' }} />Not in yet {am.not_in + pm.not_in}</span>
            </div>
          </div>

          <div className="db-hero-actions">
            <button className="db-hero-btn" onClick={() => setShowSAsModal(true)}><Users size={14} /> Member status</button>
            <button className="db-hero-btn" onClick={() => setPage('live-attendance')}><Clock size={14} /> Live attendance</button>
            <button className="db-hero-btn" onClick={refreshNow} disabled={refreshing} aria-label="Refresh dashboard">
              <RefreshCw size={14} className={refreshing ? 'login-spinner' : ''} /> {refreshing ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
        </section>
      )}

      {/* ── KPI strip ───────────────────────────────────────────────────── */}
      {a && (
        <div className="db-kpis">
          <div className="db-kpi">
            <span className="db-kpi-label"><UserCheck size={14} /> On-time rate</span>
            <span className="db-kpi-value">{punctTotal ? <CountUp value={onTimeRate} format={v => `${v}%`} /> : '—'}</span>
            <span className="db-kpi-sub">{punctTotal ? `${a.punctuality.late} late of ${punctTotal} shifts this cutoff` : 'No shifts yet this cutoff'}</span>
            <div className="db-meter" aria-hidden="true"><span style={{ width: `${onTimeRate}%`, background: C.ontime }} /></div>
          </div>
          <div className="db-kpi">
            <span className="db-kpi-label"><Clock size={14} /> Hours rendered</span>
            <span className="db-kpi-value"><CountUp value={hours.current} format={v => (Math.round(v * 10) / 10).toLocaleString()} /></span>
            <span className="db-kpi-sub">
              {hours.previous_same_point > 0
                ? <><span className={hoursDelta >= 0 ? 'db-delta-up' : 'db-delta-down'}>{hoursDelta >= 0 ? '▲' : '▼'} {Math.abs(hoursDelta)}</span> vs same point last cutoff</>
                : 'This cutoff so far'}
            </span>
          </div>
          <div className="db-kpi">
            <span className="db-kpi-label"><Wallet size={14} /> Fund this cutoff</span>
            <span className="db-kpi-value">{a.funds.paid_this_cutoff}/{a.funds.active_total}</span>
            <span className="db-kpi-sub">{fundRate}% of active SAs have paid</span>
            <div className="db-meter" aria-hidden="true"><span style={{ width: `${fundRate}%`, background: C.fund }} /></div>
          </div>
          <div className="db-kpi">
            <span className="db-kpi-label"><Wallet size={14} /> Fund balance</span>
            <span className="db-kpi-value">{treasury ? <CountUp value={treasury.total_budget} format={peso} /> : '—'}</span>
            <span className="db-kpi-sub">{serverStats ? `${serverStats.active_employees} active · ${serverStats.archived_employees} archived SAs` : ' '}</span>
          </div>
        </div>
      )}

      {/* ── Charts ──────────────────────────────────────────────────────── */}
      {a && (
        <>
          <div className="db-grid-2">
            <TrendChart trend={a.trend} activeTotal={activeTotal} />
            <LateLeaders rows={a.late_leaders} />
          </div>
          <div className="db-grid-even">
            <ArrivalChart bins={a.arrival_bins} thresholds={a.thresholds} />
            <OfficeChart offices={a.offices} days={a.cutoff.operating_days} />
          </div>
        </>
      )}

      <div className="db-grid-3">
        {firstLoad && <section className="db-card"><Skel w={150} h={15} style={{ marginBottom: 18 }} /><SkelChart h={190} /></section>}
        {a && <FundChart funds={a.funds} balance={treasury?.total_budget} />}

        {isOnline && (
          <ChartCard title="Online now" sub="Signed-in users, updated every 30 seconds"
            actions={<span className="db-live">{onlineUsers ? `${onlineUsers.length} online` : 'Checking'}</span>}>
            {!onlineUsers ? <SkelPeople rows={4} size={32} label="Loading who is online" /> : onlineUsers.length === 0 ? <div className="db-empty">No one else is online right now.</div> : (
              <ul className="db-online">
                {onlineUsers.map(u => (
                  <li key={u.id}>
                    <span className="db-avatar" style={u.profile_pic ? { backgroundImage: `url(${u.profile_pic})` } : { background: ROLE_COLORS[u.role] || ROLE_COLORS.Member }}>
                      {!u.profile_pic && initialsOf(u.name || u.username)}
                    </span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{u.name || u.username}</div>
                      <div style={{ fontSize: 12, color: C.ink2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{u.role}{u.office ? ` · ${u.office}` : ''}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </ChartCard>
        )}

        <ChartCard title="Recent DTR batches" sub={`${batches.length} generated${serverStats ? ` · ${serverStats.total_batches} on the server` : ''}`}
          actions={<button className="db-btn-ghost" onClick={() => setPage('review')}>Open</button>}>
          {loading ? <SkelLines rows={5} label="Loading batches" /> : batches.length === 0 ? (
            <div className="db-empty">
              <div>
                <FileText size={28} color="#94a3b8" />
                <div style={{ margin: '6px 0 10px' }}>No DTRs generated yet.</div>
                <button className="btn btn-primary btn-sm" onClick={() => setPage('generator')}>Generate first DTR</button>
              </div>
            </div>
          ) : (
            <div style={{ maxHeight: 260, overflowY: 'auto' }}>
              {batches.slice(0, 8).map(b => (
                <div className="db-batch" key={b.id}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{b.label}</div>
                    <div style={{ fontSize: 12, color: C.ink2 }}>
                      {(b.employees || []).length} SA{(b.employees || []).length === 1 ? '' : 's'} · {new Date(b.createdAt).toLocaleDateString()}
                      {!b.synced && <span className="badge badge-gray" style={{ marginLeft: 6 }}>On this device</span>}
                    </div>
                  </div>
                  <FileSpreadsheet size={16} color={C.ink2} />
                </div>
              ))}
            </div>
          )}
        </ChartCard>
      </div>

      {/* ── Detailed logs (existing cards) ──────────────────────────────── */}
      {isOnline && (
        <section className="db-card">
          <button className="db-section-toggle" onClick={() => setMoreOpen(v => !v)} aria-expanded={moreOpen}>
            <span>
              <span className="db-card-title" style={{ display: 'block', textAlign: 'left' }}>Attendance logs &amp; history</span>
              <span className="db-card-sub" style={{ display: 'block', textAlign: 'left' }}>
                Week, month and year totals, past attendance by date{serverStats?.last_sync ? ` · Last sync ${serverStats.last_sync}` : ''}
              </span>
            </span>
            <ChevronDown size={18} style={{ transform: moreOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s', flexShrink: 0 }} />
          </button>
          {moreOpen && (
            <div style={{ marginTop: 14 }}>
              <AttendanceStatsCard />
              <HistoricalAttendanceTable />
              {serverStats && (
                <div className="db-card-sub" style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8 }}>
                  <Server size={13} /> Server: {serverStats.total_employees} employees · {serverStats.total_batches} DTR batches
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {showSAsModal && <ListOfSAsModal onClose={() => setShowSAsModal(false)} />}
    </div>
  );
}

/** Same blocks as the loaded page, so nothing jumps when the numbers arrive. */
function DashboardSkeleton() {
  return (
    <>
      <Loading label="Loading the dashboard" className="db-hero">
        <div><Skel dark w={170} h={12} /><Skel dark w={130} h={46} r={8} style={{ margin: '12px 0' }} /><Skel dark w={150} h={12} /></div>
        <div><Skel dark h={22} /><Skel dark h={22} style={{ margin: '14px 0' }} /><Skel dark w="70%" h={12} /></div>
        <div className="db-hero-actions">{[0, 1, 2].map(i => <Skel key={i} dark w={140} h={34} r={8} />)}</div>
      </Loading>
      <div className="db-kpis"><SkelKpis /></div>
      <div className="db-grid-2">
        <section className="db-card"><Skel w={160} h={15} style={{ marginBottom: 18 }} /><SkelChart h={230} /></section>
        <section className="db-card"><Skel w={120} h={15} style={{ marginBottom: 12 }} /><SkelLines rows={6} label="Loading lates" /></section>
      </div>
      <div className="db-grid-even">
        {[0, 1].map(i => <section className="db-card" key={i}><Skel w={150} h={15} style={{ marginBottom: 18 }} /><SkelChart h={200} /></section>)}
      </div>
    </>
  );
}
