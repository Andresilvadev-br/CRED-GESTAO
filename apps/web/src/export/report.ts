import { fmtBRL, fmtDate, fmtPct } from '@cred/core';
export type ColType = 'text' | 'money' | 'date' | 'int' | 'pct';
export interface RCol { label: string; type?: ColType; total?: boolean; off?: boolean }
export interface RTable { title?: string; cols: RCol[]; rows: any[][] }
/** Um relatório é só dado: a mesma estrutura vira impressão, PDF, Excel ou CSV. */
export interface Report { title: string; period?: string; info?: [string, string][]; tables: RTable[]; chart?: { labels: string[]; series: { name: string; values: number[]; color: string }[] }; notes?: string }
export interface Company { name: string; document?: string; phone?: string; address?: string; logo?: string }
export const cell = (v: any, t?: ColType): string => (v == null || v === '' ? '' : t === 'money' ? fmtBRL(v) : t === 'date' ? fmtDate(v) : t === 'pct' ? fmtPct(v) : t === 'int' ? Number(v).toLocaleString('pt-BR') : String(v));
export const isNum = (t?: ColType) => t === 'money' || t === 'int' || t === 'pct';
export const totals = (t: RTable, rows = t.rows) => t.cols.map((c, i) => (c.total ? rows.reduce((n, r) => n + (Number(r[i]) || 0), 0) : null));
/** Linhas com subtotal por grupo e total geral. */
export function layout(t: RTable, group: number | null): { kind: 'row' | 'sub' | 'tot'; r: any[] }[] {
  const has = t.cols.some((c) => c.total), first = t.cols.findIndex((c) => !c.total), lab = (r: any[], s: string) => r.map((x, i) => (i === Math.max(0, first) ? s : x)), out: { kind: 'row' | 'sub' | 'tot'; r: any[] }[] = [];
  if (group != null) {
    const g = new Map<string, any[][]>(); for (const r of t.rows) { const k = cell(r[group], t.cols[group].type) || 'Sem informação'; (g.get(k) ?? g.set(k, []).get(k)!).push(r); }
    for (const [k, rs] of [...g].sort((a, b) => a[0].localeCompare(b[0], 'pt-BR'))) { rs.forEach((r) => out.push({ kind: 'row', r })); out.push({ kind: 'sub', r: lab(totals(t, rs), `Subtotal ${k} (${rs.length})`) }); }
  } else t.rows.forEach((r) => out.push({ kind: 'row', r }));
  if (has && t.rows.length) out.push({ kind: 'tot', r: lab(totals(t), `Total (${t.rows.length})`) });
  return out;
}
const file = (s: string, ext: string) => `${s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w -]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'relatorio'}.${ext}`;
export function download(data: BlobPart, name: string, type: string) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30_000); }

export function toCSV(r: Report, group: number | null) {
  // Aspas simples na frente impedem que um texto vire fórmula ao abrir a planilha.
  const q = (s: string) => { const v = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; return /[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
  const f = (v: any, t?: ColType) => (v == null ? '' : t === 'money' || t === 'pct' ? (v / 100).toFixed(2).replace('.', ',') : t === 'int' ? String(v) : q(cell(v, t)));
  return '\ufeff' + r.tables.map((t, i) => [...(r.tables.length > 1 && t.title ? [q(t.title)] : []), t.cols.map((c) => q(c.label)).join(';'), ...layout(t, i ? null : group).map((l) => l.r.map((v, k) => (l.kind !== 'row' && typeof v === 'string' ? q(v) : f(v, t.cols[k].type))).join(';'))].join('\r\n')).join('\r\n\r\n');
}
export const saveCSV = (r: Report, g: number | null) => download(toCSV(r, g), file(r.title, 'csv'), 'text/csv;charset=utf-8');

export async function sheetData(r: Report, co: Company, group: number | null) {
  const head = { fontWeight: 'bold' as const, backgroundColor: '#12264A', textColor: '#FFFFFF' };
  return r.tables.map((t, i) => {
    const data: any[][] = [[{ value: co.name, fontWeight: 'bold', fontSize: 14 }], [{ value: `${r.title}${t.title ? `: ${t.title}` : ''}`, fontWeight: 'bold' }], [{ value: `${r.period ? `Período: ${r.period}. ` : ''}Emitido em ${new Date().toLocaleString('pt-BR')}` }], ...(i ? [] : (r.info ?? []).map(([a, b]) => [{ value: a }, { value: b }])), []];
    data.push(t.cols.map((c) => ({ value: c.label, ...head, align: isNum(c.type) ? 'right' : 'left' })));
    for (const l of layout(t, i ? null : group)) data.push(l.r.map((v, k) => { const c = t.cols[k], b = l.kind === 'row' ? {} : { fontWeight: 'bold', backgroundColor: '#EEF2F8' }; if (v == null || v === '') return l.kind === 'row' ? null : { value: '', ...b }; if (typeof v === 'string' && c.type !== 'date') return { value: v, ...b }; if (c.type === 'money') return { value: v / 100, format: '"R$" #,##0.00', ...b }; if (c.type === 'pct') return { value: v / 10000, format: '0.00%', ...b }; if (c.type === 'int') return { value: Number(v), format: '#,##0', ...b }; if (c.type === 'date' && /^\d{4}-/.test(v)) return { value: new Date(`${v}T00:00:00Z`), format: 'dd/mm/yyyy', ...b }; return { value: String(v), ...b }; }));
    return { data, sheet: (t.title ?? r.title).replace(/[\\/?*[\]:]/g, ' ').slice(0, 28) + (r.tables.length > 1 ? ` ${i + 1}` : ''), columns: t.cols.map((c, k) => ({ width: Math.min(44, Math.max(c.label.length + 3, c.type === 'money' ? 16 : 12, ...t.rows.slice(0, 200).map((x) => cell(x[k], c.type).length + 2))) })) };
  });
}
export async function saveXLSX(r: Report, co: Company, g: number | null) { const { default: write } = await import('write-excel-file/browser'); const b = await (write as any)(await sheetData(r, co, g)).toBlob(); download(b, file(r.title, 'xlsx'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); }

export async function buildPDF(r: Report, co: Company, o: { landscape: boolean; group: number | null; chart: boolean; logo: boolean }) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const d = new jsPDF({ orientation: o.landscape ? 'landscape' : 'portrait', unit: 'mm', format: 'a4', compress: true }), W = d.internal.pageSize.getWidth(), H = d.internal.pageSize.getHeight(), M = 13;
  let x = M, y = M;
  if (o.logo && co.logo) try { const p = d.getImageProperties(co.logo), h = 13, w = Math.min(36, (p.width / p.height) * h); d.addImage(co.logo, p.fileType, M, y, w, w * (p.height / p.width)); x += w + 5; } catch { /* logotipo em formato não aceito pelo PDF */ }
  d.setTextColor(18, 38, 74).setFont('helvetica', 'bold').setFontSize(13).text(co.name, x, y + 5);
  d.setFont('helvetica', 'normal').setFontSize(8).setTextColor(85, 99, 123).text(d.splitTextToSize([co.document, co.phone, co.address].filter(Boolean).join(', '), W * 0.45), x, y + 9.5);
  d.setFont('helvetica', 'bold').setFontSize(12).setTextColor(14, 27, 51).text(r.title, W - M, y + 5, { align: 'right' });
  d.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(85, 99, 123).text([...(r.period ? [`Período: ${r.period}`] : []), `Emitido em ${new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`], W - M, y + 9.5, { align: 'right' });
  y += 17; d.setDrawColor(185, 138, 46).setLineWidth(0.5).line(M, y, W - M, y); y += 5;
  if (r.info?.length) { autoTable(d, { startY: y, margin: { left: M, right: M }, theme: 'plain', styles: { fontSize: 8.5, cellPadding: 1.1, textColor: [14, 27, 51] }, columnStyles: { 0: { textColor: [85, 99, 123], cellWidth: 38 }, 2: { textColor: [85, 99, 123], cellWidth: 38 } }, body: Array.from({ length: Math.ceil(r.info.length / 2) }, (_, i) => [...r.info![i * 2], ...(r.info![i * 2 + 1] ?? ['', ''])]) }); y = (d as any).lastAutoTable.finalY + 4; }
  if (o.chart && r.chart?.labels.length) {
    const c = r.chart, h = 42, top = Math.max(1, ...c.series.flatMap((s) => s.values.map(Math.abs))), iw = W - 2 * M, st = iw / c.labels.length, bw = Math.min(6, (st * 0.7) / c.series.length), neg = c.series.some((s) => s.values.some((v) => v < 0)), base = y + (neg ? h / 2 : h), k = neg ? h / 2 : h;
    d.setDrawColor(215, 223, 234).setLineWidth(0.2).line(M, base, W - M, base); d.setFontSize(7).setTextColor(85, 99, 123).text(fmtBRL(top), M, y - 0.5);
    c.series.forEach((s, j) => { d.setFillColor(s.color); s.values.forEach((v, i) => { const q = (Math.abs(v) / top) * (k - 3); if (q > 0) d.rect(M + st * (i + 0.5) - (c.series.length * bw) / 2 + j * bw, v > 0 ? base - q : base, bw - 0.4, q, 'F'); }); });
    const sk = Math.ceil(c.labels.length / Math.floor(iw / 15)); c.labels.forEach((l, i) => { if (i % sk === 0) d.text(l, M + st * (i + 0.5), y + h + 3.6, { align: 'center' }); });
    let lx = M; y += h + 8; c.series.forEach((s) => { d.setFillColor(s.color).rect(lx, y - 2.4, 2.6, 2.6, 'F'); d.text(s.name, lx + 3.8, y - 0.2); lx += d.getTextWidth(s.name) + 11; }); y += 4;
  }
  r.tables.forEach((t, i) => {
    if (t.title) { if (y > H - 40) { d.addPage(); y = M + 4; } d.setFont('helvetica', 'bold').setFontSize(10).setTextColor(18, 38, 74).text(t.title, M, y + 3); y += 5.5; }
    const ls = layout(t, i ? null : o.group);
    autoTable(d, { startY: y, margin: { left: M, right: M, bottom: 15, top: M }, head: [t.cols.map((c) => c.label)], body: ls.map((l) => l.r.map((v, k) => (l.kind !== 'row' && typeof v === 'string' ? v : cell(v, t.cols[k].type)))), theme: 'plain', rowPageBreak: 'avoid', styles: { fontSize: t.cols.length > 9 ? 7 : 8.2, cellPadding: { vertical: 1.5, horizontal: 1.6 }, textColor: [14, 27, 51], lineColor: [215, 223, 234], lineWidth: { bottom: 0.1 } as any, overflow: 'linebreak' }, headStyles: { fillColor: [18, 38, 74], textColor: 255, fontStyle: 'bold' }, columnStyles: Object.fromEntries(t.cols.map((c, k) => [k, isNum(c.type) ? { halign: 'right' } : {}])) as any,
      didParseCell: (h) => { if (h.section === 'head' && isNum(t.cols[h.column.index]?.type)) h.cell.styles.halign = 'right'; const l = h.section === 'body' ? ls[h.row.index] : null; if (l && l.kind !== 'row') { h.cell.styles.fontStyle = 'bold'; h.cell.styles.fillColor = l.kind === 'tot' ? [228, 235, 246] : [243, 246, 251]; } } });
    y = (d as any).lastAutoTable.finalY + 7;
  });
  if (r.notes) { if (y > H - 26) { d.addPage(); y = M + 4; } d.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(85, 99, 123).text(d.splitTextToSize(r.notes, W - 2 * M), M, y); }
  const n = d.getNumberOfPages(); for (let i = 1; i <= n; i++) { d.setPage(i); d.setFont('helvetica', 'normal').setFontSize(7.5).setTextColor(85, 99, 123).text(co.name, M, H - 7).text(`Página ${i} de ${n}`, W - M, H - 7, { align: 'right' }); }
  return d;
}
export async function savePDF(r: Report, co: Company, o: Parameters<typeof buildPDF>[2]) { (await buildPDF(r, co, o)).save(file(r.title, 'pdf')); }

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
export function printReport(r: Report, co: Company, o: Parameters<typeof buildPDF>[2]) {
  document.getElementById('print')?.remove(); document.getElementById('print-page')?.remove();
  const el = document.createElement('div'); el.id = 'print';
  const chart = () => { const c = r.chart!; const W = 1000, h = 190, top = Math.max(1, ...c.series.flatMap((s) => s.values.map(Math.abs))), neg = c.series.some((s) => s.values.some((v) => v < 0)), st = W / c.labels.length, bw = Math.min(26, (st * 0.7) / c.series.length), base = neg ? h / 2 : h, k = (neg ? h / 2 : h) - 8, sk = Math.ceil(c.labels.length / 16); return `<figure><svg viewBox="0 0 ${W} ${h + 24}" width="100%"><line x1="0" x2="${W}" y1="${base}" y2="${base}" stroke="#D7DFEA"/>${c.series.map((s, j) => s.values.map((v, i) => { const q = (Math.abs(v) / top) * k; return q ? `<rect x="${st * (i + 0.5) - (c.series.length * bw) / 2 + j * bw}" y="${v > 0 ? base - q : base}" width="${bw - 2}" height="${q}" fill="${s.color}"/>` : ''; }).join('')).join('')}${c.labels.map((l, i) => (i % sk ? '' : `<text x="${st * (i + 0.5)}" y="${h + 18}" font-size="14" text-anchor="middle" fill="#55637B">${esc(l)}</text>`)).join('')}</svg><figcaption>${c.series.map((s) => `<span style="margin-right:14px"><i style="display:inline-block;width:8px;height:8px;background:${s.color};margin-right:4px"></i>${esc(s.name)}</span>`).join('')}</figcaption></figure>`; };
  el.innerHTML = `<header><div style="display:flex;gap:12px;align-items:center">${o.logo && co.logo ? `<img src="${esc(co.logo)}" alt="">` : ''}<div><h1>${esc(co.name)}</h1><div>${esc([co.document, co.phone, co.address].filter(Boolean).join(', '))}</div></div></div><div style="text-align:right"><h1>${esc(r.title)}</h1>${r.period ? `<div>Período: ${esc(r.period)}</div>` : ''}<div>Emitido em ${new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</div></div></header>`
    + (r.info?.length ? `<dl class="dl">${r.info.map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(b)}</dd></div>`).join('')}</dl>` : '') + (o.chart && r.chart?.labels.length ? chart() : '')
    + r.tables.map((t, i) => `${t.title ? `<h2>${esc(t.title)}</h2>` : ''}<table><thead><tr>${t.cols.map((c) => `<th class="${isNum(c.type) ? 'num' : ''}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${layout(t, i ? null : o.group).map((l) => `<tr class="${l.kind === 'row' ? '' : l.kind}">${l.r.map((v, k) => `<td class="${isNum(t.cols[k].type) ? 'num' : ''}">${esc(l.kind !== 'row' && typeof v === 'string' ? v : cell(v, t.cols[k].type))}</td>`).join('')}</tr>`).join('')}</tbody></table>`).join('') + (r.notes ? `<p>${esc(r.notes)}</p>` : '');
  const st = document.createElement('style'); st.id = 'print-page'; st.textContent = `@page{size:A4 ${o.landscape ? 'landscape' : 'portrait'};margin:12mm 12mm 14mm;@bottom-right{content:"Página " counter(page) " de " counter(pages);font:8pt sans-serif;color:#55637B}}`;
  document.head.append(st); document.body.append(el);
  const imgs = [...el.querySelectorAll('img')]; void Promise.all(imgs.map((i) => i.decode().catch(() => {}))).then(() => window.print());
}
