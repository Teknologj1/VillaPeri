import { and, asc, eq } from "drizzle-orm";

import type { Tx } from "@/db/tenant";
import { type Autor, auditar } from "@/modules/auditoria";

import {
  type Kit,
  type QuartoComCamas,
  coberturaDeTrocas,
  kitDoQuarto,
  somarPecas,
  trocaCompleta,
} from "./kit";
import { type PecaDeEnxoval, PECAS } from "./rotulos";
import { enxovalEstoque, quarto } from "./schema";

export {
  type Kit,
  type QuartoComCamas,
  kitDeToalhas,
  kitDoQuarto,
  kitEmTexto,
  somarPecas,
  trocaCompleta,
} from "./kit";
export {
  PECAS,
  ROTULO_PECA,
  ROTULO_PECA_PLURAL,
  type PecaDeEnxoval,
  contar,
} from "./rotulos";

export type Quarto = typeof quarto.$inferSelect;
export type ItemDeEstoque = typeof enxovalEstoque.$inferSelect;

export type QuartoNovo = {
  unidadeId: string;
  nome: string;
  camasCasal: number;
  camasSolteiro: number;
  banheiros?: number;
  ordem?: number;
  observacao?: string | null;
};

/** Recusa o que não é contagem de cama. */
function conferirCamas(q: {
  camasCasal: number;
  camasSolteiro: number;
  banheiros?: number;
}): void {
  for (const [nome, v] of [
    ["camas de casal", q.camasCasal],
    ["camas de solteiro", q.camasSolteiro],
    ["banheiros", q.banheiros ?? 1],
  ] as const) {
    if (!Number.isInteger(v) || v < 0) {
      throw new Error(`Número de ${nome} inválido: use um inteiro a partir de 0.`);
    }
  }
  if (q.camasCasal + q.camasSolteiro === 0) {
    throw new Error(
      "Um quarto sem cama nenhuma não entra na troca de enxoval. " +
        "Se o espaço não é quarto, não cadastre como quarto.",
    );
  }
}

/** Cadastra um quarto. */
export async function cadastrarQuarto(
  tx: Tx,
  anfitriaoId: string,
  dados: QuartoNovo,
  autor: Autor,
): Promise<Quarto> {
  const nome = dados.nome.trim();
  if (nome.length < 2) throw new Error("Dê um nome ao quarto.");
  conferirCamas(dados);

  const [q] = await tx
    .insert(quarto)
    .values({
      anfitriaoId,
      unidadeId: dados.unidadeId,
      nome,
      camasCasal: dados.camasCasal,
      camasSolteiro: dados.camasSolteiro,
      banheiros: dados.banheiros ?? 1,
      ordem: dados.ordem ?? 0,
      observacao: dados.observacao ?? null,
    })
    .returning();

  await auditar(tx, {
    anfitriaoId,
    entidade: "quarto",
    entidadeId: q!.id,
    acao: "cadastrou",
    autor,
    valorDepois: { nome, camasCasal: q!.camasCasal, camasSolteiro: q!.camasSolteiro },
  });

  return q!;
}

/** Altera as camas ou o nome de um quarto. */
export async function editarQuarto(
  tx: Tx,
  anfitriaoId: string,
  id: string,
  mudancas: Partial<Omit<QuartoNovo, "unidadeId">>,
  autor: Autor,
): Promise<Quarto> {
  const [antes] = await tx
    .select()
    .from(quarto)
    .where(and(eq(quarto.anfitriaoId, anfitriaoId), eq(quarto.id, id)))
    .limit(1);
  if (!antes) throw new Error("Quarto não encontrado.");

  const depois = {
    nome: (mudancas.nome ?? antes.nome).trim(),
    camasCasal: mudancas.camasCasal ?? antes.camasCasal,
    camasSolteiro: mudancas.camasSolteiro ?? antes.camasSolteiro,
    banheiros: mudancas.banheiros ?? antes.banheiros,
    ordem: mudancas.ordem ?? antes.ordem,
    observacao:
      mudancas.observacao === undefined ? antes.observacao : mudancas.observacao,
  };
  if (depois.nome.length < 2) throw new Error("Dê um nome ao quarto.");
  conferirCamas(depois);

  const [q] = await tx
    .update(quarto)
    .set({ ...depois, atualizadoEm: new Date() })
    .where(and(eq(quarto.anfitriaoId, anfitriaoId), eq(quarto.id, id)))
    .returning();

  await auditar(tx, {
    anfitriaoId,
    entidade: "quarto",
    entidadeId: id,
    acao: "corrigiu",
    autor,
    valorAntes: {
      nome: antes.nome,
      camasCasal: antes.camasCasal,
      camasSolteiro: antes.camasSolteiro,
    },
    valorDepois: {
      nome: depois.nome,
      camasCasal: depois.camasCasal,
      camasSolteiro: depois.camasSolteiro,
    },
  });

  return q!;
}

/** Os quartos de uma unidade, na ordem da lista do dia. */
export async function quartosDaUnidade(
  tx: Tx,
  unidadeId: string,
): Promise<Quarto[]> {
  return tx
    .select()
    .from(quarto)
    .where(eq(quarto.unidadeId, unidadeId))
    .orderBy(asc(quarto.ordem), asc(quarto.nome));
}

/** Os quartos no formato que a derivação do kit entende. */
export function comoCamas(quartos: Quarto[]): QuartoComCamas[] {
  return quartos.map((q) => ({
    nome: q.nome,
    camasCasal: q.camasCasal,
    camasSolteiro: q.camasSolteiro,
    banheiros: q.banheiros,
  }));
}

/**
 * O que levar para cada quarto na troca de uma unidade.
 *
 * `pessoas` é quantas chegam — é o que define as toalhas, e é um NÚMERO: a
 * Governança não recebe nome nem contato de hóspede nenhum, só a contagem.
 */
export async function trocaDaUnidade(
  tx: Tx,
  unidadeId: string,
  pessoas: number,
): Promise<Kit[]> {
  const quartos = await quartosDaUnidade(tx, unidadeId);
  return trocaCompleta(comoCamas(quartos), pessoas);
}

/** O estoque, peça por peça, inclusive as que estão zeradas. */
export async function estoqueCompleto(
  tx: Tx,
  anfitriaoId: string,
): Promise<{ peca: PecaDeEnxoval; quantidade: number; onde: string | null }[]> {
  const linhas = await tx
    .select()
    .from(enxovalEstoque)
    .where(eq(enxovalEstoque.anfitriaoId, anfitriaoId));
  const por = new Map(linhas.map((l) => [l.peca as PecaDeEnxoval, l]));

  // Toda peça aparece, mesmo sem linha no banco: uma peça ausente da tela é
  // uma peça que ninguém conta, e é a que falta na hora da troca.
  return PECAS.map((peca) => ({
    peca,
    quantidade: por.get(peca)?.quantidade ?? 0,
    onde: por.get(peca)?.onde ?? null,
  }));
}

/**
 * Registra a contagem de uma peça.
 *
 * É contagem, não movimento: a governança abre o armário, conta as fronhas e
 * escreve quantas são. Lançar entradas e saídas obrigaria a acertar todas, e
 * o primeiro esquecimento desalinha o número para sempre — é o erro clássico
 * de controle de estoque em casa pequena. A auditoria guarda o número
 * anterior, e é ela que mostra a peça que está sumindo.
 */
export async function contarPeca(
  tx: Tx,
  anfitriaoId: string,
  peca: PecaDeEnxoval,
  quantidade: number,
  autor: Autor,
  extras: { onde?: string | null; observacao?: string | null } = {},
): Promise<void> {
  if (!Number.isInteger(quantidade) || quantidade < 0) {
    throw new Error("A contagem é um número inteiro a partir de 0.");
  }

  const [antes] = await tx
    .select()
    .from(enxovalEstoque)
    .where(
      and(
        eq(enxovalEstoque.anfitriaoId, anfitriaoId),
        eq(enxovalEstoque.peca, peca),
      ),
    )
    .limit(1);

  const [linha] = await tx
    .insert(enxovalEstoque)
    .values({
      anfitriaoId,
      peca,
      quantidade,
      onde: extras.onde ?? null,
      observacao: extras.observacao ?? null,
    })
    .onConflictDoUpdate({
      target: [enxovalEstoque.anfitriaoId, enxovalEstoque.peca],
      set: {
        quantidade,
        onde: extras.onde ?? null,
        observacao: extras.observacao ?? null,
        atualizadoEm: new Date(),
      },
    })
    .returning();

  await auditar(tx, {
    anfitriaoId,
    entidade: "enxoval_estoque",
    entidadeId: linha!.id,
    acao: antes ? "corrigiu" : "cadastrou",
    autor,
    valorAntes: antes ? { peca, quantidade: antes.quantidade } : undefined,
    valorDepois: { peca, quantidade },
  });
}

/**
 * Quantas trocas completas o estoque cobre, e qual peça limita.
 *
 * `pessoas` é a lotação para a qual se quer a conta — normalmente a
 * capacidade da casa, porque é o pior caso.
 */
export async function cobertura(
  tx: Tx,
  anfitriaoId: string,
  unidadeId: string,
  pessoas: number,
): Promise<{
  trocas: number;
  gargalo: { peca: PecaDeEnxoval; falta: number } | null;
  porTroca: { peca: PecaDeEnxoval; quantidade: number }[];
}> {
  const quartos = comoCamas(await quartosDaUnidade(tx, unidadeId));
  const estoque = await estoqueCompleto(tx, anfitriaoId);
  const mapa = new Map(estoque.map((e) => [e.peca, e.quantidade]));

  const { trocas, gargalo } = coberturaDeTrocas(quartos, pessoas, mapa);
  const porTroca = [...somarPecas(trocaCompleta(quartos, pessoas))].map(
    ([peca, quantidade]) => ({ peca, quantidade }),
  );

  return { trocas, gargalo, porTroca };
}

/** O kit de um quarto só, pelo id. */
export async function kitDoQuartoPorId(
  tx: Tx,
  anfitriaoId: string,
  id: string,
): Promise<Kit> {
  const [q] = await tx
    .select()
    .from(quarto)
    .where(and(eq(quarto.anfitriaoId, anfitriaoId), eq(quarto.id, id)))
    .limit(1);
  if (!q) throw new Error("Quarto não encontrado.");
  return kitDoQuarto(comoCamas([q])[0]!);
}
