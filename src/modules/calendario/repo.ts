import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";

import { ehViolacaoDeUnicidade } from "@/db/erros";
import type { Tx } from "@/db/tenant";
import type { Noite } from "@/lib/data";

import { NoiteIndisponivelError } from "./erros";
import { bloqueio, noiteOcupada, regraEstadia } from "./schema";

export type OrigemNoite = "reserva" | "bloqueio" | "limpeza" | "canal";

export type NoiteParaOcupar = {
  noite: Noite;
  precoCentavos?: number | null;
  regraTarifaId?: string | null;
};

/**
 * Marca noites como ocupadas, em uma única instrução.
 *
 * Esta é a operação que impede overbooking. Não há verificação prévia aqui de
 * propósito: a defesa é a chave única `(unidade, noite)`, porque entre
 * qualquer verificação e a inserção cabe outra transação. Se alguma noite já
 * estiver tomada, o INSERT inteiro falha com 23505 e nada é gravado.
 *
 * Precisa rodar dentro da mesma transação que grava a reserva ou o bloqueio.
 */
export async function ocuparNoites(
  tx: Tx,
  dados: {
    anfitriaoId: string;
    unidadeId: string;
    origem: OrigemNoite;
    origemId: string;
    noites: NoiteParaOcupar[];
  },
): Promise<void> {
  if (dados.noites.length === 0) return;

  try {
    await tx.insert(noiteOcupada).values(
      dados.noites.map((n) => ({
        anfitriaoId: dados.anfitriaoId,
        unidadeId: dados.unidadeId,
        noite: n.noite,
        origem: dados.origem,
        origemId: dados.origemId,
        precoCentavos: n.precoCentavos ?? null,
        regraTarifaId: n.regraTarifaId ?? null,
      })),
    );
  } catch (erro) {
    if (ehViolacaoDeUnicidade(erro)) {
      throw new NoiteIndisponivelError({
        unidadeId: dados.unidadeId,
        causa: erro,
      });
    }
    throw erro;
  }
}

/**
 * Como `ocuparNoites`, mas ignora as noites que já estão ocupadas.
 *
 * Só para bloqueios: fechar um período que já tem outro bloqueio sobreposto é
 * operação legítima e não deve falhar. Nunca para reservas, onde a colisão é
 * justamente o que precisa ser detectado.
 */
export async function ocuparNoitesIgnorandoExistentes(
  tx: Tx,
  dados: {
    anfitriaoId: string;
    unidadeId: string;
    origem: OrigemNoite;
    origemId: string;
    noites: Noite[];
  },
): Promise<number> {
  if (dados.noites.length === 0) return 0;

  // `returning` para saber QUANTAS entraram de verdade. Sem isso, quem chama
  // só conhece quantas pediu — e com `onConflictDoNothing` os dois números
  // são diferentes sempre que a noite já estava tomada.
  const inseridas = await tx
    .insert(noiteOcupada)
    .values(
      dados.noites.map((noite) => ({
        anfitriaoId: dados.anfitriaoId,
        unidadeId: dados.unidadeId,
        noite,
        origem: dados.origem,
        origemId: dados.origemId,
      })),
    )
    .onConflictDoNothing()
    .returning({ noite: noiteOcupada.noite });

  return inseridas.length;
}

/** Libera as noites de uma reserva ou bloqueio (cancelamento, remarcação). */
export async function liberarNoitesPorOrigem(
  tx: Tx,
  origem: OrigemNoite,
  origemId: string,
): Promise<number> {
  // Devolve QUANTAS soltou, para quem chamou poder dizer à pessoa o que
  // aconteceu com o calendário. "Reserva apagada" não informa nada; "apagada,
  // 3 noites liberadas" informa.
  const soltas = await tx
    .delete(noiteOcupada)
    .where(
      and(eq(noiteOcupada.origem, origem), eq(noiteOcupada.origemId, origemId)),
    )
    .returning({ id: noiteOcupada.id });
  return soltas.length;
}

/** As noites ocupadas de um conjunto de unidades, num intervalo de datas. */
export async function buscarNoitesOcupadas(
  tx: Tx,
  filtro: { unidadeIds: string[]; de: Noite; ate: Noite },
): Promise<
  { unidadeId: string; noite: Noite; origem: OrigemNoite; origemId: string }[]
> {
  if (filtro.unidadeIds.length === 0) return [];

  const linhas = await tx
    .select({
      unidadeId: noiteOcupada.unidadeId,
      noite: noiteOcupada.noite,
      origem: noiteOcupada.origem,
      origemId: noiteOcupada.origemId,
    })
    .from(noiteOcupada)
    .where(
      and(
        inArray(noiteOcupada.unidadeId, filtro.unidadeIds),
        gte(noiteOcupada.noite, filtro.de),
        lte(noiteOcupada.noite, filtro.ate),
      ),
    );

  return linhas;
}

/**
 * As reservas que ocupam alguma das noites informadas.
 *
 * Usado antes de fechar uma data: a especificação exige listar as reservas em
 * conflito para remanejar, em vez de só recusar.
 */
export async function reservasNasNoites(
  tx: Tx,
  filtro: { unidadeIds: string[]; de: Noite; ate: Noite },
): Promise<{ reservaId: string; unidadeId: string; noite: Noite }[]> {
  if (filtro.unidadeIds.length === 0) return [];

  const linhas = await tx
    .select({
      reservaId: noiteOcupada.origemId,
      unidadeId: noiteOcupada.unidadeId,
      noite: noiteOcupada.noite,
    })
    .from(noiteOcupada)
    .where(
      and(
        eq(noiteOcupada.origem, "reserva"),
        inArray(noiteOcupada.unidadeId, filtro.unidadeIds),
        gte(noiteOcupada.noite, filtro.de),
        lte(noiteOcupada.noite, filtro.ate),
      ),
    );

  return linhas;
}

/** Regras de estadia ativas do anfitrião. */
export async function buscarRegrasEstadia(tx: Tx) {
  return tx.select().from(regraEstadia).where(eq(regraEstadia.ativa, true));
}

export { bloqueio, noiteOcupada, regraEstadia };

// ---------------------------------------------------------------------------
// Fechamento do mês
// ---------------------------------------------------------------------------

export type NoitesDeUmaOrigem = {
  origemId: string;
  noites: number;
  totalCentavos: number;
};

/**
 * As noites vendidas no período, somadas NO BANCO, por origem.
 *
 * Devolve por `origem_id` — e não um total só — porque quem chama precisa
 * cruzar com a reserva para saber o canal. O cruzamento é em memória, com uma
 * dúzia de linhas por mês; a soma, que é o que pesa, fica no Postgres.
 *
 * `origemIds` é a lista das reservas que CONTAM. O calendário guarda o preço
 * de cada noite mas não sabe se a reserva que a segurou está confirmada ou é
 * uma pré-reserva que vai expirar — quem sabe isso é o módulo de Reservas, e
 * é de lá que a lista vem. Sem ela, um mês cheio de pré-reserva que não fecha
 * apareceria como o melhor mês do ano.
 */
export async function noitesVendidasPorOrigem(
  tx: Tx,
  de: Noite,
  ate: Noite,
  origemIds: string[],
): Promise<NoitesDeUmaOrigem[]> {
  if (origemIds.length === 0) return [];

  return tx
    .select({
      origemId: noiteOcupada.origemId,
      noites: sql<number>`count(*)::int`,
      // `coalesce` porque `preco_centavos` é nulo em noite que não veio de
      // reserva — e, por garantia, numa reserva antiga sem preço gravado.
      totalCentavos: sql<number>`coalesce(sum(${noiteOcupada.precoCentavos}), 0)::int`,
    })
    .from(noiteOcupada)
    .where(
      and(
        eq(noiteOcupada.origem, "reserva"),
        gte(noiteOcupada.noite, de),
        lte(noiteOcupada.noite, ate),
        inArray(noiteOcupada.origemId, origemIds),
      ),
    )
    .groupBy(noiteOcupada.origemId);
}

/**
 * Quantas noites o período tem fechadas por bloqueio ou intervalo de limpeza.
 *
 * Saem do DENOMINADOR da ocupação: uma casa fechada para reforma em metade do
 * mês não teve 50% de ocupação, teve 100% do que estava à venda. Misturar as
 * duas coisas faz a taxa despencar justamente no mês em que a decisão de
 * fechar foi deliberada.
 */
export async function noitesForaDeVenda(
  tx: Tx,
  de: Noite,
  ate: Noite,
): Promise<number> {
  const [linha] = await tx
    .select({ noites: sql<number>`count(*)::int` })
    .from(noiteOcupada)
    .where(
      and(
        inArray(noiteOcupada.origem, ["bloqueio", "limpeza"]),
        gte(noiteOcupada.noite, de),
        lte(noiteOcupada.noite, ate),
      ),
    );
  return linha?.noites ?? 0;
}
