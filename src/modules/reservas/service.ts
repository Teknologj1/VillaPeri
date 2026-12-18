import { randomBytes, randomUUID } from "node:crypto";

import { and, count, eq, gte } from "drizzle-orm";

import type { Tx } from "@/db/tenant";
import { type Noite, diferencaEmDias, noitesDaEstadia } from "@/lib/data";
import { apenasDigitos, telefoneCanonico } from "@/lib/telefone";
import { buscarPropriedade, listarTipos } from "@/modules/anfitriao";
import { type Autor, auditar } from "@/modules/auditoria";
import {
  NoiteIndisponivelError,
  consultarDisponibilidade,
  liberarNoitesPorOrigem,
  ocuparNoites,
} from "@/modules/calendario";
import { CASA } from "@/modules/conteudo";
import {
  enfileirar,
  preReservaParaAnfitriao,
  preReservaParaHospede,
  reservaCanceladaParaAnfitriao,
  reservaCanceladaParaHospede,
  reservaConfirmadaParaAnfitriao,
  reservaConfirmadaParaHospede,
  solicitacaoDescartadaParaHospede,
  solicitacaoParaAnfitriao,
  solicitacaoParaHospede,
} from "@/modules/notificacoes";
import { desvincularDaReserva as desvincularDespesasDaReserva } from "@/modules/despesas";
import { desvincularConversasDaReserva } from "@/modules/riia";
import { buscarPoliticaPadrao, orcarEstadia } from "@/modules/tarifas";

import { cobrar } from "./cobranca";
import { enviarLinkDaFnrh } from "./fnrh";
import {
  acompanhante,
  hospede,
  pagamento,
  reserva,
  reservaExtra,
  solicitacao,
} from "./schema";
import {
  notaDaCasa,
  type StatusReserva,
  type StatusSolicitacao,
  devolucaoAoCancelar,
  exigirTransicao,
  exigirTransicaoDeSolicitacao,
  seguraNoites,
} from "./status";

/**
 * Código curto para o hóspede citar na conversa.
 *
 * Sem 0, O, 1, I e L: ditado por telefone, "zero" e "ó" viram a mesma coisa.
 * Quatro caracteres de um alfabeto de 27 dão ~531 mil combinações, de sobra
 * para uma casa — e a unicidade é garantida pela chave do banco, não por
 * esperança.
 */
const ALFABETO = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

function gerarCodigo(prefixo: string): string {
  const bytes = randomBytes(4);
  let sufixo = "";
  for (let i = 0; i < 4; i++) {
    sufixo += ALFABETO[bytes[i]! % ALFABETO.length];
  }
  return `${prefixo}-${sufixo}`;
}

// ---------------------------------------------------------------------------
// Solicitação
// ---------------------------------------------------------------------------

export type DadosDaSolicitacaoNova = {
  nome: string;
  telefone?: string | null;
  email?: string | null;
  entrada: Noite;
  saida: Noite;
  adultos: number;
  criancas: number;
  tipoId?: string | null;
  totalCotadoCentavos?: number | null;
  origem?: "site" | "riia" | "whatsapp" | "instagram" | "indicacao" | "balcao";
  observacao?: string | null;
  /**
   * Se avisa os dois lados. Padrão `true`.
   *
   * O site passa `false` quando as datas estavam livres e o pedido vai virar
   * pré-reserva na sequência: a mensagem da pré-reserva já diz tudo o que esta
   * diria, e mais o Pix. Duas mensagens seguidas para o mesmo fato fazem a
   * segunda parecer engano.
   */
  avisar?: boolean;
};

/**
 * Registra um pedido vindo do site e avisa as duas partes.
 *
 * Por si só NÃO segura as noites: um formulário aberto que reserva datas é um
 * formulário que robôs usam para travar o calendário. Quem segura é
 * `pedirComoPreReserva`, que chama esta função e cria a reserva em seguida —
 * e que só faz isso com as datas livres, prazo curto e limite por telefone.
 * Pedido que fica sendo pedido é o caminho de quem pediu data ocupada: a
 * recepção confere e responde.
 *
 * As quatro mensagens (hóspede e anfitrião, por e-mail e WhatsApp) são
 * enfileiradas NA MESMA transação: se o pedido não for gravado, ninguém
 * recebe aviso de um pedido que não existe.
 */
export async function criarSolicitacao(
  tx: Tx,
  anfitriaoId: string,
  dados: DadosDaSolicitacaoNova,
) {
  const noites = noitesDaEstadia(dados.entrada, dados.saida);
  const propriedade = await buscarPropriedade(tx);
  const codigo = gerarCodigo("VP");

  const [criada] = await tx
    .insert(solicitacao)
    .values({
      anfitriaoId,
      codigo,
      nome: dados.nome.trim(),
      telefone: dados.telefone?.trim() || null,
      email: dados.email?.trim() || null,
      tipoId: dados.tipoId ?? null,
      entrada: dados.entrada,
      saida: dados.saida,
      adultos: dados.adultos,
      criancas: dados.criancas,
      totalCotadoCentavos: dados.totalCotadoCentavos ?? null,
      origem: dados.origem ?? "site",
      observacao: dados.observacao ?? null,
    })
    .returning();

  if (!criada) throw new Error("Não foi possível registrar a solicitação.");

  const comum = {
    codigo,
    nome: criada.nome,
    entrada: dados.entrada,
    saida: dados.saida,
    noites: noites.length,
    adultos: dados.adultos,
    criancas: dados.criancas,
    totalCotadoCentavos: dados.totalCotadoCentavos ?? null,
    telefone: criada.telefone,
    email: criada.email,
    observacao: criada.observacao,
    nomeDaCasa: propriedade.nome,
  };

  const paraHospede = solicitacaoParaHospede(comum);
  const paraAnfitriao = solicitacaoParaAnfitriao(comum);

  const avisos = dados.avisar === false ? [] : [
    ...(criada.email
      ? [
          {
            anfitriaoId,
            canal: "email" as const,
            paraQuem: "hospede" as const,
            destinatario: criada.email,
            nomeDestinatario: criada.nome,
            ...paraHospede,
            evento: "solicitacao.criada" as const,
            referenciaTipo: "solicitacao",
            referenciaId: criada.id,
          },
        ]
      : []),
    ...(criada.telefone
      ? [
          {
            anfitriaoId,
            canal: "whatsapp" as const,
            paraQuem: "hospede" as const,
            destinatario: apenasDigitos(criada.telefone),
            nomeDestinatario: criada.nome,
            assunto: null,
            corpo: paraHospede.corpo,
            evento: "solicitacao.criada" as const,
            referenciaTipo: "solicitacao",
            referenciaId: criada.id,
          },
        ]
      : []),
    ...(propriedade.emailContato
      ? [
          {
            anfitriaoId,
            canal: "email" as const,
            paraQuem: "anfitriao" as const,
            destinatario: propriedade.emailContato,
            nomeDestinatario: propriedade.nome,
            ...paraAnfitriao,
            evento: "solicitacao.criada" as const,
            referenciaTipo: "solicitacao",
            referenciaId: criada.id,
          },
        ]
      : []),
    ...(propriedade.whatsappContato
      ? [
          {
            anfitriaoId,
            canal: "whatsapp" as const,
            paraQuem: "anfitriao" as const,
            destinatario: apenasDigitos(propriedade.whatsappContato),
            nomeDestinatario: propriedade.nome,
            assunto: null,
            corpo: paraAnfitriao.corpo,
            evento: "solicitacao.criada" as const,
            referenciaTipo: "solicitacao",
            referenciaId: criada.id,
          },
        ]
      : []),
  ];
  await enfileirar(tx, avisos);

  await auditar(tx, {
    anfitriaoId,
    entidade: "solicitacao",
    entidadeId: criada.id,
    acao: "criou",
    valorDepois: { codigo, entrada: dados.entrada, saida: dados.saida },
    autor: { tipo: "sistema" },
  });

  return criada;
}

/**
 * Quantos pedidos este telefone abriu desde um instante.
 *
 * Usado pelo site como freio contra repetição. Fica no serviço, e não na
 * action, porque a tabela é do módulo — quem está fora pergunta, não lê.
 */
export async function contarSolicitacoesRecentes(
  tx: Tx,
  telefone: string,
  desde: Date,
): Promise<number> {
  const [linha] = await tx
    .select({ total: count() })
    .from(solicitacao)
    .where(
      and(eq(solicitacao.telefone, telefone), gte(solicitacao.criadoEm, desde)),
    );
  return linha?.total ?? 0;
}

// ---------------------------------------------------------------------------
// Reserva
// ---------------------------------------------------------------------------

export type DadosDaReservaNova = {
  unidadeId: string;
  tipoId: string;
  entrada: Noite;
  saida: Noite;
  adultos: number;
  criancas: number;
  hospede: {
    id?: string;
    nome: string;
    telefone?: string | null;
    email?: string | null;
    documento?: string | null;
  };
  canal?:
    | "site"
    | "riia"
    | "whatsapp"
    | "instagram"
    | "indicacao"
    | "balcao"
    | "airbnb"
    | "marketplace";
  descontoPontosBase?: number;
  /** Minutos que a pré-reserva segura as noites. */
  /**
   * Quanto tempo segurar as noites, em minutos.
   *
   * Em branco, vale o prazo da casa (`horasParaPagarSinal`), que é o normal.
   * Passar um número aqui é para o caso excepcional em que alguém combinou
   * outro prazo com o hóspede — não para cada canal ter o seu.
   */
  minutosParaExpirar?: number;
  solicitacaoId?: string | null;
  observacoes?: string | null;
  statusInicial?: Extract<StatusReserva, "pre_reserva" | "aguardando_aprovacao">;
  /**
   * Quem recebe o aviso de que a pré-reserva nasceu. Padrão `"todos"`.
   *
   * - `"todos"`: hóspede (e-mail e WhatsApp) e anfitrião.
   * - `"sem-whatsapp-ao-hospede"`: tudo, menos o WhatsApp do hóspede.
   * - `"nenhum"`: silêncio, e quem chamou fica responsável por avisar.
   *
   * O do meio existe por um caso concreto: quando a RIIA cria a pré-reserva,
   * ela está NO MEIO de uma conversa de WhatsApp com o hóspede — e nosso
   * WhatsApp automático sai pelo webhook dela, caindo na mesma conversa. O
   * hóspede via a RIIA perguntar "sinal ou total?" e, no segundo seguinte, o
   * Pix do sinal mandado pela casa, respondendo a pergunta que ela acabara de
   * fazer.
   *
   * O e-mail continua saindo, de propósito: é outro canal, não interrompe
   * conversa nenhuma, e é o registro escrito com o código, o prazo e o Pix —
   * que é justamente o que o hóspede procura três dias depois.
   */
  avisar?: "todos" | "sem-whatsapp-ao-hospede" | "nenhum";
  autor: Autor;
};

/**
 * Cria a reserva e ocupa as noites, numa transação só.
 *
 * A ordem importa: o orçamento é calculado e CONGELADO na reserva antes de as
 * noites serem gravadas. Se a gravação falhar por conflito — outra reserva
 * tomou a data no mesmo instante —, a transação inteira é desfeita e nada
 * fica pela metade.
 *
 * Não há verificação prévia de disponibilidade aqui de propósito. A garantia
 * é a chave única `(unidade, noite)`; consultar antes só diminui a chance de
 * o erro acontecer, não o impede.
 */
export async function criarReserva(
  tx: Tx,
  anfitriaoId: string,
  dados: DadosDaReservaNova,
) {
  const noites = noitesDaEstadia(dados.entrada, dados.saida);
  const propriedade = await buscarPropriedade(tx);

  const tipos = await listarTipos(tx);
  const tipo = tipos.find((t) => t.id === dados.tipoId);
  if (!tipo) throw new Error("Tipo de acomodação não encontrado.");

  const orcamento = await orcarEstadia(tx, {
    noites,
    adultos: dados.adultos,
    criancas: dados.criancas,
    tipo: {
      id: tipo.id,
      modoPreco: tipo.modoPreco,
      ocupacaoBase: tipo.ocupacaoBase,
    },
    propriedadeId: propriedade.id,
    unidadeId: dados.unidadeId,
    descontoManualPontosBase: dados.descontoPontosBase,
    sinalPontosBase: propriedade.sinalPontosBase,
  });

  const titular = await acharOuCriarHospede(tx, anfitriaoId, dados.hospede);
  const politica = await buscarPoliticaPadrao(tx);

  const reservaId = randomUUID();
  const codigo = gerarCodigo("R");
  /*
    O prazo vem da casa, não do canal por onde o pedido entrou.

    Tinha um número diferente em cada caminho — seis horas pelo site, doze pela
    RIIA, vinte e quatro pelo balcão —, e ninguém sabia de cabeça qual era o do
    caso à frente: o hóspede que pedia pelo site e ligava em seguida ouvia da
    recepção um prazo que não era o dele. Agora é um só, editável em Tarifas,
    porque é decisão comercial que muda com a estação.
  */
  const minutos = dados.minutosParaExpirar ?? propriedade.horasParaPagarSinal * 60;

  const [criada] = await tx
    .insert(reserva)
    .values({
      id: reservaId,
      anfitriaoId,
      codigo,
      unidadeId: dados.unidadeId,
      tipoId: dados.tipoId,
      entrada: dados.entrada,
      saida: dados.saida,
      status: dados.statusInicial ?? "pre_reserva",
      canal: dados.canal ?? "balcao",
      hospedeId: titular.id,
      adultos: dados.adultos,
      criancas: dados.criancas,
      orcamento,
      totalCentavos: orcamento.totalCentavos,
      sinalCentavos: orcamento.sinalCentavos,
      descontoPontosBase: dados.descontoPontosBase ?? 0,
      politicaCancelamentoId: politica?.id ?? null,
      solicitacaoId: dados.solicitacaoId ?? null,
      observacoes: dados.observacoes ?? null,
      expiraEm: new Date(Date.now() + minutos * 60_000),
    })
    .returning();

  if (!criada) throw new Error("Não foi possível criar a reserva.");

  // Aqui é onde o overbooking morre: se alguma noite já estiver tomada, isto
  // levanta NoiteIndisponivelError e desfaz tudo acima.
  await ocuparNoites(tx, {
    anfitriaoId,
    unidadeId: dados.unidadeId,
    origem: "reserva",
    origemId: reservaId,
    noites: orcamento.noites.map((n) => ({
      noite: n.noite,
      precoCentavos: n.precoCentavos,
      regraTarifaId: n.regraId,
    })),
  });

  if (dados.solicitacaoId) {
    await tx
      .update(solicitacao)
      .set({ status: "convertida" })
      .where(eq(solicitacao.id, dados.solicitacaoId));
  }

  await auditar(tx, {
    anfitriaoId,
    entidade: "reserva",
    entidadeId: reservaId,
    acao: "criou",
    valorDepois: {
      codigo,
      status: criada.status,
      entrada: dados.entrada,
      saida: dados.saida,
      totalCentavos: orcamento.totalCentavos,
    },
    autor: dados.autor,
  });

  if (dados.avisar !== "nenhum") {
    await avisarPreReserva(tx, anfitriaoId, reservaId, dados.avisar ?? "todos");
  }

  return criada;
}

/**
 * Avisa os dois lados de que a pré-reserva nasceu, com o Pix do sinal junto.
 *
 * Irmã de `avisarConfirmacao`: mesma forma, mesmos quatro destinos. A
 * diferença é que esta carrega o pagamento dentro, e é por isso que ela
 * existe — antes o hóspede recebia os dados numa mensagem e tinha de esperar
 * alguém clicar no botão do Pix para poder agir. Duas mensagens para uma
 * decisão só.
 *
 * **Só para `pre_reserva`.** Reserva que nasce já confirmada ou esperando
 * aprovação não tem prazo correndo nem sinal a cobrar, e mandar a ela um
 * "guardei suas noites até tal hora" seria mentir sobre o próprio estado.
 *
 * **Sem chave Pix a mensagem sai mesmo assim**, sem o bloco do pagamento e
 * com o recado para a casa. Deixar isto lançar desfaria a reserva inteira por
 * causa de uma configuração que falta — e a reserva é o que importa.
 */
/**
 * O pedido do site, quando as datas estão livres: vira pré-reserva na hora.
 *
 * Devolve `null` quando não dá para segurar — datas ocupadas, fora do mínimo
 * de noites, nenhum tipo cadastrado. Aí quem chamou registra o pedido simples,
 * com os avisos de sempre, e a recepção responde.
 *
 * Mora aqui, e não na server action, porque é este par — solicitação sem aviso
 * mais reserva — que define o fluxo. Deixado na action, o teste de integração
 * teria de reproduzi-lo, e teste que reproduz a lógica em vez de chamá-la
 * segue verde enquanto a tela quebra. Foi uma mutação sobrevivente que mostrou
 * isso: trocar o `avisar: false` por `true` na action não derrubava teste
 * nenhum.
 *
 * A solicitação nasce SEM aviso de propósito: a mensagem da pré-reserva diz
 * tudo o que a do pedido diria e ainda traz o Pix. Dois WhatsApps seguidos
 * sobre o mesmo fato fazem o segundo parecer engano.
 *
 * Se a corrida acontecer — alguém fecha a mesma noite entre a conferência e o
 * `ocuparNoites` —, `ocuparNoites` lança `NoiteIndisponivelError` e desfaz a
 * transação inteira, solicitação incluída. Quem chamou cai no pedido simples,
 * numa transação nova: em Postgres não dá para capturar o erro e continuar na
 * mesma, que já está abortada.
 */
export async function pedirComoPreReserva(
  tx: Tx,
  anfitriaoId: string,
  dados: DadosDaSolicitacaoNova & { minutosParaExpirar?: number; autor: Autor },
): Promise<{ codigo: string; reservaId: string } | null> {
  const [tipo] = await listarTipos(tx);
  if (!tipo) return null;

  const { ofertas } = await consultarDisponibilidade(
    tx,
    {
      entrada: dados.entrada,
      saida: dados.saida,
      adultos: dados.adultos,
      criancas: dados.criancas,
      tipoId: tipo.id,
    },
    new Date(),
  );
  const oferta = ofertas[0];
  if (!oferta?.disponivel || oferta.unidadesLivres.length === 0) return null;

  const pedido = await criarSolicitacao(tx, anfitriaoId, {
    ...dados,
    avisar: false,
  });

  const reservada = await criarReserva(tx, anfitriaoId, {
    unidadeId: oferta.unidadesLivres[0]!,
    tipoId: tipo.id,
    entrada: dados.entrada,
    saida: dados.saida,
    adultos: dados.adultos,
    criancas: dados.criancas,
    hospede: {
      nome: dados.nome,
      telefone: dados.telefone,
      email: dados.email ?? null,
    },
    canal: dados.origem === "riia" ? "riia" : "site",
    minutosParaExpirar: dados.minutosParaExpirar,
    solicitacaoId: pedido.id,
    observacoes: dados.observacao ?? null,
    autor: dados.autor,
  });

  return { codigo: reservada.codigo, reservaId: reservada.id };
}

async function avisarPreReserva(
  tx: Tx,
  anfitriaoId: string,
  reservaId: string,
  avisar: "todos" | "sem-whatsapp-ao-hospede",
) {
  const [r] = await tx
    .select()
    .from(reserva)
    .where(eq(reserva.id, reservaId))
    .limit(1);
  if (!r || r.status !== "pre_reserva" || !r.expiraEm) return;

  const [titular] = await tx
    .select()
    .from(hospede)
    .where(eq(hospede.id, r.hospedeId))
    .limit(1);
  const propriedade = await buscarPropriedade(tx);

  // Pago zero de propósito: a reserva acabou de nascer, e cobrar é sobre o
  // sinal cheio. Ler pagamentos aqui seria consultar uma tabela que não pode
  // ter linha nenhuma ainda.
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

  const dados = {
    codigo: r.codigo,
    nomeHospede: titular?.nome ?? "hóspede",
    entrada: r.entrada,
    saida: r.saida,
    noites: noitesDaEstadia(r.entrada, r.saida).length,
    totalCentavos: r.totalCentavos,
    sinalCentavos: r.sinalCentavos,
    checkin: propriedade.checkinPadrao.slice(0, 5),
    checkout: propriedade.checkoutPadrao.slice(0, 5),
    expiraEm: r.expiraEm,
    codigoPix: cobranca.codigoPix,
    nomeDaCasa: propriedade.nome,
    fusoHorario: propriedade.fuso,
  };

  const paraHospede = preReservaParaHospede(dados);
  const paraAnfitriao = preReservaParaAnfitriao(dados);
  const base = {
    anfitriaoId,
    evento: "pre_reserva.criada" as const,
    referenciaTipo: "reserva",
    referenciaId: reservaId,
  };

  await enfileirar(tx, [
    ...(titular?.email
      ? [{ ...base, canal: "email" as const, paraQuem: "hospede" as const, destinatario: titular.email, nomeDestinatario: titular.nome, ...paraHospede }]
      : []),
    ...(titular?.telefone && avisar === "todos"
      ? [{ ...base, canal: "whatsapp" as const, paraQuem: "hospede" as const, destinatario: apenasDigitos(titular.telefone), nomeDestinatario: titular.nome, assunto: null, corpo: paraHospede.corpo }]
      : []),
    ...(propriedade.emailContato
      ? [{ ...base, canal: "email" as const, paraQuem: "anfitriao" as const, destinatario: propriedade.emailContato, nomeDestinatario: propriedade.nome, ...paraAnfitriao }]
      : []),
    ...(propriedade.whatsappContato
      ? [{ ...base, canal: "whatsapp" as const, paraQuem: "anfitriao" as const, destinatario: apenasDigitos(propriedade.whatsappContato), nomeDestinatario: propriedade.nome, assunto: null, corpo: paraAnfitriao.corpo }]
      : []),
  ]);
}

async function acharOuCriarHospede(
  tx: Tx,
  anfitriaoId: string,
  dados: DadosDaReservaNova["hospede"],
) {
  if (dados.id) {
    const [existente] = await tx
      .select()
      .from(hospede)
      .where(eq(hospede.id, dados.id))
      .limit(1);
    if (existente) return existente;
  }

  // Sem documento, o telefone é o melhor identificador que há — é por ele
  // que a recepção reconhece quem já se hospedou antes. Comparado e guardado
  // na forma CANÔNICA: o mesmo número escrito de dois jeitos não pode virar
  // dois hóspedes.
  if (dados.telefone) {
    const canonico = telefoneCanonico(dados.telefone);
    const [porTelefone] = await tx
      .select()
      .from(hospede)
      .where(
        and(
          eq(hospede.anfitriaoId, anfitriaoId),
          eq(hospede.telefone, canonico),
        ),
      )
      .limit(1);
    if (porTelefone) {
      await tx
        .update(hospede)
        .set({ recorrente: true })
        .where(eq(hospede.id, porTelefone.id));
      return porTelefone;
    }
  }

  const [novo] = await tx
    .insert(hospede)
    .values({
      anfitriaoId,
      nome: dados.nome.trim(),
      telefone: dados.telefone ? telefoneCanonico(dados.telefone) : null,
      email: dados.email?.trim() || null,
      documento: dados.documento?.trim() || null,
    })
    .returning();

  if (!novo) throw new Error("Não foi possível criar a ficha do hóspede.");
  return novo;
}

// ---------------------------------------------------------------------------
// Pagamentos
// ---------------------------------------------------------------------------

export type DadosDoPagamento = {
  reservaId: string;
  tipo: "sinal" | "saldo" | "extra" | "reembolso";
  metodo: "pix" | "cartao" | "dinheiro" | "transferencia" | "outro";
  /** Em centavos. Reembolso entra NEGATIVO. */
  valorCentavos: number;
  data: Noite;
  comprovante?: string | null;
  observacao?: string | null;
  /**
   * Se o sinal confirma a reserva. Padrão `true`.
   *
   * A recepção marca "não confirmar ainda" quando o dinheiro cai antes de ela
   * checar a data — era exatamente esse caso que mantinha dinheiro e
   * confirmação separados, e ele continua existindo. O que mudou é o padrão:
   * de "nunca confirma" para "confirma, a não ser que você diga que não".
   */
  confirmarAoReceber?: boolean;
  autor: Autor;
};

/**
 * Lança um pagamento na reserva.
 *
 * Na v1 é lançamento manual — Pix, cartão, dinheiro, transferência. Na fase 3
 * o provedor confirma por webhook e cai nesta mesma tabela, pela mesma função:
 * é o ponto de extensão que evita reescrever a tela de financeiro depois.
 *
 * ## O sinal confirma a reserva
 *
 * Isto mudou, e vale registrar o que havia antes: receber e confirmar eram
 * duas decisões separadas, porque o dinheiro pode cair antes de a recepção
 * checar a data e a confirmação pode ser dada por telefone antes de o Pix
 * aparecer no extrato. O argumento era bom e continua existindo — virou a
 * caixa "não confirmar ainda" (`confirmarAoReceber: false`).
 *
 * O que o separava das duas coisas cobrava caro no caso comum: a recepção
 * lançava o pagamento, ia embora, e o hóspede ficava sem confirmação nenhuma
 * porque ninguém apertou o segundo botão. O passo seguinte do fluxo nasce
 * deste: confirmar dispara a confirmação por escrito E a ficha de registro.
 *
 * Duas guardas, cada uma com razão própria:
 *
 *  - **Só a partir de `pre_reserva`.** `aguardando_aprovacao` quer dizer
 *    desconto acima do limite do balcão, esperando Gerente ou Proprietário.
 *    Confirmar ali por causa de um Pix passaria por cima de quem decide.
 *  - **Só `tipo: "sinal"`.** Saldo, extra e reembolso não confirmam nada.
 *
 * A confirmação vai na MESMA transação: ou o pagamento e a confirmação
 * entram juntos, ou nenhum dos dois. Um pagamento gravado com a reserva ainda
 * pendente é o estado que a recepção não tem como distinguir de "o Pix não
 * caiu".
 */
export async function registrarPagamento(
  tx: Tx,
  anfitriaoId: string,
  dados: DadosDoPagamento,
) {
  if (!Number.isInteger(dados.valorCentavos) || dados.valorCentavos === 0) {
    throw new Error("Valor do pagamento tem de ser inteiro em centavos e não zero.");
  }
  if (dados.tipo === "reembolso" && dados.valorCentavos > 0) {
    throw new Error("Reembolso entra com valor negativo.");
  }
  if (dados.tipo !== "reembolso" && dados.valorCentavos < 0) {
    throw new Error("Só reembolso entra com valor negativo.");
  }

  const [criado] = await tx
    .insert(pagamento)
    .values({
      anfitriaoId,
      reservaId: dados.reservaId,
      tipo: dados.tipo,
      metodo: dados.metodo,
      valorCentavos: dados.valorCentavos,
      data: dados.data,
      comprovante: dados.comprovante ?? null,
      observacao: dados.observacao ?? null,
    })
    .returning();

  if (!criado) throw new Error("Não foi possível lançar o pagamento.");

  await auditar(tx, {
    anfitriaoId,
    entidade: "pagamento",
    entidadeId: criado.id,
    acao: "lancou",
    valorDepois: {
      reservaId: dados.reservaId,
      tipo: dados.tipo,
      metodo: dados.metodo,
      valorCentavos: dados.valorCentavos,
      data: dados.data,
    },
    autor: dados.autor,
  });

  if (dados.tipo === "sinal" && dados.confirmarAoReceber !== false) {
    const [r] = await tx
      .select({ status: reserva.status })
      .from(reserva)
      .where(eq(reserva.id, dados.reservaId))
      .limit(1);

    if (r?.status === "pre_reserva") {
      await mudarStatus(tx, anfitriaoId, dados.reservaId, "confirmada", {
        autor: dados.autor,
        motivo: "sinal recebido",
      });
    }
  }

  return criado;
}

// ---------------------------------------------------------------------------
// Mudança de status
// ---------------------------------------------------------------------------

export type ResultadoDaMudanca = {
  status: StatusReserva;
  noitesLiberadas: boolean;
  devolucaoCentavos?: number;
};

/**
 * Move a reserva de status, com os efeitos de cada passagem.
 *
 * Um ponto só de entrada para todas as mudanças, porque cada passagem tem
 * consequência — liberar noites, gerar token de FNRH, avisar o hóspede — e
 * espalhar isso por várias funções é como uma delas acaba esquecendo um
 * efeito.
 */
export async function mudarStatus(
  tx: Tx,
  anfitriaoId: string,
  reservaId: string,
  novo: StatusReserva,
  contexto: { autor: Autor; motivo?: string; hojeNaCasa?: Noite },
): Promise<ResultadoDaMudanca> {
  const [atual] = await tx
    .select()
    .from(reserva)
    .where(eq(reserva.id, reservaId))
    .limit(1);
  if (!atual) throw new Error("Reserva não encontrada.");

  const de = atual.status as StatusReserva;
  exigirTransicao(de, novo);

  const liberar = seguraNoites(de) && !seguraNoites(novo);

  let devolucaoCentavos: number | undefined;
  if (novo === "cancelada") {
    devolucaoCentavos = await calcularDevolucao(tx, atual, contexto.hojeNaCasa);
  }

  await tx
    .update(reserva)
    .set({
      status: novo,
      atualizadoEm: new Date(),
      ...(novo === "confirmada" ? { expiraEm: null } : {}),
      ...(novo === "cancelada" || novo === "no_show"
        ? { canceladaEm: new Date(), motivoCancelamento: contexto.motivo ?? null }
        : {}),
      ...(novo === "confirmada" && !atual.fnrhToken
        ? {
            fnrhToken: randomBytes(24).toString("base64url"),
            fnrhExpiraEm: new Date(Date.now() + 60 * 24 * 60 * 60_000),
          }
        : {}),
    })
    .where(eq(reserva.id, reservaId));

  if (liberar) {
    await liberarNoitesPorOrigem(tx, "reserva", reservaId);
  }

  if (novo === "confirmada") {
    await avisarConfirmacao(tx, anfitriaoId, reservaId);

    /*
      A ficha sai junto, e não num botão depois.

      A mensagem de confirmação prometia "antes da chegada enviaremos o link da
      ficha de registro" — e quem cumpria a promessa era alguém lembrando de
      clicar. A ficha é obrigatória por lei e trava o check-in; depender de
      memória para mandá-la é deixar o hóspede chegar na portaria sem ela.

      Seguro de chamar aqui: `enviarLinkDaFnrh` reaproveita o token quando
      ainda vale, e quando o hóspede não tem e-mail nem telefone ela
      simplesmente não enfileira nada, sem lançar. Se lançasse, derrubaria a
      confirmação inteira por falta de um contato.
    */
    await enviarLinkDaFnrh(tx, anfitriaoId, reservaId, contexto.autor);
  }

  // Só `cancelada`, nunca `no_show`: quem não apareceu não cancelou nada, e
  // mandar a ele uma confirmação de cancelamento é dar notícia errada do
  // próprio dinheiro.
  if (novo === "cancelada") {
    await avisarCancelamento(tx, anfitriaoId, reservaId, devolucaoCentavos ?? 0);
  }

  await auditar(tx, {
    anfitriaoId,
    entidade: "reserva",
    entidadeId: reservaId,
    acao: `mudou_para_${novo}`,
    valorAntes: { status: de },
    valorDepois: { status: novo, motivo: contexto.motivo ?? null },
    autor: contexto.autor,
  });

  return { status: novo, noitesLiberadas: liberar, devolucaoCentavos };
}

async function calcularDevolucao(
  tx: Tx,
  r: typeof reserva.$inferSelect,
  hoje?: Noite,
): Promise<number> {
  const politica = await buscarPoliticaPadrao(tx);
  if (!politica || !hoje) return 0;

  const pagos = await tx
    .select()
    .from(pagamento)
    .where(eq(pagamento.reservaId, r.id));
  const pagoCentavos = pagos.reduce((s, p) => s + p.valorCentavos, 0);
  if (pagoCentavos <= 0) return 0;

  const { devolverCentavos } = devolucaoAoCancelar(
    politica.faixas,
    diferencaEmDias(hoje, r.entrada),
    pagoCentavos,
  );
  return devolverCentavos;
}

async function avisarConfirmacao(tx: Tx, anfitriaoId: string, reservaId: string) {
  const [r] = await tx.select().from(reserva).where(eq(reserva.id, reservaId)).limit(1);
  if (!r) return;

  const [titular] = await tx
    .select()
    .from(hospede)
    .where(eq(hospede.id, r.hospedeId))
    .limit(1);
  const propriedade = await buscarPropriedade(tx);

  const dados = {
    codigo: r.codigo,
    nomeHospede: titular?.nome ?? "hóspede",
    entrada: r.entrada,
    saida: r.saida,
    noites: noitesDaEstadia(r.entrada, r.saida).length,
    totalCentavos: r.totalCentavos,
    sinalCentavos: r.sinalCentavos,
    checkin: propriedade.checkinPadrao.slice(0, 5),
    checkout: propriedade.checkoutPadrao.slice(0, 5),
    nomeDaCasa: propriedade.nome,
  };

  const paraHospede = reservaConfirmadaParaHospede(dados);
  const paraAnfitriao = reservaConfirmadaParaAnfitriao(dados);
  const base = {
    anfitriaoId,
    evento: "reserva.confirmada" as const,
    referenciaTipo: "reserva",
    referenciaId: reservaId,
  };

  await enfileirar(tx, [
    ...(titular?.email
      ? [{ ...base, canal: "email" as const, paraQuem: "hospede" as const, destinatario: titular.email, nomeDestinatario: titular.nome, ...paraHospede }]
      : []),
    ...(titular?.telefone
      ? [{ ...base, canal: "whatsapp" as const, paraQuem: "hospede" as const, destinatario: apenasDigitos(titular.telefone), nomeDestinatario: titular.nome, assunto: null, corpo: paraHospede.corpo }]
      : []),
    ...(propriedade.emailContato
      ? [{ ...base, canal: "email" as const, paraQuem: "anfitriao" as const, destinatario: propriedade.emailContato, nomeDestinatario: propriedade.nome, ...paraAnfitriao }]
      : []),
    ...(propriedade.whatsappContato
      ? [{ ...base, canal: "whatsapp" as const, paraQuem: "anfitriao" as const, destinatario: apenasDigitos(propriedade.whatsappContato), nomeDestinatario: propriedade.nome, assunto: null, corpo: paraAnfitriao.corpo }]
      : []),
  ]);
}

/**
 * Confirma o cancelamento por escrito, para os dois lados.
 *
 * Cancelamento sem confirmação escrita é a origem do "mas eu cancelei" três
 * meses depois — e quem fica sem prova é sempre o hóspede, que não tem
 * sistema nenhum do lado dele.
 *
 * Sem guarda de "já avisei": `cancelada` é estado final, e a tabela de
 * transições não deixa sair dele. Não há como passar por aqui duas vezes.
 */
async function avisarCancelamento(
  tx: Tx,
  anfitriaoId: string,
  reservaId: string,
  devolucaoCentavos: number,
) {
  const [r] = await tx
    .select()
    .from(reserva)
    .where(eq(reserva.id, reservaId))
    .limit(1);
  if (!r) return;

  const [titular] = await tx
    .select()
    .from(hospede)
    .where(eq(hospede.id, r.hospedeId))
    .limit(1);
  const propriedade = await buscarPropriedade(tx);

  const pagos = await tx
    .select()
    .from(pagamento)
    .where(eq(pagamento.reservaId, reservaId));

  const dados = {
    codigo: r.codigo,
    nome: titular?.nome ?? "hóspede",
    entrada: r.entrada,
    saida: r.saida,
    devolucaoCentavos,
    pagoCentavos: pagos.reduce((soma, p) => soma + p.valorCentavos, 0),
    nomeDaCasa: propriedade.nome,
  };

  const paraHospede = reservaCanceladaParaHospede(dados);
  const paraAnfitriao = reservaCanceladaParaAnfitriao(dados);
  const base = {
    anfitriaoId,
    evento: "reserva.cancelada" as const,
    referenciaTipo: "reserva",
    referenciaId: reservaId,
  };

  await enfileirar(tx, [
    ...(titular?.email
      ? [{ ...base, canal: "email" as const, paraQuem: "hospede" as const, destinatario: titular.email, nomeDestinatario: titular.nome, ...paraHospede }]
      : []),
    ...(titular?.telefone
      ? [{ ...base, canal: "whatsapp" as const, paraQuem: "hospede" as const, destinatario: apenasDigitos(titular.telefone), nomeDestinatario: titular.nome, assunto: null, corpo: paraHospede.corpo }]
      : []),
    ...(propriedade.emailContato
      ? [{ ...base, canal: "email" as const, paraQuem: "anfitriao" as const, destinatario: propriedade.emailContato, nomeDestinatario: propriedade.nome, ...paraAnfitriao }]
      : []),
    ...(propriedade.whatsappContato
      ? [{ ...base, canal: "whatsapp" as const, paraQuem: "anfitriao" as const, destinatario: apenasDigitos(propriedade.whatsappContato), nomeDestinatario: propriedade.nome, assunto: null, corpo: paraAnfitriao.corpo }]
      : []),
  ]);
}

export { NoiteIndisponivelError };

// ---------------------------------------------------------------------------
// Pedidos (solicitações)
// ---------------------------------------------------------------------------

export type MudancaDoPedido = {
  /** Nota interna de quem mexeu. Não vai para o hóspede. */
  motivo?: string | null;
  /** Avisar quem pediu. Só vale ao descartar, e só se houver contato. */
  avisarHospede?: boolean;
};

/**
 * Move um pedido entre os estados.
 *
 * Antes disto o painel alcançava UM dos quatro estados do enum —
 * `convertida`, escrito de dentro de `criarReserva`. Não havia como marcar um
 * pedido como respondido nem descartá-lo, então um pedido que não virasse
 * reserva ficava aberto para sempre.
 *
 * O MOTIVO é acrescentado à observação, nunca por cima: o campo guarda o que
 * o hóspede escreveu no site, e sobrescrever isso apagaria a única coisa que
 * ele disse por conta própria.
 *
 * O aviso ao hóspede é opcional e por decisão de quem descarta — recusa é
 * conversa, e o painel traz o WhatsApp ao lado do botão. Quando pedido, sai
 * pelos canais em que o pedido trouxe contato, como já acontece quando ele
 * chega.
 */
export async function mudarStatusDoPedido(
  tx: Tx,
  anfitriaoId: string,
  id: string,
  novo: StatusSolicitacao,
  mudanca: MudancaDoPedido,
  autor: Autor,
): Promise<typeof solicitacao.$inferSelect> {
  const [antes] = await tx
    .select()
    .from(solicitacao)
    .where(and(eq(solicitacao.anfitriaoId, anfitriaoId), eq(solicitacao.id, id)))
    .limit(1);
  if (!antes) throw new Error("Pedido não encontrado.");

  exigirTransicaoDeSolicitacao(antes.status as StatusSolicitacao, novo);

  const motivo = mudanca.motivo?.trim();
  const observacao = motivo
    ? [antes.observacao, notaDaCasa(novo, motivo)].filter(Boolean).join("\n")
    : antes.observacao;

  const [depois] = await tx
    .update(solicitacao)
    .set({ status: novo, observacao, atualizadoEm: new Date() })
    .where(and(eq(solicitacao.anfitriaoId, anfitriaoId), eq(solicitacao.id, id)))
    .returning();

  if (novo === "descartada" && mudanca.avisarHospede) {
    const propriedade = await buscarPropriedade(tx);
    const texto = solicitacaoDescartadaParaHospede({
      codigo: antes.codigo,
      nome: antes.nome,
      entrada: antes.entrada,
      saida: antes.saida,
      noites: noitesDaEstadia(antes.entrada, antes.saida).length,
      adultos: antes.adultos,
      criancas: antes.criancas,
      totalCotadoCentavos: antes.totalCotadoCentavos,
      telefone: antes.telefone,
      email: antes.email,
      observacao: antes.observacao,
      nomeDaCasa: propriedade.nome,
    });

    await enfileirar(tx, [
      ...(antes.email
        ? [
            {
              anfitriaoId,
              canal: "email" as const,
              paraQuem: "hospede" as const,
              destinatario: antes.email,
              nomeDestinatario: antes.nome,
              ...texto,
              evento: "solicitacao.descartada" as const,
              referenciaTipo: "solicitacao",
              referenciaId: antes.id,
            },
          ]
        : []),
      ...(antes.telefone
        ? [
            {
              anfitriaoId,
              canal: "whatsapp" as const,
              paraQuem: "hospede" as const,
              destinatario: apenasDigitos(antes.telefone),
              nomeDestinatario: antes.nome,
              assunto: null,
              corpo: texto.corpo,
              evento: "solicitacao.descartada" as const,
              referenciaTipo: "solicitacao",
              referenciaId: antes.id,
            },
          ]
        : []),
    ]);
  }

  await auditar(tx, {
    anfitriaoId,
    entidade: "solicitacao",
    entidadeId: id,
    acao: novo === "descartada" ? "descartou" : "mudou_status",
    autor,
    valorAntes: { status: antes.status },
    valorDepois: {
      status: novo,
      ...(motivo ? { motivo } : {}),
      ...(mudanca.avisarHospede ? { avisouHospede: true } : {}),
    },
  });

  return depois!;
}

/**
 * Apaga uma reserva lançada por engano.
 *
 * Não é cancelamento. Cancelar é um fato do negócio: o hóspede desistiu, a
 * política calcula a devolução, e a reserva fica no histórico contando o que
 * houve. Apagar é para o que NUNCA foi reserva — um teste, um clique errado,
 * uma duplicata. Engano não é histórico, e uma linha de engano no calendário
 * segura uma data que a casa poderia vender.
 *
 * É a mesma regra que já vale para despesa: "lançada por engano é engano, não
 * histórico: a linha some do relatório. O que não some é a decisão de
 * apagá-la."
 *
 * Existe porque `concluida` e `cancelada` são estados finais, sem transição
 * de saída: uma reserva de teste levada até o fim do fluxo ficava presa,
 * segurando noites, sem nada no painel que a tirasse de lá.
 *
 * RECUSA quando há pagamento. Dinheiro que se moveu não é engano: apagar
 * apagaria o lançamento do caixa junto, e o fechamento do mês passaria a
 * mentir. Para esses casos existe o cancelamento, que calcula a devolução.
 */
export async function apagarReserva(
  tx: Tx,
  anfitriaoId: string,
  reservaId: string,
  motivo: string,
  autor: Autor,
  opcoes: { apagarPagamentos?: boolean } = {},
): Promise<{
  codigo: string;
  noitesLiberadas: number;
  pagamentosApagados: number;
  centavosApagados: number;
}> {
  const [alvo] = await tx
    .select()
    .from(reserva)
    .where(and(eq(reserva.anfitriaoId, anfitriaoId), eq(reserva.id, reservaId)))
    .limit(1);
  if (!alvo) throw new Error("Reserva não encontrada.");

  const texto = motivo.trim();
  if (texto.length < 3) {
    throw new Error("Diga por que está apagando. Fica na auditoria.");
  }

  /*
    Pagamento é a trava, não o impedimento.

    Dinheiro que entrou não costuma ser engano: apagar tira o lançamento do
    caixa junto, e o fechamento do mês passa a mostrar menos receita do que
    mostrava. Por isso a recusa é o padrão.

    Mas recusar e pronto construiria outro beco sem saída — que é justamente o
    problema que esta função veio resolver. Uma reserva de TESTE tem pagamento
    de teste, e quem é dono da casa tem de conseguir limpá-la. Então quem
    chama pode insistir, e aí o painel mostra quanto sai do caixa ANTES de
    apagar, e a auditoria guarda o valor.
  */
  const lancados = await tx
    .select({ valorCentavos: pagamento.valorCentavos })
    .from(pagamento)
    .where(eq(pagamento.reservaId, reservaId));
  const quantos = lancados.length;
  const centavos = lancados.reduce((soma, p) => soma + p.valorCentavos, 0);

  if (quantos > 0 && !opcoes.apagarPagamentos) {
    throw new Error(
      `Esta reserva tem ${quantos} ${quantos === 1 ? "pagamento lançado" : "pagamentos lançados"}, ` +
        `somando ${(centavos / 100).toFixed(2).replace(".", ",")} reais. ` +
        "Apagar tira esse valor do caixa e muda o fechamento do mês. Se a " +
        "reserva foi de verdade, use o cancelamento, que calcula a devolução. " +
        "Se foi teste, confirme que quer apagar os pagamentos junto.",
    );
  }

  /*
    A auditoria vem primeiro por leitura, não por necessidade: tudo aqui roda
    numa transação só, e `alvo` já está em memória, então registrar depois do
    delete daria no mesmo. Mutei para conferir, e o teste não acusou — o
    comentário anterior dizia que a linha não existiria mais para ser lida, e
    isso era falso.
  */
  await auditar(tx, {
    anfitriaoId,
    entidade: "reserva",
    entidadeId: reservaId,
    acao: "apagou",
    autor,
    valorAntes: {
      codigo: alvo.codigo,
      status: alvo.status,
      entrada: alvo.entrada,
      saida: alvo.saida,
      totalCentavos: alvo.totalCentavos,
    },
    valorDepois: {
      motivo: texto,
      ...(quantos > 0
        ? { pagamentosApagados: quantos, centavosApagados: centavos }
        : {}),
    },
  });

  const noites = await liberarNoitesPorOrigem(tx, "reserva", reservaId);

  /*
    Despesa e conversa PERDEM O VÍNCULO em vez de sumir.

    A despesa é dinheiro que a casa gastou — existe mesmo que a reserva não
    devesse existir, e apagá-la junto mexeria no fechamento do mês de quem
    nada tem a ver com o engano. A conversa é registro do que a RIIA falou
    com alguém, e isso aconteceu.

    Pelas portas dos módulos, e não pelas tabelas: `despesa` é do módulo
    Despesas e `conversa` é do módulo RIIA, e a regra de fronteira proíbe ler
    o schema de outro módulo daqui.
  */
  await desvincularDespesasDaReserva(tx, anfitriaoId, reservaId);
  await desvincularConversasDaReserva(tx, anfitriaoId, reservaId);

  // Estas são do próprio módulo e só existem por causa da reserva.
  if (quantos > 0) {
    await tx.delete(pagamento).where(eq(pagamento.reservaId, reservaId));
  }
  await tx.delete(acompanhante).where(eq(acompanhante.reservaId, reservaId));
  await tx.delete(reservaExtra).where(eq(reservaExtra.reservaId, reservaId));
  await tx.delete(reserva).where(eq(reserva.id, reservaId));

  return {
    codigo: alvo.codigo,
    noitesLiberadas: noites,
    pagamentosApagados: quantos,
    centavosApagados: centavos,
  };
}
