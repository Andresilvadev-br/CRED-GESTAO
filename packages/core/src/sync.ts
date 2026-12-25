import { isAdmin, canDelete, canDo, canEdit, levelOf, Member, owns } from './perms';
import { checkShape, Rec, Table, TABLES, tableDef } from './schema';
import { ISODate } from './dates';

/** Uma alteração: só os campos que mudaram, com o relógio de quando mudaram. */
export interface Op { id: string; table: Table; rec: string; patch: Record<string, any>; clock: string; group: string; del?: boolean; at: string }

/**
 * Relógio lógico híbrido. Textos comparáveis: milissegundos + contador + dispositivo.
 * Garante ordem mesmo com relógios levemente diferentes entre aparelhos.
 */
export class Clock {
  private ms = 0; private n = 0;
  constructor(private device: string, private now = () => Date.now()) {}
  tick() {
    const t = this.now();
    if (t > this.ms) { this.ms = t; this.n = 0; } else this.n++;
    return Clock.make(this.ms, this.n, this.device);
  }
  see(clock: string) {
    const ms = parseInt(clock.slice(0, 9), 36), n = parseInt(clock.slice(10, 14), 36);
    if (ms > this.ms) { this.ms = ms; this.n = n; } else if (ms === this.ms) this.n = Math.max(this.n, n);
  }
  static make = (ms: number, n: number, dev: string) => `${ms.toString(36).padStart(9, '0')}-${n.toString(36).padStart(4, '0')}-${dev}`;
  static ms = (c: string) => parseInt(c.slice(0, 9), 36);
}
export const CLOCK_RE = /^[0-9a-z]{9}-[0-9a-z]{4}-[\w-]{1,40}$/;

/** Junta campo a campo: vence a alteração mais recente de cada campo, então edições em campos diferentes convivem. */
export function mergeOp(cur: Rec | undefined, op: Pick<Op, 'rec' | 'patch' | 'clock' | 'del'>): Rec {
  const next: Rec = cur ? { ...cur, _c: { ...cur._c } } : { id: op.rec, _c: {} };
  const patch = op.del === undefined ? op.patch : { ...op.patch, _del: op.del };
  for (const [k, v] of Object.entries(patch)) {
    if (next._c[k] && next._c[k] >= op.clock) continue;
    next._c[k] = op.clock;
    if (v === null || v === undefined || (k === '_del' && !v)) delete next[k]; else next[k] = v;
  }
  return next;
}

export const isLocked = (closings: Rec[], d: ISODate | undefined | null) =>
  !!d && closings.some((c) => c.status === 'fechado' && !c._del && d >= c.start && d <= c.end);

const ENUMS: Partial<Record<Table, Record<string, string[]>>> = {
  entries: { type: ['receita', 'despesa'], status: ['pago', 'previsto', 'cancelado'] },
  advances: { bearer: ['empresa', 'descontavel'] },
  debts: { status: ['analise', 'aguardando', 'aprovada', 'contestada', 'cancelada'] },
  closings: { status: ['fechado', 'reaberto'] },
};
export interface OpContext { member: Member; closings: Rec[]; get: (t: Table, id: string) => Rec | undefined;
  /** Versão guardada mesmo quando o registro foi excluído; necessária para restaurar. */
  raw?: (t: Table, id: string) => Rec | undefined }

/**
 * Regras que valem igual no aparelho (resposta imediata) e no servidor (palavra final).
 * Devolve o motivo da recusa ou null.
 */
export function checkOp(ctx: OpContext, op: Op): string | null {
  const { member } = ctx;
  if (!Object.hasOwn(TABLES, op.table)) return 'Tipo de registro desconhecido';
  const def = tableDef(op.table);
  if (!/^[\w:.|-]{1,120}$/.test(op.rec) || !CLOCK_RE.test(op.clock)) return 'Alteração malformada';
  const shape = checkShape(op.table, op.patch);
  if (shape) return shape;
  const stored = ctx.raw?.(op.table, op.rec), before = ctx.get(op.table, op.rec);
  const after = mergeOp(stored ?? before, op);

  if (def.module === 'prefs') return after.userId === member.userId && (!before || before.userId === member.userId) ? null : 'Preferência de outro usuário';
  // Permissões
  const viaVendas = op.table === 'payments' && canEdit(member, 'vendas');
  if (!canEdit(member, def.module) && !viaVendas) return 'Seu acesso não permite alterar este módulo';
  if (levelOf(member, def.module) === 'proprios' && !viaVendas && !((!before || owns(member, op.table, before)) && owns(member, op.table, after)))
    return 'Seu acesso permite alterar somente os seus registros';
  if (op.del && !canDelete(member, def.module)) return 'Seu acesso não permite excluir';
  if (op.table === 'settings' && !isAdmin(member.role)) return 'Somente o administrativo altera os dados da empresa';
  if (op.table === 'closings') {
    if (after.status === 'fechado' && before?.status !== 'fechado' && !canDo(member, 'fechar')) return 'Seu acesso não permite fechar períodos';
    if (before?.status === 'fechado' && (op.del || after.status !== 'fechado') && !canDo(member, 'reabrir')) return 'Seu acesso não permite reabrir períodos';
    if (before?.status === 'fechado' && after.status === 'fechado' && !op.del && ('start' in op.patch || 'end' in op.patch || 'snapshot' in op.patch)) return 'Reabra o período antes de alterar';
  }
  if (op.del) {
    if (['sales', 'payments', 'payrolls', 'debtPayments'].includes(op.table)) return 'Use cancelamento ou estorno: este registro não pode ser apagado';
  } else {
    for (const f of def.required ?? []) if (after[f] === undefined || after[f] === null || after[f] === '') return `Preencha o campo obrigatório (${f})`;
    for (const [f, allowed] of Object.entries(ENUMS[op.table] ?? {})) if (after[f] !== undefined && !allowed.includes(after[f])) return `Valor inválido em ${f}`;
  }
  // Período fechado
  if (def.dates) {
    const main = def.dates[0];
    const touches = op.del || !before || Object.keys(op.patch).some((k) => (!def.lock || def.lock.includes(k)) && JSON.stringify(before[k]) !== JSON.stringify(after[k]));
    if (touches && (isLocked(ctx.closings, before?.[main]) || isLocked(ctx.closings, after[main]))) return 'Este período está fechado. Reabra o fechamento para alterar';
    for (const d of def.dates.slice(1)) if (d in op.patch && after[d] !== before?.[d] && isLocked(ctx.closings, after[d] ?? before?.[d])) return 'A data escolhida está em um período fechado';
  }
  if (op.del) return null;
  // Coerência financeira
  if (['payments', 'transfers', 'debtPayments', 'advances', 'entries'].includes(op.table) && !(after.amount > 0)) return 'O valor precisa ser maior que zero';
  if (op.table === 'transfers' && after.fromId === after.toId) return 'Escolha duas contas diferentes';
  if (op.table === 'sales') {
    if (!Array.isArray(after.items) || !after.items.length) return 'Inclua ao menos um produto';
    if (!(after.total > 0)) return 'O valor da venda precisa ser maior que zero';
    const gross = after.items.reduce((s: number, i: any) => s + i.qty * i.price, 0);
    if (gross - (after.discount ?? 0) !== after.total) return 'O total não confere com os produtos';
    const plan = (after.installments ?? []).reduce((s: number, i: any) => s + i.amount, 0);
    if (plan > after.total + (after.adjust ?? 0)) return 'As parcelas somam mais que o total da venda';
  }
  if (op.table === 'payments' && !ctx.get('sales', after.saleId)) return 'Venda não encontrada';
  if (op.table === 'returns') {
    if (!ctx.get('sales', after.saleId)) return 'Venda não encontrada';
    if ((after.refund ?? 0) > after.amount) return 'O reembolso não pode passar do valor devolvido';
  }
  if (op.table === 'debts') {
    const approving = after.status === 'aprovada' && before?.status !== 'aprovada';
    if (approving) {
      if (!canDo(member, 'aprovarDividas')) return 'Somente o administrativo aprova dívidas de funcionários';
      if (!after.reason?.trim()) return 'Descreva o motivo antes de aprovar';
      if (!after.files?.length) return 'Anexe a documentação antes de aprovar';
    }
    if (before?.status === 'aprovada' && !canDo(member, 'aprovarDividas') && ['amount', 'employeeId', 'deduct', 'agreement', 'status'].some((k) => k in op.patch)) return 'Dívida aprovada: somente o administrativo altera';
  }
  if (op.table === 'debtPayments' && ctx.get('debts', after.debtId)?.status !== 'aprovada') return 'A dívida ainda não foi aprovada';
  if (op.table === 'payrolls') {
    const net = (after.salary ?? 0) + (after.commissionTotal ?? 0) + (after.bonusTotal ?? 0) - (after.advanceTotal ?? 0) - (after.debtTotal ?? 0);
    if (net !== after.net) return 'O valor líquido não confere com os itens';
    for (const d of after.debts ?? []) {
      const debt = ctx.get('debts', d.id);
      if (!before && (debt?.status !== 'aprovada' || !debt.deduct)) return 'Há desconto de dívida sem autorização';
    }
  }
  return null;
}

/** Registros que a checagem precisa consultar além do próprio (o servidor busca antes, de uma vez). */
export const refsOf = (op: Op): [Table, string][] => {
  const p = op.patch, out: [Table, string][] = [[op.table, op.rec]];
  if (p.saleId && (op.table === 'payments' || op.table === 'returns')) out.push(['sales', p.saleId]);
  if (p.debtId && op.table === 'debtPayments') out.push(['debts', p.debtId]);
  if (op.table === 'payrolls') for (const d of Array.isArray(p.debts) ? p.debts : []) if (typeof d?.id === 'string') out.push(['debts', d.id]);
  return out;
};
