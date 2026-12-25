import type { MemDB } from './db';
import type { Rec } from './schema';
import { addDays, addMonths, eachDay, ISODate, weekday } from './dates';
import { applyBps, sum } from './money';
import { buckets, inPeriod, Period, PeriodKind, periodOf, shiftPeriod } from './period';
import { saleCost, saleState } from './sales';
import { balances, cashSummary, linesIn } from './ledger';
import { collectorTotals, expectedMap, receivedMap } from './collections';
import { commissionLines, commissionSummary, debtBalance, advanceState } from './people';
import { isLocked } from './sync';

// ── Metas ──
export type Metric = 'venda_valor' | 'venda_qtd' | 'venda_produtos' | 'cob_valor' | 'cob_percentual' | 'cob_parcelas';
export const METRIC_LABEL: Record<Metric, string> = {
  venda_valor: 'Valor vendido', venda_qtd: 'Quantidade de vendas', venda_produtos: 'Quantidade de produtos',
  cob_valor: 'Valor arrecadado', cob_percentual: 'Percentual do previsto', cob_parcelas: 'Parcelas recebidas',
};
export const metricIsMoney = (m: Metric) => m === 'venda_valor' || m === 'cob_valor';
export const isCollector = (db: MemDB, e: Rec) => (e.roleIds ?? []).some((r: string) => db.get('categories', r)?.func === 'cobrador');
export const isSeller = (db: MemDB, e: Rec) => (e.roleIds ?? []).some((r: string) => db.get('categories', r)?.func === 'vendedor');

export function metricValue(db: MemDB, metric: Metric, p: { start: ISODate; end: ISODate }, emps: string[]): number {
  const team = emps.length === 0, has = (id?: string) => team || (!!id && emps.includes(id));
  if (metric.startsWith('venda')) {
    const s = db.all('sales').filter((x) => !x.cancelDate && inPeriod(x.date, p) && has(x.sellerId));
    if (metric === 'venda_qtd') return s.filter((x) => saleState(db, x).net > 0).length;
    if (metric === 'venda_valor') return sum(s, (x) => saleState(db, x).net);
    return sum(s, (x) => sum(x.items as any[], (i) => i.qty) - sum(db.by('returns', 'sale', x.id).filter((r) => !r.canceled), (r) => sum(r.items as any[], (i) => i.qty)));
  }
  if (metric === 'cob_parcelas') {
    const ids = new Set<string>();
    for (const x of db.all('payments')) if (!x.reversedAt && x.installmentId && inPeriod(x.date, p) && has(x.collectorId)) ids.add(x.installmentId);
    return ids.size;
  }
  const list = team ? db.all('employees').map((e) => e.id) : emps;
  let rec = 0, exp = 0;
  for (const id of list) { const t = collectorTotals(db, id, p); rec += t.received; exp += t.expected; }
  return metric === 'cob_valor' ? rec : exp ? Math.round((rec / exp) * 10000) : 0;
}
export function goalPeriod(db: MemDB, g: Rec, on: ISODate): Period {
  if (g.period === 'custom' || !g.repeat) {
    if (g.end) return { kind: 'custom', start: g.start, end: g.end, label: '' };
    return periodOf(g.period as PeriodKind, g.start, db.cycleDay);
  }
  return periodOf(g.period as PeriodKind, on < g.start ? g.start : on, db.cycleDay);
}
export function goalState(db: MemDB, g: Rec, on = db.today) {
  const p = goalPeriod(db, g, on), done = metricValue(db, g.metric, p, g.employeeIds ?? []);
  return { period: p, done, pct: g.target ? done / g.target : 0, left: Math.max(0, g.target - done), hit: done >= g.target, over: db.today > p.end };
}

// ── Painel ──
export function dashboard(db: MemDB, p: Period) {
  return db.memo(`dash|${p.start}|${p.end}`, ['sales', 'payments', 'returns', 'dailyCollections', 'entries', 'advances', 'payrolls', 'debts', 'debtPayments', 'employees', 'accounts', 'transfers', 'settings', 'categories'], () => {
    const cash = cashSummary(linesIn(db, p));
    let sold = 0, count = 0, receivable = 0, overdue = 0, overdueCount = 0, withCost = 0, costed = 0, cogs = 0;
    for (const s of db.all('sales')) {
      const st = saleState(db, s);
      receivable += st.balance; overdue += st.overdue;
      if (st.overdue) overdueCount += st.installments.filter((i) => i.status === 'vencida').length;
      if (inPeriod(s.date, p) && !s.cancelDate) {
        sold += st.net; count++;
        const c = saleCost(s);
        if (c !== null && st.total) { withCost++; costed += st.net; cogs += Math.round(c * (st.net / st.total)); }
      }
    }
    let expected = 0;
    for (const [k, v] of expectedMap(db)) if (inPeriod(k.split('|')[1], p)) expected += v;
    const comm = commissionLines(db), inP = comm.filter((l) => inPeriod(l.date, p));
    const goodsCats = new Set(['cat:despesa:mercadorias', 'cat:despesa:fornecedores']);
    const operating = sum(linesIn(db, p), (l) => (l.group === 'despesa' && !goodsCats.has(l.categoryId ?? '') ? -l.amount : 0)) + cash.vales + cash.payroll;
    const rets = db.all('returns').filter((r) => !r.canceled && inPeriod(r.date, p));
    return {
      balance: balances(db, p.end < db.today ? p.end : undefined).total, ...cash, sold, count, receivable, overdue, overdueCount, expected,
      /** Só existe quando há custo registrado; compras de mercadoria ficam fora porque o custo já entra pela venda. */
      profit: withCost ? costed - cogs - operating : null, withCost, cogs, operating,
      commissions: sum(inP, (l) => l.earned), commissionsOpen: commissionSummary(db, comm).disponivel + commissionSummary(db, comm).pendente,
      valesPending: sum(db.all('advances'), (a) => advanceState(db, a).pending), debts: debtBalance(db), returns: sum(rets, (r) => r.amount), returnsCount: rets.length,
    };
  });
}

export type Grain = 'dia' | 'semana' | 'ciclo' | 'mes' | 'ano';
export function autoGrain(p: Period): Grain { const n = p.kind === 'tudo' ? 9999 : eachDay(p.start, p.end).length; return n <= 31 ? 'dia' : n <= 95 ? 'semana' : n <= 800 ? 'mes' : 'ano'; }
/** Vendido e recebido lado a lado, sem misturar: são medidas diferentes do mesmo período. */
export function series(db: MemDB, p0: Period, grain: Grain) {
  let p = p0;
  if (p.kind === 'tudo') { const first = db.all('sales').reduce((m, s) => (s.date < m ? s.date : m), db.today); p = { ...p, start: linesIn(db, p)[0]?.date < first ? linesIn(db, p)[0].date : first, end: db.today }; }
  return db.memo(`series|${p.start}|${p.end}|${grain}`, ['sales', 'payments', 'returns', 'dailyCollections', 'entries', 'advances', 'payrolls', 'debtPayments', 'transfers', 'settings'], () => {
    const bs = buckets(p, grain, db.cycleDay).map((b) => ({ ...b, sold: 0, received: 0, in: 0, out: 0 }));
    const find = (d: ISODate) => { let a = 0, b = bs.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (bs[m].start <= d) a = m; else b = m - 1; } return bs[a]; };
    if (!bs.length) return bs;
    for (const s of db.all('sales')) if (!s.cancelDate && inPeriod(s.date, p)) find(s.date).sold += saleState(db, s).net;
    for (const l of linesIn(db, p)) { const c = cashSummary([l]), b = find(l.date); b.received += c.received; b.in += c.in; b.out += c.out; }
    return bs;
  });
}

// ── Recorrentes ──
/** Ocorrências têm identificador previsível: dois aparelhos geram a mesma conta, nunca duas. */
export function occurrences(r: Rec, until: ISODate): { id: string; date: ISODate }[] {
  const out: { id: string; date: ISODate }[] = [];
  for (let k = 0; k < 1200; k++) {
    const d = r.freq === 'semanal' ? addDays(r.start, 7 * k) : r.freq === 'quinzenal' ? addDays(r.start, 15 * k) : addMonths(r.start, k * (r.freq === 'anual' ? 12 : 1), +r.start.slice(8, 10));
    if (d > until || (r.end && d > r.end)) break;
    out.push({ id: `rec:${r.id}:${d}`, date: d });
  }
  return out;
}

// ── Projeção ──
/** Próximas semanas: parcelas a vencer, contas previstas e salários. "Provável" aplica a taxa de recebimento dos últimos 90 dias. */
export function projection(db: MemDB, weeks = 8) {
  const start = db.today, back = { start: addDays(start, -90), end: addDays(start, -1) };
  let due = 0, got = 0;
  for (const s of db.all('sales')) for (const i of saleState(db, s).installments) if (inPeriod(i.due, back)) { due += i.net; got += i.paid; }
  const rate = due ? Math.min(1, got / due) : 1;
  const rows = Array.from({ length: weeks }, (_, k) => ({ start: addDays(start, k * 7), end: addDays(start, k * 7 + 6), in: 0, likely: 0, out: 0, balance: 0 }));
  const last = rows[weeks - 1].end, at = (d: ISODate) => rows.find((r) => d <= r.end);
  for (const s of db.all('sales')) for (const i of saleState(db, s).installments) if (i.left && i.due >= start && i.due <= last) at(i.due)!.in += i.left;
  const known = new Set(db.all('entries').map((e) => e.id));
  for (const e of db.all('entries')) if (e.status === 'previsto' && e.date <= last) { const r = e.date < start ? rows[0] : at(e.date)!; if (e.type === 'receita') r.in += e.amount; else r.out += e.amount; }
  for (const r of db.all('recurring')) if (r.active !== false) for (const o of occurrences(r, last)) if (o.date >= start && !known.has(o.id)) { if (r.type === 'receita') at(o.date)!.in += r.amount; else at(o.date)!.out += r.amount; }
  for (const e of db.all('employees')) if (e.active !== false && e.salary) {
    const days: number[] = e.payDays?.length ? e.payDays : [5];
    for (const d of eachDay(start, last)) if (days.some((x) => addMonths(d, 0, x) === d)) at(d)!.out += Math.round(e.salary / days.length);
  }
  let bal = balances(db).total;
  for (const r of rows) { r.likely = Math.round(r.in * rate); bal += r.likely - r.out; r.balance = bal; }
  return { rate, rows };
}

// ── Equipe ──
export function teamRanking(db: MemDB, p: Period) {
  const comm = commissionLines(db);
  return db.all('employees').map((e) => ({
    e, sold: metricValue(db, 'venda_valor', p, [e.id]), sales: metricValue(db, 'venda_qtd', p, [e.id]), ...collectorTotals(db, e.id, p),
    commission: sum(comm, (l) => (l.employeeId === e.id && inPeriod(l.date, p) ? l.earned : 0)),
  }));
}

// ── Fechamentos ──
export const closingId = (type: string, start: ISODate, end: ISODate) => `fech:${type}:${start}:${end}`;
export function closingSnapshot(db: MemDB, p: Period) {
  const d = dashboard(db, p);
  return {
    in: d.in, out: d.out, net: d.net, balance: balances(db, p.end).total, sold: d.sold, count: d.count, received: d.received, expenses: d.expenses, payroll: d.payroll, vales: d.vales,
    refunds: d.refunds, commissions: d.commissions, returns: d.returns, profit: d.profit,
    collectors: db.all('employees').map((e) => ({ id: e.id, name: e.name, ...collectorTotals(db, e.id, p) })).filter((c) => c.received || c.expected),
  };
}
export const locked = (db: MemDB, d: ISODate) => isLocked(db.all('closings'), d);

export function weekMatrix(db: MemDB, p: Period, collectors: Rec[]) {
  const days = eachDay(p.start, p.end), rec = receivedMap(db);
  return { days, rows: collectors.map((c) => { const v = days.map((d) => rec.get(`${c.id}|${d}`) ?? 0); return { c, v, total: sum(v, (x) => x) }; }), weekday };
}
export const previous = (db: MemDB, p: Period) => shiftPeriod(p, -1, db.cycleDay);
export const applyRate = applyBps;
