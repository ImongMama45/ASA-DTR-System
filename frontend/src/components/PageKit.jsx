import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, MoreHorizontal, X } from 'lucide-react';
import { initials } from '../utils/people';
import { useExitGhost } from '../hooks/useExitGhost';
import CountUp from './CountUp';
import { Skel } from './Skeleton';

/** Navy page header used by the management pages. A stat with a null value shows as loading. */
export function PageHero({ title, sub, stats, children }) {
  return (
    <header className="pg-hero no-print">
      <div className="pg-hero-text">
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {stats?.length > 0 && (
        <dl className="pg-hero-stats">
          {stats.map(s => <div key={s.label}><dd>{s.value == null ? <Skel dark w={36} h={22} style={{ margin: '3px 0' }} /> : typeof s.value === 'number' ? <CountUp value={s.value} /> : s.value}</dd><dt>{s.label}</dt></div>)}
        </dl>
      )}
      {children && <div className="pg-hero-actions">{children}</div>}
    </header>
  );
}

export function Tabs({ tabs, value, onChange, label }) {
  const ref = useRef(null);
  const [ink, setInk] = useState(null); // the line that slides under the open tab

  useLayoutEffect(() => {
    const list = ref.current;
    const measure = () => {
      const tab = list.querySelector('[aria-selected="true"]');
      if (tab) setInk(`translateX(${tab.offsetLeft}px) scaleX(${tab.offsetWidth})`);
    };
    measure();
    const watch = new ResizeObserver(measure); // counts arriving later make tabs wider
    [...list.querySelectorAll('[role=tab]')].forEach(t => watch.observe(t));
    return () => watch.disconnect();
  }, [value, tabs.length]);

  return (
    <div className="pg-tabs no-print" role="tablist" aria-label={label} ref={ref}>
      {tabs.map(t => (
        <button key={t.id} type="button" role="tab" aria-selected={value === t.id} className="pg-tab" onClick={() => onChange(t.id)}>
          {t.icon}{t.label}{t.count != null && <span className="pg-tab-count">{t.count}</span>}
        </button>
      ))}
      {ink && <span className="pg-tab-ink" aria-hidden="true" style={{ transform: ink }} />}
    </div>
  );
}

export function Avatar({ name, src, size }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [src]);
  return (
    <span className="pg-avatar" style={size ? { width: size, height: size } : undefined} aria-hidden="true">
      {src && !broken ? <img src={src} alt="" onError={() => setBroken(true)} /> : initials(name)}
    </span>
  );
}

/** Dialog. `side` turns it into a panel that slides in from the right. */
export function Dialog({ title, icon, onClose, children, footer, width = 440, side = false, busy = false }) {
  const ref = useRef(null);
  const ghostRef = useExitGhost();
  const closeRef = useRef(onClose);
  closeRef.current = busy ? null : onClose;

  useEffect(() => {
    const before = document.activeElement;
    ref.current?.focus();
    const onKey = e => {
      // Only the dialog on top reacts to Escape.
      const open = document.querySelectorAll('[data-pg-dialog]');
      if (e.key === 'Escape' && open[open.length - 1] === ref.current) closeRef.current?.();
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); before?.focus?.(); };
  }, []);

  return (
    <div className={`pg-overlay ${side ? 'pg-overlay-side' : ''}`} ref={ghostRef}>
      <div className={side ? 'pg-panel' : 'pg-dialog'} style={{ maxWidth: width }} ref={ref} tabIndex={-1}
        data-pg-dialog role="dialog" aria-modal="true" aria-label={title}>
        <div className="pg-dialog-head">
          <h2>{icon}{title}</h2>
          <button type="button" className="pg-icon-btn" onClick={onClose} disabled={busy} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="pg-dialog-body">{children}</div>
        {footer && <div className="pg-dialog-foot">{footer}</div>}
      </div>
    </div>
  );
}

/** "More" menu; pass `text` for a labelled button. items: [{ label, icon, onClick, danger }] (falsy entries are skipped). */
export function RowMenu({ items, label, text, icon }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const list = items.filter(Boolean);

  useEffect(() => {
    if (!open) return;
    const away = e => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const esc = e => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);

  if (!list.length) return null;
  return (
    <span className="pg-menu" ref={ref}>
      <button type="button" className={text ? 'btn btn-outline' : 'pg-icon-btn'} aria-haspopup="menu" aria-expanded={open}
        aria-label={text ? undefined : label} onClick={() => setOpen(o => !o)}>
        {text ? <>{icon}{text}<ChevronDown size={15} /></> : <MoreHorizontal size={18} />}
      </button>
      {open && (
        <span className="pg-menu-list" role="menu">
          {list.map(i => (
            <button key={i.label} type="button" role="menuitem" className={i.danger ? 'danger' : ''}
              onClick={() => { setOpen(false); i.onClick(); }}>
              {i.icon}{i.label}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}
