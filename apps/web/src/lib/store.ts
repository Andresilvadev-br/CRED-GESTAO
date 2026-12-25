import { checkOp, Clock, isLocked, Member, MemDB, mergeOp, Op, Rec, Table, TABLE_NAMES, todayIn } from '@cred/core';
import { api, ApiError, desktop } from './api';
import { byCompany, DEMO, kvGet, kvSet, tx, wait } from './idb';
import { openBytes, seal, sealBytes, setPin, unseal } from './vault';

export const uid = () => crypto.randomUUID().replace(/-/g, '').slice(0, 20);
export interface Change { table: Table; id: string; patch?: Record<string, any>; del?: boolean }
export interface Company { id: string; name: string; teamAccess: boolean; blocked: boolean; version: number; member: Member }
export type SyncStatus = 'online' | 'offline' | 'sincronizando' | 'atualizado' | 'sessao';
interface Pending { k?: number; ops: Op[] }
export interface Refusal { at: string; error: string; table: Table; rec: string }

const BUCKETS = 48;
const bucket = (id: string) => { let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0; return Math.abs(h) % BUCKETS; };
const gzip = async (d: string) => new Response(new Blob([d]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
export const gunzip = async (d: ArrayBuffer) => new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream('gzip'))).text();

/**
 * Dados de uma empresa neste aparelho.
 * Leitura: tudo em memória. Gravação: diário cifrado, juntado aos blocos em segundo plano.
 * O servidor é consultado depois; nada na tela espera por ele.
 */
export class CompanyStore {
  db = new MemDB(); version = 0; status: SyncStatus = DEMO ? 'atualizado' : navigator.onLine ? 'online' : 'offline';
  member: Member; lastSync: number | null = null; refusals: Refusal[] = []; loading = true; firstSync = false;
  private pending: Pending[] = []; private clock: Clock; private subs = new Set<() => void>(); private queue: Promise<unknown> = Promise.resolve();
  private cursor = 0; private accessVersion = 0; private journal = 0; private timer = 0; private bc: BroadcastChannel; private closed = false; private syncing: Promise<void> | null = null;
  onRevoked?: (m: string) => void;

  private constructor(public company: Company, device: string) {
    this.member = company.member; this.clock = new Clock(device);
    this.bc = new BroadcastChannel(`cred:${DEMO ? 'demo:' : ''}${company.id}`);
    this.bc.onmessage = (e) => this.fromTab(e.data);
  }
  static async open(company: Company): Promise<CompanyStore> {
    let device = await kvGet<string>('device');
    if (!device) { device = uid().slice(0, 10); await kvSet('device', device); }
    // Cada aba tem um sufixo próprio: relógios de duas abas nunca empatam.
    const s = new CompanyStore(company, `${device}-${uid().slice(0, 4)}`);
    await s.load();
    return s;
  }

  // ── Leitura e gravação locais ──
  private async load() {
    const co = this.company.id;
    const [chunks, journal, outbox, meta] = await Promise.all([byCompany('chunks', co), byCompany('journal', co), byCompany('outbox', co), kvGet<any>(`meta:${co}`)]);
    for (const list of await Promise.all(chunks.map((c) => unseal<Rec[]>(c.s).then((r) => [c.t, r] as [Table, Rec[]])))) for (const r of list[1]) if (TABLE_NAMES.includes(list[0])) this.db.set(list[0], r);
    for (const j of await Promise.all(journal.map((x) => unseal<[Table, Rec][]>(x.s)))) for (const [t, r] of j) this.db.set(t, r);
    this.pending = await Promise.all(outbox.map(async (o) => ({ k: o.k, ops: await unseal<Op[]>(o.s) })));
    this.journal = journal.length; this.cursor = meta?.cursor ?? 0; this.lastSync = meta?.lastSync ?? null; this.accessVersion = meta?.version ?? 0; this.refusals = meta?.refusals ?? [];
    if (meta?.member && !DEMO) this.member = meta.member;
    this.firstSync = !DEMO && this.cursor === 0;
    for (const r of [this.db.settings()]) if (r._c) for (const c of Object.values(r._c)) this.clock.see(c as string);
    this.refreshDay(); this.loading = false;
    if (this.journal > 150) void this.compact();
  }
  refreshDay() { const d = todayIn(this.db.settings().tz ?? 'America/Recife'); if (d !== this.db.today) { this.db.today = d; this.db.saleCache.clear(); this.emit(); } }
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  emit() { this.version++; for (const f of this.subs) f(); }
  get pendingCount() { return this.pending.reduce((n, p) => n + p.ops.length, 0); }

  /** Aplica um conjunto de mudanças que valem juntas. Lança erro com texto pronto para a tela quando alguma não é permitida. */
  mutate(changes: Change[]): Promise<void> { try { return this.commit(changes); } catch (e) { return Promise.reject(e); } }
  private commit(changes: Change[]): Promise<void> {
    const group = uid(), at = new Date().toISOString(), stage = new Map<string, Rec>(), ops: Op[] = [];
    const get = (t: Table, id: string) => { const r = stage.get(`${t}\n${id}`) ?? this.db.raw(t, id); return r && !r._del ? r : undefined; };
    for (const c of changes) {
      const before = stage.get(`${c.table}\n${c.id}`) ?? this.db.raw(c.table, c.id), patch: Record<string, any> = {};
      for (const [k, v] of Object.entries(c.patch ?? {})) { const n = v === undefined || v === '' ? null : v; if (n === null ? before?.[k] != null : JSON.stringify(before?.[k]) !== JSON.stringify(n)) patch[k] = n; }
      if (!Object.keys(patch).length && c.del === undefined && before) continue;
      const op: Op = { id: uid(), table: c.table, rec: c.id, patch, clock: this.clock.tick(), group, at, ...(c.del === undefined ? {} : { del: c.del }) };
      const closings = [...new Map([...this.db.all('closings'), ...[...stage].filter(([k]) => k.startsWith('closings\n')).map(([, r]) => r)].map((r) => [r.id, r])).values()];
      const err = checkOp({ member: this.member, closings, get, raw: () => before }, op);
      if (err) throw new Error(err);
      stage.set(`${c.table}\n${c.id}`, mergeOp(before, op)); ops.push(op);
    }
    if (!ops.length) return Promise.resolve();
    const recs = [...stage].map(([k, r]) => [k.split('\n')[0] as Table, r] as [Table, Rec]);
    for (const [t, r] of recs) this.db.set(t, r);
    const p: Pending = { ops };
    if (!DEMO) this.pending.push(p);
    this.emit();
    const saved = this.write(recs, DEMO ? null : p).then(() => { this.bc.postMessage({ type: 'mut', recs, p }); });
    this.schedule(700);
    return saved;
  }
  private write(recs: [Table, Rec][], p: Pending | null, extra?: { drop?: number[]; meta?: any }) {
    const co = this.company.id;
    const job = this.queue.then(async () => {
      const [j, o] = await Promise.all([recs.length ? seal(recs) : null, p ? seal(p.ops) : null]);
      await tx(['journal', 'outbox', 'kv'], 'readwrite', async (s) => {
        if (j) { s('journal').add({ co, s: j }); this.journal++; }
        for (const k of extra?.drop ?? []) s('outbox').delete(k);
        if (extra?.meta) s('kv').put(extra.meta, `meta:${co}`);
        if (o) p!.k = (await wait(s('outbox').add({ co, s: o }))) as number;
      });
    });
    this.queue = job.catch((e) => { console.error(e); window.dispatchEvent(new CustomEvent('cred:erro', { detail: 'Não foi possível gravar neste aparelho. Verifique o espaço livre' })); });
    return job;
  }
  /** Troca a chave local sem nenhuma gravação no meio e recarrega as outras abas, que ainda têm a chave antiga. */
  async rekey(pin: string | null) { const job = this.queue.then(() => setPin(pin)); this.queue = job.catch(() => {}); await job; this.bc.postMessage({ type: 'reload' }); }
  private meta = () => ({ cursor: this.cursor, lastSync: this.lastSync, version: this.accessVersion, member: this.member, refusals: this.refusals.slice(-50) });

  private fromTab(m: any) {
    if (m.type === 'mut') { for (const [t, r] of m.recs) this.db.set(t, r); if (!DEMO) this.pending.push(m.p); }
    if (m.type === 'sync') { this.pending = this.pending.filter((p) => !p.k || !m.drop.includes(p.k)); for (const [t, r] of m.recs) this.db.set(t, this.withPending(t, r)); this.cursor = m.meta.cursor; this.lastSync = m.meta.lastSync; this.refusals = m.meta.refusals; this.status = 'atualizado'; }
    if (m.type === 'reload') location.reload();
    this.emit();
  }

  /** Junta o diário aos blocos por tabela, para a abertura seguir rápida com anos de dados. */
  compact = () => navigator.locks.request(`cred:compactar:${this.company.id}`, { ifAvailable: true }, async (l) => {
    if (!l) return;
    await this.queue;
    const co = this.company.id, js = await byCompany('journal', co);
    if (!js.length) return;
    const dirty = new Map<string, [Table, number]>();
    for (const j of await Promise.all(js.map((x) => unseal<[Table, Rec][]>(x.s)))) for (const [t, r] of j) { const b = bucket(r.id); dirty.set(`${co}|${t}|${b}`, [t, b]); }
    const groups = new Map<string, Rec[]>([...dirty.keys()].map((k) => [k, []]));
    for (const t of new Set([...dirty.values()].map((d) => d[0]))) for (const r of this.db.rawAll(t)) groups.get(`${co}|${t}|${bucket(r.id)}`)?.push(r);
    const rows = await Promise.all([...groups].map(async ([k, r]) => ({ k, co, t: dirty.get(k)![0], s: await seal(r) })));
    await tx(['chunks', 'journal'], 'readwrite', (s) => { rows.forEach((r) => s('chunks').put(r)); js.forEach((j) => s('journal').delete(j.k)); });
    this.journal = Math.max(0, this.journal - js.length);
  });

  // ── Sincronização ──
  start() {
    if (DEMO) return;
    const on = () => { this.setStatus('online'); this.schedule(100); }, off = () => this.setStatus('offline'), vis = () => { if (!document.hidden) { this.refreshDay(); this.schedule(100); } };
    addEventListener('online', on); addEventListener('offline', off); document.addEventListener('visibilitychange', vis);
    const iv = window.setInterval(() => { this.refreshDay(); if (!document.hidden) this.schedule(0); }, 30_000);
    this.stop = () => { removeEventListener('online', on); removeEventListener('offline', off); document.removeEventListener('visibilitychange', vis); clearInterval(iv); clearTimeout(this.timer); this.closed = true; this.bc.close(); };
    this.schedule(0);
  }
  stop = () => { this.closed = true; this.bc.close(); };
  private setStatus(s: SyncStatus) { if (this.status !== s) { this.status = s; this.emit(); } }
  schedule(ms: number) { if (DEMO || this.closed) return; clearTimeout(this.timer); this.timer = window.setTimeout(() => void this.sync(), ms); }
  sync(): Promise<void> { return (this.syncing ??= this.run().finally(() => { this.syncing = null; })); }

  private withPending(t: Table, r: Rec): Rec {
    let v = r;
    for (const p of this.pending) for (const o of p.ops) if (o.table === t && o.rec === r.id) v = mergeOp(v._hidden ? undefined : v, o);
    return v;
  }
  private async run() {
    if (DEMO || this.closed) return;
    if (!navigator.onLine) return this.setStatus('offline');
    if (this.pending.length || this.firstSync) this.setStatus('sincronizando');
    const co = this.company.id;
    try {
      await navigator.locks.request(`cred:sync:${co}`, async () => {
        await this.queue;
        for (let more = true; more && !this.closed;) {
          const batch: Pending[] = []; let n = 0;
          for (const p of this.pending) { if (!p.k || (n && n + p.ops.length > 400)) break; batch.push(p); n += p.ops.length; }
          const r = await api('POST', `/data/sync/${co}`, { ops: batch.flatMap((p) => p.ops), cursor: this.cursor, version: this.accessVersion });
          const drop = batch.map((p) => p.k!), sent = new Set(batch);
          this.pending = this.pending.filter((p) => !sent.has(p));
          if (r.reset) for (const t of TABLE_NAMES) for (const x of this.db.rawAll(t)) this.db.set(t, { id: x.id, _del: true, _hidden: true });
          const recs = (r.changes as [Table, Rec][]).map(([t, x]) => [t, this.withPending(t, x)] as [Table, Rec]);
          for (const [t, x] of recs) { this.db.set(t, x); if (x._c) for (const c of Object.values(x._c)) this.clock.see(c as string); }
          const gone = r.reset ? TABLE_NAMES.flatMap((t) => this.db.rawAll(t).filter((x) => x._hidden).map((x) => [t, x] as [Table, Rec])) : [];
          this.cursor = r.cursor; this.member = r.member; this.accessVersion = r.version; this.lastSync = Date.now(); more = r.more || this.pending.some((p) => p.k);
          const ops = new Map(batch.flatMap((p) => p.ops).map((o) => [o.id, o])), seen = new Set<string>();
          for (const x of r.rejected) { const o = ops.get(x.id); if (o && !seen.has(o.group)) { seen.add(o.group); this.refusals.push({ at: new Date().toISOString(), error: x.error, table: o.table, rec: o.rec }); window.dispatchEvent(new CustomEvent('cred:erro', { detail: `Uma alteração não foi aceita: ${x.error}` })); } }
          const meta = this.meta();
          await this.write([...gone, ...recs], null, { drop, meta });
          this.bc.postMessage({ type: 'sync', drop, recs, meta });
          if (recs.length || r.rejected.length) { this.refreshDay(); this.emit(); }
        }
      });
      this.firstSync = false; this.setStatus('atualizado');
      void this.sendFiles();
      if (this.journal > 150) void this.compact();
      this.emit();
    } catch (e) {
      const s = e instanceof ApiError ? e.status : -1;
      if (s === 401) this.setStatus('sessao');
      else if (s === 403 || s === 404) { this.setStatus('offline'); this.onRevoked?.((e as Error).message); }
      else { if (s === -1) console.error(e); this.setStatus('offline'); }
    }
  }
  clearRefusals() { this.refusals = []; void this.write([], null, { meta: this.meta() }); this.emit(); }

  // ── Anexos ──
  async addFile(f: File): Promise<{ id: string; name: string; type: string; size: number }> {
    let blob: Blob = f, type = f.type;
    if (type.startsWith('image/')) {
      const bmp = await createImageBitmap(f).catch(() => { throw new Error('Não foi possível abrir esta imagem'); }), k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const c = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k)); c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
      blob = await c.convertToBlob({ type: (type = 'image/jpeg'), quality: 0.78 });
    } else if (type !== 'application/pdf') throw new Error('Envie uma imagem ou um PDF');
    if (blob.size > 1_500_000) throw new Error('O arquivo passa de 1,5 MB');
    const id = uid();
    const s = await sealBytes(await blob.arrayBuffer());
    await tx(['files'], 'readwrite', (st) => { st('files').put({ id, co: this.company.id, type, up: DEMO ? 1 : 0, s }); });
    void this.sendFiles();
    return { id, name: f.name.slice(0, 120), type, size: blob.size };
  }
  private async sendFiles() {
    if (DEMO || !navigator.onLine) return;
    await navigator.locks.request(`cred:arquivos:${this.company.id}`, { ifAvailable: true }, async (l) => {
      if (!l) return;
      for (const f of (await byCompany('files', this.company.id)).filter((x) => !x.up)) try {
        await api('PUT', `/data/files/${this.company.id}/${f.id}`, undefined, { data: await openBytes(f.s), type: f.type });
        await tx(['files'], 'readwrite', (s) => { s('files').put({ ...f, up: 1 }); });
      } catch { return; }
    });
  }
  async fileUrl(id: string): Promise<string> {
    const f: any = await tx(['files'], 'readonly', (s) => wait(s('files').get(id)));
    if (f) return URL.createObjectURL(new Blob([await openBytes(f.s)], { type: f.type }));
    const all = TABLE_NAMES.flatMap((t) => this.db.all(t).flatMap((r) => (Array.isArray(r.files) ? r.files : [])));
    const type = all.find((x) => x.id === id)?.type ?? 'image/jpeg', data = await api<ArrayBuffer>('GET', `/data/files/${this.company.id}/${id}`);
    const s = await sealBytes(data);
    await tx(['files'], 'readwrite', (st) => { st('files').put({ id, co: this.company.id, type, up: 1, s }); });
    return URL.createObjectURL(new Blob([data], { type }));
  }

  // ── Backup ──
  /** Cópia completa em um arquivo compactado, com soma de verificação. */
  async backupFile(): Promise<ArrayBuffer> {
    const tables = Object.fromEntries(TABLE_NAMES.filter((t) => t !== 'prefs').map((t) => [t, this.db.all(t).map(({ _c, ...r }) => r)]));
    const data = JSON.stringify(tables), sha = await digest(data);
    return gzip(JSON.stringify({ app: 'CRED GESTÃO', v: 1, company: this.company.name, at: new Date().toISOString(), sha, data }));
  }
  /** Uma cópia por dia, guardando as 7 últimas; no desktop também vai para a pasta Documentos. */
  async autoBackup() {
    const co = this.company.id, day = this.db.today, list = await byCompany('backups', co);
    if (this.loading || this.firstSync || list.some((b) => b.day === day)) return;
    const buf = await this.backupFile(), s = await sealBytes(buf);
    await tx(['backups'], 'readwrite', (st) => { st('backups').add({ co, day, size: buf.byteLength, s }); list.sort((a, b) => (a.day < b.day ? -1 : 1)).slice(0, Math.max(0, list.length - 6)).forEach((b) => st('backups').delete(b.k)); });
    if (desktop && !DEMO) await desktop.saveBackup(`${this.company.name}-${day}.credbackup`, buf).catch(() => {});
  }
  listBackups = async () => (await byCompany('backups', this.company.id)).sort((a, b) => (a.day < b.day ? 1 : -1));
  readBackup = (b: any) => openBytes(b.s);
  /** Traz de volta os registros do arquivo. O que foi criado depois da cópia permanece. */
  async restore(p: ParsedBackup, progress: (done: number, total: number) => void) {
    const order = [...TABLE_NAMES.filter((t) => t !== 'closings' && t !== 'prefs'), 'closings' as const], todo: Change[] = [];
    for (const t of order) for (const r of p.tables[t] ?? []) {
      const cur = this.db.raw(t, r.id), { id, ...patch } = r;
      if (cur) for (const k of Object.keys(cur)) if (!k.startsWith('_') && k !== 'id' && !(k in patch)) (patch as any)[k] = null;
      if (cur?._del || !cur || Object.keys(patch).some((k) => JSON.stringify(cur[k] ?? null) !== JSON.stringify((patch as any)[k] ?? null))) todo.push({ table: t, id, patch, ...(cur?._del ? { del: false } : {}) });
    }
    const failed: { table: Table; error: string }[] = []; let done = 0;
    for (let i = 0; i < todo.length; i += 200) {
      const part = todo.slice(i, i + 200);
      try { await this.mutate(part); done += part.length; }
      catch { for (const c of part) try { await this.mutate([c]); done++; } catch (e) { failed.push({ table: c.table, error: (e as Error).message }); } }
      progress(i + part.length, todo.length);
      await new Promise((r) => setTimeout(r));
    }
    return { done, failed, total: todo.length };
  }
  isLocked = (d: string) => isLocked(this.db.all('closings'), d);
}
export interface ParsedBackup { company: string; at: string; tables: Record<string, Rec[]>; count: number }
const digest = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
export async function parseBackup(buf: ArrayBuffer): Promise<ParsedBackup> {
  let j: any;
  try { j = JSON.parse(await gunzip(buf)); } catch { throw new Error('Este arquivo não é um backup do CRED GESTÃO'); }
  if (j.app !== 'CRED GESTÃO' || j.v !== 1) throw new Error('Este arquivo não é um backup do CRED GESTÃO');
  if ((await digest(j.data)) !== j.sha) throw new Error('O arquivo está danificado e não pode ser restaurado');
  const tables = JSON.parse(j.data);
  return { company: j.company, at: j.at, tables, count: Object.values(tables).reduce((n: number, r: any) => n + r.length, 0) };
}
/** Remove deste aparelho tudo que pertence a uma empresa. */
export async function wipeCompany(co: string) {
  const names = ['chunks', 'journal', 'outbox', 'files', 'backups'] as const;
  await tx(['kv', ...names], 'readwrite', async (s) => { s('kv').delete(`meta:${co}`); for (const n of names) for (const k of await wait(s(n).index('co').getAllKeys(co))) s(n).delete(k); });
}
