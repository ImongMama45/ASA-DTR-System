import { memo, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { drawStrip, FONT, PAGE, STRIPS } from '../utils/dtrLayout';

const ANCHOR = { left: 'start', center: 'middle', right: 'end' };
const FIELD_NAME = { arrival: 'AM in', departure: 'AM out', pmArrival: 'PM in', pmDeparture: 'PM out' };
const MIN = 0.3;
const MAX = 2;

/**
 * One employee's DTR on a sheet of fixed size. Zoom only changes how large the
 * sheet is shown, never its layout. zoom = null fits the sheet to the space,
 * up to its real size.
 */
function DTRPagePreview({ empData, batch, onChange, settings, zoom, onZoom }) {
  const id = useId();
  const box = useRef(null);
  const [room, setRoom] = useState(PAGE.w);
  const { texts, lines, cells } = useMemo(() => drawStrip(empData, batch, settings), [empData, batch, settings]);

  useLayoutEffect(() => {
    const measure = () => { if (box.current?.clientWidth) setRoom(box.current.clientWidth); };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);

  const fitted = Math.min(1, Math.max(MIN, (room - 32) / PAGE.w));
  const scale = zoom ?? fitted;
  const step = d => onZoom(Math.min(MAX, Math.max(MIN, Math.round((scale + d) * 10) / 10)));

  function edit(day, field, value) {
    const rows = empData.rows.some(r => r.day === day) ? empData.rows : [...empData.rows, { day, status: 'present' }];
    onChange({ ...empData, rows: rows.map(r => (r.day === day ? { ...r, [field]: value } : r)) });
  }

  return (
    <div className="dtr-docs-shell">
      <div className="dtr-docs-toolbar">
        <button type="button" className="dtr-zoom-btn" onClick={() => step(-0.1)} title="Zoom out" aria-label="Zoom out" disabled={scale <= MIN}><ZoomOut size={14} /></button>
        <span className="dtr-zoom-label">{Math.round(scale * 100)}%</span>
        <button type="button" className="dtr-zoom-btn" onClick={() => step(0.1)} title="Zoom in" aria-label="Zoom in" disabled={scale >= MAX}><ZoomIn size={14} /></button>
        <div className="dtr-toolbar-sep" />
        <button type="button" className="dtr-zoom-btn dtr-fit-btn" onClick={() => onZoom(null)}><Maximize2 size={14} /><span>Fit</span></button>
        <button type="button" className="dtr-zoom-btn dtr-fit-btn" onClick={() => onZoom(1)}>Actual size</button>
      </div>
      <div className="dtr-docs-canvas" ref={box}>
        <div className="dtr-sheet-space" style={{ width: PAGE.w * scale, height: PAGE.h * scale }}>
          <div className="dtr-sheet" style={{ transform: `scale(${scale})` }}>
            <svg width={PAGE.w} height={PAGE.h} viewBox={`0 0 ${PAGE.w} ${PAGE.h}`} role="img" aria-label={`Daily time record of ${empData.emp.name}`}>
              <g id={id} transform={`translate(${STRIPS[0]} 0)`}>
                <path d={lines.map(([x1, y1, x2, y2]) => `M${x1} ${y1}L${x2} ${y2}`).join('')} stroke="#000" strokeWidth="1" strokeLinecap="square" fill="none" />
                {texts.map((t, i) => (
                  <text key={i} x={t.x} y={t.y} fontFamily={FONT} fontSize={t.size} fontWeight={t.bold ? 700 : 400}
                    fontStyle={t.italic ? 'italic' : 'normal'} textAnchor={ANCHOR[t.align]}>{t.text}</text>
                ))}
              </g>
              {STRIPS.slice(1).map(x => <use key={x} href={`#${id}`} x={x - STRIPS[0]} />)}
            </svg>
            {STRIPS.map((left, copy) => cells.map(c => (
              <input key={`${copy}-${c.day}-${c.field}`} className="dtr-cell" value={c.value} maxLength={8} autoComplete="off"
                aria-label={`Day ${c.day}, ${FIELD_NAME[c.field]}`} tabIndex={copy ? -1 : 0}
                style={{ left: left + c.x, top: c.y, width: c.w, height: c.h }}
                onChange={e => edit(c.day, c.field, e.target.value)} />
            )))}
          </div>
        </div>
      </div>
    </div>
  );
}

// onChange and onZoom are new functions on every render but always do the same
// thing, so typing in one DTR does not redraw the others.
export default memo(DTRPagePreview, (a, b) =>
  a.empData === b.empData && a.batch.id === b.batch.id && a.settings === b.settings && a.zoom === b.zoom);
