import { and, desc, eq, gte, lte, sql } from "drizzle-orm";

import type { Tx } from "@/db/tenant";
import type { Noite } from "@/lib/data";
import { type Autor, auditar } from "@/modules/auditoria";

import { despesa } from "./schema";

import type { CategoriaDespesa, FormaDePagamento } from "./rotulos";

export {
  CATEGORIAS,
  ROTULO_CATEGORIA,
  type CategoriaDespesa,
  type FormaDePagamento,
} from "./rotulos";

export type Despesa = typeof despesa.$inferSelect;

export type DespesaNova = {
  data: Noite;
  categoria: CategoriaDespesa;
  descricao: string;
  valorCentavos: number;
  forma?: FormaDePagamento;
  fornecedor?: string | null;
  comprovante?: string | null;
  observacao?: string | null;
  reservaId?: string | null;
  unidadeId?: string | null;
  lancadaPor: string;
};

/**
 * Recusa o que não é dinheiro.
 *
 * Zero não é despesa: é um lançamento que alguém esqueceu de preencher, e no
 * relatório vira uma linha que não soma nada e ocupa atenção. Valor
 * fracionado idem — o sistema inteiro trabalha em centavos inteiros, e um
 * float aqui vira diferença de centavo no fechamento do mês.
 */
function conferirValor(centavos: number): void {
  if (!Number.isInteger(centavos)) {
    throw new Error("O valor da despesa é em centavos inteiros.");
  }
  if (centavos === 0) {
    throw new Error(
      "Despesa de zero não é despesa. Se foi cortesia ou cortesia parcial, " +
        "lance o que de fato saiu do caixa.",
    );
  }
}

/**
 * Lança uma despesa.
 *
 * Exige `lancar` em despesas, que a Recepção tem. Quem corrige depois precisa
 * de `editar` — e essa separação é o ponto: quem está no balcão registra a
 * conta de luz que chegou, e não reescreve o que foi lançado na semana
 * passada.
 */
export async function lancarDespesa(
  tx: Tx,
  anfitriaoId: string,
  dados: DespesaNova,
  autor: Autor,
): Promise<Despesa> {
  conferirValor(dados.valorCentavos);

  const descricao = dados.descricao.trim();
  if (descricao.length < 3) {
    throw new Error(
      "Descreva a despesa. Daqui a três meses, 'pagamento' no relatório não " +
        "diz nada a ninguém.",
    );
  }

  const [criada] = await tx
    .insert(despesa)
    .values({
      anfitriaoId,
      data: dados.data,
      categoria: dados.categoria,
      descricao,
      valorCentavos: dados.valorCentavos,
      forma: dados.forma ?? "pix",
      fornecedor: dados.fornecedor?.trim() || null,
      comprovante: dados.comprovante?.trim() || null,
      observacao: dados.observacao?.trim() || null,
      reservaId: dados.reservaId ?? null,
      unidadeId: dados.unidadeId ?? null,
      lancadaPor: dados.lancadaPor,
    })
    .returning();

  if (!criada) throw new Error("Não foi possível lançar a despesa.");

  await auditar(tx, {
    anfitriaoId,
    entidade: "despesa",
    entidadeId: criada.id,
    acao: "lancou",
    valorDepois: {
      data: criada.data,
      categoria: criada.categoria,
      descricao: criada.descricao,
      valorCentavos: criada.valorCentavos,
    },
    autor,
  });

  return criada;
}

export type DespesaParaEditar = Partial<
  Pick<
    DespesaNova,
    | "data"
    | "categoria"
    | "descricao"
    | "valorCentavos"
    | "forma"
    | "fornecedor"
    | "comprovante"
    | "observacao"
  >
>;

/**
 * Corrige uma despesa já lançada. Exige `editar`.
 *
 * Guarda o valor ANTES na auditoria, e não só o depois: numa discussão sobre
 * o fechamento do mês, a pergunta é o que mudou, não o que está lá agora.
 */
export async function editarDespesa(
  tx: Tx,
  anfitriaoId: string,
  id: string,
  mudancas: DespesaParaEditar,
  autor: Autor,
): Promise<void> {
  if (mudancas.valorCentavos !== undefined) {
    conferirValor(mudancas.valorCentavos);
  }

  const [antes] = await tx.select().from(despesa).where(eq(despesa.id, id)).limit(1);
  if (!antes) throw new Error("Despesa não encontrada.");

  await tx
    .update(despesa)
    .set({ ...mudancas, atualizadoEm: new Date() })
    .where(and(eq(despesa.id, id), eq(despesa.anfitriaoId, anfitriaoId)));

  await auditar(tx, {
    anfitriaoId,
    entidade: "despesa",
    entidadeId: id,
    acao: "corrigiu",
    valorAntes: {
      data: antes.data,
      categoria: antes.categoria,
      descricao: antes.descricao,
      valorCentavos: antes.valorCentavos,
    },
    valorDepois: mudancas,
    autor,
  });
}

/**
 * Apaga uma despesa. Exige `editar`.
 *
 * Apaga de verdade, e não marca como cancelada: despesa lançada por engano é
 * engano, não histórico. O que resta é a auditoria, que guarda o valor
 * apagado — então a linha some do relatório e a decisão de apagá-la não some
 * de lugar nenhum.
 */
export async function removerDespesa(
  tx: Tx,
  anfitriaoId: string,
  id: string,
  autor: Autor,
): Promise<void> {
  const [antes] = await tx.select().from(despesa).where(eq(despesa.id, id)).limit(1);
  if (!antes) throw new Error("Despesa não encontrada.");

  await tx
    .delete(despesa)
    .where(and(eq(despesa.id, id), eq(despesa.anfitriaoId, anfitriaoId)));

  await auditar(tx, {
    anfitriaoId,
    entidade: "despesa",
    entidadeId: id,
    acao: "apagou",
    valorAntes: {
      data: antes.data,
      categoria: antes.categoria,
      descricao: antes.descricao,
      valorCentavos: antes.valorCentavos,
    },
    autor,
  });
}

export type FiltroDeDespesas = {
  de: Noite;
  ate: Noite;
  categoria?: CategoriaDespesa;
};

/** As despesas do período, da mais recente para a mais antiga. */
export async function listarDespesas(
  tx: Tx,
  filtro: FiltroDeDespesas,
): Promise<Despesa[]> {
  const condicoes = [gte(despesa.data, filtro.de), lte(despesa.data, filtro.ate)];
  if (filtro.categoria) condicoes.push(eq(despesa.categoria, filtro.categoria));

  return tx
    .select()
    .from(despesa)
    .where(and(...condicoes))
    .orderBy(desc(despesa.data), desc(despesa.criadoEm));
}

export type TotalPorCategoria = {
  categoria: CategoriaDespesa;
  totalCentavos: number;
  lancamentos: number;
};

/**
 * O total por categoria no período, e o total geral.
 *
 * Soma no BANCO e não em JavaScript: somar centenas de linhas no servidor da
 * aplicação é trazer para a memória o que o Postgres resolve num índice — e
 * no fechamento do ano a diferença deixa de ser teórica.
 */
export async function totaisPorCategoria(
  tx: Tx,
  de: Noite,
  ate: Noite,
): Promise<{ porCategoria: TotalPorCategoria[]; totalCentavos: number }> {
  const linhas = await tx
    .select({
      categoria: despesa.categoria,
      totalCentavos: sql<number>`sum(${despesa.valorCentavos})::int`,
      lancamentos: sql<number>`count(*)::int`,
    })
    .from(despesa)
    .where(and(gte(despesa.data, de), lte(despesa.data, ate)))
    .groupBy(despesa.categoria);

  const porCategoria = linhas
    .map((l) => ({
      categoria: l.categoria as CategoriaDespesa,
      totalCentavos: l.totalCentavos,
      lancamentos: l.lancamentos,
    }))
    .sort((a, b) => b.totalCentavos - a.totalCentavos);

  return {
    porCategoria,
    totalCentavos: porCategoria.reduce((s, c) => s + c.totalCentavos, 0),
  };
}

/** Quanto custou uma estadia: só as despesas amarradas àquela reserva. */
export async function despesasDaReserva(
  tx: Tx,
  reservaId: string,
): Promise<{ despesas: Despesa[]; totalCentavos: number }> {
  const linhas = await tx
    .select()
    .from(despesa)
    .where(eq(despesa.reservaId, reservaId))
    .orderBy(despesa.data);

  return {
    despesas: linhas,
    totalCentavos: linhas.reduce((s, d) => s + d.valorCentavos, 0),
  };
}

/**
 * Tira o vínculo das despesas com uma reserva que vai ser apagada.
 *
 * A despesa NÃO some junto: é dinheiro que a casa gastou, e existe mesmo que
 * a reserva não devesse existir. Apagá-la junto mexeria no fechamento do mês
 * de quem nada tem a ver com o engano.
 */
export async function desvincularDaReserva(
  tx: Tx,
  anfitriaoId: string,
  reservaId: string,
): Promise<number> {
  const soltas = await tx
    .update(despesa)
    .set({ reservaId: null, atualizadoEm: new Date() })
    .where(
      and(eq(despesa.anfitriaoId, anfitriaoId), eq(despesa.reservaId, reservaId)),
    )
    .returning({ id: despesa.id });
  return soltas.length;
}
