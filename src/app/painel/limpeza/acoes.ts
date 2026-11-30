"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { withTenant } from "@/db/tenant";
import { comoNoite } from "@/lib/data";
import { exigirSessao } from "@/lib/sessao";
import { podeNoModulo } from "@/modules/autenticacao";
import { registrarLimpeza } from "@/modules/limpeza";

export type EstadoDaLimpeza = { erro?: string; aviso?: string } | null;

const esquema = z.object({
  unidadeId: z.uuid(),
  data: z.string().min(1),
  tipo: z.enum(["saida", "chegada", "periodica", "avulsa"]),
  concluida: z.enum(["sim", "nao"]),
  observacao: z.string().trim().max(500).optional(),
});

/**
 * Marca o trabalho do dia como feito, ou reabre.
 *
 * Exige `editar` em limpeza, que pela matriz é da Governança, do Gerente e do
 * Proprietário. A Recepção só vê — quem entra na casa é quem diz que a casa
 * está pronta.
 */
export async function marcarLimpeza(
  _estado: EstadoDaLimpeza,
  dados: FormData,
): Promise<EstadoDaLimpeza> {
  const sessao = await exigirSessao();
  if (!podeNoModulo(sessao, "limpeza", "editar")) {
    return { erro: "Seu perfil não registra limpeza." };
  }

  const analise = esquema.safeParse(Object.fromEntries(dados));
  if (!analise.success) return { erro: "Pedido inválido." };
  const d = analise.data;

  let data: string;
  try {
    data = comoNoite(d.data);
  } catch {
    return { erro: "Data inválida." };
  }

  try {
    await withTenant(sessao.anfitriaoId, (tx) =>
      registrarLimpeza(
        tx,
        sessao.anfitriaoId,
        {
          unidadeId: d.unidadeId,
          data,
          tipo: d.tipo,
          concluida: d.concluida === "sim",
          // `undefined` preserva a observação que já estava lá; string vazia
          // a apaga de propósito. Desmarcar a conclusão não deve apagar o que
          // a governança anotou sobre a casa.
          observacao: d.observacao === undefined ? undefined : d.observacao,
          porQuem: sessao.nome,
        },
        { tipo: "usuario", id: sessao.usuarioId },
      ),
    );
  } catch (erro) {
    if (erro instanceof Error) return { erro: erro.message };
    throw erro;
  }

  revalidatePath("/painel/limpeza");
  return {
    aviso:
      d.concluida === "sim" ? "Registrado. Obrigado!" : "Reaberto para revisão.",
  };
}
