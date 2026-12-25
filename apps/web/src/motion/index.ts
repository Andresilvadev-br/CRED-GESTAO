import { gsap } from 'gsap';
import { createGsapAdapter, createUltraMotionX } from '../../../../vendor/ultra-motion-x/ultra-motion-x.esm.js';

/**
 * Ponto único de animação do CRED GESTÃO.
 *   Ultra Motion X: tudo que responde ao toque (pressão, menus, painéis, indicador de seleção), por ser interrompível.
 *   GSAP: sequências com começo e fim (gráficos, barras, confirmação, página oficial).
 * O adaptador impede que os dois disputem a mesma propriedade do mesmo elemento.
 */
export type MotionMode = 'completo' | 'leve' | 'reduzido';
const KEY = 'cred:movimento', mq = matchMedia('(prefers-reduced-motion: reduce)');
const weak = () => (navigator.hardwareConcurrency ?? 4) <= 2 || ((navigator as any).deviceMemory ?? 8) <= 2 || (navigator as any).connection?.saveData;
const saved = (): MotionMode | null => { try { return localStorage.getItem(KEY) as MotionMode | null; } catch { return null; } };
export const motionMode = (): MotionMode => (mq.matches ? 'reduzido' : (saved() ?? (weak() ? 'leve' : 'completo')));

const umx: any = createUltraMotionX({ accent: '#12264A', mode: 'light', bridge: false, effects: false, intent: false, storage: { get: async () => null, set: async () => {} }, profile: 'balanced', micro: { selectors: { press: '.btn,.tab,.chip,.nav-item,.tile' }, pressScale: 0.97 } });
const g: any = createGsapAdapter(gsap, { animator: umx.animator });
const off = () => motionMode() === 'reduzido', light = () => motionMode() !== 'completo';

export function applyMotion() {
  const m = motionMode();
  document.documentElement.dataset.motion = m;
  void umx.budget.setProfile?.(m === 'completo' ? 'balanced' : 'performance');
  gsap.globalTimeline.timeScale(m === 'leve' ? 1.6 : 1);
}
export function setMotionMode(m: MotionMode) { try { localStorage.setItem(KEY, m); } catch { /* sem armazenamento */ } applyMotion(); }
let bound = false;
export function startMotion() { applyMotion(); if (!bound) { bound = true; mq.addEventListener('change', applyMotion); if (!off()) umx.bind(document); } }

export const page = (el: HTMLElement | null) => { if (el && !off()) umx.animate(el, { opacity: 1, y: 0 }, { spring: 'responsive', from: { opacity: 0, y: light() ? 0 : 6 } }); };
export const popIn = (el: HTMLElement | null, from: 'center' | 'bottom' | 'top' | 'right' = 'center') => {
  if (!el || off()) return;
  const f = from === 'bottom' ? { y: 60, opacity: 0.4 } : from === 'right' ? { x: 40, opacity: 0 } : from === 'top' ? { y: -6, opacity: 0 } : { scale: 0.97, y: 8, opacity: 0 };
  umx.animate(el, from === 'right' ? { x: 0, opacity: 1 } : from === 'center' ? { scale: 1, y: 0, opacity: 1 } : { y: 0, opacity: 1 }, { spring: 'responsive', from: f });
};
export const popOut = async (el: HTMLElement | null) => { if (el && !off()) await umx.animate(el, { opacity: 0, y: 8 }, { spring: 'snappy' }).finished?.catch?.(() => {}); };
export const indicator = (el: HTMLElement, axis: 'x' | 'y') => umx.indicator(el, { axis });
export const shake = (el: HTMLElement | null) => { if (el && !off()) umx.micro.shake(el, 0.6); };

/** Troca de número com contagem curta; o valor final é sempre o exato. */
export function count(el: HTMLElement, from: number, to: number, fmt: (n: number) => string) {
  if (off() || from === to) { el.textContent = fmt(to); return () => {}; }
  const o = { v: from }, t = gsap.to(o, { v: to, duration: 0.55, ease: 'power3.out', onUpdate: () => { el.textContent = fmt(Math.round(o.v)); }, onComplete: () => { el.textContent = fmt(to); } });
  return () => { t.kill(); el.textContent = fmt(to); };
}
export function growBars(els: Element[], axis: 'x' | 'y') { if (!off() && els.length && els.length < 200) gsap.fromTo(els, axis === 'y' ? { scaleY: 0 } : { scaleX: 0 }, { scaleY: 1, scaleX: 1, duration: 0.5, ease: 'power3.out', stagger: { amount: 0.18 }, clearProps: 'transform' }); }
export function drawLine(el: SVGPathElement | null) { if (!el || off()) return; const n = el.getTotalLength(); gsap.fromTo(el, { strokeDasharray: n, strokeDashoffset: n }, { strokeDashoffset: 0, duration: 0.7, ease: 'power2.out', clearProps: 'strokeDasharray,strokeDashoffset' }); }
export function progress(el: HTMLElement | null, pct: number, hit: boolean) {
  if (!el) return; const w = Math.max(0, Math.min(1, pct));
  if (off()) { el.style.transform = `scaleX(${w})`; return; }
  const tl = gsap.timeline(); tl.to(el, { scaleX: w, duration: 0.8, ease: 'power3.out' });
  if (hit) tl.fromTo(el, { filter: 'brightness(1)' }, { filter: 'brightness(1.35)', duration: 0.22, yoyo: true, repeat: 1 });
}
/** Traço do "confirmado" ao salvar. */
export function success(svg: SVGElement | null) {
  if (!svg || off()) return; const p = svg.querySelector('path'); if (!p) return; const n = (p as SVGPathElement).getTotalLength();
  gsap.timeline().fromTo(p, { strokeDasharray: n, strokeDashoffset: n }, { strokeDashoffset: 0, duration: 0.32, ease: 'power2.out' });
}
/** Destaque breve da linha recém-salva. */
export const flash = (el: HTMLElement | null) => { if (el && !off()) gsap.fromTo(el, { backgroundColor: 'rgba(192,138,30,.22)' }, { backgroundColor: 'rgba(192,138,30,0)', duration: 1.1, clearProps: 'backgroundColor' }); };
export { gsap, g as gsapUmx, umx };
export const reduced = off;
