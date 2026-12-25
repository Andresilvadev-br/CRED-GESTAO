import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { initialRecords, isAdmin, MODULES, Role, ROLE_LABEL, SPECIALS, todayIn, canDo, Clock } from '@cred/core';
import { body, checkPassword, Ctx, email, Env, Fail, hashPassword, ipOf, limit, mailReady, MemberRow, password, secret, sendMail, sha, text, toMember, uid, User, Vars } from './util';

const COOKIE = 'cred_sessao', DAY = 864e5, SESSION = 60 * DAY;
const secure = (c: Ctx) => new URL(c.req.url).protocol === 'https:';

async function openSession(c: Ctx, userId: string, kind: 'web' | 'desktop') {
  const token = secret(), now = Date.now(), id = uid();
  const ua = c.req.header('user-agent') ?? '';
  const os = /Windows/.test(ua) ? 'Windows' : /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Dispositivo';
  const app = kind === 'desktop' ? 'aplicativo' : /Edg\//.test(ua) ? 'Edge' : /Firefox/.test(ua) ? 'Firefox' : /Chrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'navegador';
  await c.env.DB.prepare('INSERT INTO sessions(id,token_hash,user_id,device,kind,created_at,last_seen,expires_at) VALUES(?,?,?,?,?,?,?,?)')
    .bind(id, await sha(token), userId, `${os}, ${app}`, kind, now, now, now + SESSION).run();
  if (kind === 'web') setCookie(c, COOKIE, token, { httpOnly: true, secure: secure(c), sameSite: 'Lax', path: '/', maxAge: SESSION / 1000 });
  return kind === 'desktop' ? token : undefined;
}

export async function requireUser(c: Ctx, next: () => Promise<void>) {
  const bearer = c.req.header('authorization')?.replace(/^Bearer /, ''), token = bearer || getCookie(c, COOKIE);
  if (!token) throw new Fail(401, 'Entre na sua conta');
  const now = Date.now();
  const r = await c.env.DB.prepare('SELECT s.id sid, s.kind, s.last_seen, u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?').bind(await sha(token), now).first<User & { sid: string; kind: string; last_seen: number }>();
  if (!r) throw new Fail(401, 'Sua sessão terminou. Entre de novo');
  if (now - r.last_seen > 36e5) await c.env.DB.prepare('UPDATE sessions SET last_seen=?, expires_at=? WHERE id=?').bind(now, now + SESSION, r.sid).run();
  c.set('user', r); c.set('session', { id: r.sid, kind: r.kind });
  await next();
}

export async function memberOf(c: Ctx, companyId: string) {
  const m = await c.env.DB.prepare('SELECT m.*, c.team_access, c.name cname, c.seq FROM members m JOIN companies c ON c.id=m.company_id WHERE m.company_id=? AND m.user_id=?').bind(companyId, c.get('user').id).first<MemberRow & { team_access: number; cname: string; seq: number }>();
  // Mesma resposta para empresa inexistente e empresa alheia.
  if (!m) throw new Fail(404, 'Empresa não encontrada');
  if (!isAdmin(m.role) && !m.team_access) throw new Fail(403, 'No momento, somente o administrativo tem acesso a esta empresa');
  return { member: toMember(m, c.get('user').name), row: m };
}
async function admin(c: Ctx, id: string) { const m = await memberOf(c, id); if (!canDo(m.member, 'usuarios')) throw new Fail(403, 'Somente o administrativo gerencia usuários'); return m; }

async function createCompany(env: Env, userId: string, name: string) {
  const id = uid(), now = Date.now(), clock = Clock.make(now, 0, 'servidor');
  const rows = initialRecords({ name, date: todayIn('America/Recife') }).map((r, i) => ({ t: r.table, i: r.id, s: i + 1, d: JSON.stringify({ id: r.id, ...r.data, _c: Object.fromEntries(Object.keys(r.data).map((k) => [k, clock])) }) }));
  await env.DB.batch([
    env.DB.prepare('INSERT INTO companies(id,name,seq,created_by,created_at) VALUES(?,?,?,?,?)').bind(id, name, rows.length, userId, now),
    env.DB.prepare("INSERT INTO members(company_id,user_id,role,created_at) VALUES(?,?,'proprietario',?)").bind(id, userId, now),
    env.DB.prepare("INSERT INTO records(company_id,tbl,id,data,seq) SELECT ?1, j.value->>'t', j.value->>'i', j.value->>'d', j.value->>'s' FROM json_each(?2) j").bind(id, JSON.stringify(rows)),
  ]);
  return id;
}

async function profile(env: Env, u: User) {
  const { results } = await env.DB.prepare('SELECT m.*, c.name cname, c.team_access FROM members m JOIN companies c ON c.id=m.company_id WHERE m.user_id=? ORDER BY c.created_at').bind(u.id).all<MemberRow & { cname: string; team_access: number }>();
  return {
    user: { id: u.id, name: u.name, email: u.email, hasPassword: !!u.password, google: !!u.google_sub },
    companies: results.map((m) => ({ id: m.company_id, name: m.cname, teamAccess: !!m.team_access, blocked: !isAdmin(m.role) && !m.team_access, version: m.version, member: toMember(m, u.name) })),
  };
}
const getUser = (env: Env, id: string) => env.DB.prepare('SELECT * FROM users WHERE id=?').bind(id).first<User>();
const kindOf = (v: unknown) => (v === 'desktop' ? 'desktop' : 'web') as 'web' | 'desktop';
const cleanPerms = (p: any): string | null => {
  if (!p) return null;
  const L = ['nenhum', 'proprios', 'ver', 'editar', 'total'];
  return JSON.stringify({ modules: Object.fromEntries(MODULES.map(([m]) => [m, L.includes(p.modules?.[m]) ? p.modules[m] : 'nenhum'])), specials: SPECIALS.map(([s]) => s).filter((s) => s !== 'usuarios' && p.specials?.includes(s)) });
};
const roleOf = (v: unknown): Role => { if (typeof v !== 'string' || !Object.hasOwn(ROLE_LABEL, v)) throw new Fail(400, 'Perfil inválido'); return v as Role; };

export const auth = new Hono<{ Bindings: Env; Variables: Vars }>();

auth.get('/config', (c) => c.json({ google: !!(c.env.GOOGLE_CLIENT_ID && c.env.GOOGLE_CLIENT_SECRET), mail: mailReady(c.env) }));

auth.post('/signup', async (c) => {
  await limit(c.env, `signup:${ipOf(c)}`, 10, 3600);
  const b = await body(c), mail = email(b.email), pw = password(b.password), name = text(b.name, 'seu nome');
  if (!b.terms) throw new Fail(400, 'Aceite os termos de uso para criar a conta');
  const company = b.invite ? null : text(b.company, 'nome da empresa');
  if (await c.env.DB.prepare('SELECT 1 FROM users WHERE email=?').bind(mail).first()) throw new Fail(409, 'Já existe uma conta com este e-mail. Entre ou recupere a senha');
  const id = uid();
  await c.env.DB.prepare('INSERT INTO users(id,email,name,password,created_at,terms_at) VALUES(?,?,?,?,?,?)').bind(id, mail, name, await hashPassword(pw), Date.now(), Date.now()).run();
  if (company) await createCompany(c.env, id, company);
  const token = await openSession(c, id, kindOf(b.client));
  return c.json({ token, ...(await profile(c.env, (await getUser(c.env, id))!)) });
});

auth.post('/login', async (c) => {
  const b = await body(c), mail = email(b.email);
  await limit(c.env, `login:${ipOf(c)}`, 40, 900); await limit(c.env, `login:${mail}`, 8, 900);
  const u = await c.env.DB.prepare('SELECT * FROM users WHERE email=?').bind(mail).first<User>();
  if (!(await checkPassword(String(b.password ?? '').slice(0, 200), u?.password ?? null)) || !u) throw new Fail(401, 'E-mail ou senha incorretos');
  await c.env.DB.prepare('DELETE FROM attempts WHERE key=?').bind(`login:${mail}`).run();
  const token = await openSession(c, u.id, kindOf(b.client));
  return c.json({ token, ...(await profile(c.env, u)) });
});

auth.post('/forgot', async (c) => {
  if (!mailReady(c.env)) throw new Fail(503, 'A recuperação por e-mail ainda não foi configurada neste servidor');
  const mail = email((await body(c)).email);
  await limit(c.env, `forgot:${ipOf(c)}`, 10, 3600); await limit(c.env, `forgot:${mail}`, 3, 3600);
  const u = await c.env.DB.prepare('SELECT id FROM users WHERE email=?').bind(mail).first<{ id: string }>();
  if (u) {
    const t = secret();
    await c.env.DB.prepare("INSERT INTO tokens(hash,purpose,user_id,expires_at) VALUES(?,'senha',?,?)").bind(await sha(t), u.id, Date.now() + 36e5).run();
    await sendMail(c.env, mail, 'Crie uma nova senha', 'Recebemos um pedido para trocar a senha da sua conta. O link vale por 1 hora. Se não foi você, ignore este e-mail.', `${new URL(c.req.url).origin}/app/#/nova-senha?t=${t}`, 'Criar nova senha');
  }
  return c.json({ ok: true });
});
async function takeToken(env: Env, t: unknown, purpose: string) {
  const r = await env.DB.prepare('DELETE FROM tokens WHERE hash=? AND purpose=? RETURNING *').bind(await sha(String(t ?? '')), purpose).first<{ user_id: string; data: string; expires_at: number }>();
  if (!r || r.expires_at < Date.now()) throw new Fail(400, 'Este link venceu ou já foi usado');
  return r;
}
auth.post('/reset', async (c) => {
  await limit(c.env, `reset:${ipOf(c)}`, 20, 3600);
  const b = await body(c), pw = password(b.password), t = await takeToken(c.env, b.token, 'senha');
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET password=?, email_verified=1 WHERE id=?').bind(await hashPassword(pw), t.user_id),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(t.user_id),
  ]);
  return c.json({ ok: true });
});

// ── Google (código de autorização com PKCE) ──
auth.get('/google', async (c) => {
  if (!c.env.GOOGLE_CLIENT_ID) throw new Fail(503, 'O login com Google ainda não foi configurado');
  await limit(c.env, `google:${ipOf(c)}`, 40, 900);
  const state = secret(), verifier = secret(), challenge = c.req.query('challenge');
  await c.env.DB.prepare("INSERT INTO tokens(hash,purpose,data,expires_at) VALUES(?,'google',?,?)").bind(await sha(state), JSON.stringify({ verifier, challenge }), Date.now() + 6e5).run();
  setCookie(c, 'cred_g', state, { httpOnly: true, secure: secure(c), sameSite: 'Lax', path: '/api', maxAge: 600 });
  const q = new URLSearchParams({ client_id: c.env.GOOGLE_CLIENT_ID, redirect_uri: `${new URL(c.req.url).origin}/api/auth/google/callback`, response_type: 'code', scope: 'openid email profile', state, code_challenge: await sha(verifier), code_challenge_method: 'S256', prompt: 'select_account' });
  return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${q}`);
});
auth.get('/google/callback', async (c) => {
  const state = c.req.query('state'), back = (m: string) => c.redirect(`/app/#/entrar?erro=${encodeURIComponent(m)}`);
  if (!state || state !== getCookie(c, 'cred_g')) return back('O login com Google não foi concluído. Tente de novo');
  deleteCookie(c, 'cred_g', { path: '/api' });
  try {
    const d = JSON.parse((await takeToken(c.env, state, 'google')).data);
    const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ code: c.req.query('code') ?? '', client_id: c.env.GOOGLE_CLIENT_ID!, client_secret: c.env.GOOGLE_CLIENT_SECRET!, redirect_uri: `${new URL(c.req.url).origin}/api/auth/google/callback`, grant_type: 'authorization_code', code_verifier: d.verifier }) });
    const tk = await r.json<any>();
    // O id_token veio direto do Google por TLS; a assinatura já está garantida pelo canal.
    const p = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(tk.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')), (x) => x.charCodeAt(0))));
    if (p.aud !== c.env.GOOGLE_CLIENT_ID || !p.email_verified) return back('O Google não confirmou este e-mail');
    const mail = email(p.email);
    let u = await c.env.DB.prepare('SELECT * FROM users WHERE google_sub=?').bind(p.sub).first<User>();
    if (!u) {
      u = await c.env.DB.prepare('SELECT * FROM users WHERE email=?').bind(mail).first<User>();
      if (u) {
        // Conta criada com este e-mail sem confirmação: a senha e as sessões antigas podem não ser do dono.
        const st = [c.env.DB.prepare('UPDATE users SET google_sub=?, email_verified=1' + (u.email_verified ? '' : ', password=NULL') + ' WHERE id=?').bind(p.sub, u.id)];
        if (!u.email_verified) st.push(c.env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(u.id));
        await c.env.DB.batch(st);
      } else {
        const id = uid();
        await c.env.DB.prepare('INSERT INTO users(id,email,name,google_sub,email_verified,created_at,terms_at) VALUES(?,?,?,?,1,?,?)').bind(id, mail, String(p.name ?? mail).slice(0, 120), p.sub, Date.now(), Date.now()).run();
        u = await getUser(c.env, id);
      }
    }
    if (d.challenge) {
      // Aplicativo desktop: devolve um código de uso único ao próprio computador; só quem iniciou o login tem o verificador.
      const code = secret();
      await c.env.DB.prepare("INSERT INTO tokens(hash,purpose,user_id,data,expires_at) VALUES(?,'desktop',?,?,?)").bind(await sha(code), u!.id, d.challenge, Date.now() + 12e4).run();
      return c.redirect(`credgestao://auth?code=${code}`);
    }
    await openSession(c, u!.id, 'web');
    return c.redirect('/app/#/');
  } catch { return back('O login com Google não foi concluído. Tente de novo'); }
});
auth.post('/desktop', async (c) => {
  await limit(c.env, `desktop:${ipOf(c)}`, 20, 900);
  const b = await body(c), t = await takeToken(c.env, b.code, 'desktop');
  if (t.data !== (await sha(String(b.verifier ?? '')))) throw new Fail(400, 'Login não reconhecido');
  const token = await openSession(c, t.user_id, 'desktop');
  return c.json({ token, ...(await profile(c.env, (await getUser(c.env, t.user_id))!)) });
});

// ── Daqui para baixo, sempre com sessão ──
export const account = new Hono<{ Bindings: Env; Variables: Vars }>();
account.use('*', requireUser as any);
account.get('/me', async (c) => c.json(await profile(c.env, c.get('user'))));
account.post('/logout', async (c) => { await c.env.DB.prepare('DELETE FROM sessions WHERE id=?').bind(c.get('session').id).run(); deleteCookie(c, COOKIE, { path: '/' }); return c.json({ ok: true }); });
account.patch('/me', async (c) => {
  const b = await body(c), u = c.get('user');
  if (b.name !== undefined) await c.env.DB.prepare('UPDATE users SET name=? WHERE id=?').bind(text(b.name, 'nome'), u.id).run();
  if (b.password !== undefined) {
    await limit(c.env, `senha:${u.id}`, 8, 900);
    if (u.password && !(await checkPassword(String(b.current ?? ''), u.password))) throw new Fail(403, 'A senha atual não confere');
    await c.env.DB.batch([c.env.DB.prepare('UPDATE users SET password=? WHERE id=?').bind(await hashPassword(password(b.password)), u.id), c.env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND id<>?').bind(u.id, c.get('session').id)]);
  }
  return c.json(await profile(c.env, (await getUser(c.env, u.id))!));
});
account.get('/devices', async (c) => c.json({ current: c.get('session').id, devices: (await c.env.DB.prepare('SELECT id,device,kind,created_at,last_seen FROM sessions WHERE user_id=? AND expires_at>? ORDER BY last_seen DESC').bind(c.get('user').id, Date.now()).all()).results }));
account.delete('/devices/:id', async (c) => { await c.env.DB.prepare('DELETE FROM sessions WHERE id=? AND user_id=?').bind(c.req.param('id'), c.get('user').id).run(); return c.json({ ok: true }); });

/** LGPD: exclusão da conta. Empresas sem outro proprietário são apagadas junto. */
account.delete('/me', async (c) => {
  const u = c.get('user'), b = await body(c);
  await limit(c.env, `apagar:${u.id}`, 8, 900);
  if (u.password ? !(await checkPassword(String(b.password ?? ''), u.password)) : b.confirm !== u.email) throw new Fail(403, 'Não foi possível confirmar sua identidade');
  const { results } = await c.env.DB.prepare("SELECT company_id id FROM members m WHERE user_id=?1 AND role='proprietario' AND NOT EXISTS(SELECT 1 FROM members o WHERE o.company_id=m.company_id AND o.role='proprietario' AND o.user_id<>?1)").bind(u.id).all<{ id: string }>();
  const ids = JSON.stringify(results.map((r) => r.id)), inn = 'IN (SELECT value FROM json_each(?))';
  if (c.env.BUCKET) for (const r of results) {
    let cursor: string | undefined;
    do { const l = await c.env.BUCKET.list({ prefix: `${r.id}/`, cursor }); if (l.objects.length) await c.env.BUCKET.delete(l.objects.map((o) => o.key)); cursor = l.truncated ? l.cursor : undefined; } while (cursor);
  }
  await c.env.DB.batch([
    ...['records', 'applied_ops', 'audit', 'files', 'invites', 'members'].map((t) => c.env.DB.prepare(`DELETE FROM ${t} WHERE company_id ${inn}`).bind(ids)),
    c.env.DB.prepare(`DELETE FROM companies WHERE id ${inn}`).bind(ids),
    ...['members', 'sessions', 'tokens'].map((t) => c.env.DB.prepare(`DELETE FROM ${t} WHERE user_id=?`).bind(u.id)),
    c.env.DB.prepare("UPDATE audit SET user_name='Usuário removido' WHERE user_id=?").bind(u.id),
    c.env.DB.prepare('DELETE FROM users WHERE id=?').bind(u.id),
  ]);
  deleteCookie(c, COOKIE, { path: '/' });
  return c.json({ ok: true });
});

account.post('/companies', async (c) => {
  await limit(c.env, `empresa:${c.get('user').id}`, 10, 86400);
  const id = await createCompany(c.env, c.get('user').id, text((await body(c)).name, 'nome da empresa'));
  return c.json({ id, ...(await profile(c.env, c.get('user'))) });
});
account.patch('/companies/:id', async (c) => {
  const id = c.req.param('id'), b = await body(c); await admin(c, id);
  if (typeof b.teamAccess === 'boolean') await c.env.DB.prepare('UPDATE companies SET team_access=? WHERE id=?').bind(b.teamAccess ? 1 : 0, id).run();
  if (b.name !== undefined) await c.env.DB.prepare('UPDATE companies SET name=? WHERE id=?').bind(text(b.name, 'nome'), id).run();
  return c.json(await profile(c.env, c.get('user')));
});
account.get('/companies/:id/members', async (c) => {
  const id = c.req.param('id'); await admin(c, id);
  const [m, i] = await c.env.DB.batch<any>([
    c.env.DB.prepare('SELECT m.*, u.name, u.email FROM members m JOIN users u ON u.id=m.user_id WHERE company_id=? ORDER BY m.created_at').bind(id),
    c.env.DB.prepare('SELECT id,email,role,expires_at FROM invites WHERE company_id=? AND expires_at>?').bind(id, Date.now()),
  ]);
  return c.json({ members: m.results.map((x: any) => ({ ...toMember(x, x.name), email: x.email })), invites: i.results });
});
/** Só o proprietário mexe em proprietários, e a empresa nunca fica sem um. */
async function guardOwner(c: Ctx, company: string, target: string, me: { role: Role }, nextRole: Role | null) {
  const t = await c.env.DB.prepare('SELECT role FROM members WHERE company_id=? AND user_id=?').bind(company, target).first<{ role: Role }>();
  if (!t) throw new Fail(404, 'Usuário não encontrado');
  if ((t.role === 'proprietario' || nextRole === 'proprietario') && me.role !== 'proprietario') throw new Fail(403, 'Somente o proprietário altera proprietários');
  if (t.role === 'proprietario' && nextRole !== 'proprietario') {
    const n = await c.env.DB.prepare("SELECT COUNT(*) n FROM members WHERE company_id=? AND role='proprietario'").bind(company).first<{ n: number }>();
    if ((n?.n ?? 0) < 2) throw new Fail(409, 'A empresa precisa de pelo menos um proprietário');
  }
}
account.patch('/companies/:id/members/:user', async (c) => {
  const { id, user } = c.req.param(), me = await admin(c, id), b = await body(c), role = roleOf(b.role);
  await guardOwner(c, id, user, me.member, role);
  await c.env.DB.prepare('UPDATE members SET role=?, perms=?, employee_id=?, version=version+1 WHERE company_id=? AND user_id=?').bind(role, isAdmin(role) ? null : cleanPerms(b.perms), b.employeeId ? String(b.employeeId).slice(0, 120) : null, id, user).run();
  return c.json({ ok: true });
});
account.delete('/companies/:id/members/:user', async (c) => {
  const { id, user } = c.req.param();
  const me = user === c.get('user').id ? await memberOf(c, id) : await admin(c, id);
  await guardOwner(c, id, user, me.member, null);
  await c.env.DB.prepare('DELETE FROM members WHERE company_id=? AND user_id=?').bind(id, user).run();
  return c.json({ ok: true });
});
account.post('/companies/:id/invites', async (c) => {
  const id = c.req.param('id'), me = await admin(c, id), b = await body(c), role = roleOf(b.role), mail = email(b.email);
  if (role === 'proprietario' && me.member.role !== 'proprietario') throw new Fail(403, 'Somente o proprietário convida outro proprietário');
  if (!isAdmin(role) && !me.row.team_access) throw new Fail(403, 'Libere o acesso da equipe antes de convidar este perfil');
  await limit(c.env, `convite:${id}`, 50, 86400);
  const t = secret(), link = `${new URL(c.req.url).origin}/app/#/convite?t=${t}`;
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM invites WHERE company_id=? AND email=?').bind(id, mail),
    c.env.DB.prepare('INSERT INTO invites(id,token_hash,company_id,email,role,perms,employee_id,created_by,expires_at) VALUES(?,?,?,?,?,?,?,?,?)').bind(uid(), await sha(t), id, mail, role, isAdmin(role) ? null : cleanPerms(b.perms), b.employeeId ? String(b.employeeId).slice(0, 120) : null, c.get('user').id, Date.now() + 7 * DAY),
  ]);
  let sent = false;
  if (mailReady(c.env)) try { await sendMail(c.env, mail, `Convite para ${me.row.cname}`, `${c.get('user').name} convidou você para usar o CRED GESTÃO na empresa ${me.row.cname}. O convite vale por 7 dias.`, link, 'Aceitar convite'); sent = true; } catch { /* o link segue na resposta */ }
  return c.json({ link, sent });
});
account.delete('/companies/:id/invites/:invite', async (c) => { const { id, invite } = c.req.param(); await admin(c, id); await c.env.DB.prepare('DELETE FROM invites WHERE id=? AND company_id=?').bind(invite, id).run(); return c.json({ ok: true }); });
account.post('/invites/accept', async (c) => {
  const u = c.get('user'); await limit(c.env, `aceite:${u.id}`, 20, 3600);
  const h = await sha(String((await body(c)).token ?? ''));
  const i = await c.env.DB.prepare('SELECT * FROM invites WHERE token_hash=? AND expires_at>?').bind(h, Date.now()).first<any>();
  if (!i) throw new Fail(400, 'Este convite venceu ou já foi usado');
  if (i.email !== u.email) throw new Fail(403, `Este convite foi enviado para ${i.email}. Entre com essa conta`);
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO members(company_id,user_id,role,perms,employee_id,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING').bind(i.company_id, u.id, i.role, i.perms, i.employee_id, Date.now()),
    c.env.DB.prepare('DELETE FROM invites WHERE id=?').bind(i.id),
  ]);
  return c.json({ company: i.company_id, ...(await profile(c.env, u)) });
});
