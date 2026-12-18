"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { withTenant } from "@/db/tenant";
import { anfitriaoDaCasa } from "@/lib/anfitriao-publico";
import { entregarEmSeguida } from "@/lib/entregar";
import { comoNoite } from "@/lib/data";
import { NoiteIndisponivelError } from "@/modules/calendario";
import {
  contarSolicitacoesRecentes,
  criarSolicitacao,
  pedirComoPreReserva,
} from "@/modules/reservas";

const esquema = z.object({
  nome: z.string().trim().min(2, "Informe seu nome.").max(120),
  telefone: z
    .string()
    .trim()
    .transform((t) => t.replace(/\D/g, ""))
    .refine((t) => t.length >= 10 && t.length <= 13, "Informe um WhatsApp válido."),
  email: z.union([z.email(), z.literal("")]).optional(),
  entrada: z.string(),
  saida: z.string(),
  adultos: z.coerce.number().int().min(1).max(20),
  criancas: z.coerce.number().int().min(0).max(20),
  totalCentavos: z.coerce.number().int().min(0).optional(),
  observacao: z.string().trim().max(500).optional(),
});

export type EstadoDoPedido = { erro: string } | null;

/** Quantos pedidos o mesmo telefone pode abrir por hora. */
const LIMITE_POR_TELEFONE = 3;

/*
  Por que não há mais um prazo próprio do site.

  Havia: seis horas, contra as 24 do balcão. A especificação original dizia que
  o pedido do site NÃO devia segurar noites, porque formulário aberto que
  reserva datas é formulário que robô usa para travar o calendário, e o prazo
  curto era uma das três coisas que continham esse risco — junto com o limite
  por telefone, logo abaixo, e a expiração, que devolve as noites sozinha.

  A casa decidiu que seis horas apertavam demais quem pede à noite e só resolve
  no dia seguinte, e que o prazo tem de ser um só em todos os canais. Então o
  prazo passou a ser o da propriedade (`horasParaPagarSinal`, editável em
  Tarifas), e das três contenções restam duas.

  O que isso custa, escrito aqui para quem for mexer: com um prazo longo, um
  robô que vença o limite por telefone prende datas por muito mais tempo. Se
  isso aparecer, o remédio não é encurtar o prazo de novo — é limitar quantas
  pré-reservas abertas o mesmo telefone pode ter, como a rota da RIIA já faz.
*/

/**
 * Registra o pedido e leva à página de confirmação.
 *
 * Dois desfechos, e o formulário é o mesmo: com as datas livres o pedido vira
 * pré-reserva na hora e as noites ficam guardadas; com as datas ocupadas ele
 * fica sendo pedido, e a recepção responde com as opções próximas.
 */
export async function solicitarReserva(
  _estado: EstadoDoPedido,
  dados: FormData,
): Promise<EstadoDoPedido> {
  const analise = esquema.safeParse(Object.fromEntries(dados));
  if (!analise.success) {
    return { erro: analise.error.issues[0]?.message ?? "Confira os dados." };
  }
  const d = analise.data;

  let entrada: string;
  let saida: string;
  try {
    entrada = comoNoite(d.entrada);
    saida = comoNoite(d.saida);
  } catch {
    return { erro: "Datas inválidas." };
  }
  if (saida <= entrada) return { erro: "A saída tem de ser depois da entrada." };

  const anfitriaoId = await anfitriaoDaCasa();
  if (!anfitriaoId) return { erro: "Não foi possível registrar o pedido agora." };

  const umaHoraAtras = new Date(Date.now() - 60 * 60_000);
  const comum = {
    nome: d.nome,
    telefone: d.telefone,
    email: d.email || null,
    entrada,
    saida,
    adultos: d.adultos,
    criancas: d.criancas,
    totalCotadoCentavos: d.totalCentavos ?? null,
    origem: "site" as const,
    observacao: d.observacao || null,
  };

  /*
    O caminho rápido: datas livres viram pré-reserva na hora, com a mensagem
    única que traz o Pix. A decisão de como fazer isso mora no módulo; aqui
    fica só a política da porta de entrada — o limite por telefone — e o que
    fazer quando a corrida acontece.
  */
  let resultado: { codigo: string; segurou: boolean } | null = null;
  try {
    resultado = await withTenant(anfitriaoId, async (tx) => {
      const recentes = await contarSolicitacoesRecentes(tx, d.telefone, umaHoraAtras);
      if (recentes >= LIMITE_POR_TELEFONE) return null;

      const presa = await pedirComoPreReserva(tx, anfitriaoId, {
        ...comum,
        autor: { tipo: "sistema" },
      });
      return presa ? { codigo: presa.codigo, segurou: true } : null;
    });
  } catch (erro) {
    if (!(erro instanceof NoiteIndisponivelError)) throw erro;
    // Cai no caminho de baixo: vira pedido simples, e a recepção responde.
  }

  /*
    O caminho lento: a corrida aconteceu, ou a disponibilidade mudou entre a
    cotação e agora. Vira o pedido de sempre, com os quatro avisos, e alguém
    responde.

    O limite por telefone é reconferido aqui porque a transação de cima pode
    ter sido desfeita pela corrida — e um freio que só vale num dos dois
    caminhos não é freio.
  */
  if (!resultado) {
    const codigo = await withTenant(anfitriaoId, async (tx) => {
      const recentes = await contarSolicitacoesRecentes(tx, d.telefone, umaHoraAtras);
      if (recentes >= LIMITE_POR_TELEFONE) return null;
      const criada = await criarSolicitacao(tx, anfitriaoId, comum);
      return criada.codigo;
    });

    if (!codigo) {
      return {
        erro:
          "Você já enviou alguns pedidos na última hora. Fale com a gente direto no WhatsApp.",
      };
    }
    resultado = { codigo, segurou: false };
  }

  // Os avisos saem logo depois da resposta, não na próxima passada do cron:
  // quem acabou de pedir espera a confirmação em minutos, não em horas.
  entregarEmSeguida(anfitriaoId);

  redirect(
    `/reservar/enviado?codigo=${encodeURIComponent(resultado.codigo)}` +
      (resultado.segurou ? "&segurou=1" : ""),
  );
}
