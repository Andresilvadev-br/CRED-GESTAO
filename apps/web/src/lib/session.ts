import { api, keepToken } from './api';
import { DEMO, kvDel, kvGet, kvSet } from './idb';
import { forgetKeys } from './vault';
import { Company, CompanyStore, wipeCompany } from './store';

export interface Profile { user: { id: string; name: string; email: string; hasPassword: boolean; google: boolean }; companies: Company[]; active?: string }
let current: Profile | null = null; const subs = new Set<(p: Profile | null) => void>();
export const onProfile = (f: (p: Profile | null) => void) => { subs.add(f); return () => { subs.delete(f); }; };
const publish = (p: Profile | null) => { current = p; subs.forEach((f) => f(p)); };

/** Perfil guardado neste aparelho: permite abrir o sistema sem internet depois do primeiro acesso. */
export async function loadProfile(): Promise<Profile | null> {
  current = (await kvGet<Profile>('profile')) ?? null;
  if (!current && !DEMO && navigator.onLine) try { await adopt(await api('GET', '/account/me')); } catch { /* sem sessão */ }
  return current;
}
export async function adopt(r: any): Promise<Profile> {
  if (r.token) await keepToken(r.token);
  const old = current ?? (await kvGet<Profile>('profile'));
  // Outra pessoa entrou neste aparelho: os dados de quem usava antes saem primeiro.
  if (old && old.user.id !== r.user.id) for (const c of old.companies) await wipeCompany(c.id);
  if (old && old.user.id === r.user.id) for (const c of old.companies) if (!r.companies.some((x: Company) => x.id === c.id)) await wipeCompany(c.id);
  const open = r.companies.filter((c: Company) => !c.blocked), p: Profile = { user: r.user, companies: r.companies, active: r.company ?? (open.some((c: Company) => c.id === old?.active) ? old!.active : open[0]?.id) };
  await kvSet('profile', p); publish(p); return p;
}
export const refreshProfile = async () => adopt(await api('GET', '/account/me'));
export async function switchCompany(id: string) { const p = { ...current!, active: id }; await kvSet('profile', p); publish(p); }
export async function logout(store: CompanyStore | null, ask = true) {
  if (store && ask) {
    await store.sync();
    if (store.pendingCount && !window.confirm(`${store.pendingCount} alterações ainda não foram enviadas ao servidor e serão perdidas. Sair mesmo assim?`)) return;
  }
  store?.stop();
  try { await api('POST', '/account/logout'); } catch { /* sem internet: a sessão local some do mesmo jeito */ }
  await keepToken(null);
  for (const c of current?.companies ?? []) await wipeCompany(c.id);
  await kvDel('profile'); await forgetKeys(); location.hash = ''; location.reload();
}
