/**
 * O SINAL de um lançamento de despesa.
 *
 * A convenção do sistema é a mesma de `pagamento`: o valor guarda o sinal, e
 * a soma do período é o custo líquido. Uma devolução de fornecedor entra
 * negativa e abate o mês; uma despesa normal entra positiva.
 *
 * Isto é uma função, e não duas linhas repetidas em `lancar` e `corrigir`,
 * porque já custou caro: a tela de correção pré-enchia o valor em módulo
 * (`Math.abs`) e gravava sempre positivo, de modo que o Proprietário que
 * entrasse numa devolução só para arrumar a descrição a transformava, sem
 * nenhum aviso, numa despesa — uma devolução de R$ 59,90 virava cobrança de
 * R$ 59,90, R$ 119,80 de diferença no fechamento. A auditoria registrou a
 * virada direitinho (`-5990` → `5990`), o que não serve de consolo: no
 * relatório do mês ninguém vê a auditoria.
 *
 * @param centavos valor absoluto, inteiro e positivo, como vem da tela
 * @param devolucao a caixa "isto é uma devolução" está marcada
 */
export function comSinal(centavos: number, devolucao: boolean): number {
  return devolucao ? -Math.abs(centavos) : Math.abs(centavos);
}

/**
 * Lê a caixa de seleção do formulário.
 *
 * Caixa não marcada não é enviada no formulário — o campo chega `undefined`,
 * e não `"off"`. Qualquer valor presente conta como marcada, porque é o que
 * o navegador faz: manda `"on"` por omissão, e o `value` que o HTML permitir
 * se alguém trocar.
 */
export function marcada(campo: unknown): boolean {
  return typeof campo === "string" && campo.length > 0;
}
