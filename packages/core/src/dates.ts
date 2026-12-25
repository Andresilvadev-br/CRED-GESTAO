/** Datas de negócio são textos "AAAA-MM-DD", sem fuso. O fuso só entra ao descobrir qual é o dia de hoje. */
export type ISODate = string;

const p2 = (n: number) => String(n).padStart(2, '0');
export const iso = (y: number, m: number, d: number): ISODate => `${String(y).padStart(4, '0')}-${p2(m)}-${p2(d)}`;
const utc = (d: ISODate) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const fromUtc = (t: number) => new Date(t).toISOString().slice(0, 10);

export const isDate = (s: unknown): s is ISODate =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(utc(s)) && fromUtc(utc(s)) === s;
export const addDays = (d: ISODate, n: number) => fromUtc(utc(d) + n * 864e5);
export const diffDays = (a: ISODate, b: ISODate) => Math.round((utc(b) - utc(a)) / 864e5);
export const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** Soma meses mantendo o dia; se o mês não tiver esse dia, usa o último. */
export function addMonths(d: ISODate, n: number, day = +d.slice(8, 10)): ISODate {
  const t = +d.slice(0, 4) * 12 + (+d.slice(5, 7) - 1) + n;
  const y = Math.floor(t / 12), m = (t % 12) + 1;
  return iso(y, m, Math.min(day, daysInMonth(y, m)));
}
/** 0 = domingo … 6 = sábado */
export const weekday = (d: ISODate) => new Date(utc(d)).getUTCDay();
export const eachDay = (a: ISODate, b: ISODate) => {
  const out: ISODate[] = [];
  for (let t = utc(a), e = utc(b); t <= e; t += 864e5) out.push(fromUtc(t));
  return out;
};
export const todayIn = (tz = 'America/Recife', now = new Date()): ISODate =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
export const fmtDate = (d?: ISODate | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
export const fmtShort = (d: ISODate) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
export const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

/** Lê "25/12/2026", "25/12/26", "25/12" (ano de referência), ISO ou número de série do Excel. */
export function parseDate(v: unknown, refYear = new Date().getFullYear()): ISODate | null {
  if (v instanceof Date) return Number.isNaN(+v) ? null : v.toISOString().slice(0, 10);
  if (typeof v === 'number' && v > 20000 && v < 80000) return fromUtc(Date.UTC(1899, 11, 30) + Math.floor(v) * 864e5);
  const s = String(v ?? '').trim();
  if (isDate(s.slice(0, 10))) return s.slice(0, 10);
  const m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?$/.exec(s);
  if (!m) return null;
  const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : refYear;
  const d = iso(y, +m[2], +m[1]);
  return isDate(d) ? d : null;
}
