import { Hono } from 'hono';
import { account, auth } from './auth';
import { data } from './data';
import { Ctx, Env, Fail, Vars } from './util';

const app = new Hono<{ Bindings: Env; Variables: Vars }>().basePath('/api');
const DESKTOP = 'app://cred';

app.use('*', async (c, next) => {
  const origin = c.req.header('origin'), self = new URL(c.req.url).origin;
  if (origin && origin !== self && origin !== DESKTOP) return c.json({ error: 'Origem não autorizada' }, 403);
  // Pedidos que mudam dados com cookie precisam vir do próprio site.
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) && !c.req.header('authorization') && origin !== self && origin !== DESKTOP) return c.json({ error: 'Origem não autorizada' }, 403);
  const cors = (h: Headers) => { if (origin === DESKTOP) { h.set('access-control-allow-origin', DESKTOP); h.set('access-control-allow-headers', 'authorization,content-type'); h.set('access-control-allow-methods', 'GET,POST,PUT,PATCH,DELETE'); h.set('access-control-max-age', '86400'); h.set('vary', 'origin'); } };
  if (c.req.method === 'OPTIONS') { const h = new Headers(); cors(h); return new Response(null, { status: 204, headers: h }); }
  await next();
  cors(c.res.headers);
  c.res.headers.set('x-content-type-options', 'nosniff');
  if (!c.res.headers.has('cache-control')) c.res.headers.set('cache-control', 'no-store');
});
app.onError((e, c) => {
  if (e instanceof Fail) return c.json({ error: e.message }, e.status);
  console.error(e);
  return c.json({ error: 'Algo falhou no servidor. Seus dados continuam salvos neste aparelho' }, 500);
});
app.notFound((c) => c.json({ error: 'Endereço não encontrado' }, 404));

app.get('/health', (c) => c.json({ ok: true }));
/** Versões publicadas de verdade no GitHub. Sem release, a lista vem vazia e a página não mostra botões de download. */
app.get('/releases', async (c) => {
  const cache = (caches as any).default as Cache, key = new Request(new URL('/api/releases', c.req.url).toString());
  const hit = await cache.match(key); if (hit) return new Response(hit.body, hit);
  let releases: any[] = [];
  try {
    const r = await fetch(`https://api.github.com/repos/${c.env.GITHUB_REPO}/releases?per_page=20`, { headers: { 'user-agent': 'cred-gestao', accept: 'application/vnd.github+json' } });
    if (r.ok) releases = (await r.json<any[]>()).filter((x) => !x.draft).map((x) => ({ version: x.tag_name, name: x.name, date: x.published_at, notes: x.body ?? '', prerelease: x.prerelease, assets: x.assets.filter((a: any) => a.state === 'uploaded').map((a: any) => ({ name: a.name, size: a.size, url: a.browser_download_url })) }));
  } catch { /* GitHub fora do ar: responde vazio */ }
  const res = c.json({ releases }, 200, { 'cache-control': 'public, max-age=600' });
  c.executionCtx.waitUntil(cache.put(key, res.clone()));
  return res;
});
app.route('/auth', auth);
app.route('/account', account);
app.route('/data', data);

async function daily(env: Env) {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at<?').bind(now), env.DB.prepare('DELETE FROM tokens WHERE expires_at<?').bind(now),
    env.DB.prepare('DELETE FROM invites WHERE expires_at<?').bind(now), env.DB.prepare('DELETE FROM attempts WHERE reset_at<?').bind(now),
    env.DB.prepare('DELETE FROM applied_ops WHERE at<?').bind(now - 180 * 864e5),
  ]);
  if (!env.BUCKET) return;
  // Cópia diária por empresa, guardada por 30 dias.
  const day = new Date(now).toISOString().slice(0, 10), old = new Date(now - 30 * 864e5).toISOString().slice(0, 10);
  const { results } = await env.DB.prepare('SELECT id, seq FROM companies').all<{ id: string; seq: number }>();
  for (const co of results) {
    for (let from = 0, n = 0; from < co.seq; n++) {
      const { results: rs } = await env.DB.prepare('SELECT tbl, data, seq FROM records WHERE company_id=? AND seq>? ORDER BY seq LIMIT 5000').bind(co.id, from).all<{ tbl: string; data: string; seq: number }>();
      if (!rs.length) break;
      await env.BUCKET.put(`${co.id}/backup/${day}/${String(n).padStart(4, '0')}.ndjson`, rs.map((r) => `["${r.tbl}",${r.data}]`).join('\n'));
      from = rs[rs.length - 1].seq;
    }
    const l = await env.BUCKET.list({ prefix: `${co.id}/backup/` });
    const gone = l.objects.filter((o) => o.key.split('/')[2] < old).map((o) => o.key);
    if (gone.length) await env.BUCKET.delete(gone);
  }
}
export default { fetch: app.fetch, scheduled: (_: unknown, env: Env, ctx: ExecutionContext) => ctx.waitUntil(daily(env)) };
export type { Ctx };
