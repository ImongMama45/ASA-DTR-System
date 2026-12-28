/**
 * Loading placeholders shaped like the content they stand in for.
 * Styles: Motion.css (.skel). Wrap a group in <Loading> so screen readers
 * hear one short message instead of a pile of empty boxes.
 */
export function Skel({ w = '100%', h = 14, r = 6, dark = false, style }) {
  return <span className={`skel${dark ? ' skel-dark' : ''}`} aria-hidden="true" style={{ width: w, height: h, borderRadius: r, ...style }} />;
}

export function Loading({ label, children, className, style }) {
  return (
    <div role="status" className={`skel-group ${className || ''}`} style={style}>
      <span className="skel-label">{label}</span>
      {children}
    </div>
  );
}

const times = n => Array.from({ length: n }, (_, i) => i);
const WIDTHS = ['72%', '58%', '84%', '65%', '78%', '52%'];
const vary = i => WIDTHS[i % WIDTHS.length];

/** Avatar with two lines of text, plus an optional badge on the right. */
export function SkelPeople({ rows = 4, badge = false, size = 36, pad = '10px 0', label = 'Loading' }) {
  return (
    <Loading label={label}>
      {times(rows).map(i => (
        <div key={i} className="skel-person" style={{ padding: pad }}>
          <Skel w={size} h={size} r="50%" style={{ flexShrink: 0 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <Skel w={vary(i)} h={13} style={{ maxWidth: 240 }} />
            <Skel w={vary(i + 2)} h={11} style={{ maxWidth: 160, marginTop: 7 }} />
          </div>
          {badge && <Skel w={42} h={20} r={10} />}
        </div>
      ))}
    </Loading>
  );
}

/** Table rows: a wide first column, then short ones. */
export function SkelTable({ rows = 6, cols = 5, label = 'Loading', pad = '13px 16px' }) {
  return (
    <Loading label={label}>
      {times(rows).map(i => (
        <div key={i} className="skel-tr" style={{ gridTemplateColumns: `1.8fr repeat(${cols - 1}, 1fr)`, padding: pad }}>
          {times(cols).map(c => <Skel key={c} w={c ? '58%' : vary(i)} h={13} />)}
        </div>
      ))}
    </Loading>
  );
}

/** Lines with something short on the right (history, batches, events). */
export function SkelLines({ rows = 4, label = 'Loading' }) {
  return (
    <Loading label={label}>
      {times(rows).map(i => (
        <div key={i} className="skel-line"><Skel w={vary(i)} h={13} style={{ maxWidth: 320 }} /><Skel w={70} h={12} /></div>
      ))}
    </Loading>
  );
}

/** Rows of the Employees and Login accounts lists; reuses their grid columns. */
export function SkelListRows({ rows = 8, cols = 4 }) {
  return times(rows).map(i => (
    <div key={i} className="pg-row skel-row" aria-hidden="true">
      <div className="pg-person" style={{ width: '100%' }}>
        <Skel w={38} h={38} r="50%" style={{ flexShrink: 0 }} />
        <div style={{ flex: 1 }}><Skel w={vary(i)} h={13} /><Skel w="45%" h={11} style={{ marginTop: 7 }} /></div>
      </div>
      {times(cols - 1).map(c => <div key={c} className="pg-cell"><Skel w={c === cols - 2 ? '60%' : '75%'} h={18} r={9} /></div>)}
    </div>
  ));
}

/** Label, big number and a note, as on the dashboards. */
export function SkelKpis({ count = 4 }) {
  return times(count).map(i => (
    <div key={i} className="db-kpi" aria-hidden="true">
      <Skel w="55%" h={12} /><Skel w="42%" h={24} style={{ margin: '4px 0' }} /><Skel w="75%" h={11} />
    </div>
  ));
}

const BARS = [45, 70, 58, 82, 64, 90, 52, 76, 60, 84, 48, 68];
export function SkelChart({ h = 220, label = 'Loading chart' }) {
  return (
    <Loading label={label} className="skel-chart" style={{ height: h }}>
      {BARS.map((b, i) => <Skel key={i} h={`${b}%`} r="4px 4px 0 0" />)}
    </Loading>
  );
}
