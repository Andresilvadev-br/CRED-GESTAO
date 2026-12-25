import { ReactNode, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { fmtBRL, Period, PeriodKind, inPeriod } from '@cred/core';
import { Empty, fail, I, Modal, MoneyInput, norm, PeriodPicker, toast, useApp, useMobile, usePeriod, uid } from './kit';
import { cell, ColType, isNum, Report } from '../export/report';
import { ExportButton } from './report';

export interface Col<T> { key: string; label: string; type?: ColType; get: (r: T) => any; render?: (r: T) => ReactNode; total?: boolean; filter?: boolean; hidden?: boolean; m?: 'title' | 'sub' | 'value' | 'badge' }
interface F { facets: Record<string, string[]>; min: number | null; max: number | null; q: string }
const NONE: F = { facets: {}, min: null, max: null, q: '' };
const ROW = 46, ROW_M = 66;

/** Lista padrão do sistema: busca, período, filtros combináveis e favoritos, ordenação, totais, virtualização e saída. */
export function DataTable<T extends { id: string }>({ id, title, rows, cols, dateOf, onRow, actions, empty, period: kind = 'ciclo', ctl, chart, above, sort: s0 }: {
  id: string; title: string; rows: T[]; cols: Col<T>[]; dateOf?: (r: T) => string | undefined; onRow?: (r: T) => void; actions?: ReactNode; empty?: ReactNode; period?: PeriodKind; ctl?: [Period, (p: Period) => void]; chart?: (rows: T[], p: Period) => Report['chart']; above?: (rows: T[], p: Period) => ReactNode; sort?: [string, 1 | -1];
}) {
  const { store, db, user } = useApp(), mobile = useMobile(), own = usePeriod(kind), [period, setPeriod] = ctl ?? own;
  const [f, setF] = useState<F>(NONE), [sort, setSort] = useState<[string, 1 | -1] | null>(s0 ?? null), [open, setOpen] = useState(false), q = useDeferredValue(f.q);
  const money = cols.find((c) => c.type === 'money'), facetCols = cols.filter((c) => c.filter), txt = (c: Col<T>, r: T) => cell(c.get(r), c.type) || 'Sem informação';
  const inTime = useMemo(() => (dateOf && period.kind !== 'tudo' ? rows.filter((r) => inPeriod(dateOf(r), period)) : rows), [rows, period, !!dateOf]);
  const list = useMemo(() => {
    const n = norm(q.trim()), act = Object.entries(f.facets).filter(([, v]) => v.length).map(([k, v]) => [cols.find((c) => c.key === k), v] as const).filter(([c]) => c);
    let out = inTime.filter((r) => act.every(([c, v]) => v.includes(txt(c!, r))) && (f.min == null || Math.abs(money?.get(r) ?? 0) >= f.min) && (f.max == null || Math.abs(money?.get(r) ?? 0) <= f.max) && (!n || cols.some((c) => norm(cell(c.get(r), c.type)).includes(n))));
    const c = sort && cols.find((x) => x.key === sort[0]);
    if (c) out = [...out].sort((a, b) => { const x = c.get(a), y = c.get(b); return (x == null ? (y == null ? 0 : 1) : y == null ? -1 : typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'pt-BR', { numeric: true })) * sort![1]; });
    return out;
  }, [inTime, q, f.facets, f.min, f.max, sort, store.version]);
  const active = Object.values(f.facets).reduce((n, v) => n + v.length, 0) + (f.min != null ? 1 : 0) + (f.max != null ? 1 : 0);
  const favId = `pref:${user.id}:filtros:${id}`, favs: { id: string; name: string; f: F; kind: PeriodKind }[] = db.get('prefs', favId)?.value ?? [];
  const saveFavs = (v: unknown[]) => store.mutate([{ table: 'prefs', id: favId, patch: { userId: user.id, key: `filtros:${id}`, value: v } }]).catch(fail);
  const shown = cols.filter((c) => !c.hidden), hasTotal = shown.some((c) => c.total);
  const out = cols.filter((c) => !(c.hidden && c.m));
  const report = (): Report => ({ title, period: dateOf ? (period.kind === 'tudo' ? 'todo o histórico' : cell(period.start, 'date') + ' a ' + cell(period.end, 'date')) : undefined, info: active || f.q ? [['Filtros', [...Object.values(f.facets).flat(), f.min != null ? `a partir de ${fmtBRL(f.min)}` : '', f.max != null ? `até ${fmtBRL(f.max)}` : '', f.q ? `busca: ${f.q}` : ''].filter(Boolean).join(', ')]] : undefined, tables: [{ cols: out.map((c) => ({ label: c.label, type: c.type, total: c.total, off: c.hidden })), rows: list.map((r) => out.map((c) => c.get(r))) }], chart: chart?.(list, period) });

  // Virtualização: só as linhas visíveis existem na página.
  const box = useRef<HTMLDivElement>(null), h = mobile ? ROW_M : ROW, [win, setWin] = useState([0, 40]);
  useEffect(() => {
    const el = mobile ? window : box.current; if (!el) return;
    const calc = () => { const top = mobile ? Math.max(0, -(box.current?.getBoundingClientRect().top ?? 0)) : box.current!.scrollTop, a = Math.max(0, Math.floor(top / h) - 8), b = a + Math.ceil(innerHeight / h) + 20; setWin((w) => (w[0] === a && w[1] === b ? w : [a, b])); };
    calc(); el.addEventListener('scroll', calc, { passive: true }); return () => el.removeEventListener('scroll', calc);
  }, [mobile, h, list.length === 0]);
  const a = Math.min(win[0], Math.max(0, list.length - 1)), b = Math.min(list.length, win[1]), slice = list.slice(a, b);
  const by = (m: Col<T>['m']) => cols.find((c) => c.m === m), show = (c: Col<T> | undefined, r: T) => (c ? (c.render?.(r) ?? cell(c.get(r), c.type)) : null);

  return <div className="stack">
    <div className="row wrap between"><div className="row wrap" style={{ gap: 8 }}>
      {dateOf && <PeriodPicker value={period} onChange={setPeriod} />}
      <label className="search" style={{ minWidth: 0, width: 190, display: 'flex' }}><I.Search size={16} /><input aria-label={`Buscar em ${title}`} placeholder="Buscar" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} style={{ border: 0, background: 'none', outline: 'none', width: '100%', fontSize: 15 }} /></label>
      {(facetCols.length > 0 || money) && <button className="btn" onClick={() => setOpen(true)}><I.ListFilter size={17} />Filtros{active ? ` (${active})` : ''}</button>}
      {!!(active || f.q) && <button className="btn ghost" onClick={() => setF(NONE)}>Limpar</button>}
    </div><div className="row" style={{ gap: 8 }}><ExportButton make={report} />{actions}</div></div>
    {favs.length > 0 && <div className="row wrap" style={{ gap: 6 }}>{favs.map((v) => <button key={v.id} className="chip" aria-pressed={JSON.stringify(v.f) === JSON.stringify(f)} onClick={() => setF(v.f)}><I.Star size={14} />{v.name}</button>)}</div>}
    {above?.(list, period)}
    <div className="card" style={{ overflow: 'hidden' }}>
      {!list.length ? (rows.length ? <Empty icon={<I.SearchX size={30} />} title="Nenhum registro com estes filtros" text="Mude o período ou limpe os filtros para ver mais.">{!!(active || f.q) && <button className="btn" onClick={() => setF(NONE)}>Limpar filtros</button>}</Empty> : (empty ?? <Empty title="Nada registrado ainda" />))
        : mobile ? <div ref={box} className="list" style={{ paddingTop: a * h, paddingBottom: (list.length - b) * h }}>{slice.map((r) => <button key={r.id} className="item" style={{ height: h }} onClick={() => onRow?.(r)}><span className="grow"><b className="cut" style={{ display: 'block' }}>{show(by('title') ?? cols[0], r)}</b><span className="small mute cut" style={{ display: 'block' }}>{show(by('sub'), r)}</span></span><span className="right"><b style={{ display: 'block' }}>{show(by('value'), r)}</b>{show(by('badge'), r)}</span></button>)}</div>
        : <div className="tbl-wrap" ref={box}><table className="tbl"><thead><tr>{shown.map((c) => <th key={c.key} className={isNum(c.type) ? 'num' : ''} aria-sort={sort?.[0] === c.key ? (sort[1] > 0 ? 'ascending' : 'descending') : undefined}><button onClick={() => setSort(sort?.[0] === c.key ? (sort[1] > 0 ? [c.key, -1] : null) : [c.key, 1])}>{c.label}{sort?.[0] === c.key && (sort[1] > 0 ? <I.ArrowUp size={13} /> : <I.ArrowDown size={13} />)}</button></th>)}</tr></thead>
          <tbody>{a > 0 && <tr style={{ height: a * h }}><td colSpan={shown.length} style={{ height: a * h, border: 0 }} /></tr>}{slice.map((r) => <tr key={r.id} data-click={onRow ? '' : undefined} tabIndex={onRow ? 0 : undefined} onClick={() => onRow?.(r)} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onRow?.(r); }}>{shown.map((c) => <td key={c.key} className={isNum(c.type) ? 'num' : ''}>{show(c, r)}</td>)}</tr>)}{b < list.length && <tr><td colSpan={shown.length} style={{ height: (list.length - b) * h, border: 0 }} /></tr>}</tbody>
          {hasTotal && <tfoot><tr>{shown.map((c, i) => <td key={c.key} className={isNum(c.type) ? 'num' : ''}>{c.total ? cell(list.reduce((n, r) => n + (Number(c.get(r)) || 0), 0), c.type) : i === 0 ? `${list.length.toLocaleString('pt-BR')} ${list.length === 1 ? 'registro' : 'registros'}` : ''}</td>)}</tr></tfoot>}</table></div>}
    </div>
    {mobile && hasTotal && list.length > 0 && <div className="row between small"><span className="mute">{list.length} registros</span><b>{shown.filter((c) => c.total).slice(0, 1).map((c) => `${c.label}: ${cell(list.reduce((n, r) => n + (Number(c.get(r)) || 0), 0), c.type)}`)}</b></div>}
    {open && <Filters f={f} setF={setF} cols={facetCols} rows={inTime} money={money} txt={txt} onClose={() => setOpen(false)} favs={favs} save={(name) => { void saveFavs([...favs, { id: uid(), name, f, kind: period.kind }]); toast('Filtro salvo'); }} drop={(x) => void saveFavs(favs.filter((v) => v.id !== x))} />}
  </div>;
}
function Filters<T>({ f, setF, cols, rows, money, txt, onClose, favs, save, drop }: { f: F; setF: (f: F) => void; cols: Col<T>[]; rows: T[]; money?: Col<T>; txt: (c: Col<T>, r: T) => string; onClose: () => void; favs: { id: string; name: string }[]; save: (n: string) => void; drop: (id: string) => void }) {
  const [name, setName] = useState('');
  return <Modal title="Filtros" onClose={onClose} width={520} footer={<><button className="btn" onClick={() => setF({ ...NONE, q: f.q })}>Limpar</button><button className="btn main-b" onClick={onClose}>Ver resultados</button></>}>
    {cols.map((c) => { const m = new Map<string, number>(); for (const r of rows) { const k = txt(c, r); m.set(k, (m.get(k) ?? 0) + 1); } const on = f.facets[c.key] ?? [], vals = [...m].sort((x, y) => y[1] - x[1]).slice(0, 40); if (vals.length < 2 && !on.length) return null; return <div className="f" key={c.key}><span className="lb">{c.label}</span><div className="row wrap" style={{ gap: 6 }}>{vals.map(([k, n]) => <button key={k} className="chip" aria-pressed={on.includes(k)} onClick={() => setF({ ...f, facets: { ...f.facets, [c.key]: on.includes(k) ? on.filter((x) => x !== k) : [...on, k] } })}>{k}<span className="mute">{n}</span></button>)}</div></div>; })}
    {money && <div className="form"><div className="f"><label>{money.label} a partir de</label><MoneyInput value={f.min} onChange={(v) => setF({ ...f, min: v })} /></div><div className="f"><label>Até</label><MoneyInput value={f.max} onChange={(v) => setF({ ...f, max: v })} /></div></div>}
    <div className="f"><label htmlFor="fav">Salvar como favorito</label><div className="row"><input id="fav" className="in-t" placeholder="Ex.: atrasados do Centro" value={name} onChange={(e) => setName(e.target.value)} /><button className="btn" disabled={!name.trim()} onClick={() => { save(name.trim()); setName(''); }}>Salvar</button></div>{favs.map((v) => <div key={v.id} className="row between small"><span>{v.name}</span><button className="btn ghost sm" onClick={() => drop(v.id)}>Remover</button></div>)}</div>
  </Modal>;
}
