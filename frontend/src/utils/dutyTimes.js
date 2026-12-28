/**
 * The rules for one day of duty. The warnings, Fix and Fix all use these same
 * functions, so a fixed day can never be flagged again.
 * Times are minutes since midnight; rows keep 12-hour text such as "12:04".
 */
const START = { AM: 8 * 60, PM: 13 * 60 };
export const GRACE_MINUTES = 15;      // later than this after the start is late
const SHORT_BY = 2;                   // minutes under the target that are still fine
export const OVERTIME_MINUTES = 30;   // minutes over the target that are still fine
const EXTRA = 5;                      // a fixed day runs 0 to 5 minutes over the target

const randInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1));

function read(text) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(text || '').trim());
  return m ? { h: +m[1], m: +m[2] } : null;
}
// "12:04" is just after noon in every column. An AM duty can end after noon
// (1:10), and a PM duty can start before it (11:50).
const HOUR = {
  arrival: h => h,
  departure: h => (h <= 6 ? h + 12 : h),
  pmArrival: h => (h <= 9 ? h + 12 : h),
  pmDeparture: h => (h < 12 ? h + 12 : h),
};
function minutes(row, field) {
  const t = read(row[field]);
  return t && HOUR[field](t.h) * 60 + t.m;
}
export function clock(total) {
  if (total == null) return '';
  const h = Math.floor(total / 60) % 12 || 12;
  return `${h}:${String(total % 60).padStart(2, '0')}`;
}
export function hoursText(mins) {
  const m = Math.max(0, Math.round(mins));
  return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`;
}

function pairs(row, duty) {
  const am = { in: minutes(row, 'arrival'), out: minutes(row, 'departure') };
  const pm = { in: minutes(row, 'pmArrival'), out: minutes(row, 'pmDeparture') };
  return duty === 'PM' ? { own: pm, other: am } : { own: am, other: pm };
}
const length = p => (p.in != null && p.out != null ? p.out - p.in : null);
const badLength = (len, target) => target > 0 && (len < target - SHORT_BY || len > target + OVERTIME_MINUTES);

/** What is wrong with a day. `target` is the hours per day of that week, in minutes. */
export function checkDay(row, duty, target) {
  const { own, other } = pairs(row, duty);
  const hasLogs = [own.in, own.out, other.in, other.out].some(v => v != null);
  const wrongShift = Boolean(row.dutyMismatch) || other.in != null || other.out != null;
  const late = !wrongShift && own.in != null && own.in > START[duty === 'PM' ? 'PM' : 'AM'] + GRACE_MINUTES;
  const worked = length(own) ?? (wrongShift ? length(other) : null) ?? 0;
  const undertime = hasLogs && target > 0 && worked < target - SHORT_BY;
  const overtime = hasLogs && target > 0 && worked > target + OVERTIME_MINUTES;
  return { wrongShift, late, undertime, overtime, worked, any: wrongShift || late || undertime || overtime };
}

/** The same day, moved to the right shift, on time, and as long as the week's hours per day. */
export function fixDay(row, duty, target) {
  const start = START[duty === 'PM' ? 'PM' : 'AM'];
  const { own, other } = pairs(row, duty);
  let { in: from, out: to } = own;

  if (from == null && to == null) {            // scanned on the other shift only
    from = start;
    to = length(other) != null ? start + length(other) : null;
  } else if (from == null) {                   // no time in: count back from the time out
    from = to - target;
    if (from > start + GRACE_MINUTES || from < start - 60) from = start;
  }
  if (from > start + GRACE_MINUTES) from = start + randInt(0, GRACE_MINUTES);
  if (target > 0 && (to == null || badLength(to - from, target))) to = from + target + randInt(0, EXTRA);

  const mine = { in: clock(from), out: clock(to) };
  return {
    ...row, dutyMismatch: false,
    arrival: duty === 'PM' ? '' : mine.in, departure: duty === 'PM' ? '' : mine.out,
    pmArrival: duty === 'PM' ? mine.in : '', pmDeparture: duty === 'PM' ? mine.out : '',
  };
}

/** Times for a day added by hand. The seed keeps them the same on every render. */
export function addedDay(duty, target, seed) {
  if (!(target > 0)) return { arrival: '', departure: '', pmArrival: '', pmDeparture: '' };
  const from = START[duty === 'PM' ? 'PM' : 'AM'] - (seed * 7) % 16;
  const to = from + target + seed % (EXTRA + 1);
  return duty === 'PM'
    ? { arrival: '', departure: '', pmArrival: clock(from), pmDeparture: clock(to) }
    : { arrival: clock(from), departure: clock(to), pmArrival: '', pmDeparture: '' };
}
