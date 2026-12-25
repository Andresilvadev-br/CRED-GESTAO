import type { Context } from 'hono';
import type { Member, Role } from '@cred/core';

export interface Env {
  DB: D1Database; ASSETS: Fetcher; BUCKET?: R2Bucket; GITHUB_REPO: string; MAIL_FROM: string;
  GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string; RESEND_API_KEY?: string;
}
export interface User { id: string; email: string; name: string; password: string | null; google_sub: string | null; email_verified: number }
export type Vars = { user: User; session: { id: string; kind: string } };
export type Ctx = Context<{ Bindings: Env; Variables: Vars }>;

export class Fail extends Error { constructor(public status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 503, message: string) { super(message); } }
export const uid = () => crypto.randomUUID().replace(/-/g, '');
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
export const secret = () => b64(crypto.getRandomValues(new Uint8Array(32)));
export const sha = async (s: string) => b64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));

const ITER = 100_000; // teto do PBKDF2 em Workers
async function derive(pw: string, salt: Uint8Array, iter: number) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-512', salt: salt as BufferSource, iterations: iter }, k, 256);
}
export async function hashPassword(pw: string) { const salt = crypto.getRandomValues(new Uint8Array(16)); return `pbkdf2$${ITER}$${b64(salt)}$${b64(await derive(pw, salt, ITER))}`; }
export async function checkPassword(pw: string, stored: string | null) {
  // Sem senha gravada, calcula do mesmo jeito para não revelar se o e-mail existe.
  const [, it, salt, want] = (stored ?? `pbkdf2$${ITER}$AAAAAAAAAAAAAAAAAAAAAA$x`).split('$');
  const got = b64(await derive(pw, unb64(salt), +it));
  let diff = got.length ^ want.length;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ (want.charCodeAt(i) || 0);
  return diff === 0;
}

/** Conta tentativas em uma única instrução, sem corrida entre pedidos simultâneos. */
export async function limit(env: Env, key: string, max: number, seconds: number) {
  const now = Date.now();
  const r = await env.DB.prepare(`INSERT INTO attempts(key,n,reset_at) VALUES(?1,1,?2)
    ON CONFLICT(key) DO UPDATE SET n = CASE WHEN reset_at < ?3 THEN 1 ELSE n+1 END, reset_at = CASE WHEN reset_at < ?3 THEN ?2 ELSE reset_at END RETURNING n`)
    .bind(key, now + seconds * 1000, now).first<{ n: number }>();
  if ((r?.n ?? 0) > max) throw new Fail(429, 'Muitas tentativas. Aguarde alguns minutos e tente de novo');
}
export const ipOf = (c: Ctx) => c.req.header('cf-connecting-ip') ?? 'local';

export const email = (v: unknown) => {
  const s = String(v ?? '').trim().toLowerCase();
  if (s.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) throw new Fail(400, 'Informe um e-mail válido');
  return s;
};
export const password = (v: unknown) => {
  const s = String(v ?? '');
  if (s.length < 8 || s.length > 200) throw new Fail(400, 'A senha precisa ter pelo menos 8 caracteres');
  return s;
};
export const text = (v: unknown, label: string, max = 120) => {
  const s = String(v ?? '').trim();
  if (!s || s.length > max) throw new Fail(400, `Preencha: ${label}`);
  return s;
};
export const body = async (c: Ctx): Promise<any> => { try { const b = await c.req.json(); if (b && typeof b === 'object') return b; } catch { /* segue */ } throw new Fail(400, 'Pedido inválido'); };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const mailReady = (env: Env) => !!(env.RESEND_API_KEY && env.MAIL_FROM);
export async function sendMail(env: Env, to: string, subject: string, message: string, link: string, action: string) {
  if (!mailReady(env)) throw new Fail(503, 'O envio de e-mails ainda não foi configurado neste servidor');
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env.MAIL_FROM, to, subject, text: `${message}\n\n${link}`, html: `<div style="font:16px/1.5 Arial;color:#0E1B33;max-width:520px"><h2 style="color:#12264A">CRED GESTÃO</h2><p>${esc(message)}</p><p><a href="${esc(link)}" style="background:#12264A;color:#fff;padding:12px 20px;border-radius:7px;text-decoration:none;display:inline-block">${esc(action)}</a></p></div>` }),
  });
  if (!r.ok) throw new Fail(503, 'Não foi possível enviar o e-mail agora. Tente de novo em instantes');
}

export interface MemberRow { company_id: string; user_id: string; role: Role; perms: string | null; employee_id: string | null; version: number }
export const toMember = (m: MemberRow, name?: string): Member => ({ userId: m.user_id, role: m.role, perms: m.perms ? JSON.parse(m.perms) : null, employeeId: m.employee_id, name });
