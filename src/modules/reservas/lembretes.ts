import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";

import type { Tx } from "@/db/tenant";
import { type Noite, somarDias } from "@/lib/data";
import { apenasDigitos } from "@/lib/telefone";
import { buscarPropriedade } from "@/modules/anfitriao";
import { type Autor, auditar } from "@/modules/auditoria";
import { CASA } from "@/modules/conteudo";
import {
  cobrancaParaHospede,
  enfileirar,
  jaNotificado,
  saldoAVencerParaHospede,
} from "@/modules/notificacoes";

import { type ParteACobrar, cobrar, vencimentoDoSaldo } from "./cobranca";
import { hospede, pagamento, reserva } from "./schema";

/**
 * Quantos dias ANTES DA ENTRADA o lembrete sai.
 *
 * O saldo vence na véspera da entrada. Avisar na véspera seria cobrar, não
 * lembrar: a pessoa recebe a mensagem no dia em que já devia ter pagado.
 * Três dias antes dão tempo de resolver sem susto, e deixam dois dias de
 * folga para a recepção correr atrás se não vier resposta.
 */
const DIAS_DE_ANTECEDENCIA = 3;

/** O evento, que também é a marca de "este já foi avisado". */
const EVENTO = "saldo.a_vencer";

export type ResultadoDosLembretes = {
  avisados: { codigo: string; saldoCentavos: number }[];
  semContato: string[];
};

/**
 * Avisa quem tem saldo a vencer, uma vez só.
 *
 * Roda na varredura diária. Duas decisões moram aqui, e as duas vêm de como
 * um trabalho agendado falha de verdade:
 *
 * 1. A JANELA é um intervalo, não um dia exato. Procurar `entrada = hoje + 3`
 *    significa que um dia sem rodar — máquina fora do ar, cota estourada,
 *    deploy no meio — faz aquela reserva nunca ser avisada. Com intervalo, o
 *    dia perdido é recuperado no dia seguinte.
 *
 * 2. QUEM JÁ FOI AVISADO não é avisado de novo, e a marca é a própria fila:
 *    existe notificação com este evento para esta reserva? Então já foi. Sem
 *    isso, o intervalo do item 1 mandaria a mesma mensagem três dias
 *    seguidos — que é pior que não mandar.
 */
export async function avisarSaldosAVencer(
  tx: Tx,
  anfitriaoId: string,
  hoje: Noite,
): Promise<ResultadoDosLembretes> {
  const propriedade = await buscarPropriedade(tx);
  const resultado: ResultadoDosLembretes = { avisados: [], semContato: [] };

  const candidatas = await tx
    .select({
      id: reserva.id,
      codigo: reserva.codigo,
      entrada: reserva.entrada,
      totalCentavos: reserva.totalCentavos,
      sinalCentavos: reserva.sinalCentavos,
      hospedeNome: hospede.nome,
      hospedeEmail: hospede.email,
      hospedeTelefone: hospede.telefone,
      pagoCentavos: sql<number>`(
        select coalesce(sum(p.valor_centavos), 0)::int
        from ${pagamento} p
        where p.reserva_id = ${reserva.id}
      )`,
    })
    .from(reserva)
    .innerJoin(hospede, eq(hospede.id, reserva.hospedeId))
    .where(
      and(
        eq(reserva.anfitriaoId, anfitriaoId),
        // Só reserva de pé. Pré-reserva ainda pode cair sozinha, e quem está
        // hospedado já chegou — cobrar saldo de quem está na casa é assunto
        // da recepção, cara a cara.
        inArray(reserva.status, ["confirmada"]),
        gte(reserva.entrada, somarDias(hoje, 1)),
        lte(reserva.entrada, somarDias(hoje, DIAS_DE_ANTECEDENCIA)),
      ),
    );

  for (const r of candidatas) {
    const saldo = r.totalCentavos - r.pagoCentavos;
    if (saldo <= 0) continue;

    // Pela porta do módulo de notificações: a tabela é de lá.
    if (await jaNotificado(tx, "reserva", r.id, EVENTO)) continue;

    if (!r.hospedeEmail && !r.hospedeTelefone) {
      // Sem como falar com ele. Vai para o resultado em vez de sumir: a
      // recepção precisa saber que este ficou sem aviso.
      resultado.semContato.push(r.codigo);
      continue;
    }

    const cobranca = cobrar(
      {
        codigo: r.codigo,
        entrada: r.entrada,
        totalCentavos: r.totalCentavos,
        sinalCentavos: r.sinalCentavos,
        pagoCentavos: r.pagoCentavos,
        recebedor: {
          chavePix: propriedade.chavePix,
          nome: propriedade.nome,
          cidade: CASA.cidade,
        },
      },
      "saldo",
    );

    const texto = saldoAVencerParaHospede({
      codigo: r.codigo,
      nome: r.hospedeNome,
      entrada: r.entrada,
      saldoCentavos: saldo,
      vence: vencimentoDoSaldo(r.entrada),
      codigoPix: cobranca.codigoPix,
      nomeDaCasa: propriedade.nome,
    });

    await enfileirar(tx, [
      ...(r.hospedeEmail
        ? [
            {
              anfitriaoId,
              canal: "email" as const,
              paraQuem: "hospede" as const,
              destinatario: r.hospedeEmail,
              nomeDestinatario: r.hospedeNome,
              ...texto,
              evento: EVENTO,
              referenciaTipo: "reserva",
              referenciaId: r.id,
            },
          ]
        : []),
      ...(r.hospedeTelefone
        ? [
            {
              anfitriaoId,
              canal: "whatsapp" as const,
              paraQuem: "hospede" as const,
              destinatario: apenasDigitos(r.hospedeTelefone),
              nomeDestinatario: r.hospedeNome,
              assunto: null,
              corpo: texto.corpo,
              evento: EVENTO,
              referenciaTipo: "reserva",
              referenciaId: r.id,
            },
          ]
        : []),
    ]);

    resultado.avisados.push({ codigo: r.codigo, saldoCentavos: saldo });
  }

  return resultado;
}

/**
 * Manda o Pix ao hóspede agora, a pedido de quem está no balcão.
 *
 * Irmã de `enviarLinkDaFnrh`: mesma forma, mesmos canais, mesma auditoria. A
 * diferença é o conteúdo e o fato de que esta pode sair mais de uma vez — o
 * hóspede perde a mensagem, troca de telefone, pede de novo. Repetir o envio
 * de um Pix não causa dano nenhum: o código é o mesmo e não cobra duas vezes.
 *
 * Por isso NÃO tem a guarda de "já enviei" que o lembrete automático tem. Lá
 * a repetição seria o sistema insistindo sozinho; aqui é uma pessoa pedindo.
 */
export async function enviarCobrancaAoHospede(
  tx: Tx,
  anfitriaoId: string,
  reservaId: string,
  parte: ParteACobrar,
  autor: Autor,
): Promise<{ valorCentavos: number; canais: string[] }> {
  const [r] = await tx
    .select({
      codigo: reserva.codigo,
      entrada: reserva.entrada,
      totalCentavos: reserva.totalCentavos,
      sinalCentavos: reserva.sinalCentavos,
      hospedeNome: hospede.nome,
      hospedeEmail: hospede.email,
      hospedeTelefone: hospede.telefone,
      pagoCentavos: sql<number>`(
        select coalesce(sum(p.valor_centavos), 0)::int
        from ${pagamento} p
        where p.reserva_id = ${reserva.id}
      )`,
    })
    .from(reserva)
    .innerJoin(hospede, eq(hospede.id, reserva.hospedeId))
    .where(and(eq(reserva.anfitriaoId, anfitriaoId), eq(reserva.id, reservaId)))
    .limit(1);
  if (!r) throw new Error("Reserva não encontrada.");

  if (!r.hospedeEmail && !r.hospedeTelefone) {
    throw new Error(
      "Este hóspede não tem e-mail nem telefone no cadastro, então não há " +
        "como mandar. Copie o código e envie por onde estiver falando com ele.",
    );
  }

  const propriedade = await buscarPropriedade(tx);
  const cobranca = cobrar(
    {
      codigo: r.codigo,
      entrada: r.entrada,
      totalCentavos: r.totalCentavos,
      sinalCentavos: r.sinalCentavos,
      pagoCentavos: r.pagoCentavos,
      recebedor: {
        chavePix: propriedade.chavePix,
        nome: propriedade.nome,
        cidade: CASA.cidade,
      },
    },
    parte,
  );

  if (!cobranca.codigoPix) {
    throw new Error(
      "A casa ainda não cadastrou a chave Pix, em Tarifas → condições da " +
        "casa. Sem ela não há código para mandar.",
    );
  }
  if (cobranca.valorCentavos <= 0) {
    throw new Error("Esta reserva já está quitada: não há o que cobrar.");
  }

  const restante = r.totalCentavos - r.pagoCentavos - cobranca.valorCentavos;
  const mensagem = cobrancaParaHospede({
    codigo: r.codigo,
    nome: r.hospedeNome,
    entrada: r.entrada,
    parte,
    valorCentavos: cobranca.valorCentavos,
    restanteCentavos: Math.max(0, restante),
    vence: vencimentoDoSaldo(r.entrada),
    codigoPix: cobranca.codigoPix,
    nomeDaCasa: propriedade.nome,
  });

  const base = {
    anfitriaoId,
    evento: "cobranca.enviada",
    referenciaTipo: "reserva",
    referenciaId: reservaId,
    paraQuem: "hospede" as const,
    nomeDestinatario: r.hospedeNome,
  };

  const canais: string[] = [];
  await enfileirar(tx, [
    ...(r.hospedeEmail
      ? (canais.push("e-mail"),
        [{ ...base, canal: "email" as const, destinatario: r.hospedeEmail, ...mensagem }])
      : []),
    ...(r.hospedeTelefone
      ? (canais.push("WhatsApp"),
        [
          {
            ...base,
            canal: "whatsapp" as const,
            destinatario: apenasDigitos(r.hospedeTelefone),
            assunto: null,
            corpo: mensagem.corpo,
          },
        ])
      : []),
  ]);

  await auditar(tx, {
    anfitriaoId,
    entidade: "reserva",
    entidadeId: reservaId,
    acao: "enviou_cobranca",
    autor,
    valorDepois: { parte, valorCentavos: cobranca.valorCentavos, canais },
  });

  return { valorCentavos: cobranca.valorCentavos, canais };
}
