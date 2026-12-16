import { randomBytes } from "node:crypto";

import { and, eq, gt, inArray, sql } from "drizzle-orm";

import type { Tx } from "@/db/tenant";
import { type Noite } from "@/lib/data";
import { apenasDigitos } from "@/lib/telefone";
import { buscarPropriedade, listarUnidades } from "@/modules/anfitriao";
import { VERSAO_DOS_TERMOS, hashDosTermos } from "@/modules/conteudo";
import { type Autor, auditar } from "@/modules/auditoria";
import { enfileirar, linkDaFnrh } from "@/modules/notificacoes";
import type { Orcamento } from "@/modules/tarifas";

import { acompanhante, hospede, pagamento, reserva } from "./schema";

/**
 * A Ficha Nacional de Registro de Hóspedes.
 *
 * Obrigatória em formato digital desde 20/04/2026. Na prática é o cadastro do
 * hóspede e de quem vem com ele — e é por isso que ela NÃO tem tabela
 * própria: o documento, o nascimento e a origem são da pessoa, e guardá-los
 * numa cópia por reserva criaria duas verdades sobre o mesmo ser humano, que
 * divergem na segunda estadia.
 *
 * O que é da reserva — enviada, preenchida, conferida — fica na reserva.
 */

/** Quantos dias o link vale. Depois disso o hóspede pede outro. */
const DIAS_DE_VALIDADE = 60;

export type StatusFnrh =
  | "nao_enviada"
  | "link_enviado"
  | "preenchida"
  | "conferida";

/**
 * Gera (ou reaproveita) o token e manda o link ao hóspede.
 *
 * Reaproveita o token existente quando ainda está no prazo: o hóspede pode ter
 * guardado o link da primeira mensagem, e invalidá-lo a cada reenvio faria o
 * reenvio quebrar justamente quem estava tentando usar o primeiro.
 */
export async function enviarLinkDaFnrh(
  tx: Tx,
  anfitriaoId: string,
  reservaId: string,
  autor: Autor,
): Promise<{ token: string; url: string }> {
  const [r] = await tx
    .select()
    .from(reserva)
    .where(eq(reserva.id, reservaId))
    .limit(1);
  if (!r) throw new Error("Reserva não encontrada.");

  const agora = new Date();
  const aindaVale =
    r.fnrhToken && r.fnrhExpiraEm && r.fnrhExpiraEm.getTime() > agora.getTime();

  const token = aindaVale ? r.fnrhToken! : randomBytes(24).toString("base64url");
  const expiraEm = aindaVale
    ? r.fnrhExpiraEm!
    : new Date(agora.getTime() + DIAS_DE_VALIDADE * 24 * 60 * 60_000);

  await tx
    .update(reserva)
    .set({
      fnrhToken: token,
      fnrhExpiraEm: expiraEm,
      // Quem já preencheu não volta para "enviada" só porque alguém reenviou
      // o link: o estado anda para frente, e perder "preenchida" faria a
      // recepção conferir de novo o que já estava conferido.
      fnrhStatus: r.fnrhStatus === "nao_enviada" ? "link_enviado" : r.fnrhStatus,
      atualizadoEm: agora,
    })
    .where(eq(reserva.id, reservaId));

  const [titular] = await tx
    .select()
    .from(hospede)
    .where(eq(hospede.id, r.hospedeId))
    .limit(1);
  const propriedade = await buscarPropriedade(tx);

  const mensagem = linkDaFnrh({
    nomeHospede: titular?.nome ?? "hóspede",
    nomeDaCasa: propriedade.nome,
    entrada: r.entrada,
    token,
  });

  const base = {
    anfitriaoId,
    evento: "fnrh.link_enviado" as const,
    referenciaTipo: "reserva",
    referenciaId: reservaId,
    paraQuem: "hospede" as const,
    nomeDestinatario: titular?.nome ?? null,
  };

  await enfileirar(tx, [
    ...(titular?.email
      ? [{ ...base, canal: "email" as const, destinatario: titular.email, ...mensagem }]
      : []),
    ...(titular?.telefone
      ? [
          {
            ...base,
            canal: "whatsapp" as const,
            destinatario: apenasDigitos(titular.telefone),
            assunto: null,
            corpo: mensagem.corpo,
          },
        ]
      : []),
  ]);

  await auditar(tx, {
    anfitriaoId,
    entidade: "reserva",
    entidadeId: reservaId,
    acao: "enviou_link_fnrh",
    valorDepois: { expiraEm, reaproveitado: Boolean(aindaVale) },
    autor,
  });

  return { token, url: mensagem.url };
}

// ---------------------------------------------------------------------------
// A página pública
// ---------------------------------------------------------------------------

export type FichaParaPreencher = {
  reservaId: string;
  codigo: string;
  entrada: Noite;
  saida: Noite;
  adultos: number;
  criancas: number;
  status: StatusFnrh;
  nomeDaCasa: string;
  titular: {
    id: string;
    nome: string;
    documento: string | null;
    nascimento: string | null;
    nacionalidade: string | null;
    cidade: string | null;
    uf: string | null;
    motivoViagem: string | null;
  };
  acompanhantes: { nome: string; documento: string | null; nascimento: string | null }[];
  /** A reserva como o hóspede a vê: o que ele contratou e quanto deve. */
  estadia: EstadiaDoHospede;
  /** O aceite do contrato de uso do espaço, quando já houve. */
  termos: AceiteDosTermos | null;
};

/**
 * O aceite, como a página mostra.
 *
 * IP e navegador ficam FORA: são evidência de circunstância, para a casa usar
 * no dia em que um aceite for contestado. Devolvê-los ao hóspede não serve a
 * ninguém e espalha dado que só precisava existir num lugar.
 */
export type AceiteDosTermos = {
  versao: string;
  hash: string;
  aceitoEm: Date;
  /** O texto mudou desde o aceite: a casa precisa de um aceite novo. */
  desatualizado: boolean;
};

/**
 * O que o hóspede vê da própria reserva.
 *
 * Tudo aqui é informação que ele JÁ TEM: foi cotado, aceitou e pagou o sinal.
 * O que não entra é o que ele não precisa e o que não é dele — nome das regras
 * internas de tarifa, ids, observação da recepção, dado de outra reserva.
 *
 * O `orcamento` é a cópia congelada do dia do fechamento, não um recálculo:
 * mudar a tabela de preços depois não muda o que foi contratado, e a tela do
 * hóspede tem de mostrar o contratado.
 */
export type EstadiaDoHospede = {
  acomodacao: string;
  checkin: string;
  checkout: string;
  noites: {
    noite: Noite;
    precoCentavos: number;
    ehFimDeSemana: boolean;
    feriado: string | null;
  }[];
  subtotalNoitesCentavos: number;
  adicionalOcupacaoCentavos: number;
  /** Descontos somados: estadia longa, cupom e manual viram um número só. */
  descontoCentavos: number;
  extras: { nome: string; valorCentavos: number }[];
  totalCentavos: number;
  sinalCentavos: number;
  /** Já recebido. Reembolso entra negativo, então a soma é o que está pago. */
  pagoCentavos: number;
  /** O que falta. Nunca negativo: pagamento a mais não vira saldo devedor. */
  saldoCentavos: number;
};

/**
 * O que a página pública mostra, e só isso.
 *
 * Devolve a estadia e os valores DELA: período, acomodação, noite a noite,
 * total, sinal, pago e saldo. Tudo isso o hóspede já tem — foi cotado,
 * aceitou e pagou o sinal. A tela existe para ele não precisar procurar a
 * conversa do WhatsApp para saber quanto falta pagar.
 *
 * O que NÃO sai: nota interna da recepção, nome das regras de tarifa, ids, e
 * qualquer dado de outra reserva ou de outro hóspede.
 *
 * Esta regra já foi o contrário — "não devolve preço, porque um link que vaza
 * não pode virar acesso ao financeiro da casa". A frase soava prudente e
 * media a coisa errada: a página SEMPRE devolveu o CPF do titular, porque o
 * formulário o pré-preenche para ele poder corrigir. Retinha o número
 * inofensivo e entregava o sensível. O total de uma reserva não é o
 * financeiro da casa; é o extrato de quem está lendo.
 *
 * O que de fato limita o estrago de um link vazado continua valendo, e é
 * outra coisa: o token é de uma reserva só, vale 60 dias, deixa de valer se a
 * reserva sai de `confirmada`/`hospedado`, e a recepção emite outro quando
 * precisa.
 *
 * O token já foi validado pela função do banco que descobriu o anfitrião; a
 * condição é repetida aqui de propósito. A função devolve só um uuid, e quem
 * confia nela sozinha abre a porta para alguém que tenha o id do anfitrião
 * por outro caminho pedir qualquer reserva.
 */
export async function fichaPorToken(
  tx: Tx,
  token: string,
): Promise<FichaParaPreencher | null> {
  const [r] = await tx
    .select()
    .from(reserva)
    .where(
      and(
        eq(reserva.fnrhToken, token),
        gt(reserva.fnrhExpiraEm, new Date()),
        inArray(reserva.status, ["confirmada", "hospedado"]),
      ),
    )
    .limit(1);
  if (!r) return null;

  const [titular] = await tx
    .select()
    .from(hospede)
    .where(eq(hospede.id, r.hospedeId))
    .limit(1);
  if (!titular) return null;

  const acompanhantes = await tx
    .select()
    .from(acompanhante)
    .where(eq(acompanhante.reservaId, r.id));

  const propriedade = await buscarPropriedade(tx);

  // Pelo serviço do Anfitrião, não pela tabela dele: `unidade` é do vizinho.
  // A casa tem uma unidade só, então a lista inteira custa nada.
  const unid = (await listarUnidades(tx)).find((u) => u.id === r.unidadeId);

  // Soma dos pagamentos desta reserva. Reembolso está gravado com valor
  // NEGATIVO, de propósito, então a soma simples é o que de fato está pago.
  const [recebido] = await tx
    .select({ total: sql<number>`coalesce(sum(valor_centavos), 0)::int` })
    .from(pagamento)
    .where(eq(pagamento.reservaId, r.id));

  const orcamento = r.orcamento as Orcamento;
  const pagoCentavos = recebido?.total ?? 0;

  const estadia: EstadiaDoHospede = {
    acomodacao: unid?.nome ?? propriedade.nome,
    // Sem os segundos: "14:00", não "14:00:00".
    checkin: propriedade.checkinPadrao.slice(0, 5),
    checkout: propriedade.checkoutPadrao.slice(0, 5),
    noites: orcamento.noites.map((n) => ({
      noite: n.noite,
      precoCentavos: n.precoCentavos,
      ehFimDeSemana: n.ehFimDeSemana,
      feriado: n.feriado,
      // `regraId` e `regraNome` ficam de fora: são nomenclatura interna da
      // casa ("Especial Réveillon 2027/2028"), e o que explica o preço para
      // quem está lendo é o feriado e o fim de semana.
    })),
    subtotalNoitesCentavos: orcamento.subtotalNoitesCentavos,
    adicionalOcupacaoCentavos: orcamento.adicionalOcupacaoCentavos,
    descontoCentavos:
      orcamento.descontoEstadiaLongaCentavos +
      orcamento.descontoCupomCentavos +
      orcamento.descontoManualCentavos,
    extras: orcamento.extras,
    totalCentavos: r.totalCentavos,
    sinalCentavos: r.sinalCentavos,
    pagoCentavos,
    // Nunca negativo: se por alguma razão entrou pagamento a mais, a tela do
    // hóspede diz "nada a pagar", e não um saldo devedor da casa para ele —
    // quem resolve devolução é a recepção, com a ficha na mão.
    saldoCentavos: Math.max(r.totalCentavos - pagoCentavos, 0),
  };

  const termos: AceiteDosTermos | null =
    r.termosAceitoEm && r.termosVersao && r.termosHash
      ? {
          versao: r.termosVersao,
          hash: r.termosHash,
          aceitoEm: r.termosAceitoEm,
          // Compara pelo HASH, não pela versão: é o hash que prende o texto.
          // Versão igual com hash diferente significa que alguém mexeu nas
          // cláusulas sem trocar a versão, e aí o aceite vale para o texto
          // antigo e não para o que está no ar.
          desatualizado: r.termosHash !== hashDosTermos(),
        }
      : null;

  return {
    estadia,
    termos,
    reservaId: r.id,
    codigo: r.codigo,
    entrada: r.entrada,
    saida: r.saida,
    adultos: r.adultos,
    criancas: r.criancas,
    status: r.fnrhStatus as StatusFnrh,
    nomeDaCasa: propriedade.nome,
    titular: {
      id: titular.id,
      nome: titular.nome,
      documento: titular.documento,
      nascimento: titular.nascimento,
      nacionalidade: titular.nacionalidade,
      cidade: titular.cidade,
      uf: titular.uf,
      motivoViagem: titular.motivoViagem,
    },
    acompanhantes: acompanhantes.map((a) => ({
      nome: a.nome,
      documento: a.documento,
      nascimento: a.nascimento,
    })),
  };
}

/** O que a requisição sabe sobre de onde veio o aceite. */
export type Circunstancia = { ip: string | null; agente: string | null };

export class TermosJaAceitosError extends Error {
  constructor(readonly aceiteEm: Date) {
    super("Este contrato já foi aceito.");
    this.name = "TermosJaAceitosError";
  }
}

/**
 * Grava o aceite do contrato de uso do espaço.
 *
 * **Não sobrescreve um aceite que já existe.** O primeiro é a evidência: se o
 * hóspede clicar duas vezes, ou abrir o link em dois aparelhos, a data e a
 * circunstância do primeiro clique são o que vale. Um segundo `update` apagaria
 * justamente o que a coluna existe para guardar.
 *
 * A exceção é o texto ter mudado desde então: aí a casa precisa de aceite novo,
 * e o antigo deixa de servir. Nesse caso o aceite é regravado, porque o
 * anterior já não corresponde ao contrato em vigor — e a auditoria guarda os
 * dois.
 *
 * O token é validado com as MESMAS condições de `fichaPorToken`: reserva
 * confirmada ou hospedado, link no prazo. Quem não passa não aceita nada, e a
 * mensagem é a mesma de link morto — dizer "este link venceu" a quem está
 * adivinhando tokens confirma que algum existiu.
 */
export async function aceitarTermos(
  tx: Tx,
  anfitriaoId: string,
  token: string,
  onde: Circunstancia,
  autor: Autor,
): Promise<AceiteDosTermos> {
  const [r] = await tx
    .select()
    .from(reserva)
    .where(
      and(
        eq(reserva.fnrhToken, token),
        gt(reserva.fnrhExpiraEm, new Date()),
        inArray(reserva.status, ["confirmada", "hospedado"]),
      ),
    )
    .limit(1);
  if (!r) throw new Error("Link inválido ou vencido.");

  const hash = hashDosTermos();

  if (r.termosAceitoEm && r.termosHash === hash) {
    // Já aceito, e o texto é o mesmo. Devolve o aceite original.
    throw new TermosJaAceitosError(r.termosAceitoEm);
  }

  const agora = new Date();
  await tx
    .update(reserva)
    .set({
      termosVersao: VERSAO_DOS_TERMOS,
      termosHash: hash,
      termosAceitoEm: agora,
      // Só o primeiro endereço da cadeia do proxy, e cortado: o resto é
      // ruído, e um cabeçalho forjado não deve conseguir crescer a coluna.
      termosIp: onde.ip?.slice(0, 64) ?? null,
      termosAgente: onde.agente?.slice(0, 200) ?? null,
      atualizadoEm: agora,
    })
    .where(and(eq(reserva.id, r.id), eq(reserva.anfitriaoId, anfitriaoId)));

  await auditar(tx, {
    anfitriaoId,
    entidade: "reserva",
    entidadeId: r.id,
    acao: r.termosAceitoEm ? "reaceitou-termos" : "aceitou-termos",
    valorAntes: r.termosAceitoEm
      ? { versao: r.termosVersao, hash: r.termosHash, aceitoEm: r.termosAceitoEm }
      : null,
    // O IP entra na AUDITORIA, que é o registro de quem fez o quê, e não na
    // resposta ao hóspede.
    valorDepois: {
      versao: VERSAO_DOS_TERMOS,
      hash,
      aceitoEm: agora,
      ip: onde.ip,
    },
    autor,
  });

  return { versao: VERSAO_DOS_TERMOS, hash, aceitoEm: agora, desatualizado: false };
}

export type DadosDaFnrh = {
  documento: string;
  nascimento: Noite;
  nacionalidade: string;
  cidade: string;
  uf: string;
  motivoViagem?: string | null;
  acompanhantes: {
    nome: string;
    documento?: string | null;
    nascimento?: string | null;
  }[];
};

/**
 * Grava o que o hóspede preencheu.
 *
 * O token é revalidado aqui, e não só na leitura da página: entre abrir o
 * formulário e enviá-lo pode ter passado um mês, a reserva pode ter sido
 * cancelada e o prazo pode ter vencido. Validar só na exibição é confiar que
 * o mundo não muda entre duas requisições.
 *
 * Os acompanhantes são substituídos por inteiro, e não somados: o hóspede que
 * corrige um nome e reenvia espera ver a lista que digitou, não a antiga com
 * a nova grudada embaixo.
 */
export async function preencherFnrh(
  tx: Tx,
  anfitriaoId: string,
  token: string,
  dados: DadosDaFnrh,
): Promise<{ codigo: string } | null> {
  const [r] = await tx
    .select()
    .from(reserva)
    .where(
      and(
        eq(reserva.fnrhToken, token),
        gt(reserva.fnrhExpiraEm, new Date()),
        inArray(reserva.status, ["confirmada", "hospedado"]),
      ),
    )
    .limit(1);
  if (!r) return null;

  const agora = new Date();

  await tx
    .update(hospede)
    .set({
      documento: dados.documento.trim(),
      nascimento: dados.nascimento,
      nacionalidade: dados.nacionalidade.trim(),
      cidade: dados.cidade.trim(),
      uf: dados.uf.trim().toUpperCase().slice(0, 2),
      motivoViagem: dados.motivoViagem?.trim() || null,
      // O aceite é dado aqui, pelo próprio titular, e fica datado: é a prova
      // de que os dados foram entregues com consentimento.
      aceiteLgpd: true,
      aceiteLgpdEm: agora,
      atualizadoEm: agora,
    })
    .where(eq(hospede.id, r.hospedeId));

  await tx.delete(acompanhante).where(eq(acompanhante.reservaId, r.id));

  const novos = dados.acompanhantes.filter((a) => a.nome.trim().length > 1);
  if (novos.length > 0) {
    await tx.insert(acompanhante).values(
      novos.map((a) => ({
        anfitriaoId,
        reservaId: r.id,
        nome: a.nome.trim(),
        documento: a.documento?.trim() || null,
        nascimento: a.nascimento || null,
      })),
    );
  }

  await tx
    .update(reserva)
    .set({
      // Quem já estava "conferida" e corrige um dado volta para "preenchida":
      // a conferência valeu para o que a recepção viu, não para o que veio
      // depois.
      fnrhStatus: "preenchida",
      atualizadoEm: agora,
    })
    .where(eq(reserva.id, r.id));

  await auditar(tx, {
    anfitriaoId,
    entidade: "reserva",
    entidadeId: r.id,
    acao: "preencheu_fnrh",
    valorDepois: { acompanhantes: novos.length },
    // O autor é o próprio hóspede, que não é usuário do sistema. Fica como
    // "sistema" porque a auditoria registra usuários, RIIA e o sistema — e
    // inventar um quarto tipo para um ator sem conta não ajudaria ninguém.
    autor: { tipo: "sistema" },
  });

  return { codigo: r.codigo };
}

/** A recepção confere a ficha preenchida. É o último estado. */
export async function conferirFnrh(
  tx: Tx,
  anfitriaoId: string,
  reservaId: string,
  autor: Autor,
): Promise<void> {
  const [r] = await tx
    .select()
    .from(reserva)
    .where(eq(reserva.id, reservaId))
    .limit(1);
  if (!r) throw new Error("Reserva não encontrada.");

  if (r.fnrhStatus !== "preenchida") {
    throw new Error(
      "Só se confere uma ficha preenchida. Esta está como " +
        `"${r.fnrhStatus}".`,
    );
  }

  await tx
    .update(reserva)
    .set({ fnrhStatus: "conferida", atualizadoEm: new Date() })
    .where(eq(reserva.id, reservaId));

  await auditar(tx, {
    anfitriaoId,
    entidade: "reserva",
    entidadeId: reservaId,
    acao: "conferiu_fnrh",
    autor,
  });
}
