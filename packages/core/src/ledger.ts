import type { MemDB } from './db';
import type { Rec, Table } from './schema';
import type { ISODate } from './dates';
import { linkedOn } from './collections';
import { sum } from './money';

/** Linha de caixa: dinheiro que de fato entrou ou saiu. Vendas a prazo só aparecem quando são recebidas. */
export interface Line {
  id: string; src: Table; srcId: string; date: ISODate; amount: number; accountId?: string; group: LineGroup; categoryId?: string; desc: string;
  employeeId?: string; customerId?: string; methodId?: string; branchId?: string; transfer?: boolean;
}
export type LineGroup = 'recebimento' | 'consolidado' | 'receita' | 'despesa' | 'vale' | 'folha' | 'reembolso' | 'divida' | 'transferencia' | 'estorno';
export const GROUP_LABEL: Record<LineGroup, string> = {
  recebimento: 'Recebimento de venda', consolidado: 'Cobrança a identificar', receita: 'Receita', despesa: 'Despesa', vale: 'Vale', folha: 'Pagamento de funcionário',
  reembolso: 'Reembolso', divida: 'Acerto de funcionário', transferencia: 'Transferência', estorno: 'Estorno',
};
const SOURCES: Table[] = ['entries', 'payments', 'dailyCollections', 'returns', 'sales', 'advances', 'payrolls', 'debtPayments', 'transfers', 'customers', 'employees', 'accounts', 'debts'];

export function mainAccount(db: MemDB): string | undefined {
  const a = db.all('accounts');
  return (a.find((x) => x.main && x.active !== false) ?? a.find((x) => x.active !== false) ?? a[0])?.id;
}

/** Extrato inteiro, em ordem de data. */
export function ledger(db: MemDB): Line[] {
  return db.memo('ledger', SOURCES, () => {
    const out: Line[] = [], main = mainAccount(db);
    const emp = (id?: string) => db.get('employees', id)?.name ?? 'Funcionário';
    const add = (src: Table, r: Rec, date: ISODate, amount: number, group: LineGroup, desc: string, more: Partial<Line> = {}) => {
      if (amount) out.push({ id: `${src}:${r.id}:${group}`, src, srcId: r.id, date, amount, group, desc, accountId: r.accountId ?? main, methodId: r.methodId, branchId: r.branchId, categoryId: r.categoryId, ...more });
    };
    for (const e of db.all('entries')) if (e.status !== 'previsto' && e.status !== 'cancelado')
      add('entries', e, e.date, e.type === 'receita' ? e.amount : -e.amount, e.type === 'receita' ? 'receita' : 'despesa', e.description || (e.type === 'receita' ? 'Receita' : 'Despesa'), { employeeId: e.responsibleId });
    for (const p of db.all('payments')) {
      if (p.reversedAt && p.reversedAt <= p.date) continue;
      const s = db.get('sales', p.saleId);
      const more = { customerId: s?.customerId, employeeId: p.collectorId ?? s?.sellerId, branchId: s?.branchId };
      const who = db.get('customers', s?.customerId)?.name ?? 'Cliente';
      const n = s?.installments?.find((i: any) => i.id === p.installmentId)?.n;
      add('payments', p, p.date, p.amount, 'recebimento', `${who}${n ? `, parcela ${n}` : p.kind === 'entrada' ? ', entrada' : ''}`, more);
      if (p.reversedAt) add('payments', p, p.reversedAt, -p.amount, 'estorno', `Estorno: ${who}`, more);
    }
    for (const d of db.all('dailyCollections')) if (typeof d.amount === 'number')
      add('dailyCollections', d, d.date, Math.max(0, d.amount - linkedOn(db, d.collectorId, d.date)), 'consolidado', `Cobrança de ${emp(d.collectorId)}, a identificar`, { employeeId: d.collectorId });
    for (const r of db.all('returns')) if (!r.canceled && r.refund) {
      const s = db.get('sales', r.saleId);
      add('returns', r, r.date, -r.refund, 'reembolso', `Reembolso a ${db.get('customers', s?.customerId)?.name ?? 'cliente'}`, { customerId: s?.customerId, categoryId: undefined });
    }
    for (const s of db.all('sales')) if (s.cancelDate && s.cancelRefund)
      add('sales', s, s.cancelDate, -s.cancelRefund, 'reembolso', `Venda cancelada: ${db.get('customers', s.customerId)?.name ?? 'cliente'}`, { customerId: s.customerId, accountId: s.cancelAccountId ?? main, categoryId: undefined });
    for (const a of db.all('advances')) if (!a.canceled) add('advances', a, a.date, -a.amount, 'vale', `Vale de ${emp(a.employeeId)}`, { employeeId: a.employeeId });
    for (const p of db.all('payrolls')) {
      if (p.reversedAt && p.reversedAt <= p.date) continue;
      add('payrolls', p, p.date, -p.net, 'folha', `Pagamento de ${emp(p.employeeId)}`, { employeeId: p.employeeId });
      if (p.reversedAt) add('payrolls', p, p.reversedAt, p.net, 'estorno', `Estorno: pagamento de ${emp(p.employeeId)}`, { employeeId: p.employeeId });
    }
    for (const d of db.all('debtPayments')) {
      if (d.reversedAt && d.reversedAt <= d.date) continue;
      const who = emp(db.get('debts', d.debtId)?.employeeId ?? d.employeeId);
      add('debtPayments', d, d.date, d.amount, 'divida', `Acerto de ${who}`, { employeeId: d.employeeId });
      if (d.reversedAt) add('debtPayments', d, d.reversedAt, -d.amount, 'estorno', `Estorno: acerto de ${who}`, { employeeId: d.employeeId });
    }
    for (const t of db.all('transfers')) {
      const a = db.get('accounts', t.fromId)?.name ?? 'conta', b = db.get('accounts', t.toId)?.name ?? 'conta';
      out.push({ id: `t:${t.id}:o`, src: 'transfers', srcId: t.id, date: t.date, amount: -t.amount, accountId: t.fromId, group: 'transferencia', desc: `Transferência para ${b}`, transfer: true });
      out.push({ id: `t:${t.id}:i`, src: 'transfers', srcId: t.id, date: t.date, amount: t.amount, accountId: t.toId, group: 'transferencia', desc: `Transferência de ${a}`, transfer: true });
    }
    return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
  });
}

/** Recorte por data com busca binária: rápido mesmo com anos de lançamentos. */
export function linesIn(db: MemDB, p: { start: ISODate; end: ISODate }): Line[] {
  const l = ledger(db);
  const at = (d: string, after: boolean) => { let a = 0, b = l.length; while (a < b) { const m = (a + b) >> 1; if (after ? l[m].date <= d : l[m].date < d) a = m + 1; else b = m; } return a; };
  return l.slice(at(p.start, false), at(p.end, true));
}

export function balances(db: MemDB, until?: ISODate): { byAccount: Map<string, number>; total: number } {
  return db.memo('balances' + (until ?? ''), SOURCES, () => {
    const m = new Map<string, number>(db.all('accounts').map((a) => [a.id, a.opening ?? 0]));
    for (const l of ledger(db)) { if (until && l.date > until) break; const k = l.accountId ?? ''; m.set(k, (m.get(k) ?? 0) + l.amount); }
    return { byAccount: m, total: sum(m.values(), (x) => x) };
  });
}

export function cashSummary(lines: Line[]) {
  const s = { in: 0, out: 0, net: 0, received: 0, expenses: 0, vales: 0, payroll: 0, refunds: 0 };
  for (const l of lines) {
    if (l.transfer) continue;
    // Estorno desfaz o lançamento original em vez de virar receita ou despesa nova.
    const undoIn = l.group === 'estorno' && l.src !== 'payrolls', undoOut = l.group === 'estorno' && l.src === 'payrolls';
    if (undoIn || (l.amount > 0 && !undoOut)) s.in += l.amount; else s.out -= l.amount;
    if (l.group === 'recebimento' || l.group === 'consolidado' || (undoIn && l.src === 'payments')) s.received += l.amount;
    if (l.group === 'despesa') s.expenses -= l.amount;
    if (l.group === 'vale') s.vales -= l.amount;
    if (l.src === 'payrolls') s.payroll -= l.amount;
    if (l.group === 'reembolso') s.refunds -= l.amount;
  }
  s.net = s.in - s.out;
  return s;
}
