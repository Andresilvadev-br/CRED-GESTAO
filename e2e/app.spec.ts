import { Browser, expect, Page, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

let n = 0;
async function novo(browser: Browser, mail = `t${Date.now()}${++n}@x.com`) {
  const ctx = await browser.newContext({ acceptDownloads: true }), p = await ctx.newPage(); const erros: string[] = []; p.on('pageerror', (e) => erros.push(e.message));
  await p.goto('/app/#/criar-conta'); await p.getByLabel('Seu nome').fill('Ana Teste'); await p.getByLabel('Nome da empresa').fill('Loja Teste'); await p.getByLabel('E-mail').fill(mail); await p.getByLabel(/Senha/).fill('senha-segura'); await p.getByRole('checkbox').check(); await p.getByRole('button', { name: 'Criar conta' }).click();
  await expect(p.getByText('Comece por aqui')).toBeVisible();
  return { ctx, p, mail, erros };
}
async function entrar(browser: Browser, mail: string) { const ctx = await browser.newContext({ acceptDownloads: true }), p = await ctx.newPage(); await p.goto('/app/'); await p.getByLabel('E-mail').fill(mail); await p.getByLabel('Senha').fill('senha-segura'); await p.getByRole('button', { name: 'Entrar', exact: true }).click(); await expect(p.locator('.shell')).toBeVisible(); return { ctx, p }; }
const ir = (p: Page, h: string) => p.evaluate((x) => { location.hash = '#/' + x; }, h);
async function campo(p: Page, label: string | RegExp, v: string) { await p.locator('dialog[open]').getByLabel(label).first().fill(v); }
async function funcionario(p: Page, nome: string, funcoes: string[]) { await ir(p, 'funcionarios'); await p.getByRole('button', { name: /(Novo|Cadastrar) funcionário/ }).first().click(); await campo(p, 'Nome', nome); await campo(p, /Salário/, '2.000,00'); for (const f of funcoes) await p.locator('dialog[open]').getByRole('button', { name: f, exact: true }).click(); await p.getByRole('button', { name: 'Salvar' }).click(); await expect(p.locator('dialog[open]')).toHaveCount(0); }
async function venda(p: Page, cliente: string, produto: string, valor: string, entrada: string, parcelas: string) {
  await p.keyboard.press('Alt+v'); const d = p.locator('dialog[open]');
  await d.getByPlaceholder('Busque ou digite um novo nome').fill(cliente); await d.getByText(`Cadastrar “${cliente}”`).click(); await d.getByPlaceholder('Produto').fill(produto); await d.getByText(`Cadastrar “${produto}”`).click(); await d.getByPlaceholder('0,00').first().fill(valor);
  await d.getByLabel(/Entrada/).fill(entrada); await d.getByLabel('Parcelas').fill(parcelas); await d.getByRole('button', { name: 'Registrar venda' }).click(); await expect(d).toHaveCount(0);
}
const sincronizado = (p: Page) => expect(p.locator('.sync .hide-m')).toHaveText('Dados atualizados', { timeout: 20_000 });

test('da venda ao recebimento, com caixa e devolução coerentes', async ({ browser }) => {
  const { p, erros } = await novo(browser); await funcionario(p, 'Caio Lima', ['Cobrador', 'Vendedor']);
  await venda(p, 'Rita Melo', 'Sofá', '3.000,00', '500,00', '5'); await ir(p, 'inicio');
  const kpi = (l: string) => p.locator('.kpi', { hasText: l }).locator('b').first();
  await expect(kpi('Vendido')).toHaveText('R$ 3.000,00'); await expect(kpi('Recebido de clientes')).toHaveText('R$ 500,00'); await expect(p.locator('.hero .big')).toHaveText('R$ 500,00');
  await ir(p, 'vendas'); await p.locator('.tbl tbody tr').first().click(); await expect(p.locator('.slip')).toHaveCount(6);
  await p.locator('.slip').nth(1).getByRole('button', { name: 'Receber' }).click(); await campo(p, /Valor recebido/, '200,00'); await p.getByRole('button', { name: 'Registrar recebimento' }).click();
  await expect(p.locator('.slip').nth(1)).toContainText('Parcial'); await expect(p.locator('.kpi', { hasText: 'A receber' })).toContainText('R$ 2.300,00');
  await p.getByRole('button', { name: 'Mais' }).click(); await p.getByRole('button', { name: 'Registrar devolução' }).click(); const d = p.locator('dialog[open]'); await d.getByLabel('Quantidade devolvida de Sofá').selectOption('1'); await d.getByLabel('Motivo').selectOption({ index: 1 }); await expect(d.getByLabel(/Reembolso/).first()).toHaveValue('700,00'); await d.getByRole('button', { name: 'Salvar' }).click();
  await expect(p.locator('h1 + .badge')).toHaveText('Devolvida'); await ir(p, 'inicio'); await expect(p.locator('.hero .big')).toHaveText('R$ 0,00'); expect(erros).toEqual([]);
});

test('sem internet: registra, reabre, volta e chega ao outro aparelho sem duplicar', async ({ browser }) => {
  const { ctx, p, mail } = await novo(browser); await sincronizado(p); await p.evaluate(() => navigator.serviceWorker.ready); await p.reload(); await expect(p.locator('.shell')).toBeVisible();
  await ctx.setOffline(true); await venda(p, 'Léo Paz', 'Mesa', '1.000,00', '100,00', '3'); await expect(p.locator('.sync .hide-m')).toContainText('Offline');
  await p.reload(); await ir(p, 'vendas'); await expect(p.locator('.tbl tbody tr')).toHaveCount(1); await expect(p.locator('.tbl')).toContainText('Léo Paz');
  await ctx.setOffline(false); await sincronizado(p);
  const b = await entrar(browser, mail); await ir(b.p, 'vendas'); await expect(b.p.locator('.tbl tbody tr')).toHaveCount(1);
  // Edição simultânea do mesmo cliente em campos diferentes
  const editar = async (q: Page, l: string, v: string) => { await ir(q, 'clientes'); await q.locator('.tbl tbody tr').first().click(); await q.getByRole('button', { name: 'Editar' }).click(); await campo(q, l, v); await q.getByRole('button', { name: 'Salvar' }).click(); await expect(q.locator('dialog[open]')).toHaveCount(0); };
  await ctx.setOffline(true); await b.ctx.setOffline(true); await editar(p, 'Telefone (opcional)', '81999990000'); await editar(b.p, 'Cidade (opcional)', 'Olinda'); await ctx.setOffline(false); await sincronizado(p); await b.ctx.setOffline(false); await sincronizado(b.p);
  for (const q of [p, b.p]) { await q.locator('.sync').click(); await q.getByRole('button', { name: 'Sincronizar agora' }).click(); await expect(q.locator('.content')).toContainText('81999990000'); await expect(q.locator('.content')).toContainText('Olinda'); }
});

test('planilha: digita, cola do Excel, desfaz e importa; consolidado não soma com parcela', async ({ browser }) => {
  const { p, ctx } = await novo(browser); await ctx.grantPermissions(['clipboard-read', 'clipboard-write']); await funcionario(p, 'Caio Lima', ['Cobrador']); await ir(p, 'cobrancas');
  await p.getByLabel('Tipo de período').selectOption('mes'); const cel = (r: number, c: number) => p.locator(`[data-c="${r}:${c}"]`);
  await cel(0, 3).click(); await p.keyboard.type('150,50'); await p.keyboard.press('Enter'); await expect(cel(0, 3)).toHaveText('150,50');
  await p.evaluate(() => navigator.clipboard.writeText('1.200,00\t2.000,00\n80\t\nR$ 99,90\t10,00')); await cel(1, 2).click(); await p.keyboard.press('Control+v');
  await expect(cel(1, 2)).toHaveText('1.200,00'); await expect(cel(1, 3)).toHaveText('2.000,00'); await expect(cel(3, 2)).toHaveText('99,90'); await expect(p.locator('tfoot td').nth(3)).toHaveText('2.160,50');
  await p.keyboard.press('Control+z'); await expect(cel(1, 3)).toHaveText(''); await expect(p.locator('tfoot td').nth(3)).toHaveText('150,50');
  await p.getByRole('button', { name: 'Importar' }).click(); const hoje = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Recife' });
  await p.locator('dialog[open] input[type=file]').setInputFiles({ name: 'c.csv', mimeType: 'text/csv', buffer: Buffer.from(`Cobrador;Data;Recebido\nCaio Lima;${hoje};300,00\nFulano;${hoje};10,00\n`) }); await expect(p.locator('dialog[open]')).toContainText('não cadastrado'); await p.getByRole('button', { name: 'Importar 1' }).click(); await expect(p.locator('dialog[open]')).toHaveCount(0);
  await venda(p, 'Rita', 'Cama', '600,00', '0', '3'); await p.keyboard.press('Alt+r'); await p.getByPlaceholder('Digite o nome do cliente').fill('Rita'); await p.locator('.opts button').first().click(); await p.getByLabel(/Quem recebeu/).selectOption({ label: 'Caio Lima' }); await expect(p.locator('dialog[open]')).toContainText('sem somar de novo'); await p.getByRole('button', { name: 'Registrar recebimento' }).click();
  await ir(p, 'extrato'); await p.getByLabel('Tipo de período').selectOption('dia'); await expect(p.locator('.kpi', { hasText: 'Entradas' })).toContainText('R$ 300,00');
});

test('exporta Excel, CSV e PDF de verdade e prepara a impressão em A4', async ({ browser }) => {
  const { p } = await novo(browser); await venda(p, 'Rita Melo', 'Sofá', '3.000,00', '500,00', '5'); await ir(p, 'vendas');
  const baixar = async (b: string) => { await p.locator('.content').getByRole('button', { name: 'Imprimir ou exportar' }).click(); const d = p.waitForEvent('download'); await p.locator('dialog[open]').getByRole('button', { name: b, exact: true }).click(); return readFileSync(await (await d).path()); };
  const x = await baixar('Excel'); expect(x.subarray(0, 2).toString()).toBe('PK'); const { default: ler } = await import('read-excel-file/node'); const r: any = await ler(x), linhas = Array.isArray(r[0]) ? r : r[0].data; expect(linhas.flat()).toContain(3000); expect(linhas.flat()).toContain('Rita Melo');
  expect((await baixar('CSV')).toString()).toContain('Rita Melo'); const pdf = await baixar('PDF'); expect(pdf.subarray(0, 5).toString()).toBe('%PDF-'); expect(pdf.length).toBeGreaterThan(3000);
  await p.evaluate(() => { (window as any).print = () => { (window as any).impresso = true; }; }); await p.locator('.content').getByRole('button', { name: 'Imprimir ou exportar' }).click(); await p.locator('dialog[open]').getByRole('button', { name: 'Imprimir', exact: true }).click(); await p.waitForFunction(() => (window as any).impresso); await p.emulateMedia({ media: 'print' });
  await expect(p.locator('#print')).toBeVisible(); await expect(p.locator('.side')).toBeHidden(); await expect(p.locator('#print')).toContainText('Loja Teste'); expect(await p.evaluate(() => document.getElementById('print-page')!.textContent)).toContain('size:A4');
});

test('vale, comissão, bônus e pagamento fecham; período fechado bloqueia e reabre', async ({ browser }) => {
  const { p } = await novo(browser); await funcionario(p, 'Eva Reis', ['Vendedor']); await p.locator('.tbl tbody tr').first().click(); await p.getByRole('button', { name: 'Mais' }).click(); await p.locator('.pop').getByRole('button', { name: 'Comissões' }).click(); await p.locator('dialog[open]').getByPlaceholder('0').first().fill('10'); await p.getByLabel('A comissão de venda é liberada').selectOption('venda'); await p.getByRole('button', { name: 'Salvar' }).click(); await expect(p.locator('dialog[open]')).toHaveCount(0);
  await venda(p, 'Rita', 'Cama', '1.000,00', '0', '2'); await p.keyboard.press('Alt+l'); const d = p.locator('dialog[open]'); await d.getByLabel('Funcionário').selectOption({ label: 'Eva Reis' }); await d.getByLabel('Tipo de vale').selectOption({ index: 1 }); await d.getByLabel('Valor').fill('150,00'); await d.getByRole('button', { name: 'Salvar' }).click(); await expect(d).toHaveCount(0);
  await p.getByRole('button', { name: 'Pagar' }).click(); await expect(p.locator('dialog[open] .money').last()).toHaveText('R$ 1.950,00'); await p.getByRole('button', { name: 'Registrar pagamento' }).click(); await ir(p, 'vales'); await expect(p.locator('.tbl')).toContainText('Descontado');
  await ir(p, 'extrato'); await expect(p.locator('.kpi', { hasText: 'Saídas' })).toContainText('R$ 2.100,00');
  await ir(p, 'fechamentos'); await p.getByRole('button', { name: 'Fechar período' }).click(); await p.locator('dialog[open]').getByRole('button', { name: 'Fechar período' }).click(); await expect(p.locator('.card').first()).toContainText('Fechado');
  await p.keyboard.press('Alt+d'); const e = p.locator('dialog[open]'); await e.getByLabel('Valor').fill('10'); await e.getByLabel('Categoria').selectOption({ index: 1 }); await e.getByLabel('Descrição').fill('Teste'); await e.getByRole('button', { name: 'Salvar' }).click(); await expect(p.locator('#toasts')).toContainText('fechado'); await e.getByRole('button', { name: 'Cancelar' }).click();
  await p.getByRole('button', { name: 'Ver fechamento' }).click(); await p.getByRole('button', { name: 'Reabrir' }).click(); await p.getByLabel('Motivo').fill('Correção'); await p.locator('dialog[open]').getByRole('button', { name: 'Reabrir' }).click(); await expect(p.locator('.content')).toContainText('Reaberto: Correção');
});

test('dívida de funcionário só vale com documento e aprovação', async ({ browser }) => {
  const { p } = await novo(browser); await funcionario(p, 'Caio Lima', ['Cobrador']); await ir(p, 'dividas'); await p.getByRole('button', { name: 'Abrir análise' }).click(); const d = p.locator('dialog[open]'); await d.getByLabel('Funcionário').selectOption({ label: 'Caio Lima' }); await d.getByLabel('Valor').fill('400,00'); await d.getByLabel('O que aconteceu').fill('Mercadoria não devolvida'); await d.getByRole('button', { name: 'Abrir análise' }).click(); await expect(d).toHaveCount(0);
  await p.locator('.tbl tbody tr').first().click(); await p.getByRole('button', { name: 'Enviar para aprovação' }).click(); await p.getByRole('button', { name: 'Aprovar', exact: true }).click(); await p.locator('dialog[open]').getByRole('button', { name: 'Aprovar dívida' }).click(); await expect(p.locator('#toasts')).toContainText('documentação');
  await p.getByRole('button', { name: 'Editar' }).click(); await p.locator('dialog[open] input[type=file]').setInputFiles({ name: 'termo.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 teste') }); await expect(p.locator('dialog[open]')).toContainText('termo.pdf'); await p.getByRole('button', { name: 'Salvar' }).click(); await expect(p.locator('dialog[open]')).toHaveCount(0);
  await p.getByRole('button', { name: 'Aprovar', exact: true }).click(); await p.locator('dialog[open]').getByRole('button', { name: 'Aprovar dívida' }).click(); await expect(p.locator('h1 + .badge')).toHaveText('Pendente');
  await p.getByRole('button', { name: 'Receber pagamento' }).click(); await campo(p, 'Valor', '150,00'); await p.locator('dialog[open]').getByRole('button', { name: 'Salvar' }).click(); await expect(p.locator('h1 + .badge')).toHaveText('Parcialmente quitada'); await expect(p.locator('.kpis')).toContainText('R$ 250,00');
});

test('backup baixa, restaura o que foi excluído e o PIN protege o aparelho', async ({ browser }) => {
  const { p } = await novo(browser); await p.keyboard.press('Alt+d'); const d = p.locator('dialog[open]'); await d.getByLabel('Valor').fill('75,00'); await d.getByLabel('Categoria').selectOption({ index: 1 }); await d.getByLabel('Descrição').fill('Conta de teste'); await d.getByRole('button', { name: 'Salvar' }).click(); await expect(d).toHaveCount(0);
  await ir(p, 'ajustes/backup'); const w = p.waitForEvent('download'); await p.getByRole('button', { name: 'Baixar backup' }).click(); const path = await (await w).path();
  await ir(p, 'extrato'); await p.locator('.tbl tbody tr').first().click(); await p.getByRole('button', { name: 'Excluir' }).click(); await p.locator('dialog[open]').getByRole('button', { name: 'Excluir' }).click(); await expect(p.getByText('Nenhum registro').or(p.getByText('Nada registrado'))).toBeVisible();
  await ir(p, 'ajustes/backup'); await p.locator('.content input[type=file]').setInputFiles({ name: 'x.credbackup', mimeType: 'application/octet-stream', buffer: readFileSync(path) }); await p.getByRole('button', { name: 'Restaurar', exact: true }).last().click(); await expect(p.locator('dialog[open]')).toContainText('1 registro restaurado'); await p.getByRole('button', { name: 'Concluir' }).click(); await ir(p, 'extrato'); await expect(p.locator('.tbl')).toContainText('Conta de teste');
  await ir(p, 'ajustes/conta'); await p.getByRole('button', { name: 'Criar PIN' }).click(); await p.getByLabel('PIN com 6 números ou mais').fill('135790'); await p.getByLabel('Repita o PIN').fill('135790'); await p.getByRole('button', { name: 'Salvar' }).click(); await expect(p.getByText('PIN ativo', { exact: true })).toBeVisible();
  await p.reload(); await p.getByLabel('PIN').fill('111111'); await p.getByRole('button', { name: 'Abrir' }).click(); await expect(p.locator('#toasts')).toContainText('PIN incorreto'); await p.waitForTimeout(1000); await p.getByLabel('PIN').fill('135790'); await p.getByRole('button', { name: 'Abrir' }).click(); await expect(p.locator('.tbl, .card').first()).toBeVisible(); await ir(p, 'extrato'); await expect(p.locator('.tbl')).toContainText('Conta de teste');
});

test('só o administrativo entra; com a equipe liberada, o convidado usa os módulos de trabalho', async ({ browser }) => {
  const { p } = await novo(browser); await sincronizado(p); await ir(p, 'ajustes/usuarios');
  const convidar = async (mail: string, perfil: string) => { await p.getByRole('button', { name: 'Convidar' }).click(); const d = p.locator('dialog[open]'); await d.getByLabel('E-mail').fill(mail); await d.getByLabel('Perfil').selectOption({ label: perfil }); await d.getByRole('button', { name: 'Criar convite' }).click(); const l = await p.getByLabel('Link do convite').inputValue(); await p.locator('dialog[open]').getByLabel('Fechar').click(); return l; };
  await p.getByRole('button', { name: 'Convidar' }).click(); await expect(p.locator('dialog[open]').getByLabel('Perfil').locator('option', { hasText: 'Vendedor' })).toHaveCount(0); await p.locator('dialog[open]').getByLabel('Fechar').click();
  await p.getByRole('switch', { name: /Liberar o acesso/ }).click(); await expect(p.locator('#toasts')).toContainText('liberado');
  const mail = `v${Date.now()}@x.com`, link = await convidar(mail, 'Vendedor'), ctx = await browser.newContext(), v = await ctx.newPage(); await v.goto(link); await v.getByLabel('Seu nome').fill('Vera'); await v.getByLabel('E-mail').fill(mail); await v.getByLabel(/Senha/).fill('senha-segura'); await v.getByRole('checkbox').check(); await v.getByRole('button', { name: 'Criar conta e entrar' }).click();
  await expect(v.locator('.shell')).toBeVisible(); await expect(v.locator('.side')).toContainText('Vera, Vendedor'); await expect(v.locator('.side')).toContainText('Extrato'); await expect(v.locator('.side')).not.toContainText('Histórico'); await ir(v, 'ajustes'); await expect(v.getByRole('tab', { name: 'Usuários' })).toHaveCount(0);
  await p.getByRole('switch', { name: /Liberar o acesso/ }).click(); await expect(p.locator('#toasts')).toContainText('Só o administrativo'); await v.locator('.sync').click(); await v.getByRole('button', { name: 'Sincronizar agora' }).click(); await expect(v.getByText('Acesso ainda não liberado')).toBeVisible();
});

test('nenhuma tela estoura a largura, do celular pequeno ao monitor', async ({ browser }) => {
  test.setTimeout(240_000); const rotas = ['inicio', 'vendas', 'clientes', 'clientes/c1', 'produtos', 'devolucoes', 'cobrancas', 'parcelas', 'extrato', 'fixas', 'contas', 'fechamentos', 'funcionarios', 'funcionarios/f2', 'pagamentos', 'comissoes', 'vales', 'dividas', 'dividas/x1', 'metas', 'ajustes/empresa', 'ajustes/categorias', 'ajustes/backup', 'ajustes/aparencia', 'ajustes/conta'], ruins: string[] = [];
  const ctx = await browser.newContext(), p = await ctx.newPage(); p.on('pageerror', (e) => ruins.push('erro: ' + e.message)); await p.goto('/app/?demo'); await expect(p.locator('.shell')).toBeVisible({ timeout: 30_000 });
  for (const w of [320, 390, 768, 1024, 1440]) { await p.setViewportSize({ width: w, height: 820 }); for (const r of rotas) { await ir(p, r); await p.waitForTimeout(160); const x = await p.evaluate(() => { const v = document.documentElement.clientWidth, rolagem = (e: Element | null): boolean => { for (; e && e !== document.body; e = e.parentElement) if (/(auto|scroll|hidden)/.test(getComputedStyle(e).overflowX)) return true; return false; }; return [...document.querySelectorAll('.content *, .top *')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 1 && (b.right > v + 1 || b.left < -1) && !rolagem(e.parentElement); }).slice(0, 2).map((e) => (e as HTMLElement).className + ':' + (e.textContent ?? '').slice(0, 30)); }); if (x.length) ruins.push(`${w}px ${r}: ${x.join(' | ')}`); } }
  for (const f of ['Venda', 'Receber parcela', 'Despesa', 'Vale']) { await p.setViewportSize({ width: 320, height: 700 }); await p.getByRole('button', { name: 'Registrar' }).click(); await p.locator('dialog[open]').getByRole('button', { name: f, exact: true }).click(); await p.waitForTimeout(450); const o = await p.evaluate(() => { const b = document.querySelector('dialog[open] .b')!; return b.scrollWidth - b.clientWidth; }); if (o > 1) ruins.push(`formulário ${f}: ${o}px`); await p.locator('dialog[open]').getByRole('button', { name: 'Fechar' }).click(); await expect(p.locator('dialog[open]')).toHaveCount(0); }
  expect(ruins).toEqual([]);
});

test('página oficial não mostra download que não existe', async ({ page }) => {
  await page.route('**/api/releases', (r) => r.fulfill({ json: { releases: [] } })); await page.goto('/'); await expect(page.locator('#sem-download')).toBeVisible(); await expect(page.locator('#downloads li')).toHaveCount(0);
  await page.unroute('**/api/releases'); await page.route('**/api/releases', (r) => r.fulfill({ json: { releases: [{ version: 'v1.0.0', date: '2026-12-25T00:00:00Z', notes: 'Primeira versão', prerelease: false, assets: [{ name: 'CRED-GESTAO-1.0.0.exe', size: 9e7, url: 'https://github.com/x/y.exe' }] }] } })); await page.reload(); await expect(page.locator('#downloads li')).toHaveCount(1); await expect(page.locator('#downloads')).toContainText('Windows'); await page.locator('.leaf').first().click(); await expect(page.locator('#caixa')).toHaveText('R$ 570,00');
});
