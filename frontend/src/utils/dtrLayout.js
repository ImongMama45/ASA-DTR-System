import { MONTH_NAMES, daysInMonth } from './dateUtils';

/**
 * Civil Service Form No. 48, drawn at fixed positions on a letter landscape page
 * (11 x 8.5 in = 1056 x 816 units). The preview, the printout and the PDF all use
 * this one drawing, so a DTR looks the same on every screen and on paper.
 */
export const PAGE = { w: 1056, h: 816 };
export const STRIPS = [24, 376, 728];  // left edge of the three copies
const W = 304;                         // width of one copy
const COLS = [0, 30, 74, 125, 173, 221, 268, W];
const ROW = 14.25;
const TOP = 154;                       // top of the table
const HEAD = [15, 28];
const BODY = TOP + HEAD[0] + HEAD[1];
const FIELDS = ['arrival', 'departure', 'pmArrival', 'pmDeparture'];
export const FONT = 'Arial, Helvetica, "Liberation Sans", sans-serif';

let ruler;
/** Shrinks a text that is too long for its space (long names). */
function fit(text, size, bold, width) {
  ruler ??= document.createElement('canvas').getContext('2d');
  ruler.font = `${bold ? 'bold ' : ''}${size}px ${FONT}`;
  const w = ruler.measureText(text).width;
  return w > width ? size * (width / w) : size;
}

/** One copy: texts, lines ([x1, y1, x2, y2]) and the cells that can be edited. */
export function drawStrip(empData, batch, settings) {
  const { month, year, cutoff } = batch;
  const last = daysInMonth(year, month);
  const from = cutoff === 1 ? 1 : 16;
  const to = cutoff === 1 ? 15 : last;
  const texts = [];
  const lines = [];
  const cells = [];
  const text = (value, x, y, size, o = {}) => value && texts.push({
    text: String(value), x, y, align: o.align || 'center', bold: !!o.bold, italic: !!o.italic,
    size: o.width ? fit(String(value), size, o.bold, o.width) : size,
  });
  const line = (...l) => lines.push(l);
  const mid = i => (COLS[i] + COLS[i + 1]) / 2;
  const C = W / 2;
  const left = { align: 'left' };

  // Heading
  text('Civil Service Form No. 48', 0, 33, 10, left);
  text('DAILY TIME RECORD', C, 50, 16, { bold: true });
  text('-----o0o-----', C, 63, 10.6);
  text(empData.emp.name, C, 82, 12, { bold: true, width: W - 8 });
  line(0, 86, W, 86);
  text('(Name)', C, 96, 9.3);
  text('For the month of', 0, 112, 10.6, left);
  text(`${MONTH_NAMES[month - 1]} ${cutoff === 1 ? '1-15' : `16-${last}`}, ${year}`, 84, 112, 10.6, { ...left, bold: true });
  line(82, 115, W, 115);
  text('Official hours for', 0, 129, 10, { ...left, italic: true });
  text('arrival and departure', 0, 141, 10, { ...left, italic: true });
  text('Regular days', 100, 129, 10.6, left);
  line(166, 131, W, 131);
  text('Saturdays', 100, 144, 10.6, left);
  line(152, 146, W, 146);

  // Table grid
  const end = BODY + 31 * ROW;
  const total = end + ROW;
  line(0, TOP, W, TOP);
  line(COLS[1], TOP + HEAD[0], W, TOP + HEAD[0]);
  for (let r = 0; r <= 31; r++) line(0, BODY + r * ROW, W, BODY + r * ROW);
  COLS.forEach((x, i) => {
    const group = i === 0 || i === 1 || i === 3 || i === 5 || i === 7; // column groups start at the top row
    line(x, group ? TOP : TOP + HEAD[0], x, i >= 5 ? total : end);
  });
  line(COLS[5], total, W, total);

  // Table heading
  const bold = { bold: true };
  text('Day', mid(0), TOP + 25, 10, bold);
  text('A.M.', COLS[2] + 3.5, TOP + 11, 10, bold);
  text('P.M.', COLS[4], TOP + 11, 10, bold);
  text('Undertime', COLS[6] - 5, TOP + 11, 10, bold);
  [1, 3].forEach(i => {
    text('Arrival', mid(i), TOP + 32.5, 10, bold);
    text('Depar-', mid(i + 1), TOP + 26.5, 10, bold);
    text('ture', mid(i + 1), TOP + 38.5, 10, bold);
  });
  text('Hours', mid(5), TOP + 32.5, 10, bold);
  text('Min-', mid(6), TOP + 26.5, 10, bold);
  text('utes', mid(6), TOP + 38.5, 10, bold);

  // Days
  const byDay = new Map(empData.rows.map(r => [r.day, r]));
  for (let day = 1; day <= Math.min(31, last); day++) {
    const y = BODY + (day - 1) * ROW;
    const base = y + 10.7;
    text(day, mid(0), base, 10.6, bold);
    if (day < from || day > to) continue;
    const row = byDay.get(day) || {};
    const dow = new Date(year, month - 1, day).getDay();
    if (row.status === 'weekend') {
      [1, 2].forEach(i => text(dow === 6 ? 'SAT' : 'SUN', mid(i), base, 10, { italic: true }));
      continue;
    }
    FIELDS.forEach((field, i) => {
      const value = row[field] || '';
      text(value, mid(i + 1), base, 10.6, { width: COLS[i + 2] - COLS[i + 1] - 4 });
      cells.push({ day, field, value, x: COLS[i + 1], y, w: COLS[i + 2] - COLS[i + 1], h: ROW });
    });
  }
  text('Total', COLS[5] - 4, end + 10.7, 10.6, { bold: true, align: 'right' });

  // Certification and signatures
  const it = { ...left, italic: true, width: W };
  text('I certify on my honor that the above is a true and correct report', 0, total + 15, 10, it);
  text('of the hours of work performed, record of which was made daily', 0, total + 27, 10, it);
  text('at the time of arrival and departure from office.', 0, total + 39, 10, it);
  line(0, total + 64, W, total + 64);
  text(empData.emp.name, C, total + 76, 12, { bold: true, width: W - 8 });
  text('VERIFIED as to the prescribed office hours:', 0, total + 91, 10, it);
  line(0, total + 114, W, total + 114);
  text(settings?.verifier_name || 'ALYSSA MARIE L. MIJARES', C, total + 126, 12, { bold: true, width: W - 8 });
  text(settings?.verifier_position || 'Acting College Administrator', C, total + 138, 10.6, { width: W - 8 });

  return { texts, lines, cells };
}
