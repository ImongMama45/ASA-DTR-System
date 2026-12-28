import { useState, useEffect } from 'react';
import { Loading, Skel, SkelChart } from './Skeleton';
import { BarChart, Bar, PieChart, Pie, Cell, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend, CartesianGrid } from 'recharts';

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');
const PH_TZ = 'Asia/Manila';

function getDateRange(period, selectedDate) {
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: PH_TZ }));
  const pad = (n) => String(n).padStart(2, '0');
  const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  if (period === 'day') return { start: selectedDate, end: selectedDate, groupBy: 'day' };
  if (period === 'week') { const s = new Date(now); s.setDate(now.getDate() - 6); return { start: fmt(s), end: fmt(now), groupBy: 'day' }; }
  if (period === 'month') { const s = new Date(now); s.setDate(now.getDate() - 29); return { start: fmt(s), end: fmt(now), groupBy: 'week' }; }
  const s = new Date(now); s.setDate(now.getDate() - 364); return { start: fmt(s), end: fmt(now), groupBy: 'month' };
}

function fmtBarLabel(label, groupBy) {
  if (groupBy === 'day') return new Date(label + 'T00:00:00').toLocaleDateString('en-PH', { timeZone: PH_TZ, month: 'short', day: 'numeric' });
  if (groupBy === 'week') return 'Wk ' + new Date(label + 'T00:00:00').toLocaleDateString('en-PH', { timeZone: PH_TZ, month: 'short', day: 'numeric' });
  if (groupBy === 'month') return new Date(label + '-01T00:00:00').toLocaleDateString('en-PH', { timeZone: PH_TZ, month: 'short', year: '2-digit' });
  return label;
}

// Same meanings as the rest of the Live Attendance page.
const PRESENT_COLOR = '#2f9e62'; // in / present
const ABSENT_COLOR = '#c8483a';  // needs attention
const LATE_COLOR = '#e8a020';    // brand amber = late
const SHIFT_COLOR = '#1a3a5c';   // navy

export default function LiveAttendanceAnalytics({ period, selectedDate }) {
  const [stats, setStats] = useState(null);
  const [chartData, setChartData] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const token = localStorage.getItem('access_token');
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    setLoading(true);

    const { start, end, groupBy } = getDateRange(period, selectedDate);

    let statsUrl;
    if (period === 'day') {
      statsUrl = `${API_BASE}/attendance/stats/?period=day&date=${selectedDate}`;
    } else {
      statsUrl = `${API_BASE}/attendance/stats/`;
    }

    const chartUrl = `${API_BASE}/attendance/history/?start_date=${start}&end_date=${end}&group_by=${groupBy}`;

    Promise.all([
      fetch(statsUrl, { headers }).then(r => r.json()),
      fetch(chartUrl, { headers }).then(r => r.json()),
    ]).then(([statsData, chartRaw]) => {
      let s;
      if (period === 'day') s = statsData.day;
      else if (period === 'week') s = statsData.week;
      else if (period === 'month') s = statsData.month;
      else s = statsData.year;
      setStats(s || null);
      
      const raw = chartRaw.chart_data || [];
      setChartData(raw.map(d => ({ ...d, name: fmtBarLabel(d.label, groupBy) })));
      setLoading(false);
    }).catch(() => setLoading(false));
  }, [period, selectedDate]);

  const kpis = stats ? [
    { label: 'Scans', value: stats.total_logs },
    { label: 'Anomalies', value: stats.anomalies, extra: `${stats.anomaly_rate}% of scans` },
    { label: 'Average hours rendered', value: stats.hours_rendered != null ? `${stats.hours_rendered}h` : '—' },
  ] : [];

  const CustomTooltip = ({ active, payload, label }) => {
    if (active && payload && payload.length) {
      return (
        <div style={{ background: '#1e2d3d', padding: '10px 14px', border: 'none', borderRadius: 8, color: '#f1f5f9', fontSize: 12, boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1)' }}>
          <div style={{ fontWeight: 700, marginBottom: 8, color: '#cbd5e1' }}>{label || payload[0].payload.name}</div>
          {payload.map((entry, index) => (
            <div key={index} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <div style={{ width: 8, height: 8, borderRadius: '50%', background: entry.color }} />
              <span>{entry.name}:</span>
              <span style={{ fontWeight: 700, marginLeft: 'auto' }}>{entry.value}</span>
            </div>
          ))}
        </div>
      );
    }
    return null;
  };

  const renderDailyCharts = () => {
    const todayData = chartData[0] || { present: 0, absent: 0, late: 0, wrong_shift: 0 };
    const pieData = [
      { name: 'Present', value: todayData.present || 0 },
      { name: 'Absent', value: todayData.absent || 0 },
    ];
    
    // Only show anomalies that have values, or all if none
    const anomalyData = [
      { name: 'Late', count: todayData.late || 0, fill: LATE_COLOR },
      { name: 'Wrong Shift', count: todayData.wrong_shift || 0, fill: SHIFT_COLOR },
    ];

    return (
      <div className="la-chart-grid">
        {/* Present vs Absent Donut */}
        <div>
          <div className="la-chart-title">Present and absent
          </div>
          {(todayData.present > 0 || todayData.absent > 0) ? (
            <ResponsiveContainer width="100%" height={220}>
              <PieChart>
                <Pie data={pieData} cx="50%" cy="50%" innerRadius={56} outerRadius={82} paddingAngle={2} dataKey="value">
                  <Cell fill={PRESENT_COLOR} />
                  <Cell fill={ABSENT_COLOR} />
                </Pie>
                <Tooltip content={<CustomTooltip />} />
                <Legend iconType="circle" iconSize={10} formatter={(v) => <span style={{ fontSize: 12, color: '#6b7c93', fontWeight: 600 }}>{v}</span>} />
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <div style={{ height: 220, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#6b7c93', fontSize: 13, background: '#f7f9fb', borderRadius: 8 }}>
              No attendance data for this day
            </div>
          )}
        </div>

        {/* Anomalies Bar */}
        <div>
          <div className="la-chart-title">Anomalies by type
          </div>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={anomalyData} margin={{ top: 20, right: 30, left: 20, bottom: 5 }} layout="vertical">
              <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#f1f5f9" />
              <XAxis type="number" tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} allowDecimals={false} />
              <YAxis type="category" dataKey="name" tick={{ fontSize: 11, fill: '#64748b', fontWeight: 600 }} width={75} axisLine={false} tickLine={false} />
              <Tooltip cursor={{ fill: 'rgba(0,0,0,0.02)' }} content={<CustomTooltip />} />
              <Bar dataKey="count" radius={[0, 4, 4, 0]}>
                {anomalyData.map((entry, index) => (
                  <Cell key={`cell-${index}`} fill={entry.fill} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    );
  };

  const renderTrendCharts = () => {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 32 }}>
        {/* Present vs Absent Stacked Bar */}
        <div>
          <div className="la-chart-title">Present and absent
          </div>
          <ResponsiveContainer width="100%" height={250}>
            <BarChart data={chartData} margin={{ top: 4, right: 8, left: -20, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
              <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} allowDecimals={false} />
              <Tooltip content={<CustomTooltip />} cursor={{ fill: 'rgba(0,0,0,0.02)' }} />
              <Legend iconType="circle" iconSize={10} wrapperStyle={{ paddingTop: 16 }} formatter={(v) => <span style={{ fontSize: 12, color: '#6b7c93', fontWeight: 600 }}>{v}</span>} />
              <Bar dataKey="present" name="Present" stackId="a" fill={PRESENT_COLOR} radius={[0, 0, 4, 4]} />
              <Bar dataKey="absent" name="Absent" stackId="a" fill={ABSENT_COLOR} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Anomalies Trend */}
        <div>
          <div className="la-chart-title">Anomalies over time
          </div>
          <ResponsiveContainer width="100%" height={180}>
            <BarChart data={chartData} margin={{ top: 4, right: 8, left: -20, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
              <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} allowDecimals={false} />
              <Tooltip content={<CustomTooltip />} cursor={{ fill: 'rgba(0,0,0,0.02)' }} />
              <Legend iconType="circle" iconSize={10} wrapperStyle={{ paddingTop: 16 }} formatter={(v) => <span style={{ fontSize: 12, color: '#6b7c93', fontWeight: 600 }}>{v}</span>} />
              <Bar dataKey="late" name="Late" fill={LATE_COLOR} radius={[4, 4, 0, 0]} />
              <Bar dataKey="wrong_shift" name="Wrong Shift" fill={SHIFT_COLOR} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    );
  };

  return (
    <div className="la-card-body">
      {loading ? (
        <>
          <Loading label="Loading analytics" className="la-kpis">
            {[0, 1, 2, 3].map(i => <div key={i} className="la-kpi"><Skel w={64} h={24} /><Skel w="70%" h={12} style={{ marginTop: 8 }} /></div>)}
          </Loading>
          <SkelChart h={240} />
        </>
      ) : !stats ? (
        <div className="la-empty">No data for this period.</div>
      ) : (
        <>
          <div className="la-kpis">
            {kpis.map(k => (
              <div key={k.label} className="la-kpi">
                <div className="la-kpi-value">{k.value}{k.extra && <small>{k.extra}</small>}</div>
                <div className="la-kpi-label">{k.label}</div>
              </div>
            ))}
          </div>
          {period === 'day' ? renderDailyCharts() : renderTrendCharts()}
        </>
      )}
    </div>
  );
}
