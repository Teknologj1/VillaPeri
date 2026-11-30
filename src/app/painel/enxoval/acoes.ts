"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { withTenant } from "@/db/tenant";
import { exigirSessao } from "@/lib/sessao";
import { podeNoModulo } from "@/modules/autenticacao";
import {
  PECAS,
  cadastrarQuarto,
  contarPeca,
  editarQuarto,
} from "@/modules/enxoval";

export type EstadoDoEnxoval = { erro?: string; aviso?: string } | null;

/** Contagem de cama ou de peça: inteiro, nunca negativo. */
const contagem = z.coerce.number().int().min(0).max(99);

const esquemaCamas = z.object({
  id: z.uuid(),
  nome: z.string().trim().min(2, "Dê um nome ao quarto."),
  camasCasal: contagem,
  camasSolteiro: contagem,
  banheiros: contagem,
});

/**
 * Corrige as camas de um quarto.
 *
 * É daqui que o kit de enxoval muda. Não existe tela para editar o kit, e é
 * de propósito: o kit é derivado das camas, e uma segunda tela criaria uma
 * segunda verdade para alguém esquecer de atualizar.
 */
export async function corrigirCamas(
  _estado: EstadoDoEnxoval,
  dados: FormData,
): Promise<EstadoDoEnxoval> {
  const sessao = await exigirSessao();
  if (!podeNoModulo(sessao, "enxoval", "editar")) {
    return { erro: "Seu perfil não altera o cadastro dos quartos." };
  }

  const analise = esquemaCamas.safeParse(Object.fromEntries(dados));
  if (!analise.success) {
    return { erro: analise.error.issues[0]?.message ?? "Confira os dados." };
  }
  const d = analise.data;

  try {
    await withTenant(sessao.anfitriaoId, (tx) =>
      editarQuarto(
        tx,
        sessao.anfitriaoId,
        d.id,
        {
          nome: d.nome,
          camasCasal: d.camasCasal,
          camasSolteiro: d.camasSolteiro,
          banheiros: d.banheiros,
        },
        { tipo: "usuario", id: sessao.usuarioId },
      ),
    );
  } catch (erro) {
    if (erro instanceof Error) return { erro: erro.message };
    throw erro;
  }

  revalidatePath("/painel/enxoval");
  revalidatePath("/painel/limpeza");
  return { aviso: "Quarto atualizado. O kit já mudou junto." };
}

const esquemaNovo = z.object({
  unidadeId: z.uuid(),
  nome: z.string().trim().min(2, "Dê um nome ao quarto."),
  camasCasal: contagem,
  camasSolteiro: contagem,
  banheiros: contagem,
});

/** Cadastra um quarto novo. */
export async function novoQuarto(
  _estado: EstadoDoEnxoval,
  dados: FormData,
): Promise<EstadoDoEnxoval> {
  const sessao = await exigirSessao();
  if (!podeNoModulo(sessao, "enxoval", "editar")) {
    return { erro: "Seu perfil não cadastra quartos." };
  }

  const analise = esquemaNovo.safeParse(Object.fromEntries(dados));
  if (!analise.success) {
    return { erro: analise.error.issues[0]?.message ?? "Confira os dados." };
  }
  const d = analise.data;

  try {
    await withTenant(sessao.anfitriaoId, (tx) =>
      cadastrarQuarto(tx, sessao.anfitriaoId, d, {
        tipo: "usuario",
        id: sessao.usuarioId,
      }),
    );
  } catch (erro) {
    if (erro instanceof Error) {
      // A chave única `(unidade, nome)` fala em código; aqui fala em português.
      if (/duplicate key|quarto_nome_unico/i.test(erro.message)) {
        return { erro: "Já existe um quarto com esse nome nesta casa." };
      }
      return { erro: erro.message };
    }
    throw erro;
  }

  revalidatePath("/painel/enxoval");
  revalidatePath("/painel/limpeza");
  return { aviso: "Quarto cadastrado." };
}

const esquemaContagem = z.object({
  peca: z.enum(PECAS),
  quantidade: contagem,
  onde: z.string().trim().max(120).optional(),
});

/**
 * Registra a contagem de uma peça no armário.
 *
 * SUBSTITUI o número, não soma: a governança abre o armário, conta e escreve
 * quantas são. Entradas e saídas obrigariam a acertar todas, e o primeiro
 * esquecimento desalinharia o número para sempre.
 */
export async function contar(
  _estado: EstadoDoEnxoval,
  dados: FormData,
): Promise<EstadoDoEnxoval> {
  const sessao = await exigirSessao();
  if (!podeNoModulo(sessao, "enxoval", "editar")) {
    return { erro: "Seu perfil não registra a contagem do armário." };
  }

  const analise = esquemaContagem.safeParse(Object.fromEntries(dados));
  if (!analise.success) {
    return { erro: analise.error.issues[0]?.message ?? "Confira os dados." };
  }
  const d = analise.data;

  try {
    await withTenant(sessao.anfitriaoId, (tx) =>
      contarPeca(
        tx,
        sessao.anfitriaoId,
        d.peca,
        d.quantidade,
        { tipo: "usuario", id: sessao.usuarioId },
        { onde: d.onde || null },
      ),
    );
  } catch (erro) {
    if (erro instanceof Error) return { erro: erro.message };
    throw erro;
  }

  revalidatePath("/painel/enxoval");
  return { aviso: "Contagem registrada." };
}
