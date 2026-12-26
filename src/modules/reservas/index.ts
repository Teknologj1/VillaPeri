/**
 * Superfície pública do módulo Reservas.
 *
 * A máquina de status é exportada pura, para o painel saber quais botões
 * mostrar sem perguntar ao banco.
 */
export {
  COR_ETAPA,
  ETAPAS_ABERTAS,
  ROTULO_ETAPA,
  TODAS_AS_ETAPAS,
  type DeQuem,
  type Etapa,
  type OQueFalta,
  etapaDaReserva,
  etapaDoPedido,
  oQueFalta,
} from "./etapas";

export {
  type ResultadoDosLembretes,
  avisarSaldosAVencer,
  // Fase 2 — as outras varreduras diárias.
  type ResultadoDaVarredura,
  type ResultadoDasPreReservas,
  agradecerEstadias,
  avisarChegadasDeHoje,
  avisarPreReservasAVencer,
  lembrarChegadas,
  lembrarSaidas,
  enviarCobrancaAoHospede,
} from "./lembretes";

export {
  type Cobranca,
  type DadosDaCobranca,
  type ParteACobrar,
  cobrar,
  oQueFaltaCobrar,
  saldoCentavos,
  vencimentoDoSaldo,
} from "./cobranca";

export {
  ACAO_PARA,
  ROTULO_STATUS,
  STATUS_QUE_OCUPARAM,
  ROTULO_STATUS_SOLICITACAO,
  SOLICITACOES_ABERTAS,
  TODOS_OS_STATUS,
  TODOS_OS_STATUS_SOLICITACAO,
  type StatusSolicitacao,
  destinosDeSolicitacao,
  notaDaCasa,
  separarObservacao,
  podeIrParaSolicitacao,
  type FaixaCancelamento,
  type StatusReserva,
  TransicaoInvalidaError,
  destinosDe,
  devolucaoAoCancelar,
  ehFinal,
  exigirTransicao,
  podeIrPara,
  seguraNoites,
  vencida,
} from "./status";

export {
  type CaixaDoPeriodo,
  type ReservaQueContou,
  caixaDoPeriodo,
  reservasQueContaramNoPeriodo,
} from "./consultas";

export {
  type FichaDoHospede,
  type FiltroDeReservas,
  type HojeNaCasa,
  type HospedeDaLista,
  type ReservaCompleta,
  type ReservaDaLista,
  buscarHospede,
  type OcupacaoDoDia,
  buscarReservaPorCodigo,
  ocupacaoDoDia,
  buscarReservaPorId,
  buscarSolicitacao,
  contarSolicitacoesAbertas,
  hojeNaCasa,
  listarAcessosAoHospede,
  listarHospedes,
  type FiltroDoFluxo,
  type ItemDoFluxo,
  listarFluxo,
  listarReservas,
  listarSolicitacoes,
  preReservasVencidas,
  proximasChegadas,
  registrarAcessoDadoPessoal,
  reservasNoPeriodo,
} from "./consultas";

export {
  type DadosDaReservaNova,
  type DadosDaSolicitacaoNova,
  type DadosDoPagamento,
  type ResultadoDaMudanca,
  NoiteIndisponivelError,
  contarSolicitacoesRecentes,
  type MudancaDoPedido,
  apagarReserva,
  criarReserva,
  mudarStatusDoPedido,
  criarSolicitacao,
  mudarStatus,
  pedirComoPreReserva,
  registrarPagamento,
} from "./service";

export {
  type AceiteDosTermos,
  type Circunstancia,
  type DadosDaFnrh,
  type EstadiaDoHospede,
  TermosJaAceitosError,
  aceitarTermos,
  type FichaParaPreencher,
  type StatusFnrh,
  conferirFnrh,
  enviarLinkDaFnrh,
  fichaPorToken,
  preencherFnrh,
} from "./fnrh";

export {
  AlteracaoInvalidaError,
  type PedidoDeAjusteDeDesconto,
  type PedidoDeRemarcacao,
  type ResultadoDaAlteracao,
  type ResultadoDaSaidaAntecipada,
  type ResultadoDoAjusteDeDesconto,
  ajustarDesconto,
  remarcar,
  saidaAntecipada,
} from "./alteracoes";
