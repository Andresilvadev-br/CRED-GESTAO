import type { MemDB } from './db';
import type { Rec, Table } from './schema';
import { addMonths, daysInMonth, iso, ISODate } from './dates';
import { applyBps, sum } from './money';
import { cycleOf } from './period';
import { activePayments, saleState } from './sales';
import { receivedMap } from './collections';

/** Uma versão da regra vale da sua data em diante; pagamentos antigos não mudam quando o percentual muda. */
export interface Rule {
  from: ISODate; saleBps?: number; collectBps?: number; trigger?: 'venda' | 'recebimento' | 'quitacao';
  saleTiers?: { min: number; bps: number }[]; collectTiers?: { min: number; bps: number }[];
  products?: { id: string; bps: number }[]; categories?: { id: string; bps: number }[];
}
export interface CommissionLine {
  key: string; employeeId: string; kind: 'venda' | 'cobranca'; date: ISODate; base: number; bps: number;
  earned: number; forecast: number; paid: number; saleId?: string; desc: string;
}
export const activePayrolls = (db: MemDB, emp?: string) => (emp ? db.by('payrolls', 'employee', emp) : db.all('payrolls')).filter((p) => !p.reversedAt);

export const ruleAt = (e: Rec | undefined, d: ISODate): Rule | undefined => {
  let best: Rule | undefined;
  for (const r of (e?.rules ?? []) as Rule[]) if (r.from <= d && (!best || r.from >= best.from)) best = r;
  return best;
};
const tier = (tiers: Rule['saleTiers'], total: number, base = 0) => {
  let b = base;
  for (const t of [...(tiers ?? [])].sort((x, y) => x.min - y.min)) if (total >= t.min) b = t.bps;
  return b;
};
const COMM: Table[] = ['sales', 'payments', 'returns', 'employees', 'dailyCollections', 'payrolls', 'settings', 'customers', 'products'];

/**
 * Todas as comissões, calculadas a partir dos fatos. Cada linha tem uma chave estável e guarda quanto já foi pago nela;
 * se uma devolução reduz o que era devido, a diferença aparece como estorno no próximo pagamento.
 */
export function commissionLines(db: MemDB): CommissionLine[] {
  return db.memo('commissions', COMM, () => {
    const out: CommissionLine[] = [], paid = new Map<string, number>(), day = db.cycleDay;
    const cyc = new Map<string, string>();
    const cycle = (d: ISODate) => { let c = cyc.get(d); if (!c) cyc.set(d, (c = cycleOf(d, day).start)); return c; };
    for (const p of activePayrolls(db)) for (const c of p.commissions ?? []) paid.set(c.key, (paid.get(c.key) ?? 0) + c.amount);
    const keys = new Set<string>();
    const push = (l: Omit<CommissionLine, 'paid'>) => { keys.add(l.key); out.push({ ...l, paid: paid.get(l.key) ?? 0 }); };

    const volume = new Map<string, number>();
    const vol = (k: string, v: number) => volume.set(k, (volume.get(k) ?? 0) + v);
    for (const s of db.all('sales')) if (s.sellerId) vol(`v|${s.sellerId}|${cycle(s.date)}`, saleState(db, s).net);
    const received = receivedMap(db);
    for (const [k, v] of received) { const [c, d] = k.split('|'); vol(`c|${c}|${cycle(d)}`, v); }

    for (const s of db.all('sales')) {
      if (!s.sellerId) continue;
      const rule = ruleAt(db.get('employees', s.sellerId), s.date);
      if (!rule && s.commissionBps == null) continue;
      const base = tier(rule?.saleTiers, volume.get(`v|${s.sellerId}|${cycle(s.date)}`) ?? 0, rule?.saleBps ?? 0);
      let gross = 0, weighted = 0;
      for (const i of s.items) {
        const v = i.qty * i.price; gross += v;
        const cat = i.categoryId ?? db.get('products', i.productId)?.categoryId;
        weighted += v * (s.commissionBps ?? rule?.products?.find((x) => x.id === i.productId)?.bps ?? rule?.categories?.find((x) => x.id === cat)?.bps ?? base);
      }
      const rate = gross ? weighted / gross : 0;
      if (!rate) continue;
      const st = saleState(db, s), total = Math.round((st.net * rate) / 10000), bps = Math.round(rate);
      const desc = db.get('customers', s.customerId)?.name ?? 'Venda';
      const mk = (key: string, date: ISODate, b: number, earned: number, forecast = 0) => push({ key, employeeId: s.sellerId, kind: 'venda', date, base: b, bps, earned, forecast, saleId: s.id, desc });
      const trigger = rule?.trigger ?? 'recebimento';
      if (trigger === 'venda') mk(`s:${s.id}`, s.date, st.net, total);
      else if (trigger === 'quitacao') {
        const last = activePayments(db, s.id).reduce((m, p) => (p.date > m ? p.date : m), s.date);
        const done = st.balance === 0 && st.net > 0;
        mk(`s:${s.id}`, done ? last : s.date, st.net, done ? total : 0, done ? 0 : total);
      } else {
        // Proporcional ao recebido; o arredondamento é acumulado para fechar com o total.
        let acc = 0, got = 0;
        for (const p of activePayments(db, s.id).sort((a, b) => (a.date + a.id < b.date + b.id ? -1 : 1))) {
          const before = Math.min(acc, st.net); acc += p.amount;
          const now = Math.min(acc, st.net);
          const e = Math.round((now * rate) / 10000) - Math.round((before * rate) / 10000);
          got += e; mk(`s:${s.id}:${p.id}`, p.date, now - before, e);
        }
        if (total > got) mk(`s:${s.id}:f`, s.date, st.balance, 0, total - got);
      }
    }
    for (const [k, v] of received) {
      const [c, d] = k.split('|'), e = db.get('employees', c), rule = ruleAt(e, d);
      const bps = tier(rule?.collectTiers, volume.get(`c|${c}|${cycle(d)}`) ?? 0, rule?.collectBps ?? 0);
      if (bps && v) push({ key: `c:${k}`, employeeId: c, kind: 'cobranca', date: d, base: v, bps, earned: applyBps(v, bps), forecast: 0, desc: 'Cobrança do dia' });
    }
    // O que foi pago e deixou de existir (recebimento estornado, regra removida) volta como estorno.
    for (const p of activePayrolls(db)) for (const c of p.commissions ?? []) if (!keys.has(c.key)) {
      keys.add(c.key);
      out.push({ key: c.key, employeeId: p.employeeId, kind: c.key.startsWith('c:') ? 'cobranca' : 'venda', date: p.date, base: 0, bps: 0, earned: 0, forecast: 0, paid: paid.get(c.key) ?? 0, desc: 'Comissão estornada' });
    }
    return out;
  });
}

export function commissionSummary(db: MemDB, lines: CommissionLine[]) {
  const cur = cycleOf(db.today, db.cycleDay).start;
  const r = { prevista: 0, disponivel: 0, pendente: 0, paga: 0, estornada: 0, gerada: 0 };
  for (const l of lines) {
    r.prevista += l.forecast; r.gerada += l.earned; r.paga += Math.min(l.paid, l.earned);
    const open = l.earned - l.paid;
    if (open < 0) r.estornada -= open; else if (l.date < cur) r.pendente += open; else r.disponivel += open;
  }
  return r;
}

// ── Vales ──
export const compensated = (db: MemDB): Map<string, number> => db.memo('compensated', ['payrolls'], () => {
  const m = new Map<string, number>();
  for (const p of activePayrolls(db)) for (const a of p.advances ?? []) m.set(a.id, (m.get(a.id) ?? 0) + a.amount);
  return m;
});
export const advanceState = (db: MemDB, a: Rec) => {
  const done = compensated(db).get(a.id) ?? 0;
  const pending = a.canceled || a.bearer !== 'descontavel' ? 0 : Math.max(0, a.amount - done);
  return { done, pending, status: a.canceled ? 'cancelado' : a.bearer !== 'descontavel' ? 'empresa' : pending === 0 ? 'compensado' : done ? 'parcial' : 'pendente' };
};

// ── Dívidas ──
export type DebtStatus = 'analise' | 'aguardando' | 'pendente' | 'parcial' | 'quitada' | 'contestada' | 'cancelada';
export const DEBT_LABEL: Record<DebtStatus, string> = {
  analise: 'Em análise', aguardando: 'Aguardando aprovação', pendente: 'Pendente', parcial: 'Parcialmente quitada', quitada: 'Quitada', contestada: 'Contestada', cancelada: 'Cancelada',
};
const deducted = (db: MemDB) => db.memo('deducted', ['payrolls'], () => {
  const m = new Map<string, number>();
  for (const p of activePayrolls(db)) for (const d of p.debts ?? []) m.set(d.id, (m.get(d.id) ?? 0) + d.amount);
  return m;
});
export function debtState(db: MemDB, d: Rec) {
  const cash = sum(db.by('debtPayments', 'debt', d.id).filter((p) => !p.reversedAt), (p) => p.amount), payroll = deducted(db).get(d.id) ?? 0;
  const paid = cash + payroll, left = Math.max(0, d.amount - paid), due = d.status === 'aprovada';
  const status: DebtStatus = due ? (left === 0 ? 'quitada' : paid ? 'parcial' : 'pendente') : d.status;
  return { cash, payroll, paid, left, balance: due ? left : 0, status };
}
export const debtBalance = (db: MemDB, emp?: string) => sum(db.all('debts').filter((d) => !emp || d.employeeId === emp), (d) => debtState(db, d).balance);

// ── Folha ──
export const payDates = (e: Rec, y: number, m: number): ISODate[] => ((e.payDays?.length ? e.payDays : [5]) as number[]).map((d) => iso(y, m, Math.min(d, daysInMonth(y, m)))).sort();
export function nextPayDate(e: Rec, today: ISODate): ISODate {
  for (let k = 0; k < 3; k++) { const b = addMonths(today, k, 1); const d = payDates(e, +b.slice(0, 4), +b.slice(5, 7)).find((x) => x >= today); if (d) return d; }
  return today;
}

export interface PayrollDraft {
  salary: number; commissions: { key: string; amount: number; desc: string; date: ISODate; kind: string }[]; bonuses: { id: string; amount: number; desc: string }[];
  advances: { id: string; amount: number; desc: string; date: ISODate }[]; debts: { id: string; amount: number; left: number; desc: string }[]; debtBefore: number; maxDebt: number;
}
/** Proposta de pagamento: junta tudo que está em aberto até a data. Nada é descontado sem autorização registrada. */
export function payrollDraft(db: MemDB, employeeId: string, date: ISODate): PayrollDraft {
  const e = db.get('employees', employeeId)!;
  const salary = Math.round((e.salary ?? 0) / Math.max(1, e.payDays?.length ?? 1));
  const commissions = commissionLines(db).filter((l) => l.employeeId === employeeId && l.date <= date && l.earned !== l.paid)
    .map((l) => ({ key: l.key, amount: l.earned - l.paid, desc: l.desc, date: l.date, kind: l.kind }));
  const usedBonus = new Set(activePayrolls(db, employeeId).flatMap((p) => (p.bonuses ?? []).map((b: any) => b.id)));
  const bonuses = db.all('bonuses').filter((b) => b.employeeId === employeeId && !b.canceled && b.date <= date && !usedBonus.has(b.id)).map((b) => ({ id: b.id, amount: b.amount, desc: b.description || 'Bonificação' }));
  const advances = db.all('advances').filter((a) => a.employeeId === employeeId && a.date <= date).map((a) => ({ id: a.id, amount: advanceState(db, a).pending, desc: a.description || (db.get('categories', a.categoryId)?.name ?? 'Vale'), date: a.date })).filter((a) => a.amount > 0);
  const gross = salary + sum(commissions, (c) => c.amount) + sum(bonuses, (b) => b.amount);
  const maxDebt = Math.max(0, applyBps(gross, db.settings().maxDeductionBps ?? 3000));
  let room = Math.max(0, Math.min(maxDebt, gross - sum(advances, (a) => a.amount)));
  const debts = db.all('debts').filter((d) => d.employeeId === employeeId && d.status === 'aprovada' && d.deduct).map((d) => {
    const s = debtState(db, d), plan = (d.agreement ?? []) as { due: ISODate; amount: number }[];
    const due = plan.length ? Math.max(0, sum(plan.filter((i) => i.due <= date), (i) => i.amount) - s.paid) : s.balance;
    const amount = Math.min(due, s.balance, room); room -= amount;
    return { id: d.id, amount, left: s.balance, desc: d.product || d.reason || 'Dívida' };
  }).filter((d) => d.left > 0);
  return { salary, commissions, bonuses, advances, debts, debtBefore: debtBalance(db, employeeId), maxDebt };
}
