import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChildProcess, execSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Clock, Op, Table } from '@cred/core';

let w: ChildProcess, base = '';
const cwd = new URL('..', import.meta.url).pathname, dir = mkdtempSync(join(tmpdir(), 'cred-')), env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' };
beforeAll(async () => {
  mkdirSync(join(cwd, '../web/dist'), { recursive: true });
  try { writeFileSync(join(cwd, '../web/dist/index.html'), '<h1>teste</h1>', { flag: 'wx' }); } catch { /* já existe */ }
  execSync(`npx wrangler d1 migrations apply cred-gestao --local --persist-to ${dir}`, { cwd, stdio: 'pipe', env });
  const port = 8900 + Math.floor(Math.random() * 90); base = `http://127.0.0.1:${port}`;
  w = spawn('npx', ['wrangler', 'dev', '--port', String(port), '--ip', '127.0.0.1', '--persist-to', dir, '--log-level', 'error'], { cwd, env, detached: true, stdio: ['ignore', 'inherit', 'inherit'] });
  for (let i = 0; i < 120; i++) { try { if ((await fetch(`${base}/api/health`)).ok) return; } catch { /* subindo */ } await new Promise((r) => setTimeout(r, 500)); }
  throw new Error('O servidor de teste não subiu');
});
afterAll(() => { if (w?.pid) try { process.kill(-w.pid); } catch { /* já saiu */ } });

let ip = 0;
async function call(method: string, path: string, o: { token?: string; body?: any; origin?: string; raw?: BodyInit; type?: string } = {}) {
  const h: any = { origin: o.origin ?? 'app://cred', 'cf-connecting-ip': `10.0.${(++ip >> 8) & 255}.${ip & 255}` };
  if (o.token) h.authorization = `Bearer ${o.token}`;
  if (o.type) h['content-type'] = o.type;
  const r = await fetch(`${base}/api${path}`, { method, headers: h, body: o.raw ?? (o.body ? JSON.stringify(o.body) : undefined), redirect: 'manual' });
  const t = await r.text(); let j: any; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, j, headers: r.headers };
}
const signup = async (mail: string, more: any = { company: 'Loja ' + mail }) => (await call('POST', '/auth/signup', { body: { email: mail, name: mail.split('@')[0], password: 'senha-segura', terms: true, client: 'desktop', ...more } })).j;
let n = 0;
const op = (table: Table, rec: string, patch: any, dev = 'a', ms = Date.now(), more: Partial<Op> = {}): Op => ({ id: `op${++n}`, table, rec, patch, clock: Clock.make(ms, n, dev), group: `g${n}`, at: new Date().toISOString(), ...more });
const sync = async (token: string, co: string, ops: Op[] = [], cursor = 0, version?: number) => (await call('POST', `/data/sync/${co}`, { token, body: { ops, cursor, version } }));
const SALE = { customerId: 'c1', items: [{ name: 'Sofá', qty: 1, price: 300000 }], total: 300000, date: '2026-01-10', installments: [{ id: 'i1', n: 1, due: '2026-02-10', amount: 300000 }] };

describe('contas', () => {
  it('cria conta com empresa, entra, sai e recusa senha errada', async () => {
    const a = await signup('ana@x.com'); expect(a.companies[0].member.role).toBe('proprietario'); expect(a.token).toBeTruthy();
    expect((await call('POST', '/auth/signup', { body: { email: 'ANA@x.com', name: 'x', password: '12345678', company: 'y', terms: true } })).status).toBe(409);
    expect((await call('POST', '/auth/login', { body: { email: 'ana@x.com', password: 'errada123' } })).status).toBe(401);
    const l = (await call('POST', '/auth/login', { body: { email: 'ana@x.com', password: 'senha-segura', client: 'desktop' } })).j;
    expect((await call('GET', '/account/devices', { token: l.token })).j.devices.length).toBe(2);
    await call('POST', '/account/logout', { token: l.token }); expect((await call('GET', '/account/me', { token: l.token })).status).toBe(401);
    expect((await call('GET', '/account/me', { token: a.token })).status).toBe(200);
  });
  it('na web, a sessão fica em cookie protegido e o token não aparece na resposta', async () => {
    const r = await call('POST', '/auth/signup', { origin: base, body: { email: 'web@x.com', name: 'w', password: 'senha-segura', company: 'W', terms: true } });
    expect(r.j.token).toBeUndefined(); expect(r.headers.get('set-cookie')).toMatch(/HttpOnly.*SameSite=Lax/i);
  });
  it('bloqueia outras origens e tentativas repetidas', async () => {
    expect((await call('POST', '/auth/login', { origin: 'https://mal.com', body: {} })).status).toBe(403);
    let last = 0; for (let i = 0; i < 10; i++) last = (await call('POST', '/auth/login', { body: { email: 'alvo@x.com', password: 'xxxxxxxx' } })).status;
    expect(last).toBe(429);
  });
  it('sem provedor configurado, recuperação e Google avisam em vez de fingir', async () => {
    expect((await call('POST', '/auth/forgot', { body: { email: 'ana@x.com' } })).status).toBe(503); expect((await call('GET', '/auth/google')).status).toBe(503);
  });
  it('trocar a senha derruba os outros aparelhos', async () => {
    const a = await signup('troca@x.com'), b = (await call('POST', '/auth/login', { body: { email: 'troca@x.com', password: 'senha-segura', client: 'desktop' } })).j;
    expect((await call('PATCH', '/account/me', { token: a.token, body: { password: 'nova-senha-1', current: 'zzz' } })).status).toBe(403);
    expect((await call('PATCH', '/account/me', { token: a.token, body: { password: 'nova-senha-1', current: 'senha-segura' } })).status).toBe(200);
    expect((await call('GET', '/account/me', { token: b.token })).status).toBe(401);
  });
});

describe('isolamento e permissões', () => {
  it('uma empresa nunca lê nem grava dados de outra', async () => {
    const a = await signup('iso1@x.com'), b = await signup('iso2@x.com'), ca = a.companies[0].id;
    await sync(a.token, ca, [op('customers', 'c1', { name: 'Segredo' })]);
    for (const r of [await sync(b.token, ca), await sync(b.token, ca, [op('customers', 'c1', { name: 'Invadido' })]), await call('GET', `/data/audit/${ca}`, { token: b.token }), await call('GET', `/account/companies/${ca}/members`, { token: b.token }), await call('GET', `/data/files/${ca}/arquivo12`, { token: b.token })]) expect(r.status).toBe(404);
    const own = await sync(b.token, b.companies[0].id, [op('customers', 'c1', { name: 'Outro' })]);
    expect(own.j.changes.find((x: any) => x[0] === 'customers')[1].name).toBe('Outro');
    expect((await sync(a.token, ca)).j.changes.find((x: any) => x[0] === 'customers')[1].name).toBe('Segredo');
  });
  it('somente o administrativo entra até a equipe ser liberada', async () => {
    const a = await signup('dono@x.com'), co = a.companies[0].id, inv = (role: string, email: string) => call('POST', `/account/companies/${co}/invites`, { token: a.token, body: { role, email } });
    expect((await inv('vendedor', 'vend@x.com')).status).toBe(403);
    const adm = await inv('administrador', 'adm@x.com'), tk = adm.j.link.split('t=')[1];
    const outro = await signup('outro@x.com'); expect((await call('POST', '/account/invites/accept', { token: outro.token, body: { token: tk } })).status).toBe(403);
    const u = await signup('adm@x.com', { invite: true }); expect((await call('POST', '/account/invites/accept', { token: u.token, body: { token: tk } })).status).toBe(200);
    expect((await call('POST', '/account/invites/accept', { token: u.token, body: { token: tk } })).status).toBe(400);
    expect((await sync(u.token, co)).status).toBe(200);
    await call('PATCH', `/account/companies/${co}`, { token: a.token, body: { teamAccess: true } });
    const v = await signup('vend@x.com', { invite: true }); await call('POST', '/account/invites/accept', { token: v.token, body: { token: (await inv('vendedor', 'vend@x.com')).j.link.split('t=')[1] } });
    expect((await sync(v.token, co, [op('customers', 'z', { name: 'Zé' })])).j.accepted).toHaveLength(1);
    expect((await sync(v.token, co, [op('settings', 'company', { cycleDay: 9 })])).j.rejected).toHaveLength(1);
    expect((await call('GET', `/account/companies/${co}/members`, { token: v.token })).status).toBe(403);
    expect((await call('PATCH', `/account/companies/${co}/members/${v.user.id}`, { token: v.token, body: { role: 'proprietario' } })).status).toBe(403);
    expect((await call('PATCH', `/account/companies/${co}/members/${u.user.id}`, { token: u.token, body: { role: 'proprietario' } })).status).toBe(403);
    expect((await call('DELETE', `/account/companies/${co}/members/${a.user.id}`, { token: a.token })).status).toBe(409);
    await call('PATCH', `/account/companies/${co}`, { token: a.token, body: { teamAccess: false } });
    expect((await sync(v.token, co)).status).toBe(403);
  });
  it('acesso restrito recebe só o que é seu e recomeça quando a permissão muda', async () => {
    const a = await signup('r1@x.com'), co = a.companies[0].id;
    await call('PATCH', `/account/companies/${co}`, { token: a.token, body: { teamAccess: true } });
    const v = await signup('r2@x.com', { invite: true }), link = (await call('POST', `/account/companies/${co}/invites`, { token: a.token, body: { role: 'cobrador', email: 'r2@x.com' } })).j.link;
    await call('POST', '/account/invites/accept', { token: v.token, body: { token: link.split('t=')[1] } });
    await sync(a.token, co, [op('employees', 'k1', { name: 'Caio', salary: 5 }), op('dailyCollections', 'k1|2026-01-01', { collectorId: 'k1', date: '2026-01-01', amount: 1 }), op('dailyCollections', 'k2|2026-01-01', { collectorId: 'k2', date: '2026-01-01', amount: 2 })]);
    const before = (await sync(v.token, co)).j; expect(before.changes.filter((x: any) => x[0] === 'dailyCollections')).toHaveLength(2);
    const mods = Object.fromEntries(['vendas', 'clientes', 'produtos', 'devolucoes', 'financeiro', 'fechamentos', 'funcionarios', 'pagamentos', 'vales', 'dividas', 'metas', 'ajustes'].map((m) => [m, 'nenhum']));
    await call('PATCH', `/account/companies/${co}/members/${v.user.id}`, { token: a.token, body: { role: 'cobrador', employeeId: 'k1', perms: { modules: { ...mods, cobrancas: 'proprios' }, specials: ['usuarios'] } } });
    const after = (await sync(v.token, co, [], before.cursor, before.version)).j;
    expect(after.reset).toBe(true); expect(after.changes.filter((x: any) => x[0] === 'dailyCollections')).toHaveLength(1);
    expect(after.changes.find((x: any) => x[0] === 'employees')[1].salary).toBeUndefined();
    expect((await call('GET', `/account/companies/${co}/members`, { token: v.token })).status).toBe(403);
  });
});

describe('sincronização', () => {
  it('reenviar a mesma operação não duplica e grupos entram inteiros', async () => {
    const a = await signup('s1@x.com'), co = a.companies[0].id, g = { group: 'venda1' };
    const ops = [op('sales', 's1', SALE, 'a', Date.now(), g), op('payments', 'p1', { saleId: 's1', amount: 1000, date: '2026-01-10' }, 'a', Date.now(), g)];
    const r1 = (await sync(a.token, co, ops)).j, r2 = (await sync(a.token, co, ops)).j;
    expect(r1.accepted).toHaveLength(2); expect(r2.accepted).toHaveLength(2); expect(r2.cursor).toBe(r1.cursor);
    const bad = [op('sales', 's2', SALE, 'a', Date.now(), { group: 'v2' }), op('payments', 'p2', { saleId: 's2', amount: 0, date: '2026-01-10' }, 'a', Date.now(), { group: 'v2' })];
    const r3 = (await sync(a.token, co, bad)).j; expect(r3.rejected).toHaveLength(2); expect((await sync(a.token, co)).j.changes.some((x: any) => x[1].id === 's2')).toBe(false);
    expect((await sync(a.token, co, bad)).j.rejected).toHaveLength(2);
  });
  it('dois aparelhos offline: campos diferentes se juntam, o mesmo campo fica com o mais recente', async () => {
    const a = await signup('s2@x.com'), co = a.companies[0].id, t = Date.now();
    await sync(a.token, co, [op('customers', 'c', { name: 'Rita', phone: '1' }, 'a', t - 5000)]);
    await sync(a.token, co, [op('customers', 'c', { phone: '3', city: 'Recife' }, 'b', t - 1000)]);
    await sync(a.token, co, [op('customers', 'c', { phone: '2', district: 'Centro' }, 'a', t - 3000)]);
    expect((await sync(a.token, co)).j.changes.find((x: any) => x[0] === 'customers')[1]).toMatchObject({ name: 'Rita', phone: '3', city: 'Recife', district: 'Centro' });
  });
  it('envios simultâneos não perdem alterações', async () => {
    const a = await signup('s3@x.com'), co = a.companies[0].id;
    await sync(a.token, co, [op('customers', 'c', { name: 'Zero' })]);
    const rs = await Promise.all(['phone', 'city', 'district', 'address', 'notes'].map((f, i) => sync(a.token, co, [op('customers', 'c', { [f]: f }, 'd' + i), op('customers', 'n' + i, { name: f })])));
    expect(rs.every((r) => r.status === 200 && r.j.accepted.length === 2)).toBe(true);
    const all = (await sync(a.token, co)).j.changes.filter((x: any) => x[0] === 'customers');
    expect(all).toHaveLength(6); expect(all.find((x: any) => x[1].id === 'c')[1]).toMatchObject({ phone: 'phone', city: 'city', district: 'district', address: 'address', notes: 'notes' });
  });
  it('relógio muito adiantado não vence para sempre', async () => {
    const a = await signup('s4@x.com'), co = a.companies[0].id;
    await sync(a.token, co, [op('customers', 'c', { name: 'Futuro' }, 'a', Date.now() + 9e8)]); await new Promise((r) => setTimeout(r, 5));
    await sync(a.token, co, [op('customers', 'c', { name: 'Agora' }, 'b')]);
    expect((await sync(a.token, co)).j.changes.find((x: any) => x[0] === 'customers')[1].name).toBe('Agora');
  });
  it('período fechado é respeitado no servidor e o histórico registra quem mudou o quê', async () => {
    const a = await signup('s5@x.com'), co = a.companies[0].id;
    await sync(a.token, co, [op('entries', 'e1', { type: 'despesa', amount: 100, date: '2026-01-10', status: 'pago' }), op('closings', 'f1', { type: 'ciclo', start: '2026-01-05', end: '2026-02-04', status: 'fechado' })]);
    const r = (await sync(a.token, co, [op('entries', 'e1', { amount: 1 })])).j;
    expect(r.rejected[0].error).toMatch(/fechado/); expect(r.changes.find((x: any) => x[1].id === 'e1')[1].amount).toBe(100);
    await sync(a.token, co, [op('closings', 'f1', { status: 'reaberto' }), op('entries', 'e1', { amount: 250 })]);
    const h = (await call('GET', `/data/audit/${co}?table=entries&rec=e1`, { token: a.token })).j.rows;
    expect(h[0]).toMatchObject({ user_name: 's5', action: 'alterou', changes: { amount: [100, 250] } }); expect(h).toHaveLength(2);
  });
  it('paginação entrega tudo uma única vez', async () => {
    const a = await signup('s6@x.com'), co = a.companies[0].id;
    for (let k = 0; k < 5; k++) await sync(a.token, co, Array.from({ length: 500 }, (_, i) => op('customers', `c${k}-${i}`, { name: `C${i}` })), 1e9);
    const seen = new Set<string>(); let cur = 0, total = 0, more = true;
    while (more) { const r = (await sync(a.token, co, [], cur)).j; for (const [t, x] of r.changes) { seen.add(t + x.id); total++; } cur = r.cursor; more = r.more; }
    expect([...seen].filter((x) => x.startsWith('customers'))).toHaveLength(2500); expect(total).toBe(seen.size);
  });
});

describe('anexos e conta', () => {
  it('guarda anexo, recusa tipos perigosos e apaga tudo com a conta', async () => {
    const a = await signup('f1@x.com'), co = a.companies[0].id, png = new Uint8Array([137, 80, 78, 71]);
    expect((await call('PUT', `/data/files/${co}/arquivo-1`, { token: a.token, raw: png, type: 'image/png' })).status).toBe(200);
    expect((await call('PUT', `/data/files/${co}/arquivo-2`, { token: a.token, raw: '<script>', type: 'text/html' })).status).toBe(400);
    const g = await call('GET', `/data/files/${co}/arquivo-1`, { token: a.token }); expect(g.status).toBe(200); expect(g.headers.get('content-type')).toBe('image/png');
    expect((await call('DELETE', '/account/me', { token: a.token, body: { password: 'x' } })).status).toBe(403);
    expect((await call('DELETE', '/account/me', { token: a.token, body: { password: 'senha-segura' } })).status).toBe(200);
    expect((await call('POST', '/auth/login', { body: { email: 'f1@x.com', password: 'senha-segura' } })).status).toBe(401);
  });
});
