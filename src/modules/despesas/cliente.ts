/**
 * A segunda porta do módulo: o que pode atravessar para o navegador.
 *
 * O índice exporta também o serviço, que toca o banco. Um componente de
 * cliente que importe dali arrasta o driver do Postgres para o pacote do
 * navegador — o `next build` recusa, e com razão.
 *
 * Aqui só os rótulos e a lista de categorias, que são dado puro.
 */
export {
  CATEGORIAS,
  ROTULO_CATEGORIA,
  type CategoriaDespesa,
  type FormaDePagamento,
} from "./rotulos";
