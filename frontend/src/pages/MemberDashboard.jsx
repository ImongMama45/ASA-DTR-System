import { useState, useEffect, useMemo } from 'react';
import CountUp from '../components/CountUp';
import { Skel, SkelKpis, SkelLines } from '../components/Skeleton';
import { useAuth } from '../contexts/AuthContext';
import { getAllBatches, getAllEmployees } from '../db';
import { fetchEmployeeAttendance } from '../hooks/useSync';
import {
  Info, CalendarDays, ChevronLeft, ChevronRight, Clock, AlertTriangle,
  UserCheck, Wallet, CalendarX, Timer, Link2Off, LogIn, LogOut,
} from 'lucide-react';
import './Dashboard.css';
import './MemberDashboard.css';

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const FUND_PER_CUTOFF = 20;
const PH_TZ = 'Asia/Manila';

// ── Date helpers (always Philippine time) ─────────────────────────────────────
function phParts(date) {
  const parts = new Intl.DateTimeFormat('en-PH', {
    timeZone: PH_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(date);
  const get = t => +(parts.find(p => p.type === t)?.value || 0);
  return { y: get('year'), m: get('month'), d: get('day'), h: get('hour') % 24, min: get('minute'), s: get('second') };
}
const dateKey = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const keyOf = iso => { const p = phParts(new Date(iso)); return dateKey(p.y, p.m, p.d); };
const minutesOf = iso => { const p = phParts(new Date(iso)); return p.h * 60 + p.min; };
const toMin = hhmm => { const [h, m] = String(hhmm || '').split(':').map(Number); return (h || 0) * 60 + (m || 0); };

function fmtTime(iso) {
  if (!iso) return null;
  return new Date(iso).toLocaleTimeString('en-PH', { timeZone: PH_TZ, hour: 'numeric', minute: '2-digit', hour12: true });
}
function fmtHours(mins) {
  if (!mins) return '0h';
  const h = Math.floor(mins / 60), m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}
const peso = n => `₱${Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`;

// Group raw scans into { 'YYYY-MM-DD': { AM_ARRIVAL: rec, ... } }, keeping the
// first arrival and the last departure of each session (same as the server).
function groupByDay(records) {
  const byDate = {};
  [...(records || [])].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp)).forEach(r => {
    const k = keyOf(r.timestamp);
    const day = (byDate[k] ||= {});
    if (r.scan_type.endsWith('ARRIVAL')) { if (!day[r.scan_type]) day[r.scan_type] = r; }
    else day[r.scan_type] = r;
  });
  return byDate;
}

// Same rule as the server: only the first arrival of the SA's own duty session
// counts, and lateness is whole minutes past the threshold (8:00:59 is on time).
function lateMinutes(day, duty, thresholds) {
  const session = duty === 'PM' ? 'PM' : 'AM';
  const rec = day?.[`${session}_ARRIVAL`];
  if (!rec) return 0;
  return Math.max(minutesOf(rec.timestamp) - toMin(thresholds[session]), 0);
}

function dayMinutes(day) {
  let total = 0;
  for (const s of ['AM', 'PM']) {
    const a = day?.[`${s}_ARRIVAL`], d = day?.[`${s}_DEPARTURE`];
    if (a && d) total += Math.max(Math.round((new Date(d.timestamp) - new Date(a.timestamp)) / 60000), 0);
  }
  return total;
}

export default function MemberDashboard({ isOnline }) {
  const { user, authFetch, settings } = useAuth();
  const myEmpId = user?.employee_id || null;
  const thresholds = {
    AM: settings?.late_threshold_am || '08:00',
    PM: settings?.late_threshold_pm || '13:00',
  };

  const now = phParts(new Date());
  const todayKey = dateKey(now.y, now.m, now.d);
  const cutoff = now.d <= 15 ? 1 : 2;
  const cutoffStart = cutoff === 1 ? 1 : 16;
  const cutoffEnd = cutoff === 1 ? 15 : new Date(now.y, now.m, 0).getDate();

  const [year, setYear] = useState(now.y);
  const [myFunds, setMyFunds] = useState([]);
  const [fundsLoading, setFundsLoading] = useState(true);
  const [myBatches, setMyBatches] = useState([]);
  const [tardiness, setTardiness] = useState(null);
  const [recordReady, setRecordReady] = useState(false); // lates and absences answered
  const [monthReady, setMonthReady] = useState(false);   // this month's scans answered
  const [calMonth, setCalMonth] = useState(now.m);
  const [calYear, setCalYear] = useState(now.y);
  const [calDays, setCalDays] = useState({});
  const [monthDays, setMonthDays] = useState({}); // always the current month
  const [loadingCal, setLoadingCal] = useState(isOnline && !!myEmpId);
  const [selected, setSelected] = useState(todayKey);
  const [myEmp, setMyEmp] = useState(null); // local SA record (start / end dates)

  // DTR batches that include this SA (local, works offline)
  useEffect(() => {
    if (!myEmpId) return;
    getAllEmployees().then(list => setMyEmp((list || []).find(e => e.id === myEmpId || e.server_id === myEmpId) || null)).catch(() => {});
    getAllBatches().then(bats => {
      const mine = (bats || []).filter(b => (b.employees || []).some(e =>
        [e.id, e.serverId, e.emp?.id, e.emp?.serverId].includes(myEmpId)));
      setMyBatches(mine.sort((a, b) => b.createdAt - a.createdAt));
    }).catch(() => {});
  }, [myEmpId]);

  // Fund payments for the chosen year
  useEffect(() => {
    if (!isOnline || !myEmpId) { setFundsLoading(false); return; }
    let live = true;
    setFundsLoading(true);
    authFetch(`${API_BASE}/fund-payments/?year=${year}`)
      .then(r => (r.ok ? r.json() : []))
      .then(data => { if (live) setMyFunds((Array.isArray(data) ? data : []).filter(p => p.employee === myEmpId)); })
      .catch(() => {})
      .finally(() => live && setFundsLoading(false));
    return () => { live = false; };
  }, [isOnline, myEmpId, year]);

  // Own lates and absences for this cutoff (mine=1 → only this account's SA)
  useEffect(() => {
    if (!isOnline || !myEmpId) return;
    authFetch(`${API_BASE}/attendance/tardiness/?year=${now.y}&month=${now.m}&cutoff=${cutoff}&mine=1`)
      .then(r => (r.ok ? r.json() : []))
      .then(d => setTardiness(Array.isArray(d) && d.length ? d[0] : null))
      .catch(() => {})
      .finally(() => setRecordReady(true));
  }, [isOnline, myEmpId]);

  // Current month scans: today's card and the cutoff numbers
  useEffect(() => {
    if (!isOnline || !myEmpId) return;
    fetchEmployeeAttendance(myEmpId, { month: now.m, year: now.y })
      .then(recs => setMonthDays(groupByDay(recs))).catch(() => {})
      .finally(() => setMonthReady(true));
  }, [isOnline, myEmpId]);

  // Calendar month scans
  useEffect(() => {
    if (!isOnline || !myEmpId) return;
    let live = true;
    setLoadingCal(true);
    fetchEmployeeAttendance(myEmpId, { month: calMonth, year: calYear })
      .then(recs => { if (live) setCalDays(groupByDay(recs)); })
      .catch(() => {})
      .finally(() => live && setLoadingCal(false));
    return () => { live = false; };
  }, [calMonth, calYear, isOnline, myEmpId]);

  // DTR batch rows by date (fallback for days with no scans, e.g. older records)
  const dtrRows = useMemo(() => {
    const out = {};
    myBatches.forEach(b => {
      const me = (b.employees || []).find(e => [e.id, e.serverId, e.emp?.id, e.emp?.serverId].includes(myEmpId));
      (me?.rows || []).forEach(r => { out[dateKey(b.year, b.month, r.day)] = r; });
    });
    return out;
  }, [myBatches, myEmpId]);

  const duty = tardiness?.duty || Object.values(monthDays).flatMap(d => Object.values(d))[0]?.employee_duty || 'AM';

  // ── Cutoff numbers ──
  const cutoffKeys = Object.keys(monthDays).filter(k => { const d = +k.slice(8); return d >= cutoffStart && d <= cutoffEnd; });
  const presentDays = cutoffKeys.filter(k => monthDays[k].AM_ARRIVAL || monthDays[k].PM_ARRIVAL).length;
  const cutoffMinutes = cutoffKeys.reduce((s, k) => s + dayMinutes(monthDays[k]), 0);
  const lateCount = tardiness?.late_count ?? cutoffKeys.filter(k => lateMinutes(monthDays[k], duty, thresholds) > 0).length;
  const lateMins = tardiness?.minutes_late_total ?? cutoffKeys.reduce((s, k) => s + lateMinutes(monthDays[k], duty, thresholds), 0);
  const absentCount = tardiness?.absent_count ?? null;
  const shiftsSoFar = presentDays + (absentCount || 0);
  // Late list built from the scans themselves, with the server's rule, so it
  // always agrees with the calendar (old anomaly notes can be stale).
  const dutySession = duty === 'PM' ? 'PM' : 'AM';
  const cutoffLates = [...cutoffKeys].sort().reverse()
    .map(k => ({ k, rec: monthDays[k][`${dutySession}_ARRIVAL`], mins: lateMinutes(monthDays[k], duty, thresholds) }))
    .filter(x => x.mins > 0);
  const onTimeRate = presentDays ? Math.round(((presentDays - lateCount) / presentDays) * 100) : null;

  // ── Funds ──
  const fundCells = [];
  for (let m = 1; m <= 12; m++) for (const c of [1, 2]) {
    // FundPayment.cutoff is stored as 1 (1st–15th) or 16 (16th–end)
    const p = myFunds.find(f => +f.month === m && +f.cutoff === (c === 1 ? 1 : 16));
    const amt = p ? parseFloat(p.amount || 0) : 0;
    // Same rules as the Fund Tracker: nothing is owed before the start date or
    // after the end date, and a cutoff is only "unpaid" 15 days after it ends.
    const cutStart = new Date(year, m - 1, c === 1 ? 1 : 16);
    const cutEnd = new Date(year, m - 1, c === 1 ? 15 : new Date(year, m, 0).getDate());
    const grace = new Date(cutEnd); grace.setDate(grace.getDate() + 15);
    const notMember = (myEmp?.start && new Date(myEmp.start) > cutEnd) || (myEmp?.end_date && new Date(myEmp.end_date) < cutStart);
    const isDue = grace <= new Date(now.y, now.m - 1, now.d);
    fundCells.push({ m, c, amt, state: amt >= FUND_PER_CUTOFF ? 'paid' : amt > 0 ? 'partial' : notMember ? 'none' : isDue ? 'due' : 'future' });
  }
  const totalPaid = myFunds.reduce((s, p) => s + parseFloat(p.amount || 0), 0);
  const paidCount = fundCells.filter(c => c.state === 'paid').length;
  const dueCells = fundCells.filter(c => c.state === 'due' || (c.state === 'partial' && c.amt < FUND_PER_CUTOFF));
  const owedCount = fundCells.filter(c => c.state !== 'none' && c.state !== 'future').length;
  const owed = dueCells.reduce((s, c) => s + (FUND_PER_CUTOFF - c.amt), 0);
  const thisCutoffFund = fundCells.find(c => c.m === now.m && c.c === cutoff);

  // ── Today ──
  const loadingToday = isOnline && !(recordReady && monthReady);
  const today = monthDays[todayKey] || {};
  const todayLate = lateMinutes(today, duty, thresholds);
  const daily = tardiness?.daily_status;
  const todayLabel = new Date().toLocaleDateString('en-PH', { timeZone: PH_TZ, weekday: 'long', month: 'long', day: 'numeric' });

  const name = user?.employee_name || user?.username || 'Member';
  const firstName = name.includes(',') ? name.split(',')[1].trim().split(' ')[0] : name.split(' ')[0];
  const prettyFirst = firstName ? firstName[0].toUpperCase() + firstName.slice(1).toLowerCase() : 'there';
  const initials = (name.includes(',') ? name.split(',').reverse().join(' ') : name)
    .split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase();

  // ── Calendar ──
  function navigateMonth(dir) {
    let m = calMonth + dir, y = calYear;
    if (m < 1) { m = 12; y--; } else if (m > 12) { m = 1; y++; }
    setCalMonth(m); setCalYear(y);
  }
  const firstDow = new Date(calYear, calMonth - 1, 1).getDay();
  const offset = firstDow === 0 ? 6 : firstDow - 1;
  const daysIn = new Date(calYear, calMonth, 0).getDate();
  const grid = [];
  for (let i = 0; i < offset; i++) grid.push(null);
  for (let d = 1; d <= daysIn; d++) grid.push(d);
  while (grid.length % 7) grid.push(null);

  function dayState(k, d) {
    const scans = calDays[k];
    const row = dtrRows[k];
    const dow = new Date(calYear, calMonth - 1, d).getDay();
    if (scans && (scans.AM_ARRIVAL || scans.PM_ARRIVAL)) return lateMinutes(scans, duty, thresholds) > 0 ? 'late' : 'present';
    if (row?.status === 'present') return 'present';
    if (row?.status === 'holiday') return 'holiday';
    if (dow === 0 || dow === 6) return 'weekend';
    if (row?.status === 'absent') return 'absent';
    if (k < todayKey && tardiness?.absent_details?.includes(
      new Date(calYear, calMonth - 1, d).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' }))) return 'absent';
    return k > todayKey ? 'future' : 'none';
  }
  const sel = calDays[selected];
  const selRow = dtrRows[selected];
  const selLate = lateMinutes(sel, duty, thresholds);

  // ── Not linked to an SA record (e.g. the system admin) ──
  if (!myEmpId) {
    return (
      <div className="db md">
        <section className="md-hero">
          <div className="md-avatar">{user?.profile_pic ? <img src={user.profile_pic} alt="" /> : initials}</div>
          <div>
            <p className="md-hero-date">{todayLabel}</p>
            <h1 className="md-hero-name">Hi, {prettyFirst}</h1>
            <p className="md-hero-meta">{user?.role}</p>
          </div>
        </section>
        <div className="db-card md-unlinked">
          <Link2Off size={28} />
          <h2>This account isn't linked to an SA record</h2>
          <p>Attendance, lates and fund payments show up here once the account belongs to a student assistant.
            Accounts like the system admin don't scan in, so they never have lates or absences.
            To link it, open Employees and create the account from the SA's record.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="db md">
      {/* ── Hero: who and today ── */}
      <section className="md-hero" aria-label="Today">
        <div className="md-avatar">{user?.profile_pic ? <img src={user.profile_pic} alt="" /> : initials}</div>
        <div className="md-hero-who">
          <p className="md-hero-date">{todayLabel}</p>
          <h1 className="md-hero-name">Hi, {prettyFirst}</h1>
          <p className="md-hero-meta">{user?.role} · {duty} duty · in by {fmtClock(thresholds[duty === 'PM' ? 'PM' : 'AM'])}</p>
        </div>
        <div className="md-today">
          <div className="md-today-head">
            <span>Today</span>
            {loadingToday ? <Skel dark w={96} h={20} r={10} /> : <TodayBadge isOnline={isOnline} daily={daily} late={todayLate} today={today} />}
          </div>
          <div className="md-punches">
            {['AM', 'PM'].map(s => (
              <div key={s} className={`md-punch${(duty === 'PM' ? 'PM' : 'AM') === s ? ' is-duty' : ''}`}>
                <span className="md-punch-s">{s}</span>
                <span><LogIn size={13} /> {loadingToday ? <Skel dark w={54} h={12} /> : fmtTime(today[`${s}_ARRIVAL`]?.timestamp) || '—'}</span>
                <span><LogOut size={13} /> {loadingToday ? <Skel dark w={54} h={12} /> : fmtTime(today[`${s}_DEPARTURE`]?.timestamp) || '—'}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {isOnline && tardiness && tardiness.status !== 'green' && (
        <div className={`md-alert md-alert-${tardiness.status}`} role="status">
          <AlertTriangle size={16} />
          <span>
            <strong>{tardiness.late_count} late arrival{tardiness.late_count !== 1 ? 's' : ''} this cutoff</strong>
            {' '}({tardiness.minutes_late_total} min in total).
            {tardiness.status === 'red' ? ' Three or more lates are flagged to your officers.' : ' Try to arrive before ' + fmtClock(thresholds[duty === 'PM' ? 'PM' : 'AM']) + '.'}
          </span>
        </div>
      )}

      {/* ── Cutoff KPIs ── */}
      <div className="db-kpis">
        {loadingToday ? <SkelKpis /> : <>
        <div className="db-kpi">
          <span className="db-kpi-label"><UserCheck size={14} /> Days present</span>
          <span className="db-kpi-value"><CountUp value={presentDays} />{absentCount != null && <small className="md-of"> / {shiftsSoFar}</small>}</span>
          <span className="db-kpi-sub">{MONTHS[now.m - 1]} {cutoffStart}–{cutoffEnd} cutoff</span>
        </div>
        <div className="db-kpi">
          <span className="db-kpi-label"><Clock size={14} /> Late arrivals</span>
          <span className="db-kpi-value" style={{ color: lateCount ? '#9a5b00' : undefined }}>{lateCount}</span>
          <span className="db-kpi-sub">{lateCount ? `${lateMins} min in total` : onTimeRate != null ? 'On time every day' : 'No shifts yet'}</span>
        </div>
        <div className="db-kpi">
          <span className="db-kpi-label"><CalendarX size={14} /> Absences</span>
          <span className="db-kpi-value" style={{ color: absentCount ? '#b42318' : undefined }}>{absentCount ?? '—'}</span>
          <span className="db-kpi-sub">{absentCount ? 'Missed weekdays this cutoff' : absentCount === 0 ? 'None this cutoff' : 'Needs a connection'}</span>
        </div>
        <div className="db-kpi">
          <span className="db-kpi-label"><Timer size={14} /> Hours rendered</span>
          <span className="db-kpi-value">{fmtHours(cutoffMinutes)}</span>
          <span className="db-kpi-sub">{onTimeRate != null ? `${onTimeRate}% on time` : 'From complete in/out pairs'}</span>
        </div>
        </>}
      </div>

      <div className="db-grid-2 md-main">
        {/* ── Calendar ── */}
        <section className="db-card" aria-label="Attendance calendar">
          <div className="db-card-head">
            <div>
              <h2 className="db-card-title"><CalendarDays size={16} className="md-ic" /> My attendance</h2>
              <p className="db-card-sub">Pick a day to see its time in and time out.</p>
            </div>
            <div className="md-cal-nav">
              <button className="db-btn-ghost" onClick={() => navigateMonth(-1)} aria-label="Previous month"><ChevronLeft size={16} /></button>
              <span className="md-cal-month">{MONTHS_LONG[calMonth - 1]} {calYear}</span>
              <button className="db-btn-ghost" onClick={() => navigateMonth(1)} aria-label="Next month"><ChevronRight size={16} /></button>
            </div>
          </div>

          <div className={`md-cal${loadingCal ? ' is-loading' : ''}`} role="grid">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => <div key={d} className="md-cal-dow">{d}</div>)}
            {grid.map((d, i) => {
              if (!d) return <div key={i} className="md-cal-blank" />;
              const k = dateKey(calYear, calMonth, d);
              const st = dayState(k, d);
              return (
                <button key={i} type="button"
                  className={`md-day md-day-${st}${k === todayKey ? ' is-today' : ''}${k === selected ? ' is-sel' : ''}`}
                  onClick={() => setSelected(k)}
                  aria-label={`${MONTHS_LONG[calMonth - 1]} ${d}: ${STATE_LABEL[st] || ''}`}>
                  <span className="md-day-n">{d}</span>
                  <span className="md-day-mark" />
                </button>
              );
            })}
          </div>

          <div className="db-legend md-cal-legend">
            {['present', 'late', 'absent', 'holiday'].map(s => (
              <span key={s}><span className={`db-dot md-dot-${s}`} />{STATE_LABEL[s]}</span>
            ))}
          </div>

          <div className="md-detail">
            <div className="md-detail-date">
              {new Date(selected + 'T00:00:00').toLocaleDateString('en-PH', { weekday: 'short', month: 'long', day: 'numeric' })}
            </div>
            {sel && (sel.AM_ARRIVAL || sel.PM_ARRIVAL || sel.AM_DEPARTURE || sel.PM_DEPARTURE) ? (
              <div className="md-detail-grid">
                {['AM', 'PM'].map(s => (
                  <div key={s}>
                    <span className="md-detail-s">{s}</span>
                    <span>{fmtTime(sel[`${s}_ARRIVAL`]?.timestamp) || '—'} – {fmtTime(sel[`${s}_DEPARTURE`]?.timestamp) || '—'}</span>
                  </div>
                ))}
                <div>
                  <span className="md-detail-s">Total</span>
                  <span>{fmtHours(dayMinutes(sel))}{selLate > 0 && <em className="md-late-tag">{selLate} min late</em>}</span>
                </div>
              </div>
            ) : selRow?.status === 'present' ? (
              <p className="md-detail-none">From DTR: {selRow.arrival || '—'} to {selRow.departure || '—'}</p>
            ) : (
              <p className="md-detail-none">{loadingCal ? <Skel w={180} h={13} /> : selected > todayKey ? 'Not yet.' : 'No scans recorded on this day.'}</p>
            )}
          </div>
        </section>

        {/* ── Right column ── */}
        <div className="md-side">
          <section className="db-card" aria-label="Fund contributions">
            <div className="db-card-head">
              <div>
                <h2 className="db-card-title"><Wallet size={16} className="md-ic" /> Fund contributions</h2>
                <p className="db-card-sub">{peso(FUND_PER_CUTOFF)} each cutoff, recorded by the treasurer.</p>
              </div>
              <div className="md-year">
                <button className="db-btn-ghost" onClick={() => setYear(y => y - 1)} aria-label="Previous year"><ChevronLeft size={15} /></button>
                <span>{year}</span>
                <button className="db-btn-ghost" onClick={() => setYear(y => y + 1)} aria-label="Next year" disabled={year >= now.y}><ChevronRight size={15} /></button>
              </div>
            </div>

            <div className="md-fund-figures">
              <div><strong>{fundsLoading ? <Skel w={80} h={18} /> : <CountUp value={totalPaid} format={peso} />}</strong><span>paid in {year}</span></div>
              <div><strong>{fundsLoading ? <Skel w={60} h={18} /> : <>{paidCount}<small> / {owedCount}</small></>}</strong><span>cutoffs paid</span></div>
              <div className={owed && !fundsLoading ? 'is-owed' : ''}><strong>{fundsLoading ? <Skel w={70} h={18} /> : peso(owed)}</strong><span>{owed || fundsLoading ? 'still due' : 'nothing due'}</span></div>
            </div>

            {fundsLoading ? <Skel h={64} r={8} /> : (
              <div className="md-fund-grid" role="table" aria-label={`Fund payments ${year}`}>
                {MONTHS.map((mn, mi) => (
                  <div key={mn} className="md-fund-col" role="row">
                    {[1, 2].map(c => {
                      const cell = fundCells[mi * 2 + (c - 1)];
                      return (
                        <span key={c} role="cell"
                          className={`md-fund-cell md-fund-${cell.state}${year === now.y && cell.m === now.m && c === cutoff ? ' is-now' : ''}`}
                          title={`${mn} ${c === 1 ? '1–15' : '16–end'}: ${cell.amt ? peso(cell.amt) : FUND_STATE[cell.state]}`} />
                      );
                    })}
                    <span className="md-fund-m">{mn[0]}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="db-legend md-fund-legend">
              <span><span className="db-dot md-fund-paid" />Paid</span>
              <span><span className="db-dot md-fund-partial" />Partial</span>
              <span><span className="db-dot md-fund-due" />Unpaid</span>
            </div>
            {!fundsLoading && year === now.y && thisCutoffFund && (
              <p className="md-fund-now">
                This cutoff: {thisCutoffFund.state === 'paid' ? <strong className="ok">paid</strong>
                  : thisCutoffFund.state === 'partial' ? <strong className="warn">{peso(thisCutoffFund.amt)} of {peso(FUND_PER_CUTOFF)}</strong>
                    : <strong className="warn">not paid yet</strong>}
              </p>
            )}
            {!isOnline && <p className="md-note"><Info size={13} /> Offline. Fund records load when you're back online.</p>}
          </section>

          <section className="db-card" aria-label="This cutoff's record">
            <div className="db-card-head">
              <div>
                <h2 className="db-card-title">This cutoff's record</h2>
                <p className="db-card-sub">Late arrivals and missed weekdays, {MONTHS[now.m - 1]} {cutoffStart}–{cutoffEnd}.</p>
              </div>
            </div>
            {isOnline && !recordReady ? <SkelLines rows={3} label="Loading your record" /> : !tardiness ? (
              <div className="db-empty" style={{ minHeight: 80 }}>{isOnline ? 'Your record could not be loaded. Reopen this page to try again.' : 'Connect to see your record.'}</div>
            ) : cutoffLates.length + (tardiness.absent_details?.length || 0) === 0 ? (
              <div className="md-clean"><UserCheck size={18} /> No lates and no absences. Keep it up.</div>
            ) : (
              <ul className="md-events">
                {cutoffLates.map(l => (
                  <li key={`l${l.k}`}>
                    <span className="md-ev-tag md-ev-late">Late</span>
                    <span className="md-ev-date">{new Date(l.k + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' })}</span>
                    <span className="md-ev-val">in {fmtTime(l.rec.timestamp)} · {l.mins} min</span>
                  </li>
                ))}
                {(tardiness.absent_details || []).map(d => (
                  <li key={`a${d}`}>
                    <span className="md-ev-tag md-ev-absent">Absent</span>
                    <span className="md-ev-date">{d}</span>
                    <span className="md-ev-val">No scan</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="md-note"><Info size={13} /> Think one is wrong? Ask an officer to check the scan log.</p>
          </section>
        </div>
      </div>
    </div>
  );
}

const STATE_LABEL = { present: 'Present', late: 'Late', absent: 'Absent', holiday: 'Holiday', weekend: 'Weekend', future: '', none: 'No record' };
const FUND_STATE = { paid: 'Paid', partial: 'Partial', due: 'Unpaid', future: 'Not due yet', none: 'Before your start date' };

function fmtClock(hhmm) {
  const [h, m] = String(hhmm || '08:00').split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

function TodayBadge({ isOnline, daily, late, today }) {
  const arrived = today.AM_ARRIVAL || today.PM_ARRIVAL;
  if (!isOnline) return <span className="md-badge">Offline</span>;
  if (arrived && late > 0) return <span className="md-badge md-badge-late">{late} min late</span>;
  if (arrived) return <span className="md-badge md-badge-ok">On time</span>;
  if (daily === 'absent') return <span className="md-badge md-badge-absent">No scan today</span>;
  return <span className="md-badge">Not scanned in yet</span>;
}
