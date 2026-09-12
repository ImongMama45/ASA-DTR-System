import { useState, useRef, useEffect, useCallback } from 'react';
import DTRStrip from './DTRStrip';
import { ZoomIn, ZoomOut, Maximize2 } from 'lucide-react';

/**
 * Google Docs–style document viewer for a single employee's DTR page.
 * Renders the three strips on a fixed-size landscape-letter paper canvas
 * (1056px × 816px — sourced from DOCX <w:pgSz w="15840" h="12240"/>) and
 * scales it to fit the viewport via CSS transform.
 *
 * Sizing reconciliation (all from the real DOCX):
 *   Strip width  : 4560 DXA = 3.167in = 304px @ 96dpi
 *   Column gap   : 720 DXA  = 0.5in   = 48px
 *   Page margin  : 360 DXA  = 0.25in  = 24px
 *   Content width: 304×3 + 48×2 = 1008px  ✓ (inside 1056 − 2×24 = 1008)
 */
export default function DTRPagePreview({ empData, batch, editable, onChange, settings }) {
  const [zoom, setZoom] = useState(1);
  const containerRef = useRef(null);

  const PAGE_W = 1056;
  const PAGE_H = 816;

  // Compute "fit width" zoom
  const fitWidth = useCallback(() => {
    if (containerRef.current) {
      const containerW = containerRef.current.offsetWidth - 40; // 20px padding each side
      setZoom(Math.min(Math.max(containerW / PAGE_W, 0.3), 2.0));
    }
  }, []);

  // Auto fit on mount and on resize
  useEffect(() => {
    fitWidth();
    const ro = new ResizeObserver(fitWidth);
    if (containerRef.current) ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, [fitWidth]);

  const adjustZoom = (delta) => {
    setZoom(z => Math.min(Math.max(+(z + delta).toFixed(1), 0.3), 2.0));
  };

  return (
    <div className="dtr-docs-shell" ref={containerRef}>
      {/* ── Toolbar ──────────────────────────────────────────── */}
      <div className="dtr-docs-toolbar">
        <button
          className="dtr-zoom-btn"
          onClick={() => adjustZoom(-0.1)}
          title="Zoom out"
          disabled={zoom <= 0.3}
        >
          <ZoomOut size={14} />
        </button>
        <span className="dtr-zoom-label">{Math.round(zoom * 100)}%</span>
        <button
          className="dtr-zoom-btn"
          onClick={() => adjustZoom(0.1)}
          title="Zoom in"
          disabled={zoom >= 2.0}
        >
          <ZoomIn size={14} />
        </button>
        <div className="dtr-toolbar-sep" />
        <button className="dtr-zoom-btn dtr-fit-btn" onClick={fitWidth} title="Fit to width">
          <Maximize2 size={14} />
          <span>Fit Width</span>
        </button>
      </div>

      {/* ── Scrollable canvas area ────────────────────────────── */}
      <div
        className="dtr-docs-canvas"
        style={{ height: PAGE_H * zoom + 48, minHeight: 200 }}
      >
        {/* Paper — fixed 1056×816, scaled by zoom */}
        <div
          className="dtr-docs-paper"
          style={{ transform: `scale(${zoom})`, transformOrigin: 'top center' }}
        >
          <div className="dtr-strips-row">
            <DTRStrip empData={empData} batch={batch} editable={editable} onChange={onChange} settings={settings} />
            <DTRStrip empData={empData} batch={batch} editable={editable} onChange={onChange} settings={settings} />
            <DTRStrip empData={empData} batch={batch} editable={editable} onChange={onChange} settings={settings} />
          </div>
        </div>
      </div>
    </div>
  );
}
