import './landing.css';
import { fmtBRL } from '@cred/core';
import { count, gsap, popIn, reduced, startMotion } from '../motion';

startMotion();
const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;

// O carnê da abertura funciona de verdade: receber uma folha é o que move o caixa.
const box = $('#folhas');
if (box) {
  let cash = 30000, open = 270000; const inEl = $('#caixa'), opEl = $('#receber');
  const names = ['10/01', '10/02', '10/03', '10/04', '10/05'];
  names.forEach((d, i) => {
    const b = document.createElement('button'); b.className = 'leaf'; b.type = 'button'; b.setAttribute('aria-label', `Receber parcela ${i + 1}, R$ 270,00`);
    b.innerHTML = `<span class="st">${i + 1}</span><span class="tx">R$ 270,00<small>vence em ${d}</small></span><span class="go">Receber</span>`;
    b.onclick = () => {
      if (b.disabled) return; b.disabled = true;
      const a = cash, o = open; cash += 27000; open -= 27000; count(inEl, a, cash, fmtBRL); count(opEl, o, open, fmtBRL);
      b.querySelector('.go')!.textContent = 'Recebida';
      if (!reduced()) gsap.timeline().fromTo(b.querySelector('.st'), { rotation: 0 }, { x: -10, rotation: -9, duration: 0.2, ease: 'power2.out', transformOrigin: '100% 100%' }).to(b.querySelector('.st'), { x: 0, rotation: 0, duration: 0.4, ease: 'back.out(2)' });
      $('#aviso').textContent = `Parcela ${i + 1} recebida. O caixa tem ${fmtBRL(cash)} e faltam ${fmtBRL(open)}.`;
    };
    box.append(b);
  });
  if (!reduced()) gsap.from(box.children, { y: 26, rotation: 1.6, duration: 0.55, stagger: 0.07, ease: 'power3.out', delay: 0.1 });
}

const shots: Record<string, [string, string]> = {
  planilha: ['Planilha de cobranças com previsto, recebido, pendente, meta e comissão de cada cobrador por dia', 'Digite, cole do Excel ou importe. Totais, pendências e comissões se calculam sozinhos.'],
  painel: ['Painel com saldo em caixa, vendas, recebimentos e valores vencidos', 'Vendido, recebido, a receber e lucro aparecem separados, para você não gastar o que ainda não entrou.'],
  venda: ['Carnê de uma venda com as parcelas pagas e em aberto', 'Cada venda tem seu carnê: receba uma parte, antecipe, renegocie ou registre uma devolução.'],
  funcionario: ['Página de um funcionário com comissões, vales e pagamentos', 'Salário, comissão, vale e dívida em uma página. Na hora de pagar, o líquido já está pronto.'],
};
const img = $<HTMLImageElement>('#tela');
if (img) document.querySelectorAll<HTMLButtonElement>('[data-tela]').forEach((b) => (b.onclick = () => {
  document.querySelectorAll('[data-tela]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
  const [alt, cap] = shots[b.dataset.tela!]; img.src = `/telas/${b.dataset.tela}.webp`; img.alt = alt; $('#legenda').textContent = cap; popIn(img);
}));

// Downloads e versões vêm das releases publicadas no GitHub. Sem arquivo publicado, não existe botão.
const KIND: [RegExp, string, string][] = [[/\.exe$/i, 'Windows', 'Windows 10 ou mais recente'], [/arm64.*\.dmg$/i, 'macOS com chip Apple', 'M1 ou mais recente'], [/\.dmg$/i, 'macOS com processador Intel', 'macOS 12 ou mais recente'], [/\.AppImage$/i, 'Linux', 'AppImage'], [/\.apk$/i, 'Android', 'Arquivo APK']];
async function releases() {
  const ul = $('#downloads'), info = $('#versao'), hist = $('#historico'); if (!ul) return;
  let list: any[] = []; try { list = (await (await fetch('/api/releases')).json()).releases ?? []; } catch { /* sem conexão */ }
  const rel = list.find((r) => !r.prerelease && r.assets.some((a: any) => KIND.some(([k]) => k.test(a.name)))), seen = new Set<string>();
  for (const a of rel?.assets ?? []) { const k = KIND.find(([x]) => x.test(a.name)); if (!k || seen.has(k[1])) continue; seen.add(k[1]); const li = document.createElement('li'), t = document.createElement('span'), l = document.createElement('a'); t.innerHTML = `<b>${k[1]}</b><small>${k[2]}, ${Math.round(a.size / 1048576)} MB</small>`; l.className = 'lb out'; l.textContent = 'Baixar'; l.href = String(a.url).startsWith('https://github.com/') ? a.url : '#'; li.append(t, l); ul.append(li); }
  $('#sem-download').hidden = seen.size > 0;
  info.textContent = `Versão atual: ${__APP_VERSION__}${rel ? `. Instaladores da versão ${rel.version}, de ${new Date(rel.date).toLocaleDateString('pt-BR')}` : ''}`;
  for (const r of list) { const d = document.createElement('details'), s = document.createElement('summary'), p = document.createElement('pre'); s.textContent = `${r.version}, ${new Date(r.date).toLocaleDateString('pt-BR')}`; p.textContent = r.notes || 'Sem notas publicadas.'; d.append(s, p); hist.append(d); }
}
void releases();
