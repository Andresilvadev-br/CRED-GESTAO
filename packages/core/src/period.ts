import { addDays, addMonths, daysInMonth, diffDays, fmtDate, fmtShort, iso, ISODate, MONTHS, weekday } from './dates';

export type PeriodKind = 'dia' | 'semana' | 'semanaCal' | 'ciclo' | 'mes' | 'ano' | 'custom' | 'tudo';
export interface Period { kind: PeriodKind; start: ISODate; end: ISODate; label: string }

export const PERIOD_LABEL: Record<PeriodKind, string> = {
  dia: 'Dia', semana: 'Semana do ciclo', semanaCal: 'Semana (seg. a dom.)', ciclo: 'Ciclo', mes: 'Mês', ano: 'Ano', custom: 'Personalizado', tudo: 'Todo o histórico',
};
export const range = (a: ISODate, b: ISODate) => (a === b ? fmtDate(a) : `${fmtDate(a)} a ${fmtDate(b)}`);

/** O dia inicial vai de 1 a 28 para existir em todos os meses. */
export const clampStartDay = (n: number) => Math.min(28, Math.max(1, Math.round(n) || 5));

export function cycleOf(date: ISODate, startDay = 5): Period {
  const s0 = clampStartDay(startDay);
  const first = iso(+date.slice(0, 4), +date.slice(5, 7), s0);
  const start = +date.slice(8, 10) >= s0 ? first : addMonths(first, -1);
  const end = addDays(addMonths(start, 1), -1);
  return { kind: 'ciclo', start, end, label: `Ciclo de ${range(start, end)}` };
}

/** Quatro semanas: três de 7 dias e a quarta até o fim do ciclo, com 28 a 31 dias no total. */
export function cycleWeeks(date: ISODate, startDay = 5): Period[] {
  const c = cycleOf(date, startDay);
  return [0, 1, 2, 3].map((i) => {
    const start = addDays(c.start, i * 7);
    const end = i === 3 ? c.end : addDays(start, 6);
    return { kind: 'semana', start, end, label: `Semana ${i + 1}: ${fmtShort(start)} a ${fmtShort(end)}` };
  });
}

export function periodOf(kind: PeriodKind, date: ISODate, startDay = 5): Period {
  const y = +date.slice(0, 4), m = +date.slice(5, 7);
  switch (kind) {
    case 'semana': return cycleWeeks(date, startDay).find((w) => date >= w.start && date <= w.end)!;
    case 'semanaCal': {
      const start = addDays(date, -((weekday(date) + 6) % 7)), end = addDays(start, 6);
      return { kind, start, end, label: `${fmtShort(start)} a ${fmtDate(end)}` };
    }
    case 'ciclo': return cycleOf(date, startDay);
    case 'mes': return { kind, start: iso(y, m, 1), end: iso(y, m, daysInMonth(y, m)), label: `${MONTHS[m - 1]} de ${y}` };
    case 'ano': return { kind, start: iso(y, 1, 1), end: iso(y, 12, 31), label: String(y) };
    case 'tudo': return { kind, start: '1900-01-01', end: '2999-12-31', label: 'Todo o histórico' };
    default: return { kind, start: date, end: date, label: fmtDate(date) };
  }
}
export const customPeriod = (start: ISODate, end: ISODate): Period =>
  start <= end ? { kind: 'custom', start, end, label: range(start, end) } : customPeriod(end, start);

export function shiftPeriod(p: Period, dir: 1 | -1, startDay = 5): Period {
  if (p.kind === 'tudo') return p;
  if (p.kind === 'custom') {
    const n = (diffDays(p.start, p.end) + 1) * dir;
    return customPeriod(addDays(p.start, n), addDays(p.end, n));
  }
  return periodOf(p.kind, dir > 0 ? addDays(p.end, 1) : addDays(p.start, -1), startDay);
}
export const inPeriod = (d: ISODate | undefined | null, p: { start: ISODate; end: ISODate }) => !!d && d >= p.start && d <= p.end;

/** Fatias para gráficos: dias em períodos curtos, semanas do ciclo, ciclos ou meses nos longos. */
export function buckets(p: Period, by: 'dia' | 'semana' | 'ciclo' | 'mes' | 'ano', startDay = 5): Period[] {
  const out: Period[] = [];
  let cur = periodOf(by, p.start, startDay);
  while (cur.start <= p.end && out.length < 800) {
    out.push(cur);
    cur = shiftPeriod(cur, 1, startDay);
  }
  return out;
}
