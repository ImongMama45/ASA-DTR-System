import { jsPDF } from 'jspdf';
import { saveAs } from 'file-saver';
import { MONTH_NAMES, daysInMonth } from './dateUtils';
import { drawStrip, STRIPS } from './dtrLayout';

const PT = 0.75; // layout units (1/96 in) to PDF points (1/72 in)

/** Builds the PDF: one letter landscape page per employee, with real text and lines. */
export function buildPdf(batch, settings) {
  const pdf = new jsPDF({ unit: 'pt', format: 'letter', orientation: 'landscape', compress: true });
  batch.employees.forEach((empData, i) => {
    if (i) pdf.addPage('letter', 'landscape');
    pdf.setLineWidth(PT);
    const { texts, lines } = drawStrip(empData, batch, settings);
    STRIPS.forEach(left => {
      lines.forEach(([x1, y1, x2, y2]) => pdf.line((left + x1) * PT, y1 * PT, (left + x2) * PT, y2 * PT));
      texts.forEach(t => {
        pdf.setFont('helvetica', t.bold ? (t.italic ? 'bolditalic' : 'bold') : t.italic ? 'italic' : 'normal');
        pdf.setFontSize(t.size * PT);
        pdf.text(t.text, (left + t.x) * PT, t.y * PT, { align: t.align });
      });
    });
  });
  return pdf;
}

export function exportToPdf(batch, settings) {
  const days = batch.cutoff === 1 ? '1-15' : `16-${daysInMonth(batch.year, batch.month)}`;
  saveAs(buildPdf(batch, settings).output('blob'), `DTR_${MONTH_NAMES[batch.month - 1]}_${days}_${batch.year}.pdf`);
}
