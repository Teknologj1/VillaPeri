"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { withTenant } from "@/db/tenant";
import { comoNoite } from "@/lib/data";
import { centavosDeTexto } from "@/lib/dinheiro";
import { exigirSessao } from "@/lib/sessao";
import { podeNoModulo } from "@/modules/autenticacao";
import {
  CATEGORIAS,
  comSinal,
  editarDespesa,
  lancarDespesa,
  marcada,
  removerDespesa,
} from "@/modules/despesas";

export type EstadoDaDespesa = { erro?: string; aviso?: string } | null;

const FORMAS = [
  "pix",
  "cartao",
  "dinheiro",
  "transferencia",
  "boleto",
  "outro",
] as const;

const esquema = z.object({
  data: z.string().min(1, "Informe a data."),
  categoria: z.enum(CATEGORIAS as [string, ...string[]]),
  descricao: z.string().trim().min(3, "Descreva a despesa."),
  valor: z.string().min(1, "Informe o valor."),
  forma: z.enum(FORMAS).default("pix"),
  fornecedor: z.string().trim().max(120).optional(),
  observacao: z.string().trim().max(500).optional(),
  /** Marcada quando o lançamento é devolução do fornecedor. */
  devolucao: z.string().optional(),
});

/**
 * Lança uma despesa. Exige `lancar`, que a Recepção tem.
 *
 * Quem está no balcão registra a conta de luz que chegou. Corrigir o que já
 * foi lançado é outra permissão, e essa a Recepção não tem.
 */
export async function lancar(
  _estado: EstadoDaDespesa,
  dados: FormData,
): Promise<EstadoDaDespesa> {
  const sessao = await exigirSessao();
  if (!podeNoModulo(sessao, "despesas", "lancar")) {
    return { erro: "Seu perfil não lança despesas." };
  }

  const analise = esquema.safeParse(Object.fromEntries(dados));
  if (!analise.success) {
    return { erro: analise.error.issues[0]?.message ?? "Confira os dados." };
  }
  const d = analise.data;

  const centavos = centavosDeTexto(d.valor);
  if (centavos === null || centavos <= 0) {
    return { erro: "Valor inválido. Escreva como 1.234,56." };
  }

  let data: string;
  try {
    data = comoNoite(d.data);
  } catch {
    return { erro: "Data inválida." };
  }

  try {
    await withTenant(sessao.anfitriaoId, (tx) =>
      lancarDespesa(
        tx,
        sessao.anfitriaoId,
        {
          data,
          categoria: d.categoria as (typeof CATEGORIAS)[number],
          descricao: d.descricao,
          // A caixa "devolução" vira o SINAL, e não uma categoria à parte: é
          // a mesma convenção de `pagamento`, e é o que faz a soma do mês dar
          // o custo líquido sem ninguém precisar lembrar de subtrair.
          valorCentavos: comSinal(centavos, marcada(d.devolucao)),
          forma: d.forma,
          fornecedor: d.fornecedor,
          observacao: d.observacao,
          lancadaPor: sessao.nome,
        },
        { tipo: "usuario", id: sessao.usuarioId },
      ),
    );
  } catch (erro) {
    if (erro instanceof Error) return { erro: erro.message };
    throw erro;
  }

  revalidatePath("/painel/despesas");
  return { aviso: "Despesa lançada." };
}

const esquemaCorrecao = z.object({
  id: z.uuid(),
  descricao: z.string().trim().min(3, "Descreva a despesa."),
  valor: z.string().min(1, "Informe o valor."),
  categoria: z.enum(CATEGORIAS as [string, ...string[]]),
  /**
   * A caixa vem pré-marcada quando o lançamento já é devolução, e tem de vir:
   * o valor na tela está em módulo, e sem a caixa a correção gravaria sempre
   * positivo — quem entrasse numa devolução só para arrumar a descrição a
   * transformaria em despesa, sem aviso nenhum.
   */
  devolucao: z.string().optional(),
});

/** Corrige uma despesa já lançada. Exige `editar` — a Recepção não tem. */
export async function corrigir(
  _estado: EstadoDaDespesa,
  dados: FormData,
): Promise<EstadoDaDespesa> {
  const sessao = await exigirSessao();
  if (!podeNoModulo(sessao, "despesas", "editar")) {
    return {
      erro:
        "Seu perfil lança despesas, mas não corrige as que já foram " +
        "lançadas. Peça ao gerente ou ao financeiro.",
    };
  }

  const analise = esquemaCorrecao.safeParse(Object.fromEntries(dados));
  if (!analise.success) {
    return { erro: analise.error.issues[0]?.message ?? "Confira os dados." };
  }
  const d = analise.data;

  const centavos = centavosDeTexto(d.valor);
  if (centavos === null || centavos === 0) {
    return { erro: "Valor inválido. Escreva como 1.234,56." };
  }

  try {
    await withTenant(sessao.anfitriaoId, (tx) =>
      editarDespesa(
        tx,
        sessao.anfitriaoId,
        d.id,
        {
          descricao: d.descricao,
          valorCentavos: comSinal(centavos, marcada(d.devolucao)),
          categoria: d.categoria as (typeof CATEGORIAS)[number],
        },
        { tipo: "usuario", id: sessao.usuarioId },
      ),
    );
  } catch (erro) {
    if (erro instanceof Error) return { erro: erro.message };
    throw erro;
  }

  revalidatePath("/painel/despesas");
  return { aviso: "Despesa corrigida. A anterior ficou na auditoria." };
}

/** Apaga uma despesa. Exige `editar`. */
export async function apagar(
  _estado: EstadoDaDespesa,
  dados: FormData,
): Promise<EstadoDaDespesa> {
  const sessao = await exigirSessao();
  if (!podeNoModulo(sessao, "despesas", "editar")) {
    return { erro: "Seu perfil não apaga despesas." };
  }

  const id = String(dados.get("id") ?? "");
  if (!z.uuid().safeParse(id).success) return { erro: "Pedido inválido." };

  try {
    await withTenant(sessao.anfitriaoId, (tx) =>
      removerDespesa(tx, sessao.anfitriaoId, id, {
        tipo: "usuario",
        id: sessao.usuarioId,
      }),
    );
  } catch (erro) {
    if (erro instanceof Error) return { erro: erro.message };
    throw erro;
  }

  revalidatePath("/painel/despesas");
  return { aviso: "Despesa apagada. O valor ficou na auditoria." };
}
