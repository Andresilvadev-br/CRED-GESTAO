import { Hono } from 'hono';
import { canDo, checkOp, Clock, CLOCK_RE, mergeOp, Op, Rec, refsOf, Table, TABLES, visible } from '@cred/core';
import { body, Env, Fail, limit, Vars } from './util';
import { memberOf, requireUser } from './auth';

export const data = new Hono<{ Bindings: Env; Variables: Vars }>();
data.use('*', requireUser as any);

const MAX_OPS = 500, PAGE = 1000, PAGE_BYTES = 3_000_000;

/**
 * Um pedido só: envia as alterações do aparelho e recebe as dos outros.
 * Cada operação tem identificador próprio, então repetir o envio nunca duplica nada.
 */
data.post('/sync/:company', async (c) => {
  const id = c.req.param('company'), b = await body(c), db = c.env.DB, user = c.get('user');
  const { member, row } = await memberOf(c, id);
  const ops = (Array.isArray(b.ops) ? b.ops : []) as Op[];
  if (ops.length > MAX_OPS) throw new Fail(413, 'Envio grande demais');
  for (const o of ops) if (!o || typeof o.id !== 'string' || o.id.length > 60 || typeof o.rec !== 'string' || typeof o.group !== 'string' || !o.patch || typeof o.patch !== 'object' || Array.isArray(o.patch) || typeof o.clock !== 'string' || !CLOCK_RE.test(o.clock) || !Object.hasOwn(TABLES, o.table)) throw new Fail(400, 'Alteração malformada');
  const rejected: { id: string; error: string }[] = [], accepted: string[] = [];

  if (ops.length) for (let attempt = 0; ; attempt++) {
    rejected.length = accepted.length = 0;
    const keys = JSON.stringify([...new Set(ops.flatMap((o) => refsOf(o).map(([t, i]) => `${t}\n${i}`)))].map((k) => k.split('\n')));
    const [seqR, doneR, recR, closR] = await db.batch<any>([
      db.prepare('SELECT seq FROM companies WHERE id=?').bind(id),
      db.prepare('SELECT op_id, error FROM applied_ops WHERE company_id=? AND op_id IN (SELECT value FROM json_each(?))').bind(id, JSON.stringify(ops.map((o) => o.id))),
      db.prepare('SELECT r.tbl, r.id, r.data FROM json_each(?2) k CROSS JOIN records r ON r.company_id=?1 AND r.tbl=k.value->>0 AND r.id=k.value->>1').bind(id, keys),
      db.prepare("SELECT id, data FROM records WHERE company_id=? AND tbl='closings'").bind(id),
    ]);
    const seq = seqR.results[0].seq as number, done = new Map(doneR.results.map((r: any) => [r.op_id, r.error]));
    const cur = new Map<string, Rec>(recR.results.map((r: any) => [`${r.tbl}\n${r.id}`, JSON.parse(r.data)]));
    const closings = new Map<string, Rec>(closR.results.map((r: any) => [r.id, JSON.parse(r.data)]));
    const touched = new Set<string>(), audit: any[] = [], log: any[] = [], now = Date.now(), maxClock = now + 3e5;

    const groups = new Map<string, Op[]>();
    for (const o of ops) { if (done.has(o.id)) { const e = done.get(o.id) as string | null; if (e) rejected.push({ id: o.id, error: e }); else accepted.push(o.id); continue; } const g = groups.get(o.group); if (g) g.push(o); else groups.set(o.group, [o]); }
    // Operações do mesmo grupo (venda + entrada, por exemplo) entram todas ou nenhuma.
    for (const list of groups.values()) {
      const undo = new Map<string, Rec | undefined>(), undoClos = new Map(closings), au: any[] = [];
      let error: string | null = null;
      for (const raw of list) {
        // Relógio adiantado demais não pode vencer para sempre as próximas edições.
        const o = Clock.ms(raw.clock) > maxClock ? { ...raw, clock: Clock.make(now, 0, raw.clock.slice(15)) } : raw;
        const k = `${o.table}\n${o.rec}`, before = cur.get(k);
        const alive = (r?: Rec) => (r && !r._del ? r : undefined);
        error = checkOp({ member, closings: [...closings.values()], get: (t, i) => alive(cur.get(`${t}\n${i}`)), raw: () => before }, o);
        if (error) break;
        const after = mergeOp(before, o);
        if (JSON.stringify(after).length > 1_800_000) { error = 'Registro grande demais'; break; }
        if (!undo.has(k)) undo.set(k, before);
        cur.set(k, after);
        if (o.table === 'closings') closings.set(o.rec, after);
        if (o.table !== 'prefs') {
          const ch: Record<string, [unknown, unknown]> = {};
          for (const f of Object.keys(o.patch)) if (JSON.stringify(before?.[f]) !== JSON.stringify(after[f])) ch[f] = [short(before?.[f]), short(after[f])];
          if (o.del !== undefined || Object.keys(ch).length) au.push({ i: o.id, t: o.table, r: o.rec, a: o.del ? 'excluiu' : o.del === false ? 'restaurou' : before ? 'alterou' : 'criou', c: JSON.stringify(ch), at: Math.min(Date.parse(o.at) || now, now) });
        }
      }
      if (error) {
        for (const [k, v] of undo) { if (v) cur.set(k, v); else cur.delete(k); }
        closings.clear(); for (const [k, v] of undoClos) closings.set(k, v);
        // Reenvia o estado verdadeiro para o aparelho corrigir a tela.
        for (const o of list) { rejected.push({ id: o.id, error }); log.push({ i: o.id, e: error }); }
      } else { audit.push(...au); for (const k of undo.keys()) touched.add(k); for (const o of list) { accepted.push(o.id); log.push({ i: o.id, e: null }); } }
    }
    if (!log.length) break;
    const rows = [...touched].map((k, i) => { const [t, r] = k.split('\n'); return { t, i: r, d: JSON.stringify(cur.get(k)), s: seq + i + 1 }; });
    const stmts = [
      db.prepare('INSERT INTO seq_guard(ok) SELECT (SELECT seq FROM companies WHERE id=?)=?').bind(id, seq), db.prepare('DELETE FROM seq_guard'),
      db.prepare('INSERT INTO applied_ops(company_id,op_id,error,at) SELECT ?1, value->>\'i\', value->>\'e\', ?3 FROM json_each(?2)').bind(id, JSON.stringify(log), now),
    ];
    if (rows.length) {
      stmts.push(db.prepare('UPDATE companies SET seq=? WHERE id=?').bind(seq + rows.length, id));
      for (const part of parts(rows)) stmts.push(db.prepare("INSERT INTO records(company_id,tbl,id,data,seq) SELECT ?1, value->>'t', value->>'i', value->>'d', value->>'s' FROM json_each(?2) WHERE true ON CONFLICT(company_id,tbl,id) DO UPDATE SET data=excluded.data, seq=excluded.seq").bind(id, part));
      const st = cur.get('settings\ncompany');
      if (touched.has('settings\ncompany') && st?.name) stmts.push(db.prepare('UPDATE companies SET name=? WHERE id=?').bind(st.name, id));
    }
    for (const part of parts(audit)) stmts.push(db.prepare("INSERT INTO audit(company_id,id,at,user_id,user_name,tbl,rec_id,action,changes) SELECT ?1, value->>'i', value->>'at', ?3, ?4, value->>'t', value->>'r', value->>'a', value->>'c' FROM json_each(?2)").bind(id, part, user.id, user.name));
    try { await db.batch(stmts); break; } catch (e) {
      // Outro aparelho gravou entre a leitura e a escrita: lê de novo e refaz a junção.
      if (attempt >= 6 || !/constraint/i.test(String(e))) throw e;
      await new Promise((r) => setTimeout(r, 20 + Math.random() * 80 * attempt));
    }
  }

  // Acesso alterado: o aparelho precisa começar do zero, com só o que pode ver agora.
  const reset = !!b.version && b.version !== row.version, cursor = reset ? 0 : Math.max(0, Number(b.cursor) || 0);
  const { results } = await db.prepare('SELECT tbl, id, data, seq FROM records WHERE company_id=? AND seq>? ORDER BY seq LIMIT ?').bind(id, cursor, PAGE).all<{ tbl: Table; id: string; data: string; seq: number }>();
  const changes: [Table, Rec][] = [];
  let next = cursor, bytes = 0, more = results.length === PAGE;
  for (const r of results) {
    if (bytes > PAGE_BYTES) { more = true; break; }
    const v = visible(member, r.tbl, JSON.parse(r.data));
    // Um registro que deixou de ser visível (mudou de dono, por exemplo) sai do aparelho.
    if (v) changes.push([r.tbl, v]); else if (cursor) changes.push([r.tbl, { id: r.id, _del: true, _hidden: true }]);
    next = r.seq; bytes += r.data.length;
  }
  // Registros recusados voltam na versão do servidor para corrigir a tela.
  if (rejected.length) {
    const bad = new Set(rejected.map((r) => r.id)), ks = ops.filter((o) => bad.has(o.id)).map((o) => [o.table, o.rec]);
    const { results: rs } = await db.prepare('SELECT r.tbl, r.id, r.data FROM json_each(?2) k CROSS JOIN records r ON r.company_id=?1 AND r.tbl=k.value->>0 AND r.id=k.value->>1').bind(id, JSON.stringify(ks)).all<any>();
    const found = new Map(rs.map((r) => [`${r.tbl}\n${r.id}`, visible(member, r.tbl, JSON.parse(r.data))]));
    for (const [t, i] of ks) changes.push([t as Table, found.get(`${t}\n${i}`) ?? { id: i as string, _del: true, _hidden: true }]);
  }
  return c.json({ accepted, rejected, changes, cursor: next, more, reset, version: row.version, member, now: Date.now() });
});
const short = (v: unknown) => { const s = JSON.stringify(v); return s && s.length > 4000 ? '(conteúdo extenso)' : (v ?? null); };
/** Parâmetros do D1 vão até 2 MB; divide em blocos com folga. */
function parts(rows: any[]): string[] {
  const out: string[] = []; let cur: string[] = [], n = 0;
  for (const r of rows) { const s = JSON.stringify(r), len = new TextEncoder().encode(s).length; if (n + len > 1_700_000 && cur.length) { out.push(`[${cur.join(',')}]`); cur = []; n = 0; } cur.push(s); n += len; }
  if (cur.length) out.push(`[${cur.join(',')}]`);
  return out;
}

data.get('/audit/:company', async (c) => {
  const id = c.req.param('company'), { member } = await memberOf(c, id);
  if (!canDo(member, 'auditoria')) throw new Fail(403, 'Seu acesso não permite ver o histórico');
  const q = c.req.query(), where = ['company_id=?', 'at<?'], args: any[] = [id, Number(q.before) || Date.now() + 1];
  if (q.table && q.rec) { where.push('tbl=?', 'rec_id=?'); args.push(q.table, q.rec); }
  if (q.user) { where.push('user_id=?'); args.push(q.user); }
  const { results } = await c.env.DB.prepare(`SELECT id,at,user_id,user_name,tbl,rec_id,action,changes FROM audit WHERE ${where.join(' AND ')} ORDER BY at DESC LIMIT 100`).bind(...args).all<any>();
  return c.json({ rows: results.map((r) => ({ ...r, changes: JSON.parse(r.changes) })) });
});

// ── Anexos ──
const TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'], MAX_FILE = 1_500_000;
data.put('/files/:company/:id', async (c) => {
  const { company, id } = c.req.param(); await memberOf(c, company); await limit(c.env, `arq:${c.get('user').id}`, 600, 3600);
  const type = (c.req.header('content-type') ?? '').split(';')[0], buf = await c.req.arrayBuffer();
  if (!/^[\w-]{8,60}$/.test(id) || !TYPES.includes(type)) throw new Fail(400, 'Envie imagens JPG, PNG, WebP ou PDF');
  if (!buf.byteLength || buf.byteLength > MAX_FILE) throw new Fail(413, 'O arquivo passa de 1,5 MB');
  // Um anexo nunca é substituído: o mesmo identificador só pode ser enviado uma vez.
  const r = await c.env.DB.prepare('INSERT INTO files(company_id,id,type,size,body,uploaded_by,at) VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING').bind(company, id, type, buf.byteLength, c.env.BUCKET ? null : buf, c.get('user').id, Date.now()).run();
  if (c.env.BUCKET && r.meta.changes) await c.env.BUCKET.put(`${company}/${id}`, buf, { httpMetadata: { contentType: type } });
  return c.json({ ok: true });
});
data.get('/files/:company/:id', async (c) => {
  const { company, id } = c.req.param(); await memberOf(c, company);
  const f = await c.env.DB.prepare('SELECT type, body FROM files WHERE company_id=? AND id=?').bind(company, id).first<{ type: string; body: ArrayBuffer | number[] | null }>();
  if (!f) throw new Fail(404, 'Anexo não encontrado');
  const b = f.body ? new Uint8Array(f.body as any) : (await c.env.BUCKET?.get(`${company}/${id}`))?.body;
  if (!b) throw new Fail(404, 'Anexo não encontrado');
  return new Response(b as any, { headers: { 'content-type': f.type, 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff', 'content-security-policy': "sandbox; default-src 'none'" } });
});
