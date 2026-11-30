import type { Tx } from "@/db/tenant";
import { type Noite, diasNoMes } from "@/lib/data";
import { listarUnidadesAtivas } from "@/modules/anfitriao";
import { noitesForaDeVenda, noitesVendidasPorOrigem } from "@/modules/calendario";
import {
  type CategoriaDespesa,
  type TotalPorCategoria,
  totaisPorCategoria,
} from "@/modules/despesas";
import { caixaDoPeriodo, reservasQueContaramNoPeriodo } from "@/modules/reservas";

export type { CategoriaDespesa, TotalPorCategoria };

export type Caixa = {
  entrouCentavos: number;
  devolvidoCentavos: number;
  liquidoCentavos: number;
  porTipo: { tipo: string; totalCentavos: number; lancamentos: number }[];
  porMetodo: { metodo: string; totalCentavos: number; lancamentos: number }[];
};

export type Hospedagem = {
  /** Receita das noites dormidas no mês, pelo preço congelado na reserva. */
  receitaCentavos: number;
  noitesVendidas: number;
  /**
   * Receita ÷ noites vendidas. Nula quando não houve noite — e não zero, que
   * seria "a diária média foi R$ 0,00" e é mentira diferente de "não houve".
   */
  diariaMediaCentavos: number | null;
  reservas: number;
};

export type Ocupacao = {
  diasNoPeriodo: number;
  unidades: number;
  noitesForaDeVenda: number;
  /** Dias × unidades, menos o que estava fechado. */
  noitesAVenda: number;
  noitesVendidas: number;
  /** Nula quando não havia nada à venda: 0/0 não é 0%. */
  taxa: number | null;
};

export type Canal = {
  canal: string;
  receitaCentavos: number;
  noites: number;
  reservas: number;
};

export type FechamentoDoMes = {
  de: Noite;
  ate: Noite;
  caixa: Caixa;
  despesas: { porCategoria: TotalPorCategoria[]; totalCentavos: number };
  /** Caixa líquido − despesas. */
  resultadoCentavos: number;
  hospedagem: Hospedagem;
  ocupacao: Ocupacao;
  canais: Canal[];
};

/**
 * O fechamento de um período, com as duas leituras do mesmo mês.
 *
 * CAIXA é a manchete, por decisão do proprietário: o que entrou na conta, que
 * é o que bate com o extrato. HOSPEDAGEM é a outra leitura — a receita das
 * noites dormidas no mês, pelo preço congelado em cada noite —, e é dela que
 * sai a diária média, porque dividir caixa por noites misturaria o sinal de
 * uma estadia de março com as noites de novembro.
 *
 * Os dois números divergem, e é esperado: uma reserva de réveillon paga em
 * outubro aparece no caixa de outubro e na hospedagem de dezembro. A tela diz
 * isso em uma linha, porque é a primeira pergunta que surge.
 *
 * Nenhuma tabela nova: isto é apuração sobre o que já existe. Cada soma é
 * feita no módulo dono da tabela e no banco — a regra de fronteira proíbe um
 * módulo de ler o schema de outro, o que de quebra impede o join entre
 * `noite_ocupada` e `reserva` que seria tentador escrever aqui.
 */
export async function fechamentoDoMes(
  tx: Tx,
  de: Noite,
  ate: Noite,
): Promise<FechamentoDoMes> {
  const [caixa, despesas, reservas, unidades, fora] = await Promise.all([
    caixaDoPeriodo(tx, de, ate),
    totaisPorCategoria(tx, de, ate),
    reservasQueContaramNoPeriodo(tx, de, ate),
    listarUnidadesAtivas(tx),
    noitesForaDeVenda(tx, de, ate),
  ]);

  // Só as reservas que de fato ocuparam entram; a lista vem de Reservas
  // justamente porque o calendário não sabe o status de quem segurou a noite.
  const porOrigem = await noitesVendidasPorOrigem(
    tx,
    de,
    ate,
    reservas.map((r) => r.id),
  );

  const canalDe = new Map(reservas.map((r) => [r.id, r.canal]));
  const porCanal = new Map<string, Canal>();
  let receitaCentavos = 0;
  let noitesVendidas = 0;

  for (const o of porOrigem) {
    receitaCentavos += o.totalCentavos;
    noitesVendidas += o.noites;

    const canal = canalDe.get(o.origemId) ?? "balcao";
    const atual = porCanal.get(canal) ?? {
      canal,
      receitaCentavos: 0,
      noites: 0,
      reservas: 0,
    };
    atual.receitaCentavos += o.totalCentavos;
    atual.noites += o.noites;
    atual.reservas += 1;
    porCanal.set(canal, atual);
  }

  const dias = diasNoPeriodo(de, ate);
  const noitesAVenda = Math.max(0, dias * unidades.length - fora);

  return {
    de,
    ate,
    caixa,
    despesas,
    resultadoCentavos: caixa.liquidoCentavos - despesas.totalCentavos,
    hospedagem: {
      receitaCentavos,
      noitesVendidas,
      diariaMediaCentavos:
        noitesVendidas === 0
          ? null
          : Math.round(receitaCentavos / noitesVendidas),
      // Quantas reservas renderam noite no período — não quantas existem.
      reservas: porOrigem.length,
    },
    ocupacao: {
      diasNoPeriodo: dias,
      unidades: unidades.length,
      noitesForaDeVenda: fora,
      noitesAVenda,
      noitesVendidas,
      taxa: noitesAVenda === 0 ? null : noitesVendidas / noitesAVenda,
    },
    canais: [...porCanal.values()].sort(
      (a, b) => b.receitaCentavos - a.receitaCentavos,
    ),
  };
}

/**
 * Quantos dias o período cobre, contando as duas pontas.
 *
 * Usa `diasNoMes` quando o período é um mês inteiro — o caso normal — e cai
 * para a contagem direta quando não é, para a função servir também a um
 * recorte qualquer sem mentir no denominador da ocupação.
 */
function diasNoPeriodo(de: Noite, ate: Noite): number {
  if (de.slice(0, 7) === ate.slice(0, 7) && de.endsWith("-01")) {
    const ultimo = diasNoMes(de);
    if (Number(ate.slice(8)) === ultimo) return ultimo;
  }
  const ms =
    Date.UTC(
      Number(ate.slice(0, 4)),
      Number(ate.slice(5, 7)) - 1,
      Number(ate.slice(8)),
    ) -
    Date.UTC(
      Number(de.slice(0, 4)),
      Number(de.slice(5, 7)) - 1,
      Number(de.slice(8)),
    );
  return Math.round(ms / 86_400_000) + 1;
}
