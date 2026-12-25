# Arquitetura

## Caminho de uma alteração

1. A tela chama `store.mutate`. As regras de `packages/core/src/sync.ts` (`checkOp`) conferem permissão, campos, coerência e período fechado.
2. A mudança vale na memória no mesmo instante e é gravada cifrada no IndexedDB, junto com a fila de envio, em uma só transação.
3. Com internet, a fila segue para `POST /api/data/sync/:empresa`. O servidor aplica **as mesmas regras** com os dados dele e tem a palavra final.
4. A resposta traz o que mudou em outros aparelhos desde o último cursor.

## Sincronização

- **Duplicidade:** cada operação tem identificador próprio, guardado em `applied_ops` por 180 dias. Reenviar não repete nada. Contas fixas, dias de cobrança e pagamentos têm identificadores previsíveis, então dois aparelhos criam o mesmo registro.
- **Conflito:** a junção é campo a campo. Campos diferentes convivem; no mesmo campo vence a mudança mais recente, por um relógio lógico híbrido. Relógios adiantados mais de 5 minutos são corrigidos no servidor.
- **Grupos:** venda e entrada, por exemplo, entram juntas ou não entram.
- **Corrida entre aparelhos:** o lote só grava se o contador da empresa não mudou desde a leitura; se mudou, o servidor lê de novo e refaz a junção.
- **Recusa:** o aparelho recebe o motivo e a versão correta do registro.
- **Permissão alterada:** o aparelho apaga o que tinha e recebe só o que pode ver.

## Banco local

Os registros ficam em blocos cifrados por tabela mais um diário de mudanças. O diário é juntado aos blocos em segundo plano. Os dados são lidos para a memória ao abrir, e os cálculos são refeitos só quando a origem muda.

## Segurança

- Senhas com PBKDF2-SHA512, sal individual e 100 mil iterações, o máximo do Workers.
- Sessão por token aleatório; no banco fica só o resumo SHA-256. Na web, cookie `HttpOnly`, `Secure` e `SameSite=Lax`. No desktop, token cifrado pelo sistema operacional.
- Limite de tentativas por endereço e por e-mail.
- Toda consulta filtra por empresa, depois de confirmar o vínculo do usuário. Empresa alheia responde como inexistente.
- Salários e custos são retirados antes do envio para quem não pode vê-los.
- Dados locais em AES-GCM. **Sem PIN**, a chave fica no navegador: protege contra cópia simples dos arquivos, não contra quem usa o aparelho desbloqueado. **Com PIN**, a chave só existe depois de digitá-lo. PIN de 6 números resiste pouco a um ataque dedicado; use mais dígitos em aparelhos expostos.
- Histórico de alterações gravado pelo servidor: usuário, horário, valor antigo e novo.

## Acesso

Por padrão, só Proprietário e Administrador entram. Em Ajustes, Usuários, a chave **Liberar o acesso da equipe** abre o sistema aos demais perfis, que usam todos os módulos de trabalho. Ficam sempre com o administrativo, salvo permissão personalizada: ajustes da empresa, reabertura de períodos, aprovação de dívidas, histórico e restauração. A gestão de usuários é exclusiva dele. As permissões podem ser restritas pessoa a pessoa, inclusive "Só os próprios".

## Animações

`apps/web/src/motion/index.ts` é o único ponto de uso. O Ultra Motion X cuida do que responde ao toque; o GSAP, das sequências. O adaptador do Ultra Motion X impede que os dois animem a mesma propriedade. Há três modos (completas, leves e sem movimento) e o sistema respeita a preferência do aparelho. Rive não foi necessário.
