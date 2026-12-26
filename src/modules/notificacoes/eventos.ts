/**
 * Todo evento que o sistema pode enfileirar, num lugar só.
 *
 * Existe por um defeito concreto: `cobranca.enviada` ficou meses fora da
 * tabela de `docs/envios-para-a-riia.md`. Dez documentados, onze emitidos — e
 * o que faltava era justamente a mensagem com o Pix dentro. Ninguém notou
 * porque nada ligava as duas listas: o código espalhava as strings por quatro
 * arquivos, e o documento era escrito à mão.
 *
 * Agora o tipo de `evento` sai daqui, então um evento novo não compila sem
 * passar por esta lista; e um teste compara esta lista com a tabela do
 * documento, então ele também não passa sem ser documentado.
 *
 * A descrição ao lado NÃO é enfeite: é a coluna "Quando" da tabela que o
 * parceiro lê. Escrever aqui é escrever para fora.
 */
export const EVENTOS = {
  "solicitacao.criada":
    "Alguém pede reserva pelo site e as datas NÃO estão livres",
  "pre_reserva.criada": "Nasce uma pré-reserva — traz o Pix do sinal",
  "solicitacao.descartada": "A recepção recusa um pedido do site",
  "cobranca.enviada": "A recepção manda o Pix de novo, à mão — traz o Pix",
  "reserva.confirmada": "O sinal entrou, ou a recepção confirmou à mão",
  "fnrh.link_enviado": "Link da ficha de registro de hóspedes",
  "saldo.a_vencer": "Saldo a pagar com o check-in se aproximando",
  "pre_reserva.a_vencer": "A pré-reserva está a poucas horas de cair",
  "chegada.lembrete": "Véspera da chegada: horário, endereço e saldo",
  "checkin.hoje": "Quem chega hoje",
  "saida.lembrete": "Manhã da saída: horário do check-out e saldo",
  "checkout.concluido": "Um dia depois da saída: agradecimento e avaliação",
  "reserva.cancelada": "A reserva foi cancelada, com o que se devolve",
} as const;

export type Evento = keyof typeof EVENTOS;

export const TODOS_OS_EVENTOS = Object.keys(EVENTOS) as Evento[];

/**
 * Os que levam código Pix copia e cola no corpo.
 *
 * Marcados porque o parceiro tem de tratá-los com cuidado extra: Pix com um
 * caractere a mais não falha com aviso — o banco diz "chave inválida" e o
 * hóspede conclui que a casa mandou um Pix quebrado. É a falha mais cara da
 * lista justamente porque é silenciosa.
 */
export const EVENTOS_COM_PIX: Evento[] = [
  "pre_reserva.criada",
  "cobranca.enviada",
  "pre_reserva.a_vencer",
  "saldo.a_vencer",
];
