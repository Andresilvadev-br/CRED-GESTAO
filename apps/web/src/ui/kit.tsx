import { createContext, ReactNode, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { cycleWeeks, customPeriod, fmtBRL, fmtDate, fmtNum, fmtShort, parseBRL, Period, PERIOD_LABEL, PeriodKind, periodOf, range, Rec, shiftPeriod, isDate } from '@cred/core';
import * as I from './icons';
import { count, page, popIn, popOut, progress, shake, success } from '../motion';
import type { CompanyStore } from '../lib/store';
import { uid } from '../lib/store';

// ── Rotas e contexto ──
export interface Route { path: string[]; q: URLSearchParams }
const parse = (): Route => { const [p, q] = location.hash.replace(/^#\/?/, '').split('?'); return { path: p.split('/').filter(Boolean).map(decodeURIComponent), q: new URLSearchParams(q) }; };
let route = parse(); const rs = new Set<() => void>();
addEventListener('hashchange', () => { route = parse(); rs.forEach((f) => f()); });
export const useRoute = () => useSyncExternalStore((f) => { rs.add(f); return () => rs.delete(f); }, () => route);
export const go = (p: string) => { location.hash = '#/' + p.replace(/^\/+/, ''); };

export interface AppCtx { store: CompanyStore; user: { id: string; name: string; email: string; hasPassword: boolean; google: boolean }; open: (form: string, props?: any) => void }
export const Ctx = createContext<AppCtx>(null!);
/** Loja da empresa ativa; a tela redesenha quando qualquer dado muda, daqui ou de outro aparelho. */
export function useApp() { const c = useContext(Ctx); useSyncExternalStore(c.store.subscribe, () => c.store.version); return { ...c, db: c.store.db, me: c.store.member }; }
export const nameOf = (r?: Rec | null, alt = '') => r?.name ?? alt;
export { uid };

// ── Avisos ──
interface T { id: string; text: string; err?: boolean; action?: { label: string; run: () => void } }
let toasts: T[] = []; const ts = new Set<() => void>(); const tick = () => { toasts = [...toasts]; ts.forEach((f) => f()); };
export function toast(text: string, o: Partial<T> = {}) { const t = { id: uid(), text, ...o }; toasts.push(t); if (toasts.length > 3) toasts.shift(); tick(); setTimeout(() => { toasts = toasts.filter((x) => x.id !== t.id); tick(); }, o.action || o.err ? 7000 : 2800); }
export const fail = (e: unknown) => toast(e instanceof Error ? e.message : 'Algo não funcionou. Tente de novo', { err: true });
export function Toasts() {
  const list = useSyncExternalStore((f) => { ts.add(f); return () => ts.delete(f); }, () => toasts), ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const el = ref.current as any; if (!el?.showPopover) return; try { el.hidePopover(); } catch { /* fechado */ } if (list.length) el.showPopover(); }, [list]);
  return <div id="toasts" ref={ref} popover="manual" role="status" aria-live="polite">{list.map((t) => <Toast key={t.id} t={t} />)}</div>;
}
function Toast({ t }: { t: T }) {
  const ref = useRef<HTMLDivElement>(null), ic = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => { popIn(ref.current, 'bottom'); success(ic.current); }, []);
  return <div className={'toast' + (t.err ? ' err' : '')} ref={ref}>{t.err ? <I.CircleAlert size={19} /> : <svg ref={ic} width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="#E3C27A" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 12.5l5.2 5.2L20 7" /></svg>}<span>{t.text}</span>{t.action && <button onClick={t.action.run}>{t.action.label}</button>}</div>;
}

// ── Janelas ──
export function Modal({ title, children, footer, onClose, width = 600 }: { title: ReactNode; children: ReactNode; footer?: ReactNode; onClose: () => void; width?: number }) {
  const ref = useRef<HTMLDialogElement>(null), box = useRef<HTMLDivElement>(null), id = useId();
  useLayoutEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); popIn(box.current, innerWidth <= 860 ? 'bottom' : 'center'); const f = box.current!.querySelector<HTMLElement>('[data-first] input,[data-first] select,.b input:not([type=file]),.b select,.b textarea'); if (innerWidth > 860) f?.focus(); return () => d.close(); }, []);
  const close = async () => { await popOut(box.current); onClose(); };
  return createPortal(<dialog className="modal" ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); void close(); }} onMouseDown={(e) => { if (e.target === ref.current) (e.currentTarget as any)._d = true; }} onMouseUp={(e) => { if (e.target === ref.current && (e.currentTarget as any)._d) void close(); (e.currentTarget as any)._d = false; }}>
    <div className="sheet-m" ref={box} style={{ ['--w' as any]: `${width}px` }}><header><h2 id={id}>{title}</h2><button className="btn ghost icon sm" onClick={close} aria-label="Fechar"><I.X size={19} /></button></header><div className="b">{children}</div>{footer && <footer>{footer}</footer>}</div>
  </dialog>, document.body);
}
let ask: ((o: AskOpts | null) => void) | null = null;
interface AskOpts { title: string; text: string; ok: string; danger?: boolean; input?: { label: string; required?: boolean; type?: string }; done: (v: string | null) => void }
export const confirm = (o: Omit<AskOpts, 'done'>) => new Promise<string | null>((r) => ask?.({ ...o, done: r }));
export function AskHost() {
  const [o, set] = useState<AskOpts | null>(null), [v, setV] = useState(''); useEffect(() => { ask = (x) => { setV(''); set(x); }; }, []);
  if (!o) return null; const end = (r: string | null) => { set(null); o.done(r); };
  return <Modal title={o.title} width={440} onClose={() => end(null)} footer={<><button className="btn" onClick={() => end(null)}>Voltar</button><button className={'btn main-b'} style={o.danger ? { background: 'var(--bad)', borderColor: 'var(--bad)', color: 'var(--card)' } : undefined} disabled={o.input?.required && !v.trim()} onClick={() => end(v || 'sim')}>{o.ok}</button></>}>
    <p>{o.text}</p>{o.input && <div className="f"><label htmlFor="ask-in">{o.input.label}</label><input id="ask-in" className="in-t" type={o.input.type ?? 'text'} value={v} onChange={(e) => setV(e.target.value)} /></div>}</Modal>;
}
export function Menu({ button, children, className = 'btn', label, place = '' }: { button: ReactNode; children: ReactNode; className?: string; label?: string; place?: string }) {
  const [on, set] = useState(false), ref = useRef<HTMLDivElement>(null), pop = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!on) return; const f = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) set(false); }; document.addEventListener('pointerdown', f); document.addEventListener('keydown', f); return () => { document.removeEventListener('pointerdown', f); document.removeEventListener('keydown', f); }; }, [on]);
  useLayoutEffect(() => { if (on) popIn(pop.current, 'top'); }, [on]);
  return <div className="menu" ref={ref}><button type="button" className={className} aria-haspopup="menu" aria-expanded={on} aria-label={label} onClick={() => set(!on)}>{button}</button>{on && <div className={'pop ' + place} ref={pop} role="menu" onClick={() => set(false)}>{children}</div>}</div>;
}

// ── Peças pequenas ──
export function Page({ children }: { children: ReactNode }) { const ref = useRef<HTMLDivElement>(null); useLayoutEffect(() => page(ref.current), []); return <div className="stack" ref={ref}>{children}</div>; }
export const Badge = ({ tone = '', children }: { tone?: '' | 'ok' | 'bad' | 'warn' | 'info'; children: ReactNode }) => <span className={'badge ' + tone}>{children}</span>;
export const Empty = ({ icon, title, text, children }: { icon?: ReactNode; title: string; text?: string; children?: ReactNode }) => <div className="empty">{icon}<h3>{title}</h3>{text && <p>{text}</p>}{children}</div>;
export const Note = ({ tone = '', children }: { tone?: '' | 'warn' | 'bad'; children: ReactNode }) => <div className={'note ' + tone}>{tone ? <I.TriangleAlert size={18} /> : <I.Info size={18} />}<div className="grow">{children}</div></div>;
export function Money({ v }: { v: number }) { const ref = useRef<HTMLSpanElement>(null), prev = useRef(v); useLayoutEffect(() => { const end = count(ref.current!, prev.current, v, fmtBRL); prev.current = v; return end; }, [v]); return <span ref={ref}>{fmtBRL(v)}</span>; }
export function Bar({ pct, hit }: { pct: number; hit?: boolean }) { const ref = useRef<HTMLElement>(null); useEffect(() => progress(ref.current, pct, !!hit), [pct, hit]); return <div className={'bar' + (hit ? ' hit' : '')} role="progressbar" aria-valuenow={Math.round(pct * 100)} aria-valuemin={0} aria-valuemax={100}><i ref={ref} /></div>; }
export const Tabs = ({ tabs, value, onChange }: { tabs: [string, string][]; value: string; onChange: (v: string) => void }) => <div className="tabs" role="tablist">{tabs.map(([k, l]) => <button key={k} role="tab" className="tab" aria-selected={k === value} onClick={() => onChange(k)}>{l}</button>)}</div>;
export const Seg = <V extends string>({ opts, value, onChange, label }: { opts: [V, string][]; value: V; onChange: (v: V) => void; label: string }) => <div className="seg" role="group" aria-label={label}>{opts.map(([k, l]) => <button key={k} aria-pressed={k === value} onClick={() => onChange(k)}>{l}</button>)}</div>;
export const Skeleton = () => <div className="stack" aria-busy="true" aria-label="Carregando"><div className="skel" style={{ height: 130 }} /><div className="cols">{[0, 1, 2, 3].map((i) => <div key={i} className="skel c3" style={{ height: 84 }} />)}</div><div className="skel" style={{ height: 300 }} /></div>;
export const ICONS: Record<string, I.LucideIcon> = { users: I.Users, user: I.User, fuel: I.Fuel, utensils: I.Utensils, package: I.Package, truck: I.Truck, wrench: I.Wrench, car: I.Car, home: I.House, droplet: I.Droplet, zap: I.Zap, wifi: I.Wifi, percent: I.Percent, ticket: I.Ticket, more: I.Ellipsis, plus: I.Plus, wallet: I.Wallet, alert: I.TriangleAlert, repeat: I.Repeat, target: I.Target, chart: I.ChartColumn, cash: I.Banknote, card: I.CreditCard, file: I.FileText, cart: I.ShoppingCart, tag: I.Tag, gift: I.Gift, phone: I.Phone, heart: I.Heart, star: I.Star };
export function Cat({ id }: { id?: string }) { const { db } = useApp(), c = db.get('categories', id) ?? (id ? db.raw('categories', id) : undefined); if (!c) return <span className="mute">Sem categoria</span>; const X = ICONS[c.icon] ?? I.Tag; return <span className="cat"><X size={15} color={c.color} /><span className="cut">{c.name}</span></span>; }

// ── Campos ──
export function MoneyInput({ value, onChange, id, big, invalid }: { value?: number | null; onChange: (v: number | null) => void; id?: string; big?: boolean; invalid?: boolean }) {
  const [t, set] = useState(value != null ? fmtNum(value) : ''), last = useRef(value);
  useEffect(() => { if (value !== last.current) { last.current = value; set(value != null ? fmtNum(value) : ''); } }, [value]);
  return <input id={id} className={'in-t' + (big ? ' money' : '')} inputMode="decimal" autoComplete="off" placeholder="0,00" aria-invalid={invalid} value={t} onFocus={(e) => e.target.select()} onChange={(e) => { set(e.target.value); const n = parseBRL(e.target.value); last.current = n == null ? null : Math.abs(n); onChange(last.current); }} onBlur={() => { const n = parseBRL(t); set(n == null ? '' : fmtNum(Math.abs(n))); }} />;
}
export interface Opt { value: string; label: string; hint?: string }
export function Picker({ value, onChange, options, placeholder = 'Buscar', onCreate, id, invalid }: { value?: string | null; onChange: (v: string | null) => void; options: Opt[]; placeholder?: string; onCreate?: (text: string) => string | Promise<string>; id?: string; invalid?: boolean }) {
  const [q, setQ] = useState(''), [on, set] = useState(false), [i, setI] = useState(0), sel = options.find((o) => o.value === value), wrap = useRef<HTMLDivElement>(null);
  const n = norm(q), list = on ? options.filter((o) => !n || norm(o.label + ' ' + (o.hint ?? '')).includes(n)).slice(0, 60) : [];
  const pick = (v: string) => { onChange(v); set(false); setQ(''); };
  const create = async () => { try { pick(await onCreate!(q.trim())); } catch (e) { fail(e); } };
  const can = !!onCreate && q.trim().length > 1 && !options.some((o) => norm(o.label) === n);
  return <div ref={wrap} className="stack tight" style={{ gap: 4 }} onBlur={(e) => { if (!wrap.current?.contains(e.relatedTarget as Node)) { set(false); setQ(''); } }}>
    <div className="row" style={{ gap: 6 }}><input id={id} className="in-t" role="combobox" aria-expanded={on} aria-invalid={invalid} autoComplete="off" placeholder={sel ? sel.label : placeholder} value={on ? q : (sel?.label ?? '')} onFocus={() => { set(true); setI(0); }} onChange={(e) => { set(true); setQ(e.target.value); setI(0); }} onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setI(Math.min(i + 1, list.length - 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setI(Math.max(0, i - 1)); } else if (e.key === 'Enter' && on) { e.preventDefault(); if (list[i]) pick(list[i].value); else if (can) void create(); } else if (e.key === 'Escape' && on) { e.preventDefault(); e.stopPropagation(); set(false); } }} />
      {sel && !on && <button type="button" className="btn ghost icon sm" aria-label="Limpar" onClick={() => onChange(null)}><I.X size={16} /></button>}</div>
    {on && <div className="opts" role="listbox">{list.map((o, k) => <button type="button" key={o.value} role="option" aria-selected={k === i} className={k === i ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(o.value)}><span className="cut">{o.label}</span>{o.hint && <span className="mute small cut">{o.hint}</span>}</button>)}
      {can && <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={create}><span className="row"><I.Plus size={16} />Cadastrar “{q.trim()}”</span></button>}{!list.length && !can && <p className="mute small" style={{ padding: 11 }}>{options.length ? 'Nada encontrado' : 'Nada cadastrado ainda'}</p>}</div>}
  </div>;
}
export const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export const Switch = ({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) => <button type="button" className="sw" role="switch" aria-checked={on} onClick={() => onChange(!on)}><i /><span><span className="strong" style={{ display: 'block' }}>{label}</span>{hint && <span className="small mute" style={{ display: 'block' }}>{hint}</span>}</span></button>;
export function Files({ value = [], onChange }: { value?: any[]; onChange: (v: any[]) => void }) {
  const { store } = useApp(), [busy, set] = useState(false);
  return <div className="stack tight">{value.map((f) => <div key={f.id} className="row between"><FileLink f={f} /><button type="button" className="btn ghost sm icon" aria-label={`Remover ${f.name}`} onClick={() => onChange(value.filter((x) => x.id !== f.id))}><I.X size={16} /></button></div>)}
    <label className="btn sm" style={{ justifySelf: 'start' }}><I.Paperclip size={16} />{busy ? 'Anexando…' : 'Anexar foto ou PDF'}<input type="file" className="hide" accept="image/*,application/pdf" multiple disabled={busy} onChange={async (e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; set(true); try { const out = [...value]; for (const f of fs) out.push(await store.addFile(f)); onChange(out); } catch (x) { fail(x); } set(false); }} /></label></div>;
}
export function FileLink({ f }: { f: any }) { const { store } = useApp(); return <button type="button" className="row" style={{ color: 'var(--link)', fontWeight: 600 }} onClick={async () => { const w = window.open('', '_blank'); try { const u = await store.fileUrl(f.id); if (w) w.location.href = u; else location.href = u; } catch (e) { w?.close(); fail(e); } }}><I.FileText size={16} /><span className="cut">{f.name}</span></button>; }

export type FieldType = 'text' | 'money' | 'date' | 'select' | 'pick' | 'area' | 'int' | 'pct' | 'switch' | 'files' | 'tel' | 'note' | 'color' | 'icon';
export interface Field { name: string; label: string; type?: FieldType; options?: Opt[]; required?: boolean; full?: boolean; hint?: string; show?: (v: any) => boolean; create?: (t: string) => string | Promise<string>; placeholder?: string; blank?: string }
export const COLORS = ['#2F62B0', '#C08A1E', '#0F8F80', '#9A4FB0', '#CC5238', '#5A6780', '#17704F', '#B0322F'];
export function FieldView({ f, v, set, error }: { f: Field; v: any; set: (x: any) => void; error?: string }) {
  const id = useId(), t = f.type ?? 'text';
  if (t === 'note') return <div className="full"><Note>{f.label}</Note></div>;
  if (t === 'switch') return <div className="full"><Switch on={!!v} onChange={set} label={f.label} hint={f.hint} /></div>;
  const common = { id, className: 'in-t', 'aria-invalid': !!error, placeholder: f.placeholder };
  return <div className={'f' + (f.full || t === 'area' || t === 'files' ? ' full' : '')}>
    <label htmlFor={id}>{f.label}{!f.required && !['files', 'color', 'icon'].includes(t) && <span className="mute" style={{ fontWeight: 400 }}> (opcional)</span>}</label>
    {t === 'money' ? <MoneyInput id={id} value={v} onChange={set} invalid={!!error} /> : t === 'date' ? <input {...common} type="date" value={v ?? ''} onChange={(e) => set(e.target.value || null)} /> : t === 'area' ? <textarea {...common} value={v ?? ''} onChange={(e) => set(e.target.value)} />
      : t === 'select' ? <select {...common} value={v ?? ''} onChange={(e) => set(e.target.value || null)}>{(!f.required || !v) && <option value="">{f.blank ?? 'Escolha'}</option>}{f.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
      : t === 'pick' ? <Picker id={id} value={v} onChange={set} options={f.options!} onCreate={f.create} invalid={!!error} placeholder={f.placeholder} /> : t === 'files' ? <Files value={v ?? []} onChange={set} />
      : t === 'int' ? <input {...common} inputMode="numeric" value={v ?? ''} onChange={(e) => { const n = parseInt(e.target.value.replace(/\D/g, ''), 10); set(Number.isNaN(n) ? null : n); }} /> : t === 'pct' ? <Pct id={id} value={v} onChange={set} />
      : t === 'color' ? <div className="row wrap">{COLORS.map((c) => <button type="button" key={c} aria-label={`Cor ${c}`} aria-pressed={v === c} onClick={() => set(c)} style={{ width: 32, height: 32, borderRadius: 7, background: c, outline: v === c ? '2px solid var(--ink)' : undefined, outlineOffset: 2 }} />)}</div>
      : t === 'icon' ? <div className="row wrap" style={{ gap: 4 }}>{Object.entries(ICONS).map(([k, X]) => <button type="button" key={k} aria-label={`Ícone ${k}`} aria-pressed={v === k} className="chip" style={{ padding: 7 }} onClick={() => set(k)}><X size={17} /></button>)}</div>
      : <input {...common} type={t} value={v ?? ''} onChange={(e) => set(e.target.value)} />}
    {error ? <span className="err">{error}</span> : f.hint && <span className="hint">{f.hint}</span>}
  </div>;
}
export function Pct({ value, onChange, id }: { value?: number | null; onChange: (v: number | null) => void; id?: string }) { const [t, set] = useState(value != null ? String(value / 100).replace('.', ',') : ''); return <div className="row" style={{ gap: 6 }}><input id={id} className="in-t" inputMode="decimal" placeholder="0" value={t} onChange={(e) => { set(e.target.value); const n = parseBRL(e.target.value.replace('.', ',')); onChange(n == null ? null : Math.min(10000, Math.abs(n))); }} /><span className="mute">%</span></div>; }

/** Formulário em janela: valida, salva e mostra o motivo quando algo impede. */
export function FormModal({ title, fields, initial = {}, onSave, onClose, save = 'Salvar', done, extra, width, footer }: { title: string; fields: Field[] | ((v: any) => Field[]); initial?: any; onSave: (v: any) => void | Promise<void>; onClose: () => void; save?: string; done?: string; extra?: (v: any, set: (p: any) => void) => ReactNode; width?: number; footer?: ReactNode }) {
  const [v, setV] = useState<any>(initial), [errs, setE] = useState<Record<string, string>>({}), [busy, setB] = useState(false), form = useRef<HTMLFormElement>(null), id = useId();
  const list = (typeof fields === 'function' ? fields(v) : fields).filter((f) => !f.show || f.show(v));
  const submit = async () => {
    const e: Record<string, string> = {};
    for (const f of list) { const x = v[f.name]; if (f.required && f.type !== 'switch' && (x == null || x === '' || (Array.isArray(x) && !x.length))) e[f.name] = 'Preencha este campo'; else if (f.type === 'money' && f.required && !(x > 0)) e[f.name] = 'Informe um valor maior que zero'; else if (f.type === 'date' && x && !isDate(x)) e[f.name] = 'Data inválida'; }
    setE(e); if (Object.keys(e).length) { shake(form.current); requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus()); return; }
    setB(true); try { await onSave(v); toast(done ?? 'Salvo'); onClose(); } catch (x) { fail(x); shake(form.current); } setB(false);
  };
  const patch = (p: any) => setV((o: any) => ({ ...o, ...p }));
  return <Modal title={title} onClose={onClose} width={width} footer={<>{footer}<button className="btn" onClick={onClose}>Cancelar</button><button className="btn main-b" type="submit" form={id} disabled={busy}>{busy ? 'Salvando…' : save}</button></>}>
    <form className="form" id={id} ref={form} noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void submit(); }}>{list.map((f) => <FieldView key={f.name} f={f} v={v[f.name]} error={errs[f.name]} set={(x) => patch({ [f.name]: x })} />)}{extra && <div className="full stack">{extra(v, patch)}</div>}</form>
  </Modal>;
}

// ── Período ──
export function PeriodPicker({ value, onChange, kinds = ['dia', 'semana', 'ciclo', 'mes', 'ano', 'custom', 'tudo'] }: { value: Period; onChange: (p: Period) => void; kinds?: PeriodKind[] }) {
  const { db } = useApp(), mobile = useMobile(), d = db.cycleDay, at = value.kind === 'tudo' || (value.start <= db.today && value.end >= db.today) ? db.today : value.start;
  const wk = value.kind === 'semana' ? cycleWeeks(value.start, d).findIndex((w) => w.start === value.start) + 1 : 0;
  return <div className={'row wrap period' + (value.kind === 'custom' ? ' free' : '')} style={{ gap: 8 }}>
    <select className="in-t" style={{ width: 'auto', minHeight: 38 }} aria-label="Tipo de período" value={value.kind} onChange={(e) => { const k = e.target.value as PeriodKind; onChange(k === 'custom' ? customPeriod(value.kind === 'tudo' ? db.today : value.start, value.kind === 'tudo' ? db.today : value.end) : periodOf(k, at, d)); }}>{kinds.map((k) => <option key={k} value={k}>{PERIOD_LABEL[k]}</option>)}</select>
    {value.kind === 'custom' ? <><input type="date" className="in-t" style={{ width: 146 }} aria-label="De" value={value.start} onChange={(e) => e.target.value && onChange({ ...customPeriod(e.target.value, value.end) })} /><input type="date" className="in-t" style={{ width: 146 }} aria-label="Até" value={value.end} onChange={(e) => e.target.value && onChange(customPeriod(value.start, e.target.value))} /></>
      : value.kind !== 'tudo' && <div className="row" style={{ gap: 2 }}><button className="btn ghost icon sm" aria-label="Período anterior" onClick={() => onChange(shiftPeriod(value, -1, d))}><I.ChevronLeft size={18} /></button><span className="strong small" style={{ textAlign: 'center' }}>{mobile ? (value.start === value.end ? fmtDate(value.start) : `${fmtShort(value.start)} a ${fmtShort(value.end)}`) : `${wk ? `Semana ${wk}: ` : ''}${range(value.start, value.end)}`}</span><button className="btn ghost icon sm" aria-label="Próximo período" onClick={() => onChange(shiftPeriod(value, 1, d))}><I.ChevronRight size={18} /></button></div>}
  </div>;
}
/** Período lembrado enquanto o app está aberto, igual entre as telas. */
let shared: Period | null = null;
export function usePeriod(kind: PeriodKind = 'ciclo'): [Period, (p: Period) => void] { const { db } = useApp(), [p, set] = useState<Period>(() => shared ?? periodOf(kind, db.today, db.cycleDay)); return [p, (x) => { shared = x; set(x); }]; }
export const useMobile = () => useSyncExternalStore((f) => { const m = matchMedia('(max-width: 860px)'); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, () => matchMedia('(max-width: 860px)').matches);
export const opts = (rows: Rec[], hint?: (r: Rec) => string | undefined): Opt[] => rows.filter((r) => r.active !== false).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.name).localeCompare(b.name, 'pt-BR')).map((r) => ({ value: r.id, label: r.name, hint: hint?.(r) }));
export { I };
