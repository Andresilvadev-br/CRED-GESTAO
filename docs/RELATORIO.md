# Relatório de entrega, versão 1.0.0

25 de dezembro de 2026.

## Implementado

| Pedido | Situação |
| --- | --- |
| 1. Arquitetura local-first, PWA, desktop, fila, conflitos, backup, migrations | Feito |
| 2. Contas, dispositivos, convites, empresas, filiais, perfis, histórico, LGPD | Feito. Google e e-mail dependem das suas chaves |
| 3. Identidade, temas, animações com Ultra Motion X e GSAP, telas próprias para celular | Feito |
| 4 a 7. Painel, financeiro, categorias, vendas e crediário | Feito |
| 8. Planilha de cobranças, matriz semanal, importação e conciliação | Feito |
| 9. Ciclo do dia 5, fechamentos e reabertura | Feito |
| 10 a 14. Funcionários, comissões, vales, dívidas e metas | Feito |
| 15 a 18. Devoluções, cadastros, relatórios e filtros | Feito |
| 19. Página oficial, privacidade, termos e downloads ligados às releases | Feito |
| 20 e 21. Desempenho, testes, documentação e CI | Feito, com as pendências abaixo |

Decisão de acesso: por ora só o administrativo entra. A chave em Ajustes, Usuários libera os demais perfis para todos os módulos de trabalho.

## Testes realizados

- **35 testes do núcleo:** dinheiro, meses de 28 a 31 dias, parcelas, pagamento parcial, renegociação, devolução, conciliação, comissões, vales, dívidas, metas, permissões.
- **15 testes do servidor**, contra Worker e D1 locais: contas, isolamento entre empresas, permissões, reenvio sem duplicidade, envios simultâneos, conflitos, período fechado, anexos e exclusão de conta.
- **10 testes no navegador (Chrome):** fluxos completos, uso sem internet, dois aparelhos, colagem do Excel, conteúdo do Excel e CSV gerados, PDF, preparação da impressão, backup, PIN, convites e 25 telas em 5 larguras (320 a 1440 px).
- **Desktop:** aplicativo Linux empacotado e testado, com cadastro, sincronização, reabertura e backup em disco.
- **Carga:** 183 mil registros. Abre em 2,2 s, troca de tela em cerca de 0,3 s, extrato inteiro em 1 s; salvar com o extrato completo aberto leva 1,3 s. Medido no servidor de testes, não em celular modesto.

## Não testado

- Login com Google e envio de e-mails reais: faltam as chaves.
- Publicação no Cloudflare: falta sua conta.
- Safari, iPhone e Android físicos.
- Impressão em papel.
- Instaladores de Windows e macOS: o fluxo está pronto, mas ainda não foi executado.

## Pendências

1. Publicar e definir `CRED_SERVER`; só então gerar os instaladores, que levam o endereço do servidor dentro.
2. Certificados de assinatura para Windows e macOS, se quiser instalar sem avisos.
3. Completar os textos legais com razão social, CNPJ e canal de contato do responsável pelos dados, com revisão de um advogado.
4. Trocar o canal de suporte, hoje nas issues do GitHub, por um privado.
5. Unir o Ultra Motion X à branch `main` do repositório dele. Foi usada a versão 1.3.0, da branch `claude/dreamy-archimedes-7awdnm`.

## Limites conhecidos

- O arquivo de backup não tem senha e não inclui fotos e PDFs anexados.
- O aplicativo desktop não se atualiza sozinho: a versão nova é baixada na página oficial.
- O estoque é simples: saldo inicial, ajustes, vendas e devoluções.
- Todos os registros da empresa ficam na memória do aparelho enquanto o sistema está aberto.
