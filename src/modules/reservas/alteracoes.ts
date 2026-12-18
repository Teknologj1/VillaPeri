import { eq, sql } from "drizzle-orm";

import type { Tx } from "@/db/tenant";
import { type Noite, noitesDaEstadia } from "@/lib/data";
import { aplicarPercentual } from "@/lib/dinheiro";
import {
  buscarPropriedade,
  listarTipos,
  listarUnidades,
} from "@/modules/anfitriao";
import { type Autor, auditar } from "@/modules/auditoria";
import { liberarNoitesPorOrigem, ocuparNoites } from "@/modules/calendario";
import { buscarPoliticaPadrao, orcarEstadia, reaplicarDescontoManual } from "@/modules/tarifas";
import type { Orcamento } from "@/modules/tarifas";

import type { ParteACobrar } from "./cobranca";
import { pagamento, reserva } from "./schema";
import { type StatusReserva, seguraNoites } from "./status";

/**
 * As variações do fluxo: remarcar, trocar de unidade, estender e sair antes.
 *
 * Todas fazem a mesma coisa no calendário — soltar as noites antigas e tomar
 * as novas, numa transação só. Se alguma das novas estiver ocupada, a chave
 * única recusa e NADA muda: a reserva continua com as noites que tinha, em
 * vez de ficar sem nenhuma.
 *
 * Soltar antes de tomar, dentro da mesma transação, é o que faz uma extensão
 * funcionar: as noites que a reserva já tinha não conflitam consigo mesmas.
 */

export class AlteracaoInvalidaError extends Error {
  constructor(
    readonly codigo: string,
    mensagem: string,
  ) {
    super(mensagem);
    this.name = "AlteracaoInvalidaError";
  }
}

export type ResultadoDaAlteracao = {
  entrada: Noite;
  saida: Noite;
  unidadeId: string;
  totalAnteriorCentavos: number;
  totalCentavos: number;
  /** Positivo: o hóspede deve mais. Negativo: há crédito a devolver. */
  diferencaCentavos: number;
  recalculou: boolean;
};

export type PedidoDeRemarcacao = {
  entrada?: Noite;
  saida?: Noite;
  unidadeId?: string;
  autor: Autor;
};

/**
 * Remarca datas, troca de unidade ou estende a estadia.
 *
 * São a mesma operação com entradas diferentes, e tratá-las como três
 * funções faria três caminhos quase iguais, cada um com a sua chance de
 * esquecer de liberar as noites antigas.
 *
 * As regras da especificação, aplicadas aqui:
 *
 * - **Remarcação de datas:** recalcula pelo preço do DIA DA ALTERAÇÃO e
 *   devolve a diferença a cobrar ou creditar. Não é o preço de quando
 *   reservou: mudar para um feriado tem de custar o feriado.
 * - **Troca de unidade no mesmo tipo:** mantém o preço. Unidades do mesmo
 *   tipo são equivalentes, e recalcular daria um número diferente só porque
 *   a tabela mudou desde então — o hóspede pagaria pela mudança de quarto.
 * - **Troca para outro tipo:** recalcula.
 * - **Extensão:** só aceita se as noites seguintes estiverem livres, o que a
 *   chave única garante sem precisar perguntar.
 */
export async function remarcar(
  tx: Tx,
  anfitriaoId: string,
  reservaId: string,
  pedido: PedidoDeRemarcacao,
): Promise<ResultadoDaAlteracao> {
  const [atual] = await tx
    .select()
    .from(reserva)
    .where(eq(reserva.id, reservaId))
    .limit(1);
  if (!atual) throw new AlteracaoInvalidaError("nao_encontrada", "Reserva não encontrada.");

  const status = atual.status as StatusReserva;
  if (!seguraNoites(status)) {
    throw new AlteracaoInvalidaError(
      "reserva_encerrada",
      `Uma reserva "${status}" não segura noites: não há o que remarcar. ` +
        "Crie uma reserva nova.",
    );
  }
  if (status === "concluida") {
    throw new AlteracaoInvalidaError(
      "estadia_concluida",
      "A estadia já aconteceu. Remarcar mudaria o histórico da casa.",
    );
  }

  const entrada = pedido.entrada ?? atual.entrada;
  const saida = pedido.saida ?? atual.saida;
  const unidadeId = pedido.unidadeId ?? atual.unidadeId;

  if (saida <= entrada) {
    throw new AlteracaoInvalidaError(
      "periodo_invalido",
      "A saída tem de ser depois da entrada.",
    );
  }

  if (
    entrada === atual.entrada &&
    saida === atual.saida &&
    unidadeId === atual.unidadeId
  ) {
    throw new AlteracaoInvalidaError("sem_mudanca", "Nada mudou no pedido.");
  }

  const unidades = await listarUnidades(tx);
  const nova = unidades.find((u) => u.id === unidadeId);
  if (!nova) {
    throw new AlteracaoInvalidaError("unidade_invalida", "Unidade não encontrada.");
  }

  const mesmasDatas = entrada === atual.entrada && saida === atual.saida;
  const mesmoTipo = nova.tipoId === atual.tipoId;
  // Só troca de unidade dentro do mesmo tipo mantém o preço. Qualquer mexida
  // nas datas recalcula, porque as datas é que determinam a tarifa.
  const manterPreco = mesmasDatas && mesmoTipo;

  const propriedade = await buscarPropriedade(tx);
  const totalAnterior = atual.totalCentavos;

  let orcamento = atual.orcamento as Orcamento;
  if (!manterPreco) {
    const tipo = (await listarTipos(tx)).find((t) => t.id === nova.tipoId);
    if (!tipo) {
      throw new AlteracaoInvalidaError(
        "tipo_invalido",
        "O tipo de acomodação desta unidade não está ativo.",
      );
    }

    orcamento = await orcarEstadia(tx, {
      noites: noitesDaEstadia(entrada, saida),
      adultos: atual.adultos,
      criancas: atual.criancas,
      tipo: {
        id: tipo.id,
        modoPreco: tipo.modoPreco,
        ocupacaoBase: tipo.ocupacaoBase,
      },
      propriedadeId: propriedade.id,
      unidadeId,
      descontoManualPontosBase: atual.descontoPontosBase,
      sinalPontosBase: propriedade.sinalPontosBase,
    });
  }

  // Solta antes de tomar: dentro da mesma transação, as noites que esta
  // reserva já tinha não conflitam consigo mesmas — é o que permite
  // estender, encurtar e deslocar em um dia.
  await liberarNoitesPorOrigem(tx, "reserva", reservaId);

  await ocuparNoites(tx, {
    anfitriaoId,
    unidadeId,
    origem: "reserva",
    origemId: reservaId,
    noites: orcamento.noites.map((n) => ({
      noite: n.noite,
      precoCentavos: n.precoCentavos,
      regraTarifaId: n.regraId,
    })),
  });

  await tx
    .update(reserva)
    .set({
      entrada,
      saida,
      unidadeId,
      tipoId: nova.tipoId,
      orcamento,
      totalCentavos: orcamento.totalCentavos,
      sinalCentavos: orcamento.sinalCentavos,
      atualizadoEm: new Date(),
    })
    .where(eq(reserva.id, reservaId));

  await auditar(tx, {
    anfitriaoId,
    entidade: "reserva",
    entidadeId: reservaId,
    acao: "remarcou",
    valorAntes: {
      entrada: atual.entrada,
      saida: atual.saida,
      unidadeId: atual.unidadeId,
      totalCentavos: totalAnterior,
    },
    valorDepois: {
      entrada,
      saida,
      unidadeId,
      totalCentavos: orcamento.totalCentavos,
      manteveOPreco: manterPreco,
    },
    autor: pedido.autor,
  });

  return {
    entrada,
    saida,
    unidadeId,
    totalAnteriorCentavos: totalAnterior,
    totalCentavos: orcamento.totalCentavos,
    diferencaCentavos: orcamento.totalCentavos - totalAnterior,
    recalculou: !manterPreco,
  };
}

// ---------------------------------------------------------------------------
// Saída antecipada
// ---------------------------------------------------------------------------

export type ResultadoDaSaidaAntecipada = ResultadoDaAlteracao & {
  noitesLiberadas: number;
  valorDasNoitesLiberadasCentavos: number;
  devolucaoCentavos: number;
};

/**
 * O hóspede vai embora antes do previsto.
 *
 * Libera as noites não usadas no calendário — a casa volta a vender — e a
 * cobrança segue a política configurada.
 *
 * O padrão da Villa Peri é **não devolver nada**: cobra-se a estadia inteira.
 * A razão é a coerência com o resto da política — cancelamento exige uma
 * semana de antecedência para haver devolução, e quem vai embora antes
 * avisou com zero dias. Devolver aqui daria em cima da hora o que a política
 * nega a quem avisa na véspera. O percentual é coluna
 * (`saidaAntecipadaPontosBase`), então muda sem programador.
 *
 * A data de saída É atualizada mesmo sem devolução: o calendário tem de
 * dizer a verdade sobre quando a casa ficou livre, senão a limpeza não é
 * agendada e a noite seguinte não é vendida.
 */
export async function saidaAntecipada(
  tx: Tx,
  anfitriaoId: string,
  reservaId: string,
  novaSaida: Noite,
  autor: Autor,
): Promise<ResultadoDaSaidaAntecipada> {
  const [atual] = await tx
    .select()
    .from(reserva)
    .where(eq(reserva.id, reservaId))
    .limit(1);
  if (!atual) throw new AlteracaoInvalidaError("nao_encontrada", "Reserva não encontrada.");

  if (atual.status !== "hospedado") {
    throw new AlteracaoInvalidaError(
      "nao_hospedado",
      "Saída antecipada é para quem está na casa. Antes do check-in, o " +
        "caminho é remarcar ou cancelar.",
    );
  }
  if (novaSaida >= atual.saida) {
    throw new AlteracaoInvalidaError(
      "nao_e_antecipacao",
      "A nova saída tem de ser antes da que está marcada.",
    );
  }
  if (novaSaida <= atual.entrada) {
    throw new AlteracaoInvalidaError(
      "periodo_invalido",
      "A saída tem de ser depois da entrada. Para desfazer a estadia " +
        "inteira, o caminho é o cancelamento.",
    );
  }

  const orcamento = atual.orcamento as Orcamento;
  const noitesUsadas = new Set(noitesDaEstadia(atual.entrada, novaSaida));

  const liberadas = orcamento.noites.filter((n) => !noitesUsadas.has(n.noite));
  const valorLiberado = liberadas.reduce((s, n) => s + n.precoCentavos, 0);

  const politica = await buscarPoliticaPadrao(tx);
  const pontosBase = politica?.saidaAntecipadaPontosBase ?? 0;
  const devolucao = aplicarPercentual(valorLiberado, pontosBase / 100);

  const totalAnterior = atual.totalCentavos;
  const novoTotal = totalAnterior - devolucao;

  // O orçamento guardado mantém TODAS as noites, com uma marca de quais não
  // foram usadas. Apagá-las esconderia o que foi contratado e cobrado — e é
  // justamente isso que o hóspede vai querer conferir no recibo.
  const novoOrcamento: Orcamento = {
    ...orcamento,
    noites: orcamento.noites.map((n) =>
      noitesUsadas.has(n.noite)
        ? n
        : { ...n, regraNome: `${n.regraNome} (noite não usada, cobrada)` },
    ),
    totalCentavos: novoTotal,
    saldoCentavos: novoTotal - orcamento.sinalCentavos,
  };

  await liberarNoitesPorOrigem(tx, "reserva", reservaId);
  await ocuparNoites(tx, {
    anfitriaoId,
    unidadeId: atual.unidadeId,
    origem: "reserva",
    origemId: reservaId,
    noites: orcamento.noites
      .filter((n) => noitesUsadas.has(n.noite))
      .map((n) => ({
        noite: n.noite,
        precoCentavos: n.precoCentavos,
        regraTarifaId: n.regraId,
      })),
  });

  await tx
    .update(reserva)
    .set({
      saida: novaSaida,
      orcamento: novoOrcamento,
      totalCentavos: novoTotal,
      atualizadoEm: new Date(),
      observacoes: [
        atual.observacoes,
        `Saída antecipada de ${atual.saida} para ${novaSaida}.`,
      ]
        .filter(Boolean)
        .join(" "),
    })
    .where(eq(reserva.id, reservaId));

  await auditar(tx, {
    anfitriaoId,
    entidade: "reserva",
    entidadeId: reservaId,
    acao: "saida_antecipada",
    valorAntes: { saida: atual.saida, totalCentavos: totalAnterior },
    valorDepois: {
      saida: novaSaida,
      totalCentavos: novoTotal,
      noitesLiberadas: liberadas.length,
      devolucaoCentavos: devolucao,
      politicaPontosBase: pontosBase,
    },
    autor,
  });

  return {
    entrada: atual.entrada,
    saida: novaSaida,
    unidadeId: atual.unidadeId,
    totalAnteriorCentavos: totalAnterior,
    totalCentavos: novoTotal,
    diferencaCentavos: novoTotal - totalAnterior,
    recalculou: false,
    noitesLiberadas: liberadas.length,
    valorDasNoitesLiberadasCentavos: valorLiberado,
    devolucaoCentavos: devolucao,
  };
}

// ---------------------------------------------------------------------------
// Desconto
// ---------------------------------------------------------------------------

export type PedidoDeAjusteDeDesconto = {
  descontoPontosBase: number;
  /**
   * Se o desconto passa do que quem ajusta concede sozinho.
   *
   * Quem decide é a tela, não o serviço: `descontoDentroDoLimite` lê a sessão
   * do painel, e aqui não há sessão nenhuma. Mesmo desenho de
   * `criarNovaReserva`.
   */
  irParaAprovacao: boolean;
  autor: Autor;
};

export type ResultadoDoAjusteDeDesconto = {
  totalAnteriorCentavos: number;
  totalCentavos: number;
  sinalCentavos: number;
  descontoCentavos: number;
  foiParaAprovacao: boolean;
  /**
   * O que cobrar do hóspede agora que o valor mudou, ou `null` para não cobrar.
   *
   * Vem daqui, e não da tela, por duas razões.
   *
   * A primeira: quem sabe que nada foi pago é esta função — ela tem a guarda
   * que garante isso. Na tela seria um literal solto que nenhum teste alcança,
   * e trocar "sinal" por "saldo" cobraria a estadia inteira de quem ainda nem
   * deu entrada.
   *
   * A segunda, descoberta no navegador: é `null` quando a reserva fica
   * **aguardando aprovação**. Pedir o Pix de um desconto que o Gerente ainda
   * não aprovou é prometer um preço que pode não valer — e, se ele recusar, o
   * hóspede já pagou o valor errado. É a mesma regra que `avisarPreReserva` já
   * aplica no nascimento: fora de `pre_reserva`, não se fala com o hóspede.
   */
  parteACobrar: ParteACobrar | null;
};

/**
 * O proprietário dá desconto numa reserva que já existe.
 *
 * Existe porque o desconto só morava no formulário do balcão
 * (`reservas/nova`), e desde que a pré-reserva passa a nascer sozinha do site
 * e da RIIA, o caminho mais comum deixou de passar por lá. O sistema ficou
 * melhor no automático e tirou a tesoura de quem decide preço.
 *
 * Recalcula a partir do orçamento JÁ GUARDADO, por `reaplicarDescontoManual`,
 * e não por `orcarEstadia`: o orçamento da reserva é a cópia do preço do dia
 * em que ela foi fechada, e reprecificar traria a tabela de tarifas de hoje —
 * mexendo na diária de quem só pediu desconto.
 *
 * Não toca no calendário. Dinheiro não mexe em data, e as noites que esta
 * reserva segura continuam exatamente as mesmas.
 */
export async function ajustarDesconto(
  tx: Tx,
  anfitriaoId: string,
  reservaId: string,
  pedido: PedidoDeAjusteDeDesconto,
): Promise<ResultadoDoAjusteDeDesconto> {
  const { descontoPontosBase } = pedido;

  if (
    !Number.isInteger(descontoPontosBase) ||
    descontoPontosBase < 0 ||
    descontoPontosBase > 10_000
  ) {
    throw new AlteracaoInvalidaError(
      "desconto_invalido",
      "O desconto tem de ser entre 0% e 100%.",
    );
  }

  const [atual] = await tx
    .select()
    .from(reserva)
    .where(eq(reserva.id, reservaId))
    .limit(1);
  if (!atual) {
    throw new AlteracaoInvalidaError("nao_encontrada", "Reserva não encontrada.");
  }

  if (atual.status !== "pre_reserva" && atual.status !== "aguardando_aprovacao") {
    throw new AlteracaoInvalidaError(
      "etapa_invalida",
      "O valor só muda enquanto a reserva espera o sinal. Depois de " +
        "confirmada, o caminho para devolver dinheiro é o reembolso.",
    );
  }

  /*
    Nada pago ainda.

    Não é redundante com a guarda de status: a caixa "não confirmar ainda" do
    lançamento de pagamento existe justamente para deixar uma pré-reserva com
    sinal recebido e status intacto. Baixar o total ali mexeria no saldo de
    quem já pôs dinheiro — e, se o desconto for grande, criaria valor a
    devolver sem ninguém decidir devolver nada.
  */
  const [{ pago } = { pago: 0 }] = await tx
    .select({ pago: sql<number>`coalesce(sum(${pagamento.valorCentavos}), 0)::int` })
    .from(pagamento)
    .where(eq(pagamento.reservaId, reservaId));
  if (pago !== 0) {
    throw new AlteracaoInvalidaError(
      "ja_tem_pagamento",
      "Esta reserva já tem pagamento lançado. Com dinheiro recebido, o " +
        "ajuste deixa de ser desconto e vira reembolso.",
    );
  }

  if (descontoPontosBase === atual.descontoPontosBase) {
    throw new AlteracaoInvalidaError(
      "sem_mudanca",
      "O desconto já é esse.",
    );
  }

  const propriedade = await buscarPropriedade(tx);
  const orcamento = reaplicarDescontoManual(
    atual.orcamento as Orcamento,
    descontoPontosBase,
    propriedade.sinalPontosBase,
  );

  /*
    A aprovação só anda para cima.

    `pre_reserva → aguardando_aprovacao` existe na tabela de transições;
    o contrário, não. Baixar o desconto de uma reserva que já está aguardando
    NÃO a devolve para `pre_reserva`: inventar essa transição aqui tiraria do
    Gerente uma decisão que já está na mesa dele.
  */
  const foiParaAprovacao =
    pedido.irParaAprovacao && atual.status === "pre_reserva";
  const statusDepois: StatusReserva = foiParaAprovacao
    ? "aguardando_aprovacao"
    : atual.status;

  await tx
    .update(reserva)
    .set({
      orcamento,
      totalCentavos: orcamento.totalCentavos,
      sinalCentavos: orcamento.sinalCentavos,
      descontoPontosBase,
      ...(foiParaAprovacao ? { status: "aguardando_aprovacao" as const } : {}),
      atualizadoEm: new Date(),
    })
    .where(eq(reserva.id, reservaId));

  await auditar(tx, {
    anfitriaoId,
    entidade: "reserva",
    entidadeId: reservaId,
    acao: "ajustou_desconto",
    valorAntes: {
      descontoPontosBase: atual.descontoPontosBase,
      totalCentavos: atual.totalCentavos,
      sinalCentavos: atual.sinalCentavos,
      status: atual.status,
    },
    valorDepois: {
      descontoPontosBase,
      totalCentavos: orcamento.totalCentavos,
      sinalCentavos: orcamento.sinalCentavos,
      status: statusDepois,
    },
    autor: pedido.autor,
  });

  return {
    totalAnteriorCentavos: atual.totalCentavos,
    totalCentavos: orcamento.totalCentavos,
    sinalCentavos: orcamento.sinalCentavos,
    descontoCentavos: orcamento.descontoManualCentavos,
    foiParaAprovacao,
    /*
      O sinal, e só quando a reserva termina em `pre_reserva`.

      Sinal e não total: a guarda de pagamento acima garante que nada entrou, e
      o que se pede a quem ainda não pagou nada é a entrada.

      `null` enquanto espera aprovação — tanto a que este ajuste causou quanto
      a que já estava lá —, porque o preço ainda não é definitivo.
    */
    parteACobrar: statusDepois === "pre_reserva" ? "sinal" : null,
  };
}
