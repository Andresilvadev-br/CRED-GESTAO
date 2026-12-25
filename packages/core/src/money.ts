/** Valores monetários são sempre inteiros em centavos. Percentuais são inteiros em pontos-base (100 = 1%). */
export type Cents = number;

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const fmtBRL = (c: Cents) => brl.format((c || 0) / 100).replace(/\u00a0/g, ' ');
export const fmtNum = (c: Cents) => (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fmtPct = (bps: number) => (bps / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '%';

/** Lê "1.234,56", "R$ 1.234,5", "1234.56" ou "1234". Devolve null quando não é um valor. */
export function parseBRL(input: unknown): Cents | null {
  if (typeof input === 'number') return Number.isFinite(input) ? Math.round(input * 100) : null;
  let s = String(input ?? '').replace(/R\$|\s|\u00a0/g, '');
  if (!s) return null;
  const neg = /^-|^\(.*\)$/.test(s);
  s = s.replace(/[()-]/g, '');
  if (!/^[\d.,]+$/.test(s)) return null;
  if (s.includes(',')) {
    if (s.lastIndexOf('.') > s.lastIndexOf(',')) s = s.replace(/,/g, ''); // 1,234.56
    else s = s.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ''); // 1.234 = mil duzentos e trinta e quatro
  if (!/^\d*\.?\d*$/.test(s) || s === '.') return null;
  // Decimal por texto, para não herdar erro de ponto flutuante.
  const [i, f = ''] = s.split('.');
  const d = (f + '000').slice(0, 3);
  const cents = Number(i || '0') * 100 + Number(d.slice(0, 2)) + (Number(d[2]) >= 5 ? 1 : 0);
  return Number.isSafeInteger(cents) ? (neg ? -cents : cents) : null;
}

export const applyBps = (c: Cents, bps: number): Cents => Math.round((c * bps) / 10000);

/** Divide sem perder centavos: a diferença vai para as primeiras partes. */
export function splitCents(total: Cents, n: number): Cents[] {
  if (n <= 0) return [];
  const base = Math.floor(total / n);
  const rest = total - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < rest ? 1 : 0));
}

export const sum = <T>(xs: Iterable<T>, f: (x: T) => number): number => {
  let t = 0;
  for (const x of xs) t += f(x) || 0;
  return t;
};
