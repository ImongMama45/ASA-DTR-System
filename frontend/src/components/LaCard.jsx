import { ChevronDown } from 'lucide-react';

/**
 * Collapsible card used by every section of the Live Attendance page,
 * so all sections share one header layout: icon · title · subtitle · actions · chevron.
 * Styles live in pages/LiveAttendance.css (la-card*).
 */
export default function LaCard({ id, icon: Icon, title, sub, open, onToggle, actions, children, cardRef, style }) {
  const bodyId = `${id}-body`;
  return (
    <section className={`la-card${open ? ' is-open' : ''}`} ref={cardRef} style={style} aria-labelledby={`${id}-title`}>
      <div className="la-card-head">
        <button type="button" className="la-card-toggle" onClick={onToggle} aria-expanded={open} aria-controls={bodyId}>
          {Icon && <Icon size={18} className="la-card-icon" aria-hidden="true" />}
          <span id={`${id}-title`} className="la-card-title">{title}</span>
          {sub && <span className="la-card-sub">{sub}</span>}
        </button>
        <div className="la-card-actions">
          {actions}
          <button type="button" className="la-icon-btn" onClick={onToggle} aria-label={open ? `Collapse ${title}` : `Expand ${title}`} aria-expanded={open}>
            <ChevronDown size={18} className="la-chev" aria-hidden="true" />
          </button>
        </div>
      </div>
      {open && <div id={bodyId}>{children}</div>}
    </section>
  );
}
