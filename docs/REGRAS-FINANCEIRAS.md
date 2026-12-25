# Regras financeiras

Valores são inteiros em centavos; percentuais, em centésimos de ponto. Tudo está em `packages/core` e coberto por testes.

| Medida | Definição |
| --- | --- |
| Vendido | total das vendas do período, menos devoluções e cancelamentos |
| Previsto | parcelas que vencem no período |
| Recebido | dinheiro de clientes que entrou, menos estornos |
| A receber | tudo que ainda está em aberto, em qualquer data |
| Resultado do caixa | entradas menos saídas, sem transferências entre contas |
| Lucro estimado | vendas com custo − custo delas − despesas, vales e pagamentos. Compras de mercadoria ficam fora, porque o custo já entra pela venda. Sem custo cadastrado, não aparece |

**Parcelas.** A diferença de centavos vai para as primeiras. O recebimento abate a parcela indicada; o excedente segue para as próximas. A devolução abate das últimas para as primeiras.

**Renegociação.** O que foi pago permanece. O saldo vira um novo plano, e o acréscimo ou desconto fica separado do valor vendido.

**Conciliação.** Para cada cobrador e dia, o caixa conta o maior valor entre o total lançado na planilha e a soma das parcelas recebidas por ele. Identificar uma parcela depois não soma de novo.

**Ciclo.** Do dia inicial (padrão 5) até a véspera no mês seguinte. Semanas 1 a 3 têm 7 dias; a semana 4 vai até o fim, com 7 a 10 dias. O dia inicial pode ser de 1 a 28.

**Comissões.** Calculadas a partir dos fatos, com a regra vigente na data. Percentual da venda tem prioridade sobre produto, depois categoria, faixa progressiva e percentual geral. A faixa atingida no ciclo vale para o ciclo inteiro. Se uma devolução reduz uma comissão já paga, a diferença é abatida do próximo pagamento.
Situações: prevista (depende do cliente pagar), disponível (deste ciclo), pendente (de ciclos anteriores, ainda não paga), paga e estornada.

**Vales.** Saem do caixa no dia. O descontável reduz o próximo pagamento, então vale mais pagamento somam o salário, sem despesa em dobro.

**Dívidas de funcionários.** Só valem depois da aprovação do administrativo, com motivo e documento. O desconto exige autorização registrada e respeita o limite configurado (30% de início; confirme com seu contador). Só o que o funcionário paga em dinheiro entra no caixa.

**Fechamento.** Bloqueia lançamentos nas datas fechadas. Um recebimento antigo pode ser estornado com data em período aberto.
