// Shared helpers for the Employees & Accounts pages.
export const DEFAULT_ROLES = ['Member', 'Secretary', 'Treasurer', 'Auditor', 'PIO', 'Vice President', 'President', 'SuperAdmin'];
export const USERNAME_RE = /^[A-Za-z0-9@.+_-]+$/;

export const ROLE_COLORS = {
  SuperAdmin: { background: '#fef3c7', color: '#92400e' },
  President: { background: '#ede9fe', color: '#5b21b6' },
  'Vice President': { background: '#e0f2fe', color: '#0c4a6e' },
  Secretary: { background: '#dcfce7', color: '#166534' },
  Treasurer: { background: '#fce7f3', color: '#9d174d' },
  Auditor: { background: '#ffedd5', color: '#9a3412' },
  PIO: { background: '#ccfbf1', color: '#115e59' },
  Member: { background: '#eef1f5', color: '#475569' },
};
export const roleStyle = role => ROLE_COLORS[role] || ROLE_COLORS.Member;

// Names are stored as "LASTNAME, FIRSTNAME" (existing records, the DTR sheets
// and the Fund Tracker all expect that).
export function joinName(first, last) {
  const clean = v => (v || '').replace(/,/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
  return `${clean(last)}, ${clean(first)}`;
}
export function splitName(name) {
  const n = (name || '').trim();
  if (n.includes(',')) {
    const [last, ...rest] = n.split(',');
    return { firstName: rest.join(',').trim(), lastName: last.trim() };
  }
  // Older records saved as "FIRST LAST": treat the final word as the last name.
  const parts = n.split(/\s+/);
  const lastName = parts.length > 1 ? parts.pop() : '';
  return { firstName: parts.join(' '), lastName };
}
export function suggestUsername(name) {
  const last = splitName(name).lastName || name || '';
  return `sa_${last.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
}
export function initials(name) {
  const { firstName, lastName } = splitName(name);
  return `${firstName[0] || ''}${lastName[0] || ''}`.toUpperCase() || '?';
}
// Today in the device's own time zone (toISOString() is UTC, which is
// "yesterday" in Manila before 8 AM).
export function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
