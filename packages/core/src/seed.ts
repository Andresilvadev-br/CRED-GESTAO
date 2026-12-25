import type { Table } from './schema';

type Row = [slug: string, name: string, color: string, icon: string, func?: string];
const C = { navy: '#2F62B0', gold: '#C08A1E', teal: '#0F8F80', plum: '#9A4FB0', coral: '#CC5238', slate: '#5A6780' };
/** Categorias criadas junto com a empresa. Todas podem ser renomeadas ou desativadas. */
const CATS: Record<string, Row[]> = {
  despesa: [['salarios', 'Salários', C.navy, 'users'], ['combustivel', 'Combustível', C.coral, 'fuel'], ['alimentacao', 'Alimentação', C.gold, 'utensils'], ['mercadorias', 'Compras de mercadorias', C.teal, 'package'], ['fornecedores', 'Fornecedores', C.teal, 'truck'], ['manutencao', 'Manutenção', C.plum, 'wrench'], ['veiculos', 'Veículos', C.coral, 'car'], ['aluguel', 'Aluguel', C.navy, 'home'], ['agua', 'Água', C.navy, 'droplet'], ['energia', 'Energia', C.gold, 'zap'], ['internet', 'Internet', C.plum, 'wifi'], ['comissoes', 'Comissões', C.teal, 'percent'], ['vales', 'Vales', C.gold, 'ticket'], ['outras', 'Outras despesas', C.slate, 'more']],
  receita: [['outras', 'Outras receitas', C.teal, 'plus'], ['aporte', 'Aporte do proprietário', C.navy, 'wallet'], ['servicos', 'Serviços', C.gold, 'wrench']],
  vale: [['almoco', 'Vale-almoço', C.gold, 'utensils'], ['combustivel', 'Vale-combustível', C.coral, 'fuel'], ['transporte', 'Vale-transporte', C.navy, 'car'], ['salario', 'Vale-salário', C.teal, 'wallet'], ['manutencao', 'Vale-manutenção', C.plum, 'wrench'], ['pessoal', 'Vale pessoal', C.slate, 'user']],
  venda: [['loja', 'Venda na loja', C.navy, 'home'], ['externa', 'Venda externa', C.gold, 'truck']],
  cobranca: [['rota', 'Cobrança em rota', C.navy, 'truck'], ['loja', 'Pago na loja', C.teal, 'home'], ['remota', 'Pago à distância', C.plum, 'wifi']],
  devolucao: [['defeito', 'Produto com defeito', C.coral, 'wrench'], ['desistencia', 'Desistência do cliente', C.gold, 'user'], ['inadimplencia', 'Falta de pagamento', C.plum, 'alert'], ['troca', 'Troca', C.navy, 'repeat']],
  divida: [['cliente', 'Cliente não localizado', C.coral, 'user'], ['mercadoria', 'Mercadoria não devolvida', C.gold, 'package'], ['caixa', 'Diferença de caixa', C.navy, 'wallet'], ['outros', 'Outros', C.slate, 'more']],
  bonificacao: [['meta', 'Meta atingida', C.gold, 'target'], ['desempenho', 'Desempenho', C.teal, 'chart'], ['outras', 'Outras', C.slate, 'more']],
  comissao: [['venda', 'Comissão de venda', C.navy, 'percent'], ['cobranca', 'Comissão de cobrança', C.gold, 'percent']],
  pagamento: [['dinheiro', 'Dinheiro', C.teal, 'cash'], ['pix', 'Pix', C.navy, 'zap'], ['debito', 'Cartão de débito', C.plum, 'card'], ['credito', 'Cartão de crédito', C.coral, 'card'], ['transferencia', 'Transferência', C.gold, 'repeat'], ['boleto', 'Boleto', C.slate, 'file']],
  cargo: [['cobrador', 'Cobrador', C.navy, 'wallet', 'cobrador'], ['vendedor', 'Vendedor', C.gold, 'cart', 'vendedor'], ['motorista', 'Motorista', C.coral, 'truck'], ['montador', 'Montador', C.plum, 'wrench'], ['administrador', 'Administrador', C.teal, 'user']],
  produto: [['moveis', 'Móveis', C.gold, 'home'], ['eletro', 'Eletrodomésticos', C.navy, 'zap'], ['enxoval', 'Cama, mesa e banho', C.plum, 'package'], ['outros', 'Outros', C.slate, 'package']],
};
export const CATEGORY_KINDS: [string, string][] = [['despesa', 'Despesas'], ['receita', 'Receitas'], ['vale', 'Vales'], ['venda', 'Vendas'], ['cobranca', 'Cobranças'], ['devolucao', 'Motivos de devolução'], ['divida', 'Dívidas de funcionários'], ['bonificacao', 'Bonificações'], ['comissao', 'Comissões'], ['pagamento', 'Formas de pagamento'], ['cargo', 'Cargos'], ['produto', 'Produtos']];

export function initialRecords(company: { name: string; date: string }): { table: Table; id: string; data: Record<string, any> }[] {
  const out: { table: Table; id: string; data: Record<string, any> }[] = [
    { table: 'settings', id: 'company', data: { name: company.name, cycleDay: 5, tz: 'America/Recife', stock: false, maxDeductionBps: 3000 } },
    { table: 'branches', id: 'matriz', data: { name: 'Matriz', active: true } },
    { table: 'accounts', id: 'caixa', data: { name: 'Caixa', type: 'dinheiro', opening: 0, openingDate: company.date, active: true, main: true } },
    { table: 'accounts', id: 'banco', data: { name: 'Conta bancária', type: 'banco', opening: 0, openingDate: company.date, active: true, main: false } },
  ];
  for (const [kind, rows] of Object.entries(CATS)) rows.forEach(([slug, name, color, icon, func], order) =>
    out.push({ table: 'categories', id: `cat:${kind}:${slug}`, data: { kind, name, color, icon, order, active: true, ...(func ? { func } : {}) } }));
  return out;
}
