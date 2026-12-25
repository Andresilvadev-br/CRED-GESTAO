import type { Module, Rec, Table } from './schema';
import { tableDef } from './schema';

export type Role = 'proprietario' | 'administrador' | 'financeiro' | 'vendedor' | 'cobrador' | 'funcionario' | 'personalizado';
export type Level = 'nenhum' | 'proprios' | 'ver' | 'editar' | 'total';
/** Ações que não dependem só do módulo. */
export type Special = 'usuarios' | 'aprovarDividas' | 'fechar' | 'reabrir' | 'exportar' | 'auditoria' | 'restaurar';
export interface Perms { modules: Record<Module, Level>; specials: Special[] }
export interface Member { userId: string; role: Role; perms: Perms | null; employeeId: string | null; name?: string }

export const ROLE_LABEL: Record<Role, string> = {
  proprietario: 'Proprietário', administrador: 'Administrador', financeiro: 'Financeiro', vendedor: 'Vendedor',
  cobrador: 'Cobrador', funcionario: 'Funcionário', personalizado: 'Permissões personalizadas',
};
export const MODULES: [Module, string][] = [
  ['vendas', 'Vendas'], ['clientes', 'Clientes'], ['produtos', 'Produtos'], ['devolucoes', 'Devoluções'], ['cobrancas', 'Cobranças'],
  ['financeiro', 'Financeiro'], ['fechamentos', 'Fechamentos'], ['funcionarios', 'Funcionários'], ['pagamentos', 'Pagamentos e comissões'],
  ['vales', 'Vales'], ['dividas', 'Dívidas de funcionários'], ['metas', 'Metas'], ['ajustes', 'Ajustes da empresa'],
];
export const SPECIALS: [Special, string][] = [
  ['fechar', 'Fechar períodos'], ['exportar', 'Imprimir e exportar'], ['reabrir', 'Reabrir períodos fechados'], ['aprovarDividas', 'Aprovar dívidas de funcionários'],
  ['usuarios', 'Gerenciar usuários'], ['auditoria', 'Ver histórico de alterações'], ['restaurar', 'Restaurar backup'],
];
const all = (l: Level) => Object.fromEntries(MODULES.map(([m]) => [m, l])) as Record<Module, Level>;

export const isAdmin = (r: Role) => r === 'proprietario' || r === 'administrador';

/** Regra do CRED GESTÃO: o administrativo pode tudo; os demais perfis usam tudo que não é exclusivo dele. */
export function defaultPerms(role: Role): Perms {
  if (isAdmin(role)) return { modules: all('total'), specials: SPECIALS.map(([s]) => s) };
  return { modules: { ...all('total'), ajustes: 'ver' }, specials: ['fechar', 'exportar'] };
}
export const permsOf = (m: Member): Perms => (isAdmin(m.role) ? defaultPerms(m.role) : (m.perms ?? defaultPerms(m.role)));

const RANK: Record<Level, number> = { nenhum: 0, proprios: 1, ver: 1, editar: 2, total: 3 };
export const levelOf = (m: Member, mod: Module): Level => permsOf(m).modules[mod] ?? 'nenhum';
export const canSee = (m: Member, mod: Module) => levelOf(m, mod) !== 'nenhum';
export const canEdit = (m: Member, mod: Module) => { const l = levelOf(m, mod); return RANK[l] >= 2 || l === 'proprios'; };
export const canDelete = (m: Member, mod: Module) => levelOf(m, mod) === 'total';
export const canDo = (m: Member, s: Special) => permsOf(m).specials.includes(s);

export const owns = (m: Member, t: Table, r: Rec | undefined) =>
  !!m.employeeId && !!r && (tableDef(t).owner ?? []).some((f) => r[f] === m.employeeId);

/** Cadastros que toda tela precisa para mostrar nomes. Dados sensíveis saem antes do envio. */
const REFERENCE: Partial<Record<Table, string[]>> = {
  settings: [], branches: [], categories: [], customers: ['document', 'notes'], products: ['cost', 'supplier'],
  accounts: ['opening', 'openingDate'], employees: ['salary', 'payDays', 'rules', 'notes', 'phone', 'admission'],
};

/** O que o membro pode receber deste registro: inteiro, sem os campos sensíveis, ou nada. */
export function visible(m: Member, t: Table, r: Rec): Rec | null {
  const mod = tableDef(t).module;
  if (mod === 'prefs') return r.userId === m.userId ? r : null;
  const l = levelOf(m, mod);
  if (RANK[l] >= 2 || l === 'ver') return r;
  // Quem trabalha com vendas também precisa dos recebimentos e devoluções delas.
  if (t === 'payments' && RANK[levelOf(m, 'vendas')] >= 2) return r;
  if (l === 'proprios' && owns(m, t, r)) return r;
  const hide = REFERENCE[t];
  if (hide) { const c = { ...r }; for (const f of hide) delete c[f]; return c; }
  return null;
}
