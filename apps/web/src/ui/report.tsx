import { useState } from 'react';
import { canDo } from '@cred/core';
import { fail, I, Modal, Switch, toast, useApp } from './kit';
import type { Report } from '../export/report';

let host: ((r: Report | null) => void) | null = null;
/** Qualquer tela chama isto com seus dados; as opções de saída são sempre as mesmas. */
export const openReport = (r: Report) => host?.(r);
export function ReportHost() { const [r, set] = useState<Report | null>(null); host = set; return r ? <Dialog r={r} onClose={() => set(null)} /> : null; }

function Dialog({ r, onClose }: { r: Report; onClose: () => void }) {
  const { db } = useApp(), s = db.settings(), t0 = r.tables[0];
  const [cols, setCols] = useState<boolean[]>(() => t0?.cols.map((c) => !c.off) ?? []), [land, setLand] = useState((t0?.cols.filter((c) => !c.off).length ?? 0) > 7), [group, setGroup] = useState(''), [chart, setChart] = useState(true), [logo, setLogo] = useState(true), [info, setInfo] = useState(true), [busy, setBusy] = useState('');
  const build = (): [Report, any, number | null] => {
    const keep = t0 ? t0.cols.map((_, i) => i).filter((i) => cols[i]) : [], pick = <T,>(a: T[]) => keep.map((i) => a[i]);
    const rep: Report = { ...r, info: info ? r.info : undefined, tables: t0 ? [{ ...t0, cols: pick(t0.cols), rows: t0.rows.map(pick) }, ...r.tables.slice(1)] : [] };
    const g = group === '' ? null : keep.indexOf(+group);
    return [rep, { name: s.name ?? 'Empresa', document: s.document, phone: s.phone, address: s.address, logo: s.logo }, g != null && g >= 0 ? g : null];
  };
  const run = async (kind: string) => {
    setBusy(kind); try { const m = await import('../export/report'), [rep, co, g] = build(), o = { landscape: land, group: g, chart, logo }; if (kind === 'print') { onClose(); await new Promise((x) => setTimeout(x, 250)); m.printReport(rep, co, o); return; } if (kind === 'pdf') await m.savePDF(rep, co, o); if (kind === 'xlsx') await m.saveXLSX(rep, co, g); if (kind === 'csv') m.saveCSV(rep, g); toast('Arquivo gerado'); onClose(); } catch (e) { fail(e); } setBusy('');
  };
  const n = t0?.rows.length ?? 0;
  return <Modal title={r.title} onClose={onClose} width={560} footer={<><button className="btn" disabled={!!busy} onClick={() => run('csv')}>CSV</button><button className="btn" disabled={!!busy} onClick={() => run('xlsx')}><I.Sheet size={17} />Excel</button><button className="btn" disabled={!!busy} onClick={() => run('pdf')}><I.FileDown size={17} />PDF</button><button className="btn main-b" disabled={!!busy} onClick={() => run('print')}><I.Printer size={17} />Imprimir</button></>}>
    <p className="mute">{r.period ? `${r.period}. ` : ''}{t0 ? `${n.toLocaleString('pt-BR')} ${n === 1 ? 'registro' : 'registros'}, com os filtros da tela.` : ''}</p>
    {t0 && <div className="f"><span className="lb">Colunas</span><div className="row wrap" style={{ gap: 6 }}>{t0.cols.map((c, i) => <button key={i} className="chip" aria-pressed={cols[i]} onClick={() => { const x = cols.map((v, k) => (k === i ? !v : v)); if (x.some(Boolean)) setCols(x); }}>{cols[i] && <I.Check size={14} />}{c.label}</button>)}</div></div>}
    <div className="form"><div className="f"><label htmlFor="r-o">Papel A4</label><select id="r-o" className="in-t" value={land ? 'p' : 'r'} onChange={(e) => setLand(e.target.value === 'p')}><option value="r">Retrato</option><option value="p">Paisagem</option></select></div>
      {t0?.cols.some((c) => c.total) && <div className="f"><label htmlFor="r-g">Subtotais por</label><select id="r-g" className="in-t" value={group} onChange={(e) => setGroup(e.target.value)}><option value="">Sem subtotais</option>{t0.cols.map((c, i) => !c.total && cols[i] && <option key={i} value={i}>{c.label}</option>)}</select></div>}</div>
    <div>{r.chart && <Switch on={chart} onChange={setChart} label="Incluir gráfico" hint="Na impressão e no PDF" />}{!!r.info?.length && <Switch on={info} onChange={setInfo} label="Incluir resumo" />}<Switch on={logo} onChange={setLogo} label="Incluir logotipo" hint={s.logo ? undefined : 'Envie o logotipo em Ajustes, Empresa'} /></div>
  </Modal>;
}
export const ExportButton = ({ make, sm }: { make: () => Report; sm?: boolean }) => { const { me } = useApp(); return canDo(me, 'exportar') ? <button className={'btn' + (sm ? ' sm' : '')} onClick={() => openReport(make())}><I.Printer size={17} /><span className={sm ? '' : 'hide-m'}>Imprimir ou exportar</span></button> : null; };
