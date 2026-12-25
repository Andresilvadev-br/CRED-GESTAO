import { isDate } from './dates';

export type Rec = { id: string; [k: string]: any };
export type Module =
  | 'vendas' | 'clientes' | 'produtos' | 'devolucoes' | 'cobrancas' | 'financeiro' | 'fechamentos'
  | 'funcionarios' | 'pagamentos' | 'vales' | 'dividas' | 'metas' | 'ajustes';
type Kind = 'str' | 'text' | 'date' | 'money' | 'signed' | 'int' | 'bps' | 'bool' | 'id' | 'json';
interface TableDef {
  module: Module | 'prefs';
  label: string;
  fields: Record<string, Kind>;
  required?: string[];
  /** Datas que não podem cair em um período fechado. */
  dates?: string[];
  /** Campos que, mudados, alteram o resultado do período da data principal. Sem lista = todos. */
  lock?: string[];
  /** Campos com o funcionário dono do registro (acesso "somente os próprios"). */
  owner?: string[];
}

export const TABLES = {
  settings: { module: 'ajustes', label: 'Configurações', fields: { name: 'str', document: 'str', phone: 'str', address: 'str', logo: 'text', cycleDay: 'int', tz: 'str', stock: 'bool', maxDeductionBps: 'int', onboarded: 'bool' } },
  branches: { module: 'ajustes', label: 'Filial', fields: { name: 'str', city: 'str', active: 'bool' }, required: ['name'] },
  categories: { module: 'ajustes', label: 'Categoria', fields: { kind: 'str', name: 'str', color: 'str', icon: 'str', description: 'text', parentId: 'id', active: 'bool', order: 'int', func: 'str' }, required: ['kind', 'name'] },
  accounts: { module: 'financeiro', label: 'Conta', fields: { name: 'str', type: 'str', opening: 'signed', openingDate: 'date', active: 'bool', main: 'bool' }, required: ['name'] },
  customers: { module: 'clientes', label: 'Cliente', fields: { name: 'str', phone: 'str', document: 'str', address: 'str', district: 'str', city: 'str', collectorId: 'id', branchId: 'id', notes: 'text', active: 'bool' }, required: ['name'], owner: ['collectorId'] },
  products: { module: 'produtos', label: 'Produto', fields: { name: 'str', code: 'str', categoryId: 'id', cost: 'money', price: 'money', supplier: 'str', stockQty: 'int', active: 'bool' }, required: ['name'] },
  stockMoves: { module: 'produtos', label: 'Movimento de estoque', fields: { productId: 'id', qty: 'int', date: 'date', reason: 'str' }, required: ['productId', 'qty', 'date'] },
  sales: {
    module: 'vendas', label: 'Venda',
    fields: { customerId: 'id', items: 'json', discount: 'money', total: 'money', adjust: 'signed', sellerId: 'id', collectorId: 'id', date: 'date', methodId: 'id', mode: 'str', installments: 'json', renegotiations: 'json', commissionBps: 'bps', notes: 'text', categoryId: 'id', branchId: 'id', cancelDate: 'date', cancelReason: 'text', cancelRefund: 'money', cancelAccountId: 'id' },
    required: ['customerId', 'items', 'total', 'date'], dates: ['date', 'cancelDate'], lock: ['date', 'total', 'items', 'discount', 'sellerId'], owner: ['sellerId', 'collectorId'],
  },
  payments: {
    module: 'cobrancas', label: 'Recebimento',
    fields: { saleId: 'id', installmentId: 'id', notDuplicate: 'bool', kind: 'str', amount: 'money', date: 'date', accountId: 'id', methodId: 'id', collectorId: 'id', categoryId: 'id', notes: 'text', reversedAt: 'date', reversedReason: 'text' },
    required: ['saleId', 'amount', 'date'], dates: ['date', 'reversedAt'], lock: ['date', 'amount', 'saleId', 'accountId', 'collectorId'], owner: ['collectorId'],
  },
  dailyCollections: {
    module: 'cobrancas', label: 'Cobrança do dia',
    fields: { collectorId: 'id', date: 'date', amount: 'money', expected: 'money', target: 'money', accountId: 'id', methodId: 'id', notes: 'text' },
    required: ['collectorId', 'date'], dates: ['date'], owner: ['collectorId'],
  },
  returns: {
    module: 'devolucoes', label: 'Devolução',
    fields: { saleId: 'id', items: 'json', amount: 'money', refund: 'money', accountId: 'id', date: 'date', categoryId: 'id', sellerId: 'id', collectorId: 'id', condition: 'str', destination: 'str', restock: 'bool', notes: 'text', files: 'json', canceled: 'bool' },
    required: ['saleId', 'items', 'amount', 'date'], dates: ['date'], owner: ['sellerId', 'collectorId'],
  },
  entries: {
    module: 'financeiro', label: 'Lançamento',
    fields: { type: 'str', amount: 'money', categoryId: 'id', description: 'str', date: 'date', dueDate: 'date', status: 'str', responsibleId: 'id', methodId: 'id', accountId: 'id', branchId: 'id', supplier: 'str', files: 'json', notes: 'text', recurringId: 'id' },
    required: ['type', 'amount', 'date'], dates: ['date'],
  },
  recurring: { module: 'financeiro', label: 'Despesa recorrente', fields: { type: 'str', amount: 'money', categoryId: 'id', description: 'str', freq: 'str', start: 'date', end: 'date', responsibleId: 'id', methodId: 'id', accountId: 'id', branchId: 'id', active: 'bool' }, required: ['amount', 'description', 'freq', 'start'] },
  transfers: { module: 'financeiro', label: 'Transferência', fields: { fromId: 'id', toId: 'id', amount: 'money', date: 'date', notes: 'text' }, required: ['fromId', 'toId', 'amount', 'date'], dates: ['date'] },
  closings: { module: 'fechamentos', label: 'Fechamento', fields: { type: 'str', start: 'date', end: 'date', status: 'str', closedAt: 'str', closedBy: 'str', snapshot: 'json', reopenedAt: 'str', reopenedBy: 'str', reopenReason: 'text', history: 'json', notes: 'text' }, required: ['type', 'start', 'end', 'status'] },
  employees: {
    module: 'funcionarios', label: 'Funcionário',
    fields: { name: 'str', phone: 'str', roleIds: 'json', admission: 'date', salary: 'money', payDays: 'json', rules: 'json', branchId: 'id', notes: 'text', active: 'bool' },
    required: ['name'],
  },
  bonuses: { module: 'pagamentos', label: 'Bonificação', fields: { employeeId: 'id', categoryId: 'id', amount: 'money', date: 'date', description: 'str', goalId: 'id', canceled: 'bool' }, required: ['employeeId', 'amount', 'date'], owner: ['employeeId'] },
  payrolls: {
    module: 'pagamentos', label: 'Pagamento de funcionário',
    fields: { employeeId: 'id', date: 'date', start: 'date', end: 'date', salary: 'money', commissions: 'json', commissionTotal: 'signed', bonuses: 'json', bonusTotal: 'money', advances: 'json', advanceTotal: 'money', debts: 'json', debtTotal: 'money', debtBefore: 'money', debtAfter: 'money', net: 'money', accountId: 'id', methodId: 'id', notes: 'text', reversedAt: 'date', reversedReason: 'text' },
    required: ['employeeId', 'date', 'net'], dates: ['date', 'reversedAt'], lock: ['date', 'net', 'employeeId', 'accountId', 'salary', 'commissions', 'advances', 'debts', 'bonuses'], owner: ['employeeId'],
  },
  advances: {
    module: 'vales', label: 'Vale',
    fields: { employeeId: 'id', categoryId: 'id', amount: 'money', date: 'date', description: 'str', files: 'json', authorizedBy: 'str', bearer: 'str', accountId: 'id', methodId: 'id', canceled: 'bool' },
    required: ['employeeId', 'amount', 'date', 'bearer'], dates: ['date'], owner: ['employeeId'],
  },
  debts: {
    module: 'dividas', label: 'Dívida de funcionário',
    fields: { employeeId: 'id', customerId: 'id', saleId: 'id', product: 'str', categoryId: 'id', reason: 'text', amount: 'money', date: 'date', status: 'str', agreement: 'json', deduct: 'bool', files: 'json', approvedBy: 'str', approvedAt: 'str', history: 'json' },
    required: ['employeeId', 'amount', 'date', 'status'], owner: ['employeeId'],
  },
  debtPayments: { module: 'dividas', label: 'Pagamento de dívida', fields: { debtId: 'id', employeeId: 'id', amount: 'money', date: 'date', accountId: 'id', methodId: 'id', notes: 'text', reversedAt: 'date' }, required: ['debtId', 'amount', 'date'], dates: ['date', 'reversedAt'], lock: ['date', 'amount', 'debtId', 'accountId'], owner: ['employeeId'] },
  goals: { module: 'metas', label: 'Meta', fields: { name: 'str', metric: 'str', target: 'int', employeeIds: 'json', period: 'str', start: 'date', end: 'date', repeat: 'bool', bonus: 'money', active: 'bool' }, required: ['metric', 'target', 'period', 'start'] },
  prefs: { module: 'prefs', label: 'Preferência', fields: { userId: 'id', key: 'str', value: 'json' }, required: ['userId', 'key'] },
} satisfies Record<string, TableDef>;

export type Table = keyof typeof TABLES;
export const TABLE_NAMES = Object.keys(TABLES) as Table[];
export const tableDef = (t: Table): TableDef => TABLES[t];

const MAX = 1e13;
const isInt = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && Math.abs(v) < MAX;
const okKind: Record<Kind, (v: any) => boolean> = {
  str: (v) => typeof v === 'string' && v.length <= 500,
  text: (v) => typeof v === 'string' && v.length <= 400_000,
  date: isDate,
  money: (v) => isInt(v) && v >= 0,
  signed: isInt,
  int: isInt,
  bps: (v) => isInt(v) && v >= 0 && v <= 10000,
  bool: (v) => typeof v === 'boolean',
  id: (v) => typeof v === 'string' && /^[\w:.|-]{1,120}$/.test(v),
  json: (v) => typeof v === 'object' && JSON.stringify(v).length <= 1_500_000,
};

/** Confere tipos e campos conhecidos de uma alteração. Devolve a mensagem de erro ou null. */
export function checkShape(table: Table, patch: Record<string, unknown>): string | null {
  const def = tableDef(table);
  for (const [k, v] of Object.entries(patch)) {
    const kind = def.fields[k];
    if (!kind) return `Campo desconhecido: ${k}`;
    if (v !== null && !okKind[kind](v)) return `Valor inválido em ${k}`;
  }
  return null;
}
