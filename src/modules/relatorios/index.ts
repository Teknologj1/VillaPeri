/**
 * Superfície pública do módulo Relatórios.
 *
 * Apuração, não armazenamento: o módulo não tem tabela nenhuma. Ele pergunta
 * a cada módulo dono do dado — Reservas o caixa, Calendário as noites,
 * Despesas os custos — e junta. Guardar um "fechamento" congelado criaria uma
 * segunda verdade que diverge no dia em que alguém corrigir um lançamento de
 * um mês já fechado, e o proprietário decidiu que o relatório é visão viva.
 *
 * As somas ficam no banco, no módulo dono de cada tabela. O que acontece aqui
 * em memória é só o cruzamento noite → canal, que é uma dúzia de linhas.
 */
export {
  type Caixa,
  type Canal,
  type CategoriaDespesa,
  type FechamentoDoMes,
  type Hospedagem,
  type Ocupacao,
  type TotalPorCategoria,
  fechamentoDoMes,
} from "./service";
