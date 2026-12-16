"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { withTenant } from "@/db/tenant";
import { entregarEmSeguida } from "@/lib/entregar";
import { exigirSessao } from "@/lib/sessao";
import { podeNoModulo } from "@/modules/autenticacao";
import {
  ROTULO_STATUS_SOLICITACAO,
  type StatusSolicitacao,
  TODOS_OS_STATUS_SOLICITACAO,
  mudarStatusDoPedido,
} from "@/modules/reservas";

export type EstadoDoPedido = { erro?: string; aviso?: string } | null;

const esquema = z.object({
  id: z.uuid(),
  status: z.enum(TODOS_OS_STATUS_SOLICITACAO as [string, ...string[]]),
  motivo: z.string().trim().max(300).optional(),
  /** Caixa não marcada não é enviada: o campo chega indefinido, não "off". */
  avisar: z.string().optional(),
});

/**
 * Move um pedido: responder, descartar ou reabrir.
 *
 * Exige `reservas:editar`, que a Recepção tem — quem atende é quem fecha o
 * pedido. Quem só tem `ver` continua enxergando a lista, sem botão.
 */
export async function mover(
  _estado: EstadoDoPedido,
  dados: FormData,
): Promise<EstadoDoPedido> {
  const sessao = await exigirSessao();
  if (!podeNoModulo(sessao, "reservas", "editar")) {
    return { erro: "Seu perfil não altera pedidos." };
  }

  const analise = esquema.safeParse(Object.fromEntries(dados));
  if (!analise.success) {
    return { erro: analise.error.issues[0]?.message ?? "Confira os dados." };
  }
  const d = analise.data;
  const novo = d.status as StatusSolicitacao;

  try {
    await withTenant(sessao.anfitriaoId, (tx) =>
      mudarStatusDoPedido(
        tx,
        sessao.anfitriaoId,
        d.id,
        novo,
        {
          motivo: d.motivo || null,
          // A mesma convenção das outras telas: qualquer valor presente conta
          // como marcada, porque é o que o navegador manda.
          avisarHospede: typeof d.avisar === "string" && d.avisar.length > 0,
        },
        { tipo: "usuario", id: sessao.usuarioId },
      ),
    );
  } catch (erro) {
    if (erro instanceof Error) return { erro: erro.message };
    throw erro;
  }

  /*
    Esvazia a fila logo depois de responder.

    Esquecer esta linha foi o defeito: o descarte enfileirava a mensagem para
    quem pediu e ninguém a drenava, então ela ficava parada com `tentativas: 0`
    até a varredura diária — que, por cima, estava desarmada em produção. Os
    outros três caminhos que escrevem notificação já chamavam isto.
  */
  entregarEmSeguida(sessao.anfitriaoId);

  revalidatePath("/painel/reservas");
  revalidatePath("/painel");
  return {
    aviso:
      novo === "nova"
        ? "Pedido reaberto."
        : `Pedido marcado como ${ROTULO_STATUS_SOLICITACAO[novo].toLowerCase()}.`,
  };
}
