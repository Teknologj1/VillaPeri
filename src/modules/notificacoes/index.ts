export {
  EVENTOS,
  EVENTOS_COM_PIX,
  TODOS_OS_EVENTOS,
  type Evento,
} from "./eventos";

/**
 * Superfície pública do módulo Notificações.
 *
 * Quem origina um fato chama `enfileirar` dentro da própria transação; quem
 * entrega é a tarefa que chama `drenarFila`. Os textos ficam em `textos.ts`,
 * exportados aqui para o módulo de Reservas montar as mensagens sem conhecer
 * a tabela.
 */
export {
  type Enviador,
  type MensagemParaEnviar,
  FalhaPermanenteError,
  SemProvedorError,
  ehPermanente,
  enviadorDoCanal,
  variavelFaltante,
} from "./enviadores";

export {
  type Canal,
  type NotificacaoParaEnfileirar,
  type ParaQuem,
  type ResultadoDaDrenagem,
  drenarFila,
  enfileirar,
  jaNotificado,
  notificacoesDe,
} from "./service";

export {
  type DadosDaFnrh,
  type DadosDaPreReservaCriada,
  type DadosDaReserva,
  type DadosDaSolicitacao,
  linkDaFnrh,
  preReservaParaAnfitriao,
  preReservaParaHospede,
  reservaConfirmadaParaAnfitriao,
  reservaConfirmadaParaHospede,
  solicitacaoParaAnfitriao,
  type DadosDaCobrancaEnviada,
  type DadosDoSaldo,
  cobrancaParaHospede,
  saldoAVencerParaHospede,
  solicitacaoDescartadaParaHospede,
  solicitacaoParaHospede,
  // Fase 2 — as mensagens que o sistema manda sozinho.
  type DadosDaChegada,
  type DadosDaPreReserva,
  type DadosDoAgradecimento,
  type DadosDoCancelamento,
  type DadosDaChegadaDeHoje,
  agradecimentoParaHospede,
  chegadaDeHojeParaAnfitriao,
  lembreteDeChegadaParaHospede,
  lembreteDeSaidaParaHospede,
  preReservaAVencerParaHospede,
  reservaCanceladaParaAnfitriao,
  reservaCanceladaParaHospede,
} from "./textos";
