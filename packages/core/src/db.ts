import type { Rec, Table } from './schema';
import { TABLE_NAMES } from './schema';

type IndexDef = [table: Table, name: string, key: (r: Rec) => string | undefined];
const INDEXES: IndexDef[] = [
  ['payments', 'sale', (r) => r.saleId],
  ['payments', 'colDay', (r) => (r.collectorId && r.kind !== 'entrada' ? `${r.collectorId}|${r.date}` : undefined)],
  ['returns', 'sale', (r) => r.saleId],
  ['sales', 'customer', (r) => r.customerId],
  ['debtPayments', 'debt', (r) => r.debtId],
  ['payrolls', 'employee', (r) => r.employeeId],
];
const SALE_OF: Partial<Record<Table, (r: Rec) => string>> = { sales: (r) => r.id, payments: (r) => r.saleId, returns: (r) => r.saleId };

/** Banco em memória com índices e cálculos guardados até que as tabelas de origem mudem. */
export class MemDB {
  private t = Object.fromEntries(TABLE_NAMES.map((n) => [n, new Map<string, Rec>()])) as Record<Table, Map<string, Rec>>;
  private ix = new Map<string, Map<string, Set<string>>>(INDEXES.map(([t, n]) => [`${t}.${n}`, new Map()]));
  private memos = new Map<string, { v: string; r: unknown }>();
  private lists = new Map<Table, { v: number; r: Rec[] }>();
  readonly ver = Object.fromEntries(TABLE_NAMES.map((n) => [n, 0])) as Record<Table, number>;
  readonly saleCache = new Map<string, any>();
  today = '2000-01-01';

  /** Inclui os apagados; usado pela sincronização. */
  raw(t: Table, id: string | undefined | null) { return id ? this.t[t].get(id) : undefined; }
  get(t: Table, id: string | undefined | null) { const r = id ? this.t[t].get(id) : undefined; return r && !r._del ? r : undefined; }
  set(t: Table, r: Rec) {
    const old = this.t[t].get(r.id);
    for (const [tb, n, key] of INDEXES) if (tb === t) {
      const m = this.ix.get(`${t}.${n}`)!;
      const ko = old && key(old), kn = r._del ? undefined : key(r);
      if (ko && ko !== kn) m.get(ko)?.delete(r.id);
      if (kn) { let s = m.get(kn); if (!s) m.set(kn, (s = new Set())); s.add(r.id); }
    }
    const so = SALE_OF[t];
    if (so) { if (old) this.saleCache.delete(so(old)); this.saleCache.delete(so(r)); }
    this.t[t].set(r.id, r);
    this.ver[t]++;
  }
  all(t: Table): Rec[] {
    const c = this.lists.get(t);
    if (c?.v === this.ver[t]) return c.r;
    const r = [...this.t[t].values()].filter((x) => !x._del);
    this.lists.set(t, { v: this.ver[t], r });
    return r;
  }
  rawAll(t: Table) { return [...this.t[t].values()]; }
  by(t: Table, index: string, key: string | undefined): Rec[] {
    const s = key ? this.ix.get(`${t}.${index}`)?.get(key) : undefined;
    return s ? [...s].map((id) => this.t[t].get(id)!).filter((r) => !r._del) : [];
  }
  memo<T>(key: string, tables: Table[], fn: () => T): T {
    const v = this.today + tables.map((t) => this.ver[t]).join(',');
    const m = this.memos.get(key);
    if (m?.v === v) return m.r as T;
    const r = fn();
    if (this.memos.size > 400) this.memos.clear();
    this.memos.set(key, { v, r });
    return r;
  }
  settings() { return this.get('settings', 'company') ?? ({ id: 'company' } as Rec); }
  get cycleDay(): number { return this.settings().cycleDay ?? 5; }
}
