import type { MemDB } from './db';
import type { Rec } from './schema';
import { addDays, addMonths, ISODate } from './dates';
import { splitCents, sum } from './money';

export interface Installment { id: string; n: number; due: ISODate; amount: number }
export type InstStatus = 'paga' | 'parcial' | 'aberta' | 'vencida' | 'devolvida';
export interface InstState extends Installment { net: number; paid: number; left: number; status: InstStatus }
export interface SaleState {
  sale: Rec; total: number; returned: number; net: number; paid: number; refunded: number; received: number; balance: number; overdue: number;
  overpaid: number; downDue: number; downPaid: number; downLeft: number; installments: InstState[]; status: 'ativa' | 'quitada' | 'atrasada' | 'cancelada' | 'devolvida';
}

export const activePayments = (db: MemDB, saleId: string) => db.by('payments', 'sale', saleId).filter((p) => !p.reversedAt);

/** Situação completa da venda, calculada só a partir de plano, recebimentos e devoluções. */
export function saleState(db: MemDB, sale: Rec): SaleState {
  const hit = db.saleCache.get(sale.id);
  if (hit && hit.sale === sale && hit.today === db.today) return hit;
  const cancelled = !!sale.cancelDate;
  const total = sale.total + (sale.adjust ?? 0);
  const rets = db.by('returns', 'sale', sale.id).filter((r) => !r.canceled);
  const returned = sum(rets, (r) => r.amount);
  const net = cancelled ? 0 : Math.max(0, total - returned);
  const pays = activePayments(db, sale.id);
  const paid = sum(pays, (p) => p.amount);
  const refunded = sum(rets, (r) => r.refund ?? 0) + (sale.cancelRefund ?? 0);
  const plan: Installment[] = sale.installments ?? [];
  const downDue0 = Math.max(0, total - sum(plan, (i) => i.amount));

  // A devolução abate primeiro as últimas parcelas; a entrada é a última a ser reduzida.
  let credit = cancelled ? total : returned;
  const list: InstState[] = plan.map((i) => ({ ...i, net: i.amount, paid: 0, left: 0, status: 'aberta' }));
  for (let k = list.length - 1; k >= 0 && credit > 0; k--) { const d = Math.min(credit, list[k].net); list[k].net -= d; credit -= d; }
  const downDue = Math.max(0, downDue0 - credit);

  // Recebimentos vão para a parcela indicada; o excedente segue para as próximas em aberto.
  let pool = 0, downPaid = 0;
  const byId = new Map(list.map((i) => [i.id, i]));
  for (const p of pays) {
    const i = p.installmentId ? byId.get(p.installmentId) : undefined;
    if (!i) { pool += p.amount; continue; }
    const d = Math.min(p.amount, i.net - i.paid); i.paid += d; pool += p.amount - d;
  }
  pool -= refunded;
  const dn = Math.max(0, Math.min(pool, downDue)); downPaid = dn; pool -= dn;
  for (const i of list) { if (pool <= 0) break; const d = Math.min(pool, i.net - i.paid); i.paid += d; pool -= d; }

  let overdue = 0, balance = downDue - downPaid;
  if (balance > 0 && sale.date < db.today) overdue += balance;
  for (const i of list) {
    i.left = i.net - i.paid; balance += i.left;
    i.status = i.net === 0 && i.amount > 0 ? 'devolvida' : i.left === 0 ? 'paga' : i.due < db.today ? 'vencida' : i.paid > 0 ? 'parcial' : 'aberta';
    if (i.status === 'vencida') overdue += i.left;
  }
  const st: SaleState & { today: string } = {
    sale, today: db.today, total, returned, net, paid, refunded, received: paid - refunded, balance, overdue, overpaid: Math.max(0, pool),
    downDue, downPaid, downLeft: downDue - downPaid, installments: list,
    status: cancelled ? 'cancelada' : net === 0 ? 'devolvida' : balance === 0 ? 'quitada' : overdue > 0 ? 'atrasada' : 'ativa',
  };
  db.saleCache.set(sale.id, st);
  return st;
}

export type PlanFreq = 'mensal' | 'quinzenal' | 'semanal' | 'diario';
export function buildPlan(total: number, n: number, first: ISODate, freq: PlanFreq, newId: () => string, startN = 1): Installment[] {
  const step = (i: number) => (freq === 'mensal' ? addMonths(first, i) : addDays(first, i * (freq === 'quinzenal' ? 15 : freq === 'semanal' ? 7 : 1)));
  return splitCents(total, n).map((amount, i) => ({ id: newId(), n: startN + i, due: step(i), amount }));
}

/**
 * Renegociação: cada parcela fica pelo que já foi pago nela e o saldo vira um novo plano.
 * Acréscimo ou desconto entra em "adjust", sem mexer no valor vendido.
 */
export function renegotiate(st: SaleState, newTotal: number, n: number, first: ISODate, freq: PlanFreq, newId: () => string, info: { date: ISODate; by: string; reason?: string }) {
  const open = sum(st.installments, (i) => i.left);
  // O valor abatido por devolução continua no plano antigo para o total seguir conferindo.
  const kept = st.installments.map((i) => ({ id: i.id, n: i.n, due: i.due, amount: i.amount - i.left })).filter((i) => i.amount > 0);
  const lastN = Math.max(0, ...st.installments.map((i) => i.n));
  const fresh = buildPlan(newTotal, n, first, freq, newId, lastN + 1);
  // Parcelas reduzidas por devolução vão ao fim: o abatimento percorre o plano de trás para frente.
  const returnedPart = kept.filter((k) => st.installments.find((i) => i.id === k.id)!.paid < k.amount);
  const paidPart = kept.filter((k) => !returnedPart.includes(k));
  return {
    installments: [...paidPart, ...fresh, ...returnedPart],
    adjust: (st.sale.adjust ?? 0) + newTotal - open,
    renegotiations: [...(st.sale.renegotiations ?? []), { ...info, open, newTotal, previous: st.sale.installments }],
  };
}

export const saleCost = (sale: Rec): number | null =>
  sale.items.every((i: any) => typeof i.cost === 'number') ? sum(sale.items as any[], (i) => i.qty * i.cost) : null;

export function customerSummary(db: MemDB, customerId: string) {
  const states = db.by('sales', 'customer', customerId).map((s) => saleState(db, s));
  return { sales: states, total: sum(states, (s) => s.net), received: sum(states, (s) => s.received), balance: sum(states, (s) => s.balance), overdue: sum(states, (s) => s.overdue) };
}

export function stockOf(db: MemDB): Map<string, number> {
  return db.memo('stock', ['products', 'sales', 'returns', 'stockMoves'], () => {
    const m = new Map<string, number>(db.all('products').map((p) => [p.id, p.stockQty ?? 0]));
    const add = (id: string | undefined, q: number) => { if (id && m.has(id)) m.set(id, m.get(id)! + q); };
    for (const s of db.all('sales')) if (!s.cancelDate) for (const i of s.items) add(i.productId, -i.qty);
    for (const r of db.all('returns')) if (r.restock && !r.canceled && !db.get('sales', r.saleId)?.cancelDate) for (const i of r.items) add(i.productId, i.qty);
    for (const v of db.all('stockMoves')) add(v.productId, v.qty);
    return m;
  });
}
