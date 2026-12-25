import { kvDel, kvGet, kvSet, tx, wait } from './idb';

/**
 * Cofre local: tudo que vai para o disco é cifrado com AES-GCM.
 * Sem PIN, a chave fica no navegador e não pode ser extraída por código da página.
 * Com PIN, a chave só existe na memória depois do desbloqueio.
 */
export interface Sealed { iv: Uint8Array; d: ArrayBuffer }
let key: CryptoKey | null = null;
const te = new TextEncoder(), td = new TextDecoder();
const importAes = (raw: BufferSource, ex = false) => crypto.subtle.importKey('raw', raw, 'AES-GCM', ex, ['encrypt', 'decrypt']);
async function fromPin(pin: string, salt: Uint8Array) {
  const k = await crypto.subtle.importKey('raw', te.encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: 600_000 }, k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
interface PinBox { salt: Uint8Array; box: Sealed }

export const hasPin = async () => !!(await kvGet('pin'));
/** Abre o cofre. Devolve false quando falta o PIN. */
export async function unlock(pin?: string): Promise<boolean> {
  const p = await kvGet<PinBox>('pin');
  if (p) {
    if (!pin) return false;
    try { key = await importAes(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: p.box.iv as BufferSource }, await fromPin(pin, p.salt), p.box.d)); return true; } catch { throw new Error('PIN incorreto'); }
  }
  key = (await kvGet<CryptoKey>('key')) ?? null;
  if (!key) { key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); await kvSet('key', key); }
  return true;
}
export const lockVault = () => { key = null; };

export async function sealBytes(data: BufferSource, k = key): Promise<Sealed> {
  if (!k) throw new Error('Aplicativo bloqueado');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { iv, d: await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, data) };
}
export const openBytes = (s: Sealed, k = key) => { if (!k) throw new Error('Aplicativo bloqueado'); return crypto.subtle.decrypt({ name: 'AES-GCM', iv: s.iv as BufferSource }, k, s.d); };
export const seal = (v: unknown) => sealBytes(te.encode(JSON.stringify(v)));
export const unseal = async <T,>(s: Sealed): Promise<T> => JSON.parse(td.decode(await openBytes(s)));

/** Liga, troca ou desliga o PIN. Gera uma chave nova e recifra tudo em uma única gravação. */
export async function setPin(pin: string | null) {
  const old = key; if (!old) throw new Error('Aplicativo bloqueado');
  const raw = crypto.getRandomValues(new Uint8Array(32)), next = await importAes(raw);
  const names = ['chunks', 'journal', 'outbox', 'files', 'backups'] as const;
  await navigator.locks.request('cred:recifrar', async () => {
    const all = await Promise.all(names.map((n) => tx([n], 'readonly', (s) => wait(s(n).getAll()) as Promise<any[]>)));
    const again = await Promise.all(all.map((rows) => Promise.all(rows.map(async (r) => ({ ...r, s: await sealBytes(await openBytes(r.s, old), next) })))));
    let box: PinBox | null = null;
    if (pin) { const salt = crypto.getRandomValues(new Uint8Array(16)); box = { salt, box: await sealBytes(raw, await fromPin(pin, salt)) }; }
    await tx(['kv', ...names], 'readwrite', (s) => {
      names.forEach((n, i) => again[i].forEach((r) => s(n).put(r)));
      if (box) { s('kv').put(box, 'pin'); s('kv').delete('key'); } else { s('kv').delete('pin'); s('kv').put(next, 'key'); }
    });
    key = next;
  });
}
export const forgetKeys = async () => { key = null; await kvDel('pin'); await kvDel('key'); };
