import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { fmtBRL } from '@cred/core';
import { drawLine, growBars } from '../motion';

export interface Series { name: string; values: number[]; color: string }
const compact = (c: number) => { const v = c / 100, a = Math.abs(v); return a >= 1e6 ? `${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi` : a >= 1000 ? `${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : v.toLocaleString('pt-BR', { maximumFractionDigits: 0 }); };
function ticks(lo: number, hi: number) { const span = Math.max(hi - lo, 100), raw = span / 4, m = 10 ** Math.floor(Math.log10(raw)), s = [1, 2, 2.5, 5, 10].map((x) => x * m).find((x) => x >= raw)!; const out: number[] = []; for (let v = Math.floor(lo / s) * s; v <= hi + s * 0.999; v += s) out.push(Math.round(v)); return out; }
function useWidth() { const ref = useRef<HTMLDivElement>(null), [w, set] = useState(600); useLayoutEffect(() => { const o = new ResizeObserver(([e]) => set(e.contentRect.width)); o.observe(ref.current!); return () => o.disconnect(); }, []); return [ref, w] as const; }

/** Barras ou linhas em SVG, com leitura por ponteiro, toque e teclado. */
export function Chart({ labels, series, type = 'bar', height = 230, fmt = fmtBRL, axis = compact, full }: { labels: string[]; series: Series[]; type?: 'bar' | 'line'; height?: number; fmt?: (n: number) => string; axis?: (n: number) => string; full?: string[] }) {
  const [ref, w] = useWidth(), [hot, setHot] = useState<number | null>(null), svg = useRef<SVGSVGElement>(null), n = labels.length;
  const all = series.flatMap((s) => s.values), tk = ticks(Math.min(0, ...all), Math.max(0, ...all)), lo = tk[0], hi = tk[tk.length - 1];
  const L = 54, R = 8, T = 10, B = 26, iw = Math.max(40, w - L - R), ih = height - T - B, y = (v: number) => T + ih - ((v - lo) / (hi - lo || 1)) * ih, step = iw / Math.max(1, n), x = (i: number) => L + step * (i + 0.5);
  const bw = Math.max(1.5, Math.min(22, (step * 0.72 - 2 * (series.length - 1)) / series.length)), skip = Math.ceil(n / Math.max(1, Math.floor(iw / 58)));
  const sig = type + n + series.map((s) => s.name).join();
  useEffect(() => { if (type === 'bar') growBars([...(svg.current?.querySelectorAll('[data-b]') ?? [])], 'y'); else svg.current?.querySelectorAll<SVGPathElement>('[data-l]').forEach(drawLine); }, [sig]);
  const at = (px: number) => { const r = svg.current!.getBoundingClientRect(); setHot(Math.max(0, Math.min(n - 1, Math.floor((px - r.left - L) / step)))); };
  return <div ref={ref} style={{ position: 'relative', minWidth: 0 }}>
    {series.length > 1 && <div className="legend" style={{ marginBottom: 6 }}>{series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}</div>}
    <svg ref={svg} width={w} height={height} role="img" aria-label={`Gráfico de ${series.map((s) => s.name).join(' e ')}`} tabIndex={0} style={{ display: 'block', touchAction: 'pan-y' }} onPointerMove={(e) => at(e.clientX)} onPointerDown={(e) => at(e.clientX)} onPointerLeave={() => setHot(null)} onBlur={() => setHot(null)} onKeyDown={(e) => { if (e.key === 'ArrowRight') setHot(Math.min(n - 1, (hot ?? -1) + 1)); if (e.key === 'ArrowLeft') setHot(Math.max(0, (hot ?? n) - 1)); }}>
      {tk.map((t) => <g key={t}><line x1={L} x2={w - R} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'var(--line)' : 'var(--grid)'} /><text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize="12" fill="var(--mute)">{axis(t)}</text></g>)}
      {hot !== null && <rect x={L + step * hot} y={T} width={step} height={ih} fill="var(--sunk)" opacity=".7" />}
      {type === 'bar' ? series.map((s, k) => s.values.map((v, i) => { const h = Math.abs(y(v) - y(0)); if (!h) return null; const X = x(i) - (series.length * bw + (series.length - 1) * 2) / 2 + k * (bw + 2), r = Math.min(4, bw / 2, h), up = v > 0, Y = up ? y(v) : y(0); return <path data-b key={s.name + i} fill={s.color} style={{ transformBox: 'fill-box', transformOrigin: up ? '50% 100%' : '50% 0' }} d={up ? `M${X},${Y + h}V${Y + r}Q${X},${Y} ${X + r},${Y}H${X + bw - r}Q${X + bw},${Y} ${X + bw},${Y + r}V${Y + h}Z` : `M${X},${Y}V${Y + h - r}Q${X},${Y + h} ${X + r},${Y + h}H${X + bw - r}Q${X + bw},${Y + h} ${X + bw},${Y + h - r}V${Y}Z`} />; }))
        : series.map((s) => <g key={s.name}><path data-l fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" d={s.values.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join('')} />{hot !== null && <circle cx={x(hot)} cy={y(s.values[hot])} r="5" fill={s.color} stroke="var(--card)" strokeWidth="2" />}</g>)}
      {labels.map((l, i) => i % skip === 0 && <text key={i} x={x(i)} y={height - 8} textAnchor="middle" fontSize="12" fill="var(--mute)">{l}</text>)}
    </svg>
    {hot !== null && <div className="tip" style={{ top: 26, ...(x(hot) > w / 2 ? { right: w - x(hot) + 14 } : { left: x(hot) + 14 }) }}><b>{full?.[hot] ?? labels[hot]}</b>{series.map((s) => <div key={s.name}><span>{s.name}</span><b>{fmt(s.values[hot])}</b></div>)}</div>}
  </div>;
}
/** Barras horizontais com valor escrito: comparação direta entre poucas categorias. */
export function Ranks({ rows, fmt = fmtBRL, color = 'var(--s1)', max = 8 }: { rows: { label: string; value: number }[]; fmt?: (n: number) => string; color?: string; max?: number }) {
  const s = [...rows].filter((r) => r.value).sort((a, b) => b.value - a.value), rest = s.slice(max), list = rest.length ? [...s.slice(0, max), { label: `Outros (${rest.length})`, value: rest.reduce((n, r) => n + r.value, 0) }] : s, top = Math.max(1, ...list.map((r) => r.value)), ref = useRef<HTMLDivElement>(null);
  const sig = list.map((r) => r.label).join(); useEffect(() => growBars([...(ref.current?.querySelectorAll('[data-b]') ?? [])], 'x'), [sig]);
  if (!list.length) return <p className="mute small">Sem movimento neste período.</p>;
  return <div ref={ref} className="stack" style={{ gap: 11 }}>{list.map((r) => <div key={r.label}><div className="row between small"><span className="cut">{r.label}</span><b>{fmt(r.value)}</b></div><div data-b style={{ height: 7, marginTop: 4, borderRadius: '0 4px 4px 0', background: color, width: `${Math.max(1, (r.value / top) * 100)}%`, transformOrigin: '0 50%' }} /></div>)}</div>;
}
