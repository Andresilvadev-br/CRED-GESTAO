/** Ponte com o aplicativo desktop (preload do Electron). Ausente no navegador. */
export interface Desktop {
  server: string; version: string; platform: string;
  getToken(): Promise<string | null>; setToken(t: string | null): Promise<void>;
  saveBackup(name: string, data: ArrayBuffer): Promise<string>; googleLogin(url: string): Promise<void>; onAuthCode(cb: (code: string) => void): void;
}
declare global { interface Window { credDesktop?: Desktop } }
export const desktop = typeof window !== 'undefined' ? window.credDesktop : undefined;
export const SERVER = desktop?.server ?? '';

export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }
let token: string | null | undefined;
export const keepToken = async (t: string | null) => { token = t; await desktop?.setToken(t); };

export async function api<T = any>(method: string, path: string, body?: unknown, raw?: { data: BodyInit; type: string }): Promise<T> {
  const headers: Record<string, string> = {};
  if (desktop) { if (token === undefined) token = await desktop.getToken(); if (token) headers.authorization = `Bearer ${token}`; }
  if (raw) headers['content-type'] = raw.type; else if (body !== undefined) headers['content-type'] = 'application/json';
  let r: Response;
  try { r = await fetch(`${SERVER}/api${path}`, { method, headers, credentials: 'same-origin', body: raw?.data ?? (body === undefined ? undefined : JSON.stringify(body)), signal: AbortSignal.timeout(60_000) }); }
  catch { throw new ApiError(0, 'Sem conexão com o servidor'); }
  if (!r.ok) { let m = 'O servidor não respondeu como esperado'; try { m = (await r.json()).error ?? m; } catch { /* resposta sem JSON */ } throw new ApiError(r.status, m); }
  if (r.headers.get('content-type')?.includes('application/json')) return r.json();
  return (await r.arrayBuffer()) as T;
}
