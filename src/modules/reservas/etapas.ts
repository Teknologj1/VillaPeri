import type { StatusFnrh } from "./fnrh";
import type { StatusReserva, StatusSolicitacao } from "./status";

/**
 * Em que ponto do caminho um atendimento está.
 *
 * O sistema tem DUAS máquinas de estado — a do pedido (`StatusSolicitacao`) e a
 * da reserva (`StatusReserva`) — e elas viviam em duas telas. Quem está no
 * balcão não pensa em duas máquinas: pensa num caminho só, do "oi" até o
 * hóspede na casa. A etapa é esse caminho, derivado das duas.
 *
 * DERIVADA, nunca armazenada. Uma coluna `etapa` no banco seria uma segunda
 * verdade sobre o mesmo fato, e no primeiro caminho que esquecesse de
 * atualizá-la a tela passaria a mentir sobre o que falta. O status é o fato; a
 * etapa é como ele se lê.
 */
export type Etapa =
  | "pedido"
  | "aguardando_sinal"
  | "aguardando_aprovacao"
  | "confirmada"
  | "hospedado"
  | "encerrada";

export const TODAS_AS_ETAPAS: Etapa[] = [
  "pedido",
  "aguardando_sinal",
  "aguardando_aprovacao",
  "confirmada",
  "hospedado",
  "encerrada",
];

/** As etapas em que alguém ainda espera alguma coisa de alguém. */
export const ETAPAS_ABERTAS: Etapa[] = [
  "pedido",
  "aguardando_sinal",
  "aguardando_aprovacao",
  "confirmada",
  "hospedado",
];

export const ROTULO_ETAPA: Record<Etapa, string> = {
  pedido: "Pedido",
  aguardando_sinal: "Aguardando sinal",
  aguardando_aprovacao: "Aguardando aprovação",
  confirmada: "Confirmada",
  hospedado: "Hospedado",
  encerrada: "Encerrada",
};

/**
 * A cor do selo, pelo que a etapa PEDE de quem está olhando.
 *
 * Não é decoração: vinho é o que espera ação da casa, dourado o que espera
 * ação de fora, mata o que está resolvido. Quem bate o olho na lista precisa
 * achar o que depende dela sem ler cada cartão.
 */
export const COR_ETAPA: Record<Etapa, string> = {
  pedido: "bg-vinho/10 text-vinho",
  aguardando_sinal: "bg-dourado/25",
  aguardando_aprovacao: "bg-vinho/10 text-vinho",
  confirmada: "bg-mata/10 text-mata",
  hospedado: "bg-mata/10 text-mata",
  encerrada: "bg-tinta-suave/10 text-tinta-suave",
};

export function etapaDoPedido(status: StatusSolicitacao): Etapa {
  return status === "nova" || status === "respondida" ? "pedido" : "encerrada";
}

export function etapaDaReserva(status: StatusReserva): Etapa {
  switch (status) {
    case "pre_reserva":
      return "aguardando_sinal";
    case "aguardando_aprovacao":
      return "aguardando_aprovacao";
    case "confirmada":
      return "confirmada";
    case "hospedado":
      return "hospedado";
    default:
      return "encerrada";
  }
}

/**
 * De quem é a bola.
 *
 * `casa` é o que trava esperando alguém daqui; `hospede`, o que trava
 * esperando quem vai se hospedar; `sistema`, o que acontece sozinho na hora
 * certa e não precisa de ninguém. A distinção existe porque "o que falta" sem
 * dono vira lista de culpa difusa — a recepção precisa saber o que é DELA.
 */
export type DeQuem = "casa" | "hospede" | "sistema" | "ninguem";

export type OQueFalta = { deQuem: DeQuem; frase: string };

/**
 * O que falta neste atendimento, em uma frase.
 *
 * Recebe o estado em vez de ir ao banco: é regra de leitura, não consulta, e
 * assim o teste cobre as combinações sem montar reserva nenhuma.
 */
export function oQueFalta(d: {
  etapa: Etapa;
  /** Da reserva; ausente num pedido. */
  fnrhStatus?: StatusFnrh | string | null;
  /** Soma dos pagamentos, em centavos. Ausente num pedido. */
  pagoCentavos?: number;
  totalCentavos?: number;
  /** Se a casa tem chave Pix cadastrada. Sem ela o sinal não é cobrável. */
  temChavePix?: boolean;
  /**
   * Se o prazo da pré-reserva já passou, por `vencida()`.
   *
   * Recebido pronto, e não calculado aqui, porque "agora" é decisão de quem
   * lê — a mesma razão de `vencida` ser pura. Esta função não vê relógio.
   */
  vencida?: boolean;
  /**
   * Se a estadia já terminou — a saída é anterior a hoje.
   *
   * Como `vencida`, vem pronto: a função não vê relógio, e quem lê decide
   * quando é agora.
   */
  estadiaPassou?: boolean;
}): OQueFalta {
  switch (d.etapa) {
    case "pedido":
      return {
        deQuem: "casa",
        frase: "responder e criar a pré-reserva",
      };

    case "aguardando_sinal":
      /*
        Dinheiro que já entrou vence a configuração que falta.

        A ordem destes dois `if` é uma decisão, e eu a escrevi invertida na
        primeira vez: punha a chave Pix na frente, com o argumento de que sem
        ela o hóspede não recebeu como pagar. O argumento vale enquanto
        ninguém pagou. Quando há pagamento lançado, o hóspede pagou por outro
        caminho — transferência, dinheiro no balcão — e o que trava a reserva
        é alguém olhar o comprovante. A chave que falta vira recado para
        depois, não o próximo passo deste atendimento.
      */
      if ((d.pagoCentavos ?? 0) > 0) {
        return { deQuem: "casa", frase: "confirmar o pagamento" };
      }
      /*
        Prazo vencido devolve a bola para a casa.

        A lista dizia "com o hóspede · pagar o sinal · segura até" com data no
        passado — errada no dono e mentindo na data. Vencida, a pré-reserva
        ainda segura as noites no calendário até alguém confirmar ou cancelar,
        e é justamente por isso que o próximo passo é da casa: enquanto
        ninguém decide, a data fica presa por uma reserva que já morreu.

        Depois do pagamento, de propósito: dinheiro lançado numa pré-reserva
        vencida é um hóspede que pagou em cima da hora, e aí o passo é
        confirmar, não cancelar.
      */
      if (d.vencida) {
        return {
          deQuem: "casa",
          frase: "o prazo venceu — confirmar ou cancelar para liberar a data",
        };
      }
      if (d.temChavePix === false) {
        return {
          deQuem: "casa",
          frase: "cadastrar a chave Pix em Tarifas — o sinal saiu sem o código",
        };
      }
      return { deQuem: "hospede", frase: "pagar o sinal" };

    case "aguardando_aprovacao":
      return {
        deQuem: "casa",
        frase: d.vencida
          ? "o prazo venceu — aprovar ou cancelar para liberar a data"
          : "aprovar o desconto (Gerente ou Proprietário)",
      };

    case "confirmada": {
      /*
        Estadia que já passou e reserva que segue "confirmada" é reserva que
        ninguém fechou. A lista dizia "falta enviar a ficha de registro" de uma
        hospedagem terminada três semanas antes — conselho que, seguido, manda
        a ficha de entrada para quem já foi embora.

        Antes da ficha porque é ele que importa: enquanto não se conclui, a
        reserva continua no topo da lista das abertas, empurrando para baixo o
        que de fato espera alguém.
      */
      if (d.estadiaPassou) {
        return {
          deQuem: "casa",
          frase: "a estadia já terminou — concluir ou marcar não comparecimento",
        };
      }
      if (d.fnrhStatus === "nao_enviada") {
        return { deQuem: "casa", frase: "enviar a ficha de registro" };
      }
      if (d.fnrhStatus === "link_enviado") {
        return { deQuem: "hospede", frase: "preencher a ficha de registro" };
      }
      if (d.fnrhStatus === "preenchida") {
        return { deQuem: "casa", frase: "conferir a ficha de registro" };
      }
      // Ficha conferida: o que resta o sistema avisa sozinho, na hora certa.
      const falta = Math.max(0, (d.totalCentavos ?? 0) - (d.pagoCentavos ?? 0));
      return falta > 0
        ? { deQuem: "sistema", frase: "avisa o saldo e a chegada na véspera" }
        : { deQuem: "sistema", frase: "avisa a chegada na véspera" };
    }

    case "hospedado":
      return { deQuem: "casa", frase: "fazer o check-out na saída" };

    case "encerrada":
      return { deQuem: "ninguem", frase: "nada" };
  }
}
