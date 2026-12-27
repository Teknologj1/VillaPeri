import { and, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";

import type { Tx } from "@/db/tenant";
import { type Noite, diferencaEmDias, somarDias } from "@/lib/data";
import { apenasDigitos } from "@/lib/telefone";
import { buscarPropriedade, listarUnidades } from "@/modules/anfitriao";
import { type Autor, auditar } from "@/modules/auditoria";
import { CASA } from "@/modules/conteudo";
import {
  type Evento,
  agradecimentoParaHospede,
  chegadaDeHojeParaAnfitriao,
  cobrancaParaHospede,
  enfileirar,
  jaNotificado,
  lembreteDeChegadaParaHospede,
  lembreteDeSaidaParaHospede,
  preReservaAVencerParaHospede,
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
const EVENTO: Evento = "saldo.a_vencer";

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
    evento: "cobranca.enviada" as const,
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

// ---------------------------------------------------------------------------
// Fase 2 — as outras varreduras diárias
// ---------------------------------------------------------------------------

/**
 * O que cada varredura devolve para a rota do cron.
 *
 * `semContato` sai nomeado, e não contado: quem ficou sem aviso é um hóspede
 * de verdade que a recepção ainda pode alcançar por outro caminho, e um
 * número não diz quem.
 */
export type ResultadoDaVarredura = {
  avisados: string[];
  semContato: string[];
};

/** Canais do hóspede, montados uma vez só porque as quatro varreduras repetem. */
function paraOHospede(
  anfitriaoId: string,
  evento: Evento,
  reservaId: string,
  contato: { nome: string; email: string | null; telefone: string | null },
  texto: { assunto: string; corpo: string },
) {
  const base = {
    anfitriaoId,
    evento,
    referenciaTipo: "reserva",
    referenciaId: reservaId,
    paraQuem: "hospede" as const,
    nomeDestinatario: contato.nome,
  };
  return [
    ...(contato.email
      ? [{ ...base, canal: "email" as const, destinatario: contato.email, ...texto }]
      : []),
    ...(contato.telefone
      ? [
          {
            ...base,
            canal: "whatsapp" as const,
            destinatario: apenasDigitos(contato.telefone),
            assunto: null,
            corpo: texto.corpo,
          },
        ]
      : []),
  ];
}

/**
 * Quantas horas antes de a pré-reserva cair o aviso sai.
 *
 * Vinte e quatro, e o número vem da VARREDURA, não de uma intuição sobre
 * urgência: ela roda uma vez por dia, de manhã. Uma janela menor deixaria sem
 * aviso nenhum toda pré-reserva que vence à tarde ou à noite — a varredura de
 * hoje a acharia cedo demais para a janela, e a de amanhã, tarde demais.
 *
 * Com vinte e quatro, a janela cobre o intervalo inteiro entre duas
 * varreduras: nenhuma pré-reserva vence sem ter sido avisada. E, como o prazo
 * da casa é de dias, esse aviso único cai na última manhã, que é o lugar certo
 * para ele.
 *
 * Era seis, dimensionado para a pré-reserva de doze horas da RIIA, que deixou
 * de existir quando o prazo passou a ser um só e vir da propriedade.
 */
const HORAS_ANTES_DE_VENCER = 24;

export type ResultadoDasPreReservas = ResultadoDaVarredura & {
  /**
   * Pré-reservas que caíram sem nunca receber o aviso.
   *
   * Está aqui porque o limite é real e invisível: no plano Hobby da Vercel o
   * cron roda UMA VEZ POR DIA, e uma pré-reserva mais curta que isso, criada
   * logo depois da varredura, vence antes da seguinte. Com o prazo da casa em
   * 72 horas isso deixou de acontecer, mas o prazo é editável e pode voltar a
   * ser curto. Em vez de o aviso simplesmente não sair, ele sai contado — é
   * este número que justifica pagar por um agendador de hora em hora, ou não.
   */
  venceramSemAviso: string[];
};

/**
 * Avisa quem está prestes a perder as datas que pediu.
 *
 * De todas as mensagens automáticas, é a que mais devolve dinheiro: a pessoa
 * já escolheu, já foi cotada e já disse que quer — o que falta é um
 * pagamento que ela esqueceu no meio do dia.
 *
 * Trabalha em HORAS, e não em dias como as outras: o prazo da pré-reserva é
 * contado em horas (`horasParaPagarSinal`) e pode ser curto se a casa quiser,
 * e um aviso com granularidade de dia chegaria depois do vencimento.
 */
export async function avisarPreReservasAVencer(
  tx: Tx,
  anfitriaoId: string,
  agora: Date,
): Promise<ResultadoDasPreReservas> {
  const propriedade = await buscarPropriedade(tx);
  const resultado: ResultadoDasPreReservas = {
    avisados: [],
    semContato: [],
    venceramSemAviso: [],
  };

  const limite = new Date(agora.getTime() + HORAS_ANTES_DE_VENCER * 60 * 60_000);

  const candidatas = await tx
    .select({
      id: reserva.id,
      codigo: reserva.codigo,
      entrada: reserva.entrada,
      saida: reserva.saida,
      expiraEm: reserva.expiraEm,
      totalCentavos: reserva.totalCentavos,
      sinalCentavos: reserva.sinalCentavos,
      hospedeNome: hospede.nome,
      hospedeEmail: hospede.email,
      hospedeTelefone: hospede.telefone,
    })
    .from(reserva)
    .innerJoin(hospede, eq(hospede.id, reserva.hospedeId))
    .where(
      and(
        eq(reserva.anfitriaoId, anfitriaoId),
        eq(reserva.status, "pre_reserva"),
        isNotNull(reserva.expiraEm),
        // Até o limite, incluindo as que já venceram: as vencidas não recebem
        // aviso nenhum — entram na contagem que mede o buraco do cron diário.
        lte(reserva.expiraEm, limite),
      ),
    );

  for (const r of candidatas) {
    if (!r.expiraEm) continue;
    if (await jaNotificado(tx, "reserva", r.id, "pre_reserva.a_vencer")) continue;

    if (r.expiraEm.getTime() <= agora.getTime()) {
      resultado.venceramSemAviso.push(r.codigo);
      continue;
    }

    if (!r.hospedeEmail && !r.hospedeTelefone) {
      resultado.semContato.push(r.codigo);
      continue;
    }

    const cobranca = cobrar(
      {
        codigo: r.codigo,
        entrada: r.entrada,
        totalCentavos: r.totalCentavos,
        sinalCentavos: r.sinalCentavos,
        pagoCentavos: 0,
        recebedor: {
          chavePix: propriedade.chavePix,
          nome: propriedade.nome,
          cidade: CASA.cidade,
        },
      },
      "sinal",
    );

    const texto = preReservaAVencerParaHospede({
      codigo: r.codigo,
      nome: r.hospedeNome,
      entrada: r.entrada,
      saida: r.saida,
      noites: diferencaEmDias(r.entrada, r.saida),
      sinalCentavos: r.sinalCentavos,
      // Arredonda para cima: dizer "faltam 3 horas" quando faltam 3h50 tira
      // tempo de quem precisa dele. Para baixo seria apressar sem motivo.
      horasRestantes: Math.ceil(
        (r.expiraEm.getTime() - agora.getTime()) / (60 * 60_000),
      ),
      codigoPix: cobranca.codigoPix,
      nomeDaCasa: propriedade.nome,
    });

    await enfileirar(
      tx,
      paraOHospede(
        anfitriaoId,
        "pre_reserva.a_vencer",
        r.id,
        {
          nome: r.hospedeNome,
          email: r.hospedeEmail,
          telefone: r.hospedeTelefone,
        },
        texto,
      ),
    );
    resultado.avisados.push(r.codigo);
  }

  return resultado;
}

/**
 * Lembra quem chega amanhã, com horário e endereço.
 *
 * A janela vai da véspera até o próprio dia da chegada. Não é folga: é o que
 * faz um dia sem varredura — deploy, cota, máquina fora do ar — virar um
 * aviso atrasado em vez de aviso nenhum. O texto sabe a diferença e diz
 * "hoje" quando é hoje.
 */
export async function lembrarChegadas(
  tx: Tx,
  anfitriaoId: string,
  hoje: Noite,
): Promise<ResultadoDaVarredura> {
  const propriedade = await buscarPropriedade(tx);
  const resultado: ResultadoDaVarredura = { avisados: [], semContato: [] };

  const candidatas = await tx
    .select({
      id: reserva.id,
      codigo: reserva.codigo,
      entrada: reserva.entrada,
      saida: reserva.saida,
      totalCentavos: reserva.totalCentavos,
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
        eq(reserva.status, "confirmada"),
        gte(reserva.entrada, hoje),
        lte(reserva.entrada, somarDias(hoje, 1)),
      ),
    );

  for (const r of candidatas) {
    if (await jaNotificado(tx, "reserva", r.id, "chegada.lembrete")) continue;

    if (!r.hospedeEmail && !r.hospedeTelefone) {
      resultado.semContato.push(r.codigo);
      continue;
    }

    const texto = lembreteDeChegadaParaHospede({
      codigo: r.codigo,
      nome: r.hospedeNome,
      entrada: r.entrada,
      saida: r.saida,
      checkin: propriedade.checkinPadrao.slice(0, 5),
      checkout: propriedade.checkoutPadrao.slice(0, 5),
      endereco: propriedade.endereco,
      saldoCentavos: Math.max(0, r.totalCentavos - r.pagoCentavos),
      quando: r.entrada === hoje ? "hoje" : "amanha",
      nomeDaCasa: propriedade.nome,
    });

    await enfileirar(
      tx,
      paraOHospede(
        anfitriaoId,
        "chegada.lembrete",
        r.id,
        {
          nome: r.hospedeNome,
          email: r.hospedeEmail,
          telefone: r.hospedeTelefone,
        },
        texto,
      ),
    );
    resultado.avisados.push(r.codigo);
  }

  return resultado;
}

/**
 * Conta à casa quem chega hoje.
 *
 * Sem janela de recuperação, de propósito: um aviso de "chega hoje" entregue
 * amanhã não é atraso, é ruído. Se a varredura não rodou, este é o único
 * aviso que vale mais não sair.
 *
 * Não tem `semContato`: quando a casa não cadastrou e-mail nem WhatsApp, não
 * há a quem reportar que não houve a quem avisar.
 */
export async function avisarChegadasDeHoje(
  tx: Tx,
  anfitriaoId: string,
  hoje: Noite,
): Promise<{ avisadas: string[] }> {
  const propriedade = await buscarPropriedade(tx);
  const avisadas: string[] = [];

  if (!propriedade.emailContato && !propriedade.whatsappContato) {
    return { avisadas };
  }

  const chegadas = await tx
    .select({
      id: reserva.id,
      codigo: reserva.codigo,
      adultos: reserva.adultos,
      criancas: reserva.criancas,
      totalCentavos: reserva.totalCentavos,
      hospedeNome: hospede.nome,
      unidadeId: reserva.unidadeId,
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
        eq(reserva.status, "confirmada"),
        eq(reserva.entrada, hoje),
      ),
    );

  // O nome da unidade vem pela porta do módulo vizinho, e não por junção: a
  // fronteira proíbe ler a tabela dele, e uma consulta a mais aqui, com no
  // máximo um punhado de unidades, não custa nada.
  const nomeDaUnidade = new Map(
    (await listarUnidades(tx)).map((u) => [u.id, u.nome]),
  );

  for (const c of chegadas) {
    if (await jaNotificado(tx, "reserva", c.id, "checkin.hoje")) continue;

    const texto = chegadaDeHojeParaAnfitriao({
      codigo: c.codigo,
      nome: c.hospedeNome,
      unidade: nomeDaUnidade.get(c.unidadeId) ?? propriedade.nome,
      pessoas: c.adultos + c.criancas,
      checkin: propriedade.checkinPadrao.slice(0, 5),
      saldoCentavos: Math.max(0, c.totalCentavos - c.pagoCentavos),
      nomeDaCasa: propriedade.nome,
    });

    const base = {
      anfitriaoId,
      evento: "checkin.hoje" as const,
      referenciaTipo: "reserva",
      referenciaId: c.id,
      paraQuem: "anfitriao" as const,
      nomeDestinatario: propriedade.nome,
    };

    await enfileirar(tx, [
      ...(propriedade.emailContato
        ? [
            {
              ...base,
              canal: "email" as const,
              destinatario: propriedade.emailContato,
              ...texto,
            },
          ]
        : []),
      ...(propriedade.whatsappContato
        ? [
            {
              ...base,
              canal: "whatsapp" as const,
              destinatario: apenasDigitos(propriedade.whatsappContato),
              assunto: null,
              corpo: texto.corpo,
            },
          ]
        : []),
    ]);
    avisadas.push(c.codigo);
  }

  return { avisadas };
}

/**
 * Lembra o hóspede do horário de check-out, na manhã da saída.
 *
 * Aceita os TRÊS status de quem reservou de verdade — `confirmada`,
 * `hospedado` e `concluida` — porque o status não diz onde o hóspede está:
 * diz onde a casa clicou por último.
 *
 * Marcar a entrada é opcional, e a casa que recebe sem abrir o sistema deixa
 * a reserva em `confirmada` até o fim. Marcar a saída é opcional também, e
 * acontece ANTES da hora: em 26/12/2026 a reserva R-4VPS, que só sairia no
 * dia 27, foi encerrada às 20h23 da véspera, arrumando o painel. Com dois
 * status o aviso teria morrido ali, calado, na primeira saída de verdade
 * depois de a varredura ir ao ar.
 *
 * Quem fica de fora é quem não tem ninguém na casa: `pre_reserva` e
 * `aguardando_aprovacao`, que nunca viraram estadia, e `cancelada` e
 * `no_show`, que deixaram de ser. A data é o fato; o status, só um carimbo.
 *
 * Sem janela de recuperação, pela mesma razão de `avisarChegadasDeHoje`: um
 * "hoje é o seu check-out" entregue no dia seguinte chega a quem já foi
 * embora, e é pior que silêncio. Se a varredura não rodou, este aviso não
 * sai.
 *
 * Tem `semContato` porque aqui há a quem reportar: a mensagem é para o
 * hóspede, e quando ele não tem e-mail nem telefone a casa precisa saber que
 * ninguém o avisou.
 */
export async function lembrarSaidas(
  tx: Tx,
  anfitriaoId: string,
  hoje: Noite,
): Promise<ResultadoDaVarredura> {
  const propriedade = await buscarPropriedade(tx);
  const resultado: ResultadoDaVarredura = { avisados: [], semContato: [] };

  const saidas = await tx
    .select({
      id: reserva.id,
      codigo: reserva.codigo,
      saida: reserva.saida,
      totalCentavos: reserva.totalCentavos,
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
        inArray(reserva.status, ["confirmada", "hospedado", "concluida"]),
        eq(reserva.saida, hoje),
      ),
    );

  for (const r of saidas) {
    if (await jaNotificado(tx, "reserva", r.id, "saida.lembrete")) continue;

    if (!r.hospedeEmail && !r.hospedeTelefone) {
      resultado.semContato.push(r.codigo);
      continue;
    }

    const texto = lembreteDeSaidaParaHospede({
      codigo: r.codigo,
      nome: r.hospedeNome,
      saida: r.saida,
      checkout: propriedade.checkoutPadrao.slice(0, 5),
      saldoCentavos: Math.max(0, r.totalCentavos - r.pagoCentavos),
      nomeDaCasa: propriedade.nome,
    });

    await enfileirar(
      tx,
      paraOHospede(
        anfitriaoId,
        "saida.lembrete",
        r.id,
        {
          nome: r.hospedeNome,
          email: r.hospedeEmail,
          telefone: r.hospedeTelefone,
        },
        texto,
      ),
    );
    resultado.avisados.push(r.codigo);
  }

  return resultado;
}

/**
 * Agradece a quem saiu, e pede que conte como foi.
 *
 * Um dia depois do check-out, não no dia: quem acabou de sair está dirigindo
 * ou desfazendo mala, e a mensagem se perde. A janela de três dias recupera
 * varredura que não rodou — um agradecimento com dois dias de atraso ainda é
 * um agradecimento.
 *
 * Só para estadia CONCLUÍDA. Quem cancelou ou não apareceu recebeu outra
 * mensagem, e agradecer a visita de quem não veio é o tipo de erro que faz
 * a pessoa desconfiar de tudo o mais que o sistema manda.
 */
export async function agradecerEstadias(
  tx: Tx,
  anfitriaoId: string,
  hoje: Noite,
): Promise<ResultadoDaVarredura> {
  const propriedade = await buscarPropriedade(tx);
  const resultado: ResultadoDaVarredura = { avisados: [], semContato: [] };

  const saidas = await tx
    .select({
      id: reserva.id,
      codigo: reserva.codigo,
      entrada: reserva.entrada,
      saida: reserva.saida,
      hospedeNome: hospede.nome,
      hospedeEmail: hospede.email,
      hospedeTelefone: hospede.telefone,
    })
    .from(reserva)
    .innerJoin(hospede, eq(hospede.id, reserva.hospedeId))
    .where(
      and(
        eq(reserva.anfitriaoId, anfitriaoId),
        eq(reserva.status, "concluida"),
        gte(reserva.saida, somarDias(hoje, -3)),
        lte(reserva.saida, somarDias(hoje, -1)),
      ),
    );

  for (const r of saidas) {
    if (await jaNotificado(tx, "reserva", r.id, "checkout.concluido")) continue;

    if (!r.hospedeEmail && !r.hospedeTelefone) {
      resultado.semContato.push(r.codigo);
      continue;
    }

    const texto = agradecimentoParaHospede({
      codigo: r.codigo,
      nome: r.hospedeNome,
      entrada: r.entrada,
      saida: r.saida,
      linkDeAvaliacao: propriedade.linkAvaliacao,
      nomeDaCasa: propriedade.nome,
    });

    await enfileirar(
      tx,
      paraOHospede(
        anfitriaoId,
        "checkout.concluido",
        r.id,
        {
          nome: r.hospedeNome,
          email: r.hospedeEmail,
          telefone: r.hospedeTelefone,
        },
        texto,
      ),
    );
    resultado.avisados.push(r.codigo);
  }

  return resultado;
}
