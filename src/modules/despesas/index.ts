/**
 * Superfície pública do módulo Despesas.
 *
 * O que a casa gastou. A separação que importa aqui é entre LANÇAR e EDITAR:
 * a Recepção lança a conta que chegou e não reescreve o que já foi lançado.
 * Quem corrige é o Gerente, o Financeiro ou o Proprietário.
 *
 * Quem impõe isso é a camada de ação, com `podeNoModulo`; o serviço confia em
 * quem o chamou, como todos os outros.
 */
export { comSinal, marcada } from "./sinal";

export {
  CATEGORIAS,
  ROTULO_CATEGORIA,
  type CategoriaDespesa,
  type Despesa,
  type DespesaNova,
  type DespesaParaEditar,
  type FiltroDeDespesas,
  type FormaDePagamento,
  type TotalPorCategoria,
  desvincularDaReserva,
  despesasDaReserva,
  editarDespesa,
  lancarDespesa,
  listarDespesas,
  removerDespesa,
  totaisPorCategoria,
} from "./service";
