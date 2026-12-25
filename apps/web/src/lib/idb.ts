/** Camada mínima sobre o IndexedDB. A demonstração usa outro banco, sem contato com dados reais. */
export const DEMO = new URLSearchParams(location.search).has('demo');
const NAME = DEMO ? 'cred-gestao-demo' : 'cred-gestao';
export type StoreName = 'kv' | 'chunks' | 'journal' | 'outbox' | 'files' | 'backups';
const VERSION = 1;

let conn: Promise<IDBDatabase> | null = null;
export function open(): Promise<IDBDatabase> {
  return (conn ??= new Promise((ok, no) => {
    const r = indexedDB.open(NAME, VERSION);
    // Cada versão nova acrescenta um passo aqui e nunca apaga dados existentes.
    r.onupgradeneeded = (e) => {
      const db = r.result;
      if (e.oldVersion < 1) {
        db.createObjectStore('kv');
        db.createObjectStore('chunks', { keyPath: 'k' }).createIndex('co', 'co');
        for (const n of ['journal', 'outbox', 'backups']) db.createObjectStore(n, { keyPath: 'k', autoIncrement: true }).createIndex('co', 'co');
        db.createObjectStore('files', { keyPath: 'id' }).createIndex('co', 'co');
      }
    };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); conn = null; }; ok(r.result); };
    r.onerror = () => { conn = null; no(r.error); };
    r.onblocked = () => no(new Error('Feche as outras abas do CRED GESTÃO e recarregue'));
  }));
}
export const wait = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
export async function tx<T>(stores: StoreName[], mode: IDBTransactionMode, fn: (s: (n: StoreName) => IDBObjectStore) => T | Promise<T>): Promise<T> {
  const t = (await open()).transaction(stores, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined);
  const done = new Promise<void>((ok, no) => { t.oncomplete = () => ok(); t.onerror = () => no(t.error); t.onabort = () => no(t.error ?? new Error('Gravação interrompida')); });
  done.catch(() => {});
  const r = await fn((n) => t.objectStore(n));
  await done;
  return r;
}
export const kvGet = <T,>(k: string) => tx(['kv'], 'readonly', (s) => wait(s('kv').get(k)) as Promise<T | undefined>);
export const kvSet = (k: string, v: unknown) => tx(['kv'], 'readwrite', (s) => { s('kv').put(v, k); });
export const kvDel = (k: string) => tx(['kv'], 'readwrite', (s) => { s('kv').delete(k); });
export const byCompany = (n: StoreName, co: string) => tx([n], 'readonly', (s) => wait(s(n).index('co').getAll(co)) as Promise<any[]>);
