import { type Noite, somarDias } from "@/lib/data";
import { codigoPix } from "@/lib/pix";

/**
 * O que cobrar de uma reserva, e quando.
 *
 * Duas decisões do proprietário moram aqui:
 *
 * 1. No momento da reserva o hóspede escolhe pagar o TOTAL ou só o SINAL.
 * 2. Quando paga só o sinal, o saldo vence UM DIA ANTES da entrada — não no
 *    check-in. Chegar com saldo em aberto vira conversa de dinheiro na porta,
 *    com a mala na mão, que é o pior momento possível para as duas partes.
 *
 * Funções puras: recebem os números e devolvem o que cobrar. O código Pix é
 * montado aqui porque o valor e o identificador vêm desta mesma conta, e
 * separá-los deixaria os dois livres para divergir.
 */

export type ParteACobrar = "total" | "sinal" | "saldo";

export type Cobranca = {
  parte: ParteACobrar;
  valorCentavos: number;
  /** Até quando pagar. Nulo quando é para pagar agora, na conversa. */
  vence: Noite | null;
  /** O código copia-e-cola, ou nulo se a casa não cadastrou chave Pix. */
  codigoPix: string | null;
};

export type DadosDaCobranca = {
  codigo: string;
  entrada: Noite;
  totalCentavos: number;
  sinalCentavos: number;
  /** Quanto já foi pago, para o saldo não cobrar o que já entrou. */
  pagoCentavos: number;
  recebedor: {
    chavePix: string | null;
    nome: string;
    cidade: string;
  };
};

/**
 * O dia em que o saldo vence: a véspera da entrada.
 *
 * Exportado porque a tela e o aviso ao hóspede precisam da mesma data, e uma
 * segunda conta de "um dia antes" em outro arquivo é uma chance de divergir
 * na virada do mês.
 */
export function vencimentoDoSaldo(entrada: Noite): Noite {
  return somarDias(entrada, -1);
}

/** Quanto falta pagar. Nunca negativo: pagar a mais não vira crédito aqui. */
export function saldoCentavos(d: DadosDaCobranca): number {
  return Math.max(0, d.totalCentavos - d.pagoCentavos);
}

/**
 * Monta a cobrança de uma parte da reserva.
 *
 * O identificador do Pix é o código da reserva, para a casa reconhecer no
 * extrato de qual reserva é o dinheiro que caiu — é o que torna o
 * lançamento manual possível sem adivinhação.
 */
export function cobrar(d: DadosDaCobranca, parte: ParteACobrar): Cobranca {
  const valorCentavos =
    parte === "total"
      ? saldoCentavos(d)
      : parte === "sinal"
        ? Math.min(d.sinalCentavos, saldoCentavos(d))
        : saldoCentavos(d);

  const codigo = d.recebedor.chavePix
    ? codigoPix({
        chave: d.recebedor.chavePix,
        nome: d.recebedor.nome,
        cidade: d.recebedor.cidade,
        valorCentavos,
        identificador: d.codigo,
      })
    : null;

  return {
    parte,
    valorCentavos,
    // Sinal e total são para agora, na conversa. Só o saldo tem prazo.
    vence: parte === "saldo" ? vencimentoDoSaldo(d.entrada) : null,
    codigoPix: codigo,
  };
}

/**
 * O que ainda falta cobrar desta reserva, se é que falta.
 *
 * Devolve nulo quando está tudo pago — a tela não deve oferecer cobrança de
 * quem não deve nada.
 */
export function oQueFaltaCobrar(d: DadosDaCobranca): Cobranca | null {
  if (saldoCentavos(d) === 0) return null;
  // Nada pago ainda: a escolha entre total e sinal é do hóspede, e quem
  // pergunta é quem está conversando com ele. Aqui devolvemos o saldo, que
  // é o que sobra em qualquer dos casos.
  return cobrar(d, d.pagoCentavos === 0 ? "total" : "saldo");
}
