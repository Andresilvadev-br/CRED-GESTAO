# CRED GESTÃO

Gestão financeira e operacional para empresas de crediário: vendas parceladas, cobranças em planilha, caixa, comissões, vales, dívidas, metas e fechamentos. Funciona no navegador, instalado como PWA ou no computador, com ou sem internet.

## Rodar no seu computador

Requer Node.js 20 ou mais recente.

```bash
npm install
npm run dev          # http://localhost:8787
```

- `/` página oficial
- `/app/` sistema
- `/app/?demo` demonstração, com dados inventados e banco separado

## Comandos

| Comando | O que faz |
| --- | --- |
| `npm run typecheck` | confere os tipos |
| `npm test` | testes do núcleo financeiro e do servidor |
| `npm run build && npm run test:e2e` | testes no navegador |
| `node e2e/carga.mjs` | mede o desempenho com 183 mil registros (com `npm run dev` aberto) |
| `npm run deploy` | publica no Cloudflare |

## Organização

```
packages/core        regras financeiras em TypeScript puro, usadas pelo aplicativo e pelo servidor
apps/web             página oficial e sistema (React, IndexedDB, PWA)
apps/api             servidor (Cloudflare Workers + D1) e migrations
apps/desktop         aplicativo para Windows, macOS e Linux (Electron)
vendor/ultra-motion-x  motor de animação Ultra Motion X 1.3.0, sem alterações
e2e                  testes no navegador
```

## Documentação

- [Publicação no Cloudflare](docs/PUBLICACAO.md)
- [Arquitetura, sincronização e segurança](docs/ARQUITETURA.md)
- [Regras financeiras](docs/REGRAS-FINANCEIRAS.md)
- [Relatório de entrega](docs/RELATORIO.md)
- [Histórico de versões](CHANGELOG.md)
