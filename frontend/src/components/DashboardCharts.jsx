import { useState } from 'react';
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ReferenceLine, LabelList,
} from 'recharts';

// Validated chart colours (see Dashboard.css header).
export const C = {
  ontime: '#008a17', late: '#f2a600', absent: '#dc3c3d', wrong: '#6a4ce2', none: '#dfe4ea',
  am: '#257de0', pm: '#f47230', fund: '#1a3a5c',
  ink: '#17263a', ink2: '#5b6b80', grid: '#e7eaef', axis: '#c2c8d0',
};

const AXIS = { fontSize: 11, fill: C.ink2 };
const peso = n => `₱${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

function shortDay(iso) {
  const d = new Date(`${iso}T00:00:00`);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
function weekday(iso) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short' });
}
function to12h(hhmm) {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

/* ── Card shell with a table view for every chart ─────────────────────────── */
export function ChartCard({ title, sub, table, legend, children, actions }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className="db-card" aria-label={title}>
      <div className="db-card-head">
        <div>
          <h3 className="db-card-title">{title}</h3>
          {sub && <p className="db-card-sub">{sub}</p>}
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          {actions}
          {table && (
            <button className="db-btn-ghost" onClick={() => setAsTable(v => !v)} aria-pressed={asTable}>
              {asTable ? 'Chart' : 'Table'}
            </button>
          )}
        </div>
      </div>
      {!asTable && legend}
      {asTable && table ? <DataTable {...table} /> : children}
    </section>
  );
}

function DataTable({ columns, rows }) {
  return (
    <div className="db-table-wrap">
      <table className="db-table">
        <thead><tr>{columns.map(c => <th key={c.key} className={c.num ? 'num' : ''}>{c.label}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>{columns.map(c => <td key={c.key} className={c.num ? 'num' : ''}>{c.format ? c.format(r[c.key], r) : r[c.key]}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Legend({ items }) {
  return (
    <div className="db-legend">
      {items.map(it => (
        <span key={it.label}><span className="db-dot" style={{ background: it.color }} />{it.label}{it.value != null ? ` ${it.value}` : ''}</span>
      ))}
    </div>
  );
}

function Tip({ active, payload, title, rows }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="db-tip">
      <div className="db-tip-title">{title(d)}</div>
      {rows(d).map(([label, value, color]) => (
        <div className="db-tip-row" key={label}>
          <span>{color && <span className="db-dot" style={{ background: color }} />}{label}</span>
          <strong>{value}</strong>
        </div>
      ))}
    </div>
  );
}

/* ── Hero: today's headcount, split by duty ───────────────────────────────── */
export function DutyBar({ label, icon, d }) {
  const total = d.total || 0;
  const present = d.on_time + d.late;
  const seg = (n, color, name) => n > 0 && (
    <span key={name} title={`${name}: ${n}`} style={{ width: `${(n / Math.max(total, 1)) * 100}%`, background: color }} />
  );
  return (
    <div>
      <div className="db-duty-row">
        <span className="db-duty-name">{icon}{label}</span>
        <div className="db-seg" role="img" aria-label={`${label}: ${d.on_time} on time, ${d.late} late, ${d.wrong_shift} wrong shift, ${d.not_in} not in yet, of ${total}`}>
          {seg(d.on_time, C.ontime, 'On time')}
          {seg(d.late, C.late, 'Late')}
          {seg(d.wrong_shift, C.wrong, 'Wrong shift')}
        </div>
        <span className="db-duty-count">{present}/{total}</span>
      </div>
    </div>
  );
}

/* ── 14-day attendance trend ──────────────────────────────────────────────── */
export function TrendChart({ trend, activeTotal }) {
  const data = trend.map(t => ({ ...t, label: shortDay(t.date), day: weekday(t.date) }));
  const opDays = data.filter(d => d.operating);
  const avg = opDays.length ? Math.round(opDays.reduce((a, d) => a + d.on_time + d.late, 0) / opDays.length) : 0;
  return (
    <ChartCard
      title="Attendance, last 14 days"
      sub={opDays.length ? `Average ${avg} of ${activeTotal} present on duty days` : 'No scans in the last 14 days'}
      legend={<Legend items={[{ label: 'On time', color: C.ontime }, { label: 'Late', color: C.late }]} />}
      table={{
        columns: [
          { key: 'date', label: 'Date', format: (v, r) => `${r.day} ${r.label}` },
          { key: 'on_time', label: 'On time', num: true },
          { key: 'late', label: 'Late', num: true },
          { key: 'absent', label: 'Absent', num: true, format: (v, r) => (r.operating ? v : '—') },
          { key: 'rate', label: 'Present', num: true, format: (v, r) => (r.operating ? `${pct(r.on_time + r.late, activeTotal)}%` : 'No duty') },
        ],
        rows: [...data].reverse(),
      }}
    >
      <div style={{ height: 230 }}>
        <ResponsiveContainer>
          <BarChart data={data} margin={{ top: 8, right: 4, left: -18, bottom: 0 }} barCategoryGap="22%">
            <CartesianGrid vertical={false} stroke={C.grid} />
            <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={{ stroke: C.axis }} interval="preserveStartEnd" minTickGap={14} />
            <YAxis tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false} width={40} domain={[0, Math.max(activeTotal, 1)]} />
            <Tooltip cursor={{ fill: 'rgba(26,58,92,0.06)' }} content={<Tip
              title={d => `${d.day}, ${d.label}`}
              rows={d => d.operating ? [
                ['On time', d.on_time, C.ontime], ['Late', d.late, C.late], ['Absent', d.absent, C.absent],
                ['Present', `${pct(d.on_time + d.late, activeTotal)}%`],
              ] : [['No one scanned in', '']]}
            />} />
            <Bar dataKey="on_time" stackId="a" fill={C.ontime} stroke="#fff" strokeWidth={1} name="On time" />
            <Bar dataKey="late" stackId="a" fill={C.late} stroke="#fff" strokeWidth={1} radius={[4, 4, 0, 0]} name="Late" />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}

/* ── Arrival time distribution (one small chart per duty) ─────────────────── */
function fillBins(bins, key) {
  const rows = bins.filter(b => b[key] > 0);
  if (!rows.length) return [];
  const lo = rows[0].minute, hi = rows[rows.length - 1].minute;
  const by = Object.fromEntries(bins.map(b => [b.minute, b[key]]));
  const out = [];
  for (let m = lo; m <= hi; m += 15) {
    out.push({ minute: m, label: `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`, count: by[m] || 0 });
  }
  return out;
}

function ArrivalMini({ data, color, threshold, label }) {
  if (!data.length) return <div className="db-empty" style={{ minHeight: 200 }}>No {label} arrivals yet this cutoff</div>;
  const thrMin = threshold ? Number(threshold.slice(0, 2)) * 60 + Number(threshold.slice(3, 5)) : null;
  const thrLabel = data.find(d => d.minute >= thrMin)?.label;
  const late = thrMin == null ? 0 : data.filter(d => d.minute >= thrMin).reduce((a, d) => a + d.count, 0);
  const total = data.reduce((a, d) => a + d.count, 0);
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: 12.5, fontWeight: 700, color: C.ink, marginBottom: 2 }}>
        <span className="db-dot" style={{ background: color }} />{label} duty
        <span style={{ fontWeight: 500, color: C.ink2 }}> · {pct(late, total)}% after {to12h(threshold)}</span>
      </div>
      <div style={{ height: 200 }}>
        <ResponsiveContainer>
          <BarChart data={data} margin={{ top: 16, right: 4, left: 0, bottom: 0 }} barCategoryGap={2}>
            <CartesianGrid vertical={false} stroke={C.grid} />
            <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={{ stroke: C.axis }} interval="preserveStartEnd" minTickGap={18} tickFormatter={to12h} />
            <YAxis tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false} width={28} />
            <Tooltip cursor={{ fill: 'rgba(26,58,92,0.06)' }} content={<Tip
              title={d => `${to12h(d.label)} – ${to12h(`${String(Math.floor((d.minute + 14) / 60)).padStart(2, '0')}:${String((d.minute + 14) % 60).padStart(2, '0')}`)}`}
              rows={d => [['Arrivals', d.count, color], ...(thrMin != null ? [['', d.minute >= thrMin ? 'Late' : 'On time']] : [])]}
            />} />
            {thrLabel && <ReferenceLine x={thrLabel} stroke={C.ink2} strokeDasharray="4 3" label={{ value: `late from ${to12h(threshold)}`, position: 'insideTopLeft', fill: C.ink2, fontSize: 10, dy: -14 }} />}
            <Bar dataKey="count" fill={color} radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function ArrivalChart({ bins, thresholds }) {
  const am = fillBins(bins, 'AM');
  const pm = fillBins(bins, 'PM');
  return (
    <ChartCard
      title="When people arrive"
      sub="First scan-in per shift this cutoff, in 15-minute steps"
      table={{
        columns: [
          { key: 'label', label: 'Time', format: v => to12h(v) },
          { key: 'AM', label: 'AM arrivals', num: true },
          { key: 'PM', label: 'PM arrivals', num: true },
        ],
        rows: bins,
      }}
    >
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16 }}>
        <ArrivalMini data={am} color={C.am} threshold={thresholds?.AM} label="AM" />
        <ArrivalMini data={pm} color={C.pm} threshold={thresholds?.PM} label="PM" />
      </div>
    </ChartCard>
  );
}

/* ── Office attendance rate this cutoff ───────────────────────────────────── */
export function OfficeChart({ offices, days }) {
  const data = offices.filter(o => o.rate != null).map(o => ({ ...o, label: o.office }));
  const height = Math.max(160, data.length * 30 + 20);
  return (
    <ChartCard
      title="Attendance by office"
      sub={days ? `Share of duty days attended this cutoff (${days} duty day${days === 1 ? '' : 's'} so far)` : 'No duty days yet this cutoff'}
      table={{
        columns: [
          { key: 'office', label: 'Office' },
          { key: 'headcount', label: 'SAs', num: true },
          { key: 'present', label: 'Days present', num: true },
          { key: 'late', label: 'Late', num: true },
          { key: 'rate', label: 'Rate', num: true, format: v => (v == null ? '—' : `${v}%`) },
        ],
        rows: offices,
      }}
    >
      {!data.length ? <div className="db-empty">Office rates appear after the first duty day of the cutoff.</div> : (
        <div style={{ height, maxHeight: 340, overflowY: data.length > 10 ? 'auto' : 'visible' }}>
          <div style={{ height }}>
            <ResponsiveContainer>
              <BarChart data={data} layout="vertical" margin={{ top: 0, right: 44, left: 0, bottom: 0 }} barCategoryGap={6}>
                <XAxis type="number" domain={[0, 100]} hide />
                <YAxis type="category" dataKey="label" tick={{ ...AXIS, fill: C.ink }} tickLine={false} axisLine={false} width={132} />
                <Tooltip cursor={{ fill: 'rgba(26,58,92,0.06)' }} content={<Tip
                  title={d => d.office}
                  rows={d => [['Attendance', `${d.rate}%`, C.am], ['Days present', `${d.present} of ${d.expected}`], ['Late', d.late], ['SAs', d.headcount]]}
                />} />
                <Bar dataKey="rate" fill={C.am} radius={[0, 4, 4, 0]} background={{ fill: '#f1f4f8', radius: 4 }}>
                  <LabelList dataKey="rate" position="right" formatter={v => `${v}%`} style={{ fontSize: 11.5, fill: C.ink, fontWeight: 700 }} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </ChartCard>
  );
}

/* ── Most late this cutoff ────────────────────────────────────────────────── */
export function LateLeaders({ rows }) {
  const max = Math.max(1, ...rows.map(r => r.late_count));
  return (
    <ChartCard title="Most late this cutoff" sub="Counts reset every cutoff">
      {!rows.length ? <div className="db-empty">No one has been late this cutoff.</div> : (
        <ol className="db-rank">
          {rows.map((r, i) => (
            <li key={r.id}>
              <span className="db-rank-n">{i + 1}</span>
              <div style={{ minWidth: 0 }}>
                <div className="db-rank-name" title={r.name}>{r.name}</div>
                <div className="db-rank-bar" style={{ width: `${(r.late_count / max) * 100}%` }} />
              </div>
              <span className="db-rank-val"><strong>{r.late_count}×</strong> · {r.minutes} min · {r.duty}</span>
            </li>
          ))}
        </ol>
      )}
    </ChartCard>
  );
}

/* ── Fund collections, last 6 months ──────────────────────────────────────── */
export function FundChart({ funds, balance }) {
  const data = funds.months.map(m => ({ ...m, label: `${m.label} ${String(m.year).slice(2)}` }));
  const last = data[data.length - 1];
  return (
    <ChartCard
      title="Fund collections"
      sub={`${funds.paid_this_cutoff} of ${funds.active_total} paid this cutoff${balance != null ? ` · Balance ${peso(balance)}` : ''}`}
      table={{
        columns: [
          { key: 'label', label: 'Month' },
          { key: 'collected', label: 'Collected', num: true, format: v => peso(v) },
        ],
        rows: [...data].reverse(),
      }}
    >
      <div style={{ height: 200 }}>
        <ResponsiveContainer>
          <BarChart data={data} margin={{ top: 18, right: 4, left: -6, bottom: 0 }} barCategoryGap="28%">
            <CartesianGrid vertical={false} stroke={C.grid} />
            <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={{ stroke: C.axis }} />
            <YAxis tick={AXIS} tickLine={false} axisLine={false} width={52} tickFormatter={peso} />
            <Tooltip cursor={{ fill: 'rgba(26,58,92,0.06)' }} content={<Tip title={d => `${d.label}`} rows={d => [['Collected', peso(d.collected), C.fund]]} />} />
            <Bar dataKey="collected" fill={C.fund} radius={[4, 4, 0, 0]}>
              <LabelList dataKey="collected" position="top" style={{ fontSize: 11, fill: C.ink, fontWeight: 700 }}
                formatter={v => (last && v === last.collected ? peso(v) : '')} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}

export { peso, pct, to12h };
