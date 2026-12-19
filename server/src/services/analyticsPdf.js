// Analytics export as PDF: key figures and the tables behind each chart (actual data only).
import PDFDocument from 'pdfkit';

export async function analyticsPdf({ title, subtitle, figures = [], tables = [] }) {
  const doc = new PDFDocument({ size: 'A4', margin: 44, info: { Title: title, Author: 'ProctorExam' } });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((r) => doc.on('end', r));
  const W = doc.page.width - 88;
  const navy = '#0d1b3e';
  doc.rect(0, 0, doc.page.width, 80).fill(navy);
  doc.fill('#fff').font('Helvetica-Bold').fontSize(18).text(title, 44, 24, { width: W });
  doc.font('Helvetica').fontSize(10).fill('#c9d3ea').text(subtitle || '', 44, 50, { width: W });
  doc.y = 100;
  // Figures: 3 per row
  const colW = W / 3;
  for (let i = 0; i < figures.length; i += 3) {
    const y = doc.y;
    figures.slice(i, i + 3).forEach(([label, value], j) => {
      doc.roundedRect(44 + j * colW + 2, y, colW - 6, 46, 6).lineWidth(0.6).strokeColor('#dfe4ee').stroke();
      doc.font('Helvetica').fontSize(8.5).fill('#5b6880').text(label, 52 + j * colW, y + 8, { width: colW - 20 });
      doc.font('Helvetica-Bold').fontSize(14).fill(navy).text(value === null || value === undefined ? '—' : String(value), 52 + j * colW, y + 22, { width: colW - 20 });
    });
    doc.y = y + 54;
  }
  for (const t of tables) {
    if (!t.rows.length) continue;
    if (doc.y > doc.page.height - 140) doc.addPage();
    doc.moveDown(0.6);
    doc.font('Helvetica-Bold').fontSize(12).fill(navy).text(t.title, 44, doc.y);
    doc.moveDown(0.3);
    const widths = t.widths || t.head.map(() => W / t.head.length);
    const drawRow = (cells, bold) => {
      if (doc.y > doc.page.height - 60) doc.addPage();
      const y = doc.y;
      let x = 44;
      let h = 0;
      cells.forEach((c, i) => {
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).fill(bold ? '#5b6880' : '#17233a');
        const text = c === null || c === undefined ? '—' : String(c);
        h = Math.max(h, doc.heightOfString(text, { width: widths[i] - 6 }));
        doc.text(text, x + 3, y + 3, { width: widths[i] - 6 });
        x += widths[i];
      });
      doc.y = y + h + 6;
      doc.moveTo(44, doc.y).lineTo(44 + W, doc.y).lineWidth(0.4).strokeColor('#e6e9f1').stroke();
    };
    drawRow(t.head, true);
    for (const r of t.rows) drawRow(r, false);
  }
  doc.moveDown(1);
  doc.font('Helvetica').fontSize(8).fill('#7a849c').text(`Generated ${new Date().toISOString().replace('T', ' ').slice(0, 16)} UTC from the ProctorExam database.`, 44, doc.y, { width: W });
  doc.end();
  await done;
  return Buffer.concat(chunks);
}
