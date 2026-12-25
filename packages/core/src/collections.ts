import type { MemDB } from './db';
import type { Rec } from './schema';
import { eachDay, ISODate } from './dates';
import { sum } from './money';
import { saleState } from './sales';

/**
 * Conciliação entre os dois jeitos de registrar cobrança:
 *   L = recebimentos ligados às parcelas dos clientes naquele dia
 *   C = total consolidado que o cobrador entregou no dia
 * O dia vale max(L, C). Os recebimentos ligados são o detalhe do consolidado, então identificar
 * uma parcela depois só diminui o "a identificar"; o dinheiro nunca entra duas vezes.
 */
export interface CollectorDay {
  id: string; collectorId: string; date: ISODate; rec?: Rec; linked: number; consolidated: number | null; received: number;
  unidentified: number; divergence: number; expected: number; pending: number; target: number;
}
export const dayId = (collectorId: string, date: ISODate) => `${collectorId}|${date}`;

/** Recebimentos do dia que contam para o cobrador. Estorno em outra data não muda o que aconteceu no dia. */
export const linkedOn = (db: MemDB, collectorId: string, date: ISODate) =>
  sum(db.by('payments', 'colDay', dayId(collectorId, date)), (p) => (p.reversedAt && p.reversedAt <= p.date ? 0 : p.amount));

/** Parcelas previstas por cobrador e dia, já sem o que foi devolvido ou cancelado. */
export function expectedMap(db: MemDB): Map<string, number> {
  return db.memo('expected', ['sales', 'returns', 'payments'], () => {
    const m = new Map<string, number>();
    for (const s of db.all('sales')) {
      if (!s.collectorId || s.cancelDate) continue;
      for (const i of saleState(db, s).installments) if (i.net > 0) { const k = dayId(s.collectorId, i.due); m.set(k, (m.get(k) ?? 0) + i.net); }
    }
    return m;
  });
}

export function collectorDay(db: MemDB, collectorId: string, date: ISODate): CollectorDay {
  const rec = db.get('dailyCollections', dayId(collectorId, date));
  const linked = linkedOn(db, collectorId, date);
  const consolidated = typeof rec?.amount === 'number' ? rec.amount : null;
  const received = Math.max(linked, consolidated ?? 0);
  const expected = rec?.expected ?? expectedMap(db).get(dayId(collectorId, date)) ?? 0;
  return {
    id: dayId(collectorId, date), collectorId, date, rec, linked, consolidated, received, expected,
    unidentified: Math.max(0, (consolidated ?? 0) - linked), divergence: consolidated !== null && linked > consolidated ? linked - consolidated : 0,
    pending: Math.max(0, expected - received), target: rec?.target ?? 0,
  };
}

/** Valor recebido por cobrador e dia, só nos dias com movimento. */
export function receivedMap(db: MemDB): Map<string, number> {
  return db.memo('received', ['payments', 'dailyCollections'], () => {
    const m = new Map<string, number>();
    for (const p of db.all('payments')) if (p.collectorId && p.kind !== 'entrada' && !(p.reversedAt && p.reversedAt <= p.date)) { const k = dayId(p.collectorId, p.date); m.set(k, (m.get(k) ?? 0) + p.amount); }
    for (const d of db.all('dailyCollections')) if (typeof d.amount === 'number') m.set(d.id, Math.max(m.get(d.id) ?? 0, d.amount));
    return m;
  });
}

export function collectorTotals(db: MemDB, collectorId: string, p: { start: ISODate; end: ISODate }) {
  const rec = receivedMap(db), exp = expectedMap(db);
  let received = 0, expected = 0, target = 0;
  const span = eachDay(p.start < '2000-01-01' ? '2000-01-01' : p.start, p.end > '2100-01-01' ? '2100-01-01' : p.end);
  if (span.length <= 400) for (const d of span) {
    const k = dayId(collectorId, d), r = db.get('dailyCollections', k);
    received += rec.get(k) ?? 0; expected += r?.expected ?? exp.get(k) ?? 0; target += r?.target ?? 0;
  } else {
    for (const [k, v] of rec) { const [c, d] = k.split('|'); if (c === collectorId && d >= p.start && d <= p.end) received += v; }
    for (const [k, v] of exp) { const [c, d] = k.split('|'); if (c === collectorId && d >= p.start && d <= p.end) expected += v; }
  }
  return { received, expected, target, pending: Math.max(0, expected - received) };
}

/** Carteira: tudo que ainda está em aberto nas vendas do cobrador. */
export function portfolio(db: MemDB, collectorId: string) {
  return db.memo('portfolio' + collectorId, ['sales', 'payments', 'returns'], () => {
    let balance = 0, overdue = 0, customers = new Set<string>();
    for (const s of db.all('sales')) if (s.collectorId === collectorId) { const st = saleState(db, s); balance += st.balance; overdue += st.overdue; if (st.balance) customers.add(s.customerId); }
    return { balance, overdue, customers: customers.size };
  });
}

/** Pontos que pedem conferência humana. */
export function reconciliation(db: MemDB, p: { start: ISODate; end: ISODate }) {
  const days = db.all('dailyCollections').filter((d) => d.date >= p.start && d.date <= p.end && typeof d.amount === 'number')
    .map((d) => collectorDay(db, d.collectorId, d.date)).filter((d) => d.unidentified || d.divergence);
  const seen = new Map<string, Rec>(), duplicates: { a: Rec; b: Rec }[] = [];
  for (const x of db.all('payments')) {
    if (x.reversedAt || x.date < p.start || x.date > p.end || x.notDuplicate) continue;
    const k = `${x.saleId}|${x.installmentId ?? ''}|${x.date}|${x.amount}`;
    const a = seen.get(k);
    if (a) duplicates.push({ a, b: x }); else seen.set(k, x);
  }
  const overpaid = db.all('sales').filter((s) => !s.cancelDate).map((s) => saleState(db, s)).filter((s) => s.overpaid > 0);
  return { days, duplicates, overpaid };
}
