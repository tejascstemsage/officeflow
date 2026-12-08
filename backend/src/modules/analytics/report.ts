/** CSV and PDF renderings of the monthly report. */
import PDFDocument from 'pdfkit';
import type { MonthMetrics, PersonMonth } from './monthly.js';
import { MIN_WORKLOAD_FOR_RANKING } from './monthly.js';

const pct = (v: number | null) => (v == null ? '—' : `${v}%`);
const hrs = (h: number | null) => (h == null ? '—' : h < 48 ? `${h} h` : `${Math.round((h / 24) * 10) / 10} d`);
const role = (r: string) => (r === 'EMPLOYEE' ? 'Employee' : 'Team member');

const COLUMNS: [string, (p: PersonMonth) => string | number][] = [
  ['Name', (p) => p.full_name], ['Employee ID', (p) => p.employee_code], ['Role', (p) => role(p.role)], ['Reports to', (p) => p.manager_name ?? 'Admin'],
  ['Workload', (p) => p.workload], ['Assigned in month', (p) => p.assigned], ['Carried forward', (p) => p.carried], ['Completed', (p) => p.completed],
  ['On time', (p) => p.on_time], ['Late', (p) => p.late], ['Pending', (p) => p.pending], ['In progress', (p) => p.in_progress], ['Blocked', (p) => p.blocked],
  ['Overdue', (p) => p.overdue], ['Completion %', (p) => pct(p.completion_rate)], ['On-time %', (p) => pct(p.on_time_rate)], ['Avg completion time', (p) => hrs(p.avg_completion_hours)],
];

/** CSV with a UTF-8 BOM (opens correctly in Excel) and formula-injection protection. */
export function toCsv(people: PersonMonth[], title: string): string {
  const esc = (v: string | number) => {
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // never let a cell be read as a spreadsheet formula
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [esc(title), COLUMNS.map(([h]) => esc(h)).join(','), ...people.map((p) => COLUMNS.map(([, f]) => esc(f(p))).join(','))];
  return '﻿' + lines.join('\r\n') + '\r\n';
}

export function toPdf(o: { org: string; periodLabel: string; current: boolean; totals: MonthMetrics; people: PersonMonth[]; ranking: { rank: number; full_name: string; completion_rate: number | null; on_time_rate: number | null; workload: number }[] }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36, info: { Title: `${o.org} — Performance ${o.periodLabel}`, Producer: 'OfficeFlow' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const W = doc.page.width - 72;
    const ink = '#191919', muted = '#666666', rule = '#e7e7e7', accent = '#4f46e5';

    doc.fillColor(accent).fontSize(9).text('OFFICEFLOW · MONTHLY PERFORMANCE REPORT');
    doc.fillColor(ink).fontSize(18).font('Helvetica-Bold').text(`${o.org} — ${o.periodLabel}`).font('Helvetica');
    doc.fillColor(muted).fontSize(9).text(`${o.current ? 'Month in progress — figures are as of ' : 'Generated '}${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })} IST`);
    doc.moveDown(0.8);

    // KPI strip
    const t = o.totals;
    const kpis: [string, string][] = [['Workload', String(t.workload)], ['Assigned', String(t.assigned)], ['Carried forward', String(t.carried)], ['Completed', String(t.completed)],
      ['On time', pct(t.on_time_rate)], ['Overdue at end', String(t.overdue)], ['Blocked at end', String(t.blocked)], ['Completion', pct(t.completion_rate)], ['Avg time', hrs(t.avg_completion_hours)]];
    const kw = W / kpis.length; const ky = doc.y;
    kpis.forEach(([l, v], i) => {
      doc.fillColor(muted).fontSize(8).text(l, 36 + i * kw, ky, { width: kw - 6 });
      doc.fillColor(ink).fontSize(14).font('Helvetica-Bold').text(v, 36 + i * kw, ky + 11, { width: kw - 6 }).font('Helvetica');
    });
    doc.y = ky + 36;

    // People table
    const cols: [string, number, (p: PersonMonth) => string][] = [
      ['Name', 150, (p) => p.full_name + (p.status === 'DEACTIVATED' || p.deleted ? ' (inactive)' : '')], ['Role', 70, (p) => role(p.role)],
      ['Workload', 52, (p) => String(p.workload)], ['Assigned', 50, (p) => String(p.assigned)], ['Carried', 46, (p) => String(p.carried)], ['Done', 40, (p) => String(p.completed)],
      ['On time', 46, (p) => String(p.on_time)], ['Late', 34, (p) => String(p.late)], ['Pending', 46, (p) => String(p.pending)], ['In prog.', 46, (p) => String(p.in_progress)],
      ['Blocked', 46, (p) => String(p.blocked)], ['Overdue', 48, (p) => String(p.overdue)], ['Done %', 46, (p) => pct(p.completion_rate)], ['On-time %', 52, (p) => pct(p.on_time_rate)], ['Avg time', 46, (p) => hrs(p.avg_completion_hours)],
    ];
    const scale = W / cols.reduce((a, c) => a + c[1], 0);
    const row = (cells: string[], bold = false) => {
      if (doc.y > doc.page.height - 60) doc.addPage();
      const y = doc.y; let x = 36;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8).fillColor(bold ? muted : ink);
      cells.forEach((c, i) => { const w = cols[i]![1] * scale; doc.text(c, x + 2, y + 4, { width: w - 4, align: i < 2 ? 'left' : 'right', lineBreak: false, ellipsis: true }); x += w; });
      doc.moveTo(36, y + 16).lineTo(36 + W, y + 16).strokeColor(rule).lineWidth(0.5).stroke();
      doc.y = y + 17;
    };
    doc.font('Helvetica-Bold').fontSize(11).fillColor(ink).text('By person', 36, doc.y).moveDown(0.3);
    row(cols.map((c) => c[0]), true);
    o.people.filter((p) => p.workload > 0).forEach((p) => row(cols.map((c) => c[2](p))));
    if (!o.people.some((p) => p.workload > 0)) doc.font('Helvetica').fontSize(9).fillColor(muted).text('No tasks in this month.', 36, doc.y + 4);

    // Ranking
    doc.moveDown(1);
    if (doc.y > doc.page.height - 140) doc.addPage();
    doc.font('Helvetica-Bold').fontSize(11).fillColor(ink).text('Completion ranking', 36, doc.y);
    doc.font('Helvetica').fontSize(8).fillColor(muted).text(`Only people with at least ${MIN_WORKLOAD_FOR_RANKING} tasks that month. Ordered by completion %, then on-time %. Counts tasks, not their size or quality.`);
    doc.moveDown(0.3);
    o.ranking.slice(0, 15).forEach((r) => doc.fontSize(9).fillColor(ink).text(`${r.rank}.  ${r.full_name} — ${pct(r.completion_rate)} complete, ${pct(r.on_time_rate)} on time (${r.workload} tasks)`));
    if (!o.ranking.length) doc.fontSize(9).fillColor(muted).text('Not enough data this month.');

    // Definitions
    doc.moveDown(1);
    doc.fontSize(7.5).fillColor(muted).text(
      'Definitions — Workload: tasks assigned before the month ended and not completed before it began (one per person per task). Carried forward: workload assigned before the month. ' +
      'Completed: finished during the month; on time = by its deadline. Pending / in progress / blocked / overdue: state of unfinished workload at month end (or now, for the current month). ' +
      'Completion % = completed ÷ workload. On-time % = on-time ÷ completed. Avg time = assignment to completion.', { width: W });
    doc.end();
  });
}
