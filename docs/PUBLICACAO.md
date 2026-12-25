# Publicação no Cloudflare

Um único Worker entrega a página oficial, o sistema e a API no mesmo domínio. Os arquivos estáticos usam o recurso Static Assets do Workers, que faz aqui o papel do Pages. Assim a sessão usa cookie protegido e não há CORS no navegador.

## Primeira vez

```bash
npm install
npx wrangler login
npx wrangler d1 create cred-gestao
```

Copie o `database_id` devolvido para `apps/api/wrangler.toml` e publique:

```bash
npm run deploy
```

O comando gera a build, aplica as migrations e publica. Abra o endereço `https://cred-gestao.<sua-conta>.workers.dev`, crie sua conta e a empresa. Para usar um domínio próprio, adicione-o em Workers, cred-gestao, Settings, Domains.

## Opcionais

| Recurso | Como ligar | Sem ele |
| --- | --- | --- |
| Login com Google | No Google Cloud, crie um cliente OAuth do tipo Web com a URI `https://SEU-DOMINIO/api/auth/google/callback`. Depois: `npx wrangler secret put GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET`, dentro de `apps/api` | O botão do Google não aparece |
| Recuperação de senha e convite por e-mail | Conta no Resend com domínio verificado, `npx wrangler secret put RESEND_API_KEY` e `MAIL_FROM` no `wrangler.toml` | A tela avisa que a recuperação não está configurada. Convites funcionam por link |
| Anexos e cópia diária em R2 | `npx wrangler r2 bucket create cred-gestao` e descomente o bloco `r2_buckets` | Os anexos ficam no D1. O D1 mantém o Time Travel do próprio Cloudflare |

Ligue o R2 antes de começar a usar: anexos já enviados ao D1 continuam lá e seguem abrindo.

## Publicar pelo GitHub

Em Settings, Secrets and variables, Actions, crie os segredos `CLOUDFLARE_API_TOKEN` e `CLOUDFLARE_ACCOUNT_ID` e a variável `D1_DATABASE_ID`. Depois rode o fluxo **Publicar no Cloudflare**.

## Instaladores

1. Publique o sistema e crie a variável `CRED_SERVER` com o endereço, por exemplo `https://cred-gestao.suaconta.workers.dev`.
2. Crie a tag: `git tag v1.0.0 && git push origin v1.0.0`.

O fluxo **Instaladores** gera Windows (`.exe`), macOS (`.dmg`, Intel e Apple) e Linux (`.AppImage`) e publica a release. A página oficial passa a mostrar os botões sozinha. O repositório precisa ser público para isso.

Os instaladores saem sem certificado. O Windows mostra o aviso do SmartScreen e o macOS pede autorização em Ajustes, Privacidade e Segurança. Para remover os avisos é preciso comprar um certificado de assinatura e ter conta de desenvolvedor da Apple; o electron-builder aceita ambos por variáveis de ambiente.

## Migrations

Arquivos em `apps/api/migrations`, aplicados em ordem e uma única vez. Nunca edite um arquivo já publicado: crie o próximo número. Prefira acrescentar colunas e tabelas. No aparelho, o mesmo vale para `apps/web/src/lib/idb.ts`.

## Limites a acompanhar

- D1: 10 GB por banco no plano pago e 500 MB no gratuito.
- No plano gratuito do Workers, o cálculo da senha pode passar do limite de CPU por pedido. Para uso comercial, use o plano pago.
