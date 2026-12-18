/**
 * A segunda porta do módulo: o que pode atravessar para o navegador.
 *
 * Mesma razão do `reservas/cliente.ts`. O índice (`@/modules/tarifas`)
 * exporta também o serviço, que importa o cliente do banco e `@/env`; um
 * componente de cliente que importe dali arrasta o driver do Postgres e as
 * variáveis de ambiente do servidor para o pacote do navegador.
 *
 * O motor é puro — só depende de `@/lib/dinheiro` e `@/lib/data` —, e é
 * justamente por ser puro que a prévia do desconto na ficha consegue mostrar
 * o valor novo enquanto o proprietário digita, com a MESMA aritmética que o
 * servidor vai gravar. Duas contas diferentes para o mesmo número seria pior
 * do que não ter prévia: a tela prometeria um valor e o banco guardaria outro.
 */
export {
  type NoitePrecificada,
  type Orcamento,
  reaplicarDescontoManual,
} from "./motor";
