import { describe, expect, it } from 'vitest';
import * as c from '../src/index';

const newDb = (today = '2026-03-20') => { const db = new c.MemDB(); db.today = today; for (const r of c.initialRecords({ name: 'Teste', date: '2026-01-01' })) db.set(r.table, { id: r.id, ...r.data }); return db; };
let seq = 0; const id = () => `x${++seq}`;
const put = (db: c.MemDB, t: c.Table, r: any) => { const o = { id: r.id ?? id(), ...r }; db.set(t, o); return o; };
const sale = (db: c.MemDB, o: any = {}) => put(db, 'sales', {
  customerId: 'c1', sellerId: 'v1', collectorId: 'k1', date: '2026-01-10', total: 300000, items: [{ productId: 'p1', name: 'Sofá', qty: 1, price: 300000, cost: 120000 }],
  installments: c.buildPlan(250000, 5, '2026-02-10', 'mensal', id), ...o });
const pay = (db: c.MemDB, s: any, amount: number, date: string, o: any = {}) => put(db, 'payments', { saleId: s.id, amount, date, collectorId: 'k1', kind: 'parcela', accountId: 'caixa', ...o });

describe('dinheiro', () => {
  it('lê formatos brasileiros e do Excel sem erro de ponto flutuante', () => {
    expect(['1.234,56', 'R$ 1.234,5', '1234.56', '1.234', '1,005', '0,1', '-10,00', '1,234.56'].map(c.parseBRL)).toEqual([123456, 123450, 123456, 123400, 101, 10, -1000, 123456]);
    expect(['', 'abc', '1,2,3x'].map(c.parseBRL)).toEqual([null, null, null]);
  });
  it('parcelas somam exatamente o total', () => {
    for (const [t, n] of [[10000, 3], [99999, 7], [1, 12], [300001, 10]]) expect(c.sum(c.splitCents(t, n), (x) => x)).toBe(t);
    expect(c.splitCents(10000, 3)).toEqual([3334, 3333, 3333]);
  });
});

describe('ciclo financeiro', () => {
  it('vai do dia 5 ao dia 4, em quatro semanas', () => {
    const w = c.cycleWeeks('2026-01-20');
    expect(w.map((x) => [x.start, x.end])).toEqual([['2026-01-05', '2026-01-11'], ['2026-01-12', '2026-01-18'], ['2026-01-19', '2026-01-25'], ['2026-01-26', '2026-02-04']]);
    expect(c.cycleOf('2026-02-04').start).toBe('2026-01-05');
    expect(c.cycleOf('2026-02-05').start).toBe('2026-02-05');
  });
  it('cobre todos os dias uma única vez em meses de 28, 29, 30 e 31 dias', () => {
    for (const start of [1, 5, 15, 28]) {
      let prev = '';
      for (const d of c.eachDay('2027-12-01', '2029-03-31')) {
        const hits = c.cycleWeeks(d, start).filter((w) => d >= w.start && d <= w.end);
        expect(hits).toHaveLength(1);
        const cy = c.cycleOf(d, start);
        if (prev && cy.start !== prev) expect(d).toBe(cy.start);
        prev = cy.start;
      }
    }
    expect(c.cycleWeeks('2027-02-10')[3]).toMatchObject({ start: '2027-02-26', end: '2027-03-04' });
    expect(c.cycleWeeks('2028-02-10')[3]).toMatchObject({ start: '2028-02-26', end: '2028-03-04' });
  });
  it('avança e volta períodos', () => {
    const p = c.cycleOf('2026-03-20');
    expect(c.shiftPeriod(p, -1).start).toBe('2026-02-05');
    expect(c.shiftPeriod(c.periodOf('mes', '2026-03-31'), -1).end).toBe('2026-02-28');
  });
});

describe('vendas e crediário', () => {
  it('venda de R$ 3.000 parcelada não vira entrada de R$ 3.000', () => {
    const db = newDb(), s = sale(db); pay(db, s, 50000, '2026-01-10', { kind: 'entrada' });
    const d = c.dashboard(db, c.periodOf('mes', '2026-01-10'));
    expect(d.sold).toBe(300000); expect(d.in).toBe(50000); expect(d.received).toBe(50000);
    expect(c.saleState(db, s)).toMatchObject({ balance: 250000, overdue: 100000, status: 'atrasada', downLeft: 0 });
  });
  it('pagamento parcial, antecipação e excedente seguem para a próxima parcela', () => {
    const db = newDb(), s = sale(db), [a, b] = s.installments;
    pay(db, s, 50000, '2026-01-10', { kind: 'entrada' });
    pay(db, s, 20000, '2026-02-10', { installmentId: a.id });
    expect(c.saleState(db, s).installments[0]).toMatchObject({ paid: 20000, left: 30000, status: 'vencida' });
    pay(db, s, 45000, '2026-02-12', { installmentId: a.id });
    const st = c.saleState(db, s);
    expect(st.installments[0].status).toBe('paga'); expect(st.installments.find((i) => i.id === b.id)!.paid).toBe(15000);
    expect(st.balance).toBe(300000 - 115000);
  });
  it('devolução parcial abate das últimas parcelas e o reembolso sai do caixa', () => {
    const db = newDb(), s = sale(db); pay(db, s, 50000, '2026-01-10', { kind: 'entrada' });
    put(db, 'returns', { saleId: s.id, items: [], amount: 120000, refund: 0, date: '2026-02-01' });
    let st = c.saleState(db, s);
    expect(st.net).toBe(180000); expect(st.balance).toBe(130000);
    expect(st.installments.map((i) => i.net)).toEqual([50000, 50000, 30000, 0, 0]);
    put(db, 'returns', { saleId: s.id, items: [], amount: 180000, refund: 50000, date: '2026-02-02' });
    st = c.saleState(db, s);
    expect(st).toMatchObject({ net: 0, balance: 0, received: 0, overpaid: 0, status: 'devolvida' });
    expect(c.dashboard(db, c.periodOf('mes', '2026-02-02')).out).toBe(50000);
  });
  it('renegociação preserva o que foi pago e o novo saldo', () => {
    const db = newDb(), s = sale(db); pay(db, s, 50000, '2026-01-10', { kind: 'entrada' }); pay(db, s, 70000, '2026-02-10', { installmentId: s.installments[0].id });
    const st = c.saleState(db, s);
    const r = c.renegotiate(st, 200000, 10, '2026-04-10', 'mensal', id, { date: '2026-03-20', by: 'Ana' });
    db.set('sales', { ...s, ...r });
    const n = c.saleState(db, db.get('sales', s.id)!);
    expect(n.balance).toBe(200000); expect(n.received).toBe(120000); expect(n.total).toBe(320000); expect(n.sale.total).toBe(300000); expect(n.overdue).toBe(0);
  });
  it('renegociação depois de devolução mantém o saldo negociado', () => {
    const db = newDb(), s = sale(db); pay(db, s, 50000, '2026-01-10', { kind: 'entrada' });
    put(db, 'returns', { saleId: s.id, items: [], amount: 70000, refund: 0, date: '2026-02-01' });
    const st = c.saleState(db, s); expect(st.balance).toBe(180000);
    db.set('sales', { ...s, ...c.renegotiate(st, 180000, 6, '2026-04-01', 'mensal', id, { date: '2026-03-20', by: 'Ana' }) });
    const n = c.saleState(db, db.get('sales', s.id)!);
    expect(n.balance).toBe(180000); expect(n.installments.filter((i) => i.left).length).toBe(6);
  });
  it('cancelamento zera o saldo e estorno devolve a parcela ao aberto', () => {
    const db = newDb(), s = sale(db), p = pay(db, s, 50000, '2026-02-10', { installmentId: s.installments[0].id });
    db.set('payments', { ...p, reversedAt: '2026-02-15' });
    expect(c.saleState(db, s).installments[0].paid).toBe(0);
    expect(c.dashboard(db, c.periodOf('mes', '2026-02-10'))).toMatchObject({ in: 0, received: 0 });
    db.set('sales', { ...s, cancelDate: '2026-02-20' });
    expect(c.saleState(db, db.get('sales', s.id)!)).toMatchObject({ balance: 0, status: 'cancelada' });
    expect(c.expectedMap(db).size).toBe(0);
  });
});

describe('cobranças e conciliação', () => {
  it('consolidado e parcelas do mesmo dia nunca somam duas vezes', () => {
    const db = newDb(), s = sale(db);
    put(db, 'dailyCollections', { id: 'k1|2026-02-10', collectorId: 'k1', date: '2026-02-10', amount: 80000, accountId: 'caixa' });
    const total = () => c.cashSummary(c.linesIn(db, c.periodOf('mes', '2026-02-10'))).received;
    expect(total()).toBe(80000);
    pay(db, s, 50000, '2026-02-10', { installmentId: s.installments[0].id });
    expect(total()).toBe(80000);
    expect(c.collectorDay(db, 'k1', '2026-02-10')).toMatchObject({ received: 80000, unidentified: 30000, expected: 50000, pending: 0 });
    pay(db, s, 40000, '2026-02-10', { installmentId: s.installments[1].id });
    expect(total()).toBe(90000);
    expect(c.collectorDay(db, 'k1', '2026-02-10').divergence).toBe(10000);
  });
  it('estorno posterior com consolidado não reaparece como dinheiro novo', () => {
    const db = newDb(), s = sale(db);
    put(db, 'dailyCollections', { id: 'k1|2026-02-10', collectorId: 'k1', date: '2026-02-10', amount: 50000, accountId: 'caixa' });
    const p = pay(db, s, 50000, '2026-02-10', { installmentId: s.installments[0].id });
    db.set('payments', { ...p, reversedAt: '2026-02-12' });
    expect(c.cashSummary(c.linesIn(db, c.periodOf('mes', '2026-02-10'))).in).toBe(0);
  });
  it('aponta o mesmo recebimento lançado em dois aparelhos', () => {
    const db = newDb(), s = sale(db), i = s.installments[0].id;
    pay(db, s, 50000, '2026-02-10', { installmentId: i }); pay(db, s, 50000, '2026-02-10', { installmentId: i });
    expect(c.reconciliation(db, c.periodOf('mes', '2026-02-10')).duplicates).toHaveLength(1);
  });
});

describe('caixa', () => {
  it('transferência entre contas não é receita nem despesa', () => {
    const db = newDb(); put(db, 'transfers', { fromId: 'caixa', toId: 'banco', amount: 10000, date: '2026-03-01' });
    const p = c.periodOf('mes', '2026-03-01'), s = c.cashSummary(c.linesIn(db, p));
    expect(s).toMatchObject({ in: 0, out: 0, net: 0 }); expect(c.balances(db).total).toBe(0);
    expect(c.balances(db).byAccount.get('banco')).toBe(10000);
  });
  it('lucro só aparece com custo registrado e não conta mercadoria duas vezes', () => {
    const db = newDb(); sale(db, { date: '2026-03-02', items: [{ productId: 'p', name: 'a', qty: 1, price: 300000 }] });
    const p = c.periodOf('mes', '2026-03-02');
    expect(c.dashboard(db, p).profit).toBeNull();
    sale(db, { date: '2026-03-03' });
    put(db, 'entries', { type: 'despesa', amount: 90000, categoryId: 'cat:despesa:mercadorias', date: '2026-03-04', status: 'pago' });
    put(db, 'entries', { type: 'despesa', amount: 10000, categoryId: 'cat:despesa:aluguel', date: '2026-03-04', status: 'pago' });
    expect(c.dashboard(db, p).profit).toBe(300000 - 120000 - 10000);
  });
});

describe('comissões', () => {
  const setup = (rule: any) => { const db = newDb(); put(db, 'employees', { id: 'v1', name: 'Vera', salary: 150000, payDays: [5], rules: [{ from: '2026-01-01', ...rule }] }); put(db, 'employees', { id: 'k1', name: 'Caio', rules: [{ from: '2026-01-01', collectBps: 500 }] }); return db; };
  const of = (db: c.MemDB, e: string) => c.commissionSummary(db, c.commissionLines(db).filter((l) => l.employeeId === e));
  it('respeita o momento escolhido: venda, recebimento ou quitação', () => {
    for (const [trigger, now, forecast] of [['venda', 15000, 0], ['recebimento', 2500, 12500], ['quitacao', 0, 15000]] as const) {
      const db = setup({ saleBps: 500, trigger }), s = sale(db); pay(db, s, 50000, '2026-01-10', { kind: 'entrada' });
      expect(of(db, 'v1')).toMatchObject({ gerada: now, prevista: forecast });
    }
  });
  it('recebida em partes fecha com o total, sem perder centavo', () => {
    const db = setup({ saleBps: 333 }), s = sale(db);
    for (const a of [33333, 66667, 100001, 99999]) pay(db, s, a, '2026-03-01');
    expect(of(db, 'v1').gerada).toBe(c.applyBps(300000, 333));
  });
  it('percentual por produto, categoria e progressivo', () => {
    let db = setup({ saleBps: 100, trigger: 'venda', products: [{ id: 'p1', bps: 1000 }] }); sale(db);
    expect(of(db, 'v1').gerada).toBe(30000);
    db = setup({ saleBps: 100, trigger: 'venda', saleTiers: [{ min: 500000, bps: 300 }] }); sale(db);
    expect(of(db, 'v1').gerada).toBe(3000); sale(db); expect(of(db, 'v1').gerada).toBe(18000);
  });
  it('mudar a regra não altera o passado', () => {
    const db = setup({ saleBps: 100, trigger: 'venda' }); sale(db);
    const e = db.get('employees', 'v1')!; db.set('employees', { ...e, rules: [...e.rules, { from: '2026-03-01', saleBps: 900, trigger: 'venda' }] });
    expect(of(db, 'v1').gerada).toBe(3000);
  });
  it('quem cobra e vende recebe pelas duas atividades', () => {
    const db = newDb(); put(db, 'employees', { id: 'k1', name: 'Caio', rules: [{ from: '2026-01-01', collectBps: 500, saleBps: 200, trigger: 'venda' }] });
    const s = sale(db, { sellerId: 'k1' }); pay(db, s, 50000, '2026-02-10', { installmentId: s.installments[0].id });
    expect(of(db, 'k1').gerada).toBe(6000 + 2500);
  });
  it('devolução depois do pagamento vira estorno no acerto seguinte', () => {
    const db = setup({ saleBps: 500, trigger: 'venda' }), s = sale(db);
    const d = c.payrollDraft(db, 'v1', '2026-03-05'); expect(d.commissions[0].amount).toBe(15000);
    put(db, 'payrolls', { employeeId: 'v1', date: '2026-03-05', net: 165000, salary: 150000, commissions: d.commissions, commissionTotal: 15000 });
    expect(of(db, 'v1')).toMatchObject({ paga: 15000, disponivel: 0, pendente: 0 });
    put(db, 'returns', { saleId: s.id, items: [], amount: 300000, date: '2026-03-10' });
    expect(of(db, 'v1').estornada).toBe(15000);
    expect(c.payrollDraft(db, 'v1', '2026-04-05').commissions[0].amount).toBe(-15000);
  });
});

describe('vales, dívidas e pagamento', () => {
  it('vale descontado não duplica despesa', () => {
    const db = newDb('2026-03-05'); put(db, 'employees', { id: 'e', name: 'Eva', salary: 200000, payDays: [5] });
    put(db, 'advances', { id: 'a', employeeId: 'e', amount: 50000, date: '2026-03-01', bearer: 'descontavel' });
    put(db, 'advances', { id: 'b', employeeId: 'e', amount: 3000, date: '2026-03-01', bearer: 'empresa' });
    const d = c.payrollDraft(db, 'e', '2026-03-05'); expect(d.advances).toHaveLength(1);
    put(db, 'payrolls', { employeeId: 'e', date: '2026-03-05', salary: 200000, advances: d.advances, advanceTotal: 50000, net: 150000 });
    expect(c.dashboard(db, c.periodOf('mes', '2026-03-05')).out).toBe(203000);
    expect(c.advanceState(db, db.get('advances', 'a')!).status).toBe('compensado');
    expect(c.payrollDraft(db, 'e', '2026-04-05').advances).toHaveLength(0);
  });
  it('dívida só é cobrada depois de aprovada e não conta como recebida antes de quitar', () => {
    const db = newDb(); put(db, 'employees', { id: 'e', name: 'Eva', salary: 200000 });
    const d = put(db, 'debts', { employeeId: 'e', amount: 90000, date: '2026-02-01', status: 'analise', deduct: true });
    expect(c.debtBalance(db)).toBe(0); expect(c.payrollDraft(db, 'e', '2026-03-05').debts).toHaveLength(0);
    db.set('debts', { ...d, status: 'aprovada' });
    expect(c.debtBalance(db)).toBe(90000); expect(c.balances(db).total).toBe(0);
    expect(c.payrollDraft(db, 'e', '2026-03-05').debts[0].amount).toBe(60000); // limite padrão de 30%
    put(db, 'debtPayments', { debtId: d.id, amount: 40000, date: '2026-03-01', accountId: 'caixa' });
    expect(c.debtState(db, db.get('debts', d.id)!)).toMatchObject({ left: 50000, status: 'parcial' }); expect(c.balances(db).total).toBe(40000);
  });
});

describe('metas e recorrentes', () => {
  it('metas separadas de venda e cobrança', () => {
    const db = newDb(); put(db, 'employees', { id: 'k1', name: 'Caio' }); const s = sale(db, { date: '2026-03-06', sellerId: 'k1' });
    pay(db, s, 50000, '2026-03-10', { installmentId: s.installments[0].id });
    const g = (metric: string, target: number) => c.goalState(db, { id: 'g', metric, target, employeeIds: ['k1'], period: 'ciclo', start: '2026-01-05', repeat: true });
    expect(g('venda_valor', 600000).pct).toBe(0.5); expect(g('cob_valor', 50000).hit).toBe(true); expect(g('cob_percentual', 10000).done).toBe(10000); expect(g('cob_parcelas', 2).done).toBe(1);
  });
  it('conta fixa no dia 31 cai no último dia dos meses curtos', () => {
    expect(c.occurrences({ id: 'r', start: '2026-01-31', freq: 'mensal' }, '2026-04-30').map((o) => o.date)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  });
});

describe('sincronização e permissões', () => {
  const m = (role: c.Role, more: any = {}): c.Member => ({ userId: 'u', role, perms: null, employeeId: null, ...more });
  const op = (table: c.Table, rec: string, patch: any, clock: string, del?: boolean): c.Op => ({ id: id(), table, rec, patch, clock, group: 'g', del, at: '' });
  const K = (n: number, d = 'a') => c.Clock.make(1_800_000_000_000 + n, 0, d);
  it('edições em campos diferentes convivem e a ordem de chegada não importa', () => {
    const a = op('customers', 'c', { phone: '1' }, K(1, 'a')), b = op('customers', 'c', { city: 'Recife' }, K(2, 'b')), d = op('customers', 'c', { phone: '2' }, K(3, 'b'));
    const run = (l: c.Op[]) => l.reduce((r: any, o) => c.mergeOp(r, o), { id: 'c', name: 'Z', _c: {} });
    expect(run([a, b, d])).toEqual(run([d, a, b])); expect(run([d, a, b])).toMatchObject({ name: 'Z', phone: '2', city: 'Recife' });
    expect(run([a, a, a])).toEqual(run([a]));
  });
  it('relógio nunca volta', () => { let t = 100; const k = new c.Clock('a', () => t); const x = k.tick(); t = 50; expect(k.tick() > x).toBe(true); k.see(K(9)); expect(k.tick() > K(9)).toBe(true); });
  const ctx = (member: c.Member, db: c.MemDB): c.OpContext => ({ member, closings: db.all('closings'), get: (t, i) => db.get(t, i) });
  it('período fechado bloqueia mudanças, mas aceita estorno em data aberta', () => {
    const db = newDb(), s = sale(db), p = pay(db, s, 50000, '2026-02-10');
    put(db, 'closings', { type: 'ciclo', start: '2026-02-05', end: '2026-03-04', status: 'fechado' });
    const x = ctx(m('proprietario'), db);
    expect(c.checkOp(x, op('payments', p.id, { amount: 1 }, K(1)))).toMatch(/fechado/);
    expect(c.checkOp(x, op('payments', 'novo', { saleId: s.id, amount: 1, date: '2026-02-20' }, K(1)))).toMatch(/fechado/);
    expect(c.checkOp(x, op('payments', p.id, { reversedAt: '2026-02-20' }, K(1)))).toMatch(/fechado/);
    expect(c.checkOp(x, op('payments', p.id, { reversedAt: '2026-03-20' }, K(1)))).toBeNull();
    expect(c.checkOp(x, op('payments', 'novo', { saleId: s.id, amount: 1, date: '2026-03-05' }, K(1)))).toBeNull();
  });
  it('administrativo pode tudo; demais usam tudo menos o que é exclusivo dele', () => {
    const db = newDb(), adm = ctx(m('administrador'), db), v = ctx(m('vendedor'), db);
    expect(c.checkOp(v, op('customers', 'n', { name: 'Zé' }, K(1)))).toBeNull();
    expect(c.checkOp(v, op('settings', 'company', { cycleDay: 1 }, K(1)))).toBeTruthy(); expect(c.checkOp(adm, op('settings', 'company', { cycleDay: 1 }, K(1)))).toBeNull();
    expect(c.canDo(m('financeiro'), 'usuarios')).toBe(false); expect(c.canDo(m('financeiro'), 'reabrir')).toBe(false);
  });
  it('acesso só aos próprios registros esconde o resto e tira dados sensíveis', () => {
    const perms: c.Perms = { modules: { ...c.defaultPerms('cobrador').modules, cobrancas: 'proprios', vendas: 'nenhum', funcionarios: 'nenhum' }, specials: [] };
    const me = m('personalizado', { perms, employeeId: 'k1' });
    expect(c.visible(me, 'dailyCollections', { id: '1', collectorId: 'k2' })).toBeNull(); expect(c.visible(me, 'dailyCollections', { id: '1', collectorId: 'k1' })).toBeTruthy();
    expect(c.visible(me, 'employees', { id: 'e', name: 'Eva', salary: 1 })).toEqual({ id: 'e', name: 'Eva' });
    const db = newDb(); expect(c.checkOp(ctx(me, db), op('dailyCollections', 'z', { collectorId: 'k2', date: '2026-03-01' }, K(1)))).toMatch(/seus registros/);
  });
  it('registro excluído pode ser restaurado inteiro', () => {
    const e = { id: 'e', type: 'despesa', amount: 100, date: '2026-01-10', _del: true, _c: { _del: K(1) } }, x: c.OpContext = { member: m('proprietario'), closings: [], get: () => undefined, raw: () => e };
    expect(c.checkOp(x, op('entries', 'e', {}, K(2), false))).toBeNull(); expect(c.mergeOp(e, op('entries', 'e', {}, K(2), false))._del).toBeUndefined();
  });
  it('dívida exige motivo, documento e aprovação do administrativo', () => {
    const db = newDb(); put(db, 'debts', { id: 'd', employeeId: 'e', amount: 1, date: '2026-01-01', status: 'aguardando', reason: 'x' });
    const ok = op('debts', 'd', { status: 'aprovada' }, K(1));
    expect(c.checkOp(ctx(m('proprietario'), db), ok)).toMatch(/documentação/);
    db.set('debts', { ...db.get('debts', 'd')!, files: [{ id: 'f' }] });
    expect(c.checkOp(ctx(m('proprietario'), db), ok)).toBeNull(); expect(c.checkOp(ctx(m('financeiro'), db), ok)).toMatch(/administrativo/);
  });
  it('recusa campos desconhecidos, valores quebrados e exclusão de recebimento', () => {
    const db = newDb(), x = ctx(m('proprietario'), db);
    expect(c.checkOp(x, op('entries', 'e', { type: 'despesa', amount: 1.5, date: '2026-01-01' }, K(1)))).toMatch(/inválido/);
    expect(c.checkOp(x, op('entries', 'e', { hack: 1 }, K(1)))).toMatch(/desconhecido/);
    const p = pay(db, sale(db), 1, '2026-02-10'); expect(c.checkOp(x, op('payments', p.id, {}, K(1), true))).toMatch(/estorno/);
  });
});

describe('desempenho', () => {
  it('cinco anos de movimento (200 mil registros) respondem rápido', () => {
    const db = newDb('2026-03-20');
    for (let e = 0; e < 12; e++) put(db, 'employees', { id: `e${e}`, name: `E${e}`, rules: [{ from: '2020-01-01', saleBps: 300, collectBps: 500 }] });
    for (let i = 0; i < 18000; i++) {
      const date = c.addDays('2021-03-20', i % 1826), s = sale(db, { id: `s${i}`, date, sellerId: `e${i % 6}`, collectorId: `e${6 + (i % 6)}`, installments: c.buildPlan(300000, 10, c.addDays(date, 30), 'mensal', id) });
      s.installments.forEach((x: any) => { if (x.due < '2026-03-20') put(db, 'payments', { saleId: s.id, installmentId: x.id, amount: 30000, date: x.due, collectorId: s.collectorId, kind: 'parcela' }); });
    }
    let t = performance.now(); c.dashboard(db, c.cycleOf('2026-03-20')); c.projection(db); const cold = performance.now() - t;
    const s = db.get('sales', 's17000')!; pay(db, s, 100, '2026-03-20');
    t = performance.now(); c.dashboard(db, c.cycleOf('2026-03-20')); const warm = performance.now() - t;
    console.log('recebimentos', db.all('payments').length, 'primeiro cálculo', Math.round(cold), 'ms; após um lançamento', Math.round(warm), 'ms');
    expect(warm).toBeLessThan(2500);
  });
});
