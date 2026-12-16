import { and, desc, eq, gt, gte, ilike, inArray, lt, lte, or, sql } from "drizzle-orm";

import type { Tx } from "@/db/tenant";
import { type Noite, somarDias } from "@/lib/data";

import {
  acessoDadoPessoal,
  acompanhante,
  hospede,
  pagamento,
  reserva,
  solicitacao,
} from "./schema";
import {
  type Etapa,
  ETAPAS_ABERTAS,
  etapaDaReserva,
  etapaDoPedido,
} from "./etapas";
import {
  STATUS_QUE_OCUPARAM,
  type StatusReserva,
  type StatusSolicitacao,
  TODOS_OS_STATUS,
  seguraNoites,
} from "./status";

/**
 * As leituras que o painel faz.
 *
 * Ficam aqui, e não nas páginas, porque as tabelas são do módulo: quem está
 * fora pergunta, não lê. Separadas de `service.ts` porque lá mora o que MUDA
 * o mundo — e misturar as duas coisas acaba com uma consulta chamada dentro de
 * uma transação de escrita por engano.
 */

/**
 * Quanto já entrou, por reserva.
 *
 * Subconsulta e não laço: a lista mostra o saldo de cada linha, e perguntar
 * uma vez por reserva transformaria uma tela em dezenas de idas ao banco.
 *
 * `reserva.id` do lado de fora é escrito à mão, e NÃO interpolado como
 * `${reserva.id}`. O Drizzle só qualifica a coluna quando a consulta tem mais
 * de uma tabela: numa consulta de tabela única ele emite `"id"` puro, que
 * dentro desta subconsulta resolve para a coluna `id` de `pagamento` — a
 * comparação vira `p.reserva_id = p.id`, nunca verdadeira, e o saldo sai
 * zero em toda linha. Sem erro, sem aviso, só o número errado na tela.
 */
const pagoPorReserva = sql<number>`coalesce((
  select sum(p.valor_centavos)::int
  from ${pagamento} p
  where p.reserva_id = reserva.id
), 0)`;

/**
 * A projeção da lista, num lugar só.
 *
 * Cinco telas mostram reservas em linha; escrever as colunas em cada uma é
 * como uma delas acaba sem o campo que as outras ganharam depois.
 */
const COLUNAS_DA_LISTA = {
  id: reserva.id,
  codigo: reserva.codigo,
  status: reserva.status,
  canal: reserva.canal,
  entrada: reserva.entrada,
  saida: reserva.saida,
  adultos: reserva.adultos,
  criancas: reserva.criancas,
  totalCentavos: reserva.totalCentavos,
  sinalCentavos: reserva.sinalCentavos,
  pagoCentavos: pagoPorReserva,
  hospedeId: hospede.id,
  hospedeNome: hospede.nome,
  hospedeTelefone: hospede.telefone,
  unidadeId: reserva.unidadeId,
  fnrhStatus: reserva.fnrhStatus,
  horarioChegada: reserva.horarioChegada,
  expiraEm: reserva.expiraEm,
  criadoEm: reserva.criadoEm,
} as const;

export type ReservaDaLista = {
  id: string;
  codigo: string;
  status: StatusReserva;
  canal: string;
  entrada: Noite;
  saida: Noite;
  adultos: number;
  criancas: number;
  totalCentavos: number;
  sinalCentavos: number;
  pagoCentavos: number;
  hospedeId: string;
  hospedeNome: string;
  hospedeTelefone: string | null;
  unidadeId: string;
  fnrhStatus: string;
  horarioChegada: string | null;
  expiraEm: Date | null;
  criadoEm: Date;
};

/** Os status em que a reserva ainda conta como ocupação real da casa. */
const STATUS_ATIVOS = TODOS_OS_STATUS.filter(seguraNoites);

/** O começo de toda consulta de lista: reserva + titular. */
function consultaBase(tx: Tx) {
  return tx
    .select(COLUNAS_DA_LISTA)
    .from(reserva)
    .innerJoin(hospede, eq(hospede.id, reserva.hospedeId));
}

export type FiltroDeReservas = {
  /** Vazio ou ausente = todos os status. */
  status?: StatusReserva[];
  /** Reservas que TOCAM este intervalo, mesmo que comecem antes dele. */
  de?: Noite;
  ate?: Noite;
  /** Nome do hóspede ou código da reserva. */
  busca?: string;
  limite?: number;
};

export async function listarReservas(
  tx: Tx,
  filtro: FiltroDeReservas = {},
): Promise<ReservaDaLista[]> {
  const condicoes = [];

  if (filtro.status?.length) {
    condicoes.push(inArray(reserva.status, filtro.status));
  }

  // Sobreposição de intervalos, não "começa dentro": uma estadia de 28/12 a
  // 03/01 aparece em dezembro E em janeiro, porque em ambos os meses há
  // hóspede na casa. Filtrar pela data de entrada esconderia metade dela.
  if (filtro.de) condicoes.push(gt(reserva.saida, filtro.de));
  if (filtro.ate) condicoes.push(lt(reserva.entrada, filtro.ate));

  if (filtro.busca?.trim()) {
    const termo = `%${filtro.busca.trim()}%`;
    condicoes.push(or(ilike(hospede.nome, termo), ilike(reserva.codigo, termo)));
  }

  return consultaBase(tx)
    .where(condicoes.length ? and(...condicoes) : undefined)
    .orderBy(desc(reserva.entrada))
    .limit(filtro.limite ?? 200) as Promise<ReservaDaLista[]>;
}

// ---------------------------------------------------------------------------
// A ficha
// ---------------------------------------------------------------------------

export type ReservaCompleta = {
  reserva: typeof reserva.$inferSelect;
  hospede: typeof hospede.$inferSelect;
  acompanhantes: (typeof acompanhante.$inferSelect)[];
  pagamentos: (typeof pagamento.$inferSelect)[];
  pagoCentavos: number;
  solicitacao: typeof solicitacao.$inferSelect | null;
};

/**
 * A ficha inteira, pelo código — o da reserva ou o do pedido que a originou.
 *
 * Pelo código e não pelo id porque é o que a pessoa tem na mão: está no
 * e-mail do hóspede, na conversa do WhatsApp e no papel da portaria. A URL
 * fica legível e o atendente consegue digitá-la.
 *
 * Aceita os DOIS prefixos porque o hóspede não sabe que são dois sistemas. O
 * `R-` é o código da reserva, e é o que vai na confirmação, no Pix, na ficha
 * e no contrato. O `VP-` é o do pedido, e foi o que muita gente recebeu antes
 * de o pedido virar pré-reserva na hora — está no "recebemos seu pedido" que
 * ficou no WhatsApp dela.
 *
 * Quem digitava o `VP-` ouvia "não encontrei", tendo reserva: em produção há
 * pedidos `convertida` exatamente nessa situação. O pedido guarda o elo pelo
 * `solicitacaoId` da reserva, então resolver é uma consulta, não adivinhação.
 *
 * Isto NÃO afrouxa a identificação de ninguém: devolve a mesma ficha, e quem
 * chama continua conferindo o telefone do titular. Um `VP-` cujo pedido nunca
 * virou reserva segue sem resposta, porque reserva não há.
 */
export async function buscarReservaPorCodigo(
  tx: Tx,
  codigo: string,
): Promise<ReservaCompleta | null> {
  const procurado = codigo.trim().toUpperCase();

  const [linha] = await tx
    .select()
    .from(reserva)
    .where(eq(reserva.codigo, procurado))
    .limit(1);
  if (linha) return montarFicha(tx, linha);

  const [pedido] = await tx
    .select({ id: solicitacao.id })
    .from(solicitacao)
    .where(eq(solicitacao.codigo, procurado))
    .limit(1);
  if (!pedido) return null;

  const [daSolicitacao] = await tx
    .select()
    .from(reserva)
    .where(eq(reserva.solicitacaoId, pedido.id))
    .limit(1);
  return daSolicitacao ? montarFicha(tx, daSolicitacao) : null;
}

export async function buscarReservaPorId(
  tx: Tx,
  id: string,
): Promise<ReservaCompleta | null> {
  const [linha] = await tx
    .select()
    .from(reserva)
    .where(eq(reserva.id, id))
    .limit(1);
  return linha ? montarFicha(tx, linha) : null;
}

async function montarFicha(
  tx: Tx,
  linha: typeof reserva.$inferSelect,
): Promise<ReservaCompleta> {
  const [titulares, acompanhantes, pagamentos, pedido] = await Promise.all([
    tx.select().from(hospede).where(eq(hospede.id, linha.hospedeId)).limit(1),
    tx.select().from(acompanhante).where(eq(acompanhante.reservaId, linha.id)),
    tx
      .select()
      .from(pagamento)
      .where(eq(pagamento.reservaId, linha.id))
      .orderBy(pagamento.data),
    linha.solicitacaoId
      ? tx
          .select()
          .from(solicitacao)
          .where(eq(solicitacao.id, linha.solicitacaoId))
          .limit(1)
      : Promise.resolve([]),
  ]);

  const titular = titulares[0];
  if (!titular) throw new Error("Reserva sem ficha de hóspede.");

  return {
    reserva: linha,
    hospede: titular,
    acompanhantes,
    pagamentos,
    pagoCentavos: pagamentos.reduce((s, p) => s + p.valorCentavos, 0),
    solicitacao: pedido[0] ?? null,
  };
}

// ---------------------------------------------------------------------------
// Ocupação do dia, sem dado pessoal
// ---------------------------------------------------------------------------

export type OcupacaoDoDia = {
  unidadeId: string;
  /** Pessoas que saem hoje. `null` quando ninguém sai. */
  pessoasQueSaem: number | null;
  /** Pessoas que chegam hoje. `null` quando ninguém chega. */
  pessoasQueChegam: number | null;
};

/**
 * Quem sai e quem chega, por unidade, SEM dizer quem.
 *
 * Existe para a governança. A matriz de perfis diz que ela "nunca vê valores
 * nem contatos; vê apenas 'Quarto 3: saída hoje, troca completa de enxoval'"
 * — e a forma de garantir isso não é a tela lembrar de esconder, é o dado
 * nunca sair daqui.
 *
 * `hojeNaCasa` devolveria a mesma informação, mas junto com nome, telefone e
 * valores. Passar aquela estrutura pelo módulo de limpeza significaria o dado
 * pessoal atravessar código que não tem nada que vê-lo, e depender de todo
 * mapeamento futuro lembrar de descartá-lo. Esta função corta na origem.
 *
 * A contagem de pessoas fica porque é o que dimensiona o enxoval, e não
 * identifica ninguém.
 *
 * A saída é consultada por `saida = dia`, e não por noite ocupada: a noite de
 * 14 a 15 pertence ao dia 14, então no dia da saída o hóspede não tem noite
 * nenhuma. É a mesma armadilha de `hojeNaCasa`.
 */
export async function ocupacaoDoDia(
  tx: Tx,
  dia: Noite,
): Promise<OcupacaoDoDia[]> {
  const pessoas = sql<number>`(${reserva.adultos} + ${reserva.criancas})::int`;

  const [saidas, chegadas] = await Promise.all([
    tx
      .select({ unidadeId: reserva.unidadeId, pessoas })
      .from(reserva)
      .where(and(eq(reserva.saida, dia), inArray(reserva.status, STATUS_QUE_OCUPARAM))),
    tx
      .select({ unidadeId: reserva.unidadeId, pessoas })
      .from(reserva)
      .where(and(eq(reserva.entrada, dia), inArray(reserva.status, STATUS_QUE_OCUPARAM))),
  ]);

  const mapa = new Map<string, OcupacaoDoDia>();
  const pegar = (id: string) => {
    let o = mapa.get(id);
    if (!o) {
      o = { unidadeId: id, pessoasQueSaem: null, pessoasQueChegam: null };
      mapa.set(id, o);
    }
    return o;
  };
  for (const r of saidas) pegar(r.unidadeId).pessoasQueSaem = r.pessoas;
  for (const r of chegadas) pegar(r.unidadeId).pessoasQueChegam = r.pessoas;

  return [...mapa.values()];
}

// ---------------------------------------------------------------------------
// Hoje na casa
// ---------------------------------------------------------------------------

export type HojeNaCasa = {
  chegadas: ReservaDaLista[];
  saidas: ReservaDaLista[];
  naCasa: ReservaDaLista[];
};

/**
 * O que a portaria precisa saber do dia.
 *
 * `hoje` vem de fora, de `hojeNaPropriedade()`, e nunca de `now()` do banco:
 * o servidor roda em UTC, e depois das 21h em Brasília ele já virou o dia — a
 * lista mostraria as chegadas de amanhã como se fossem de hoje.
 *
 * "Na casa" exclui quem chega e quem sai hoje, que já aparecem nas outras
 * duas listas: são três grupos de AÇÃO distintos, não o mesmo nome três vezes.
 *
 * A saída é a única que não se acha por noite ocupada: a noite de 14 a 15
 * pertence ao dia 14, então no dia da saída o hóspede não tem noite nenhuma.
 * É por isso que ela é consultada por `saida = hoje`, e não pelo intervalo.
 */
export async function hojeNaCasa(tx: Tx, hoje: Noite): Promise<HojeNaCasa> {
  const amanha = somarDias(hoje, 1);

  const [doDia, saidas] = await Promise.all([
    listarReservas(tx, { status: STATUS_ATIVOS, de: hoje, ate: amanha }),
    consultaBase(tx).where(
      and(
        eq(reserva.saida, hoje),
        inArray(reserva.status, ["confirmada", "hospedado", "concluida"]),
      ),
    ) as Promise<ReservaDaLista[]>,
  ]);

  // `doDia` são as reservas que têm a NOITE de hoje. Quem sai hoje não tem
  // nenhuma, então já está fora desta lista pela própria consulta — não é
  // preciso descontá-lo de novo. Basta separar quem chega de quem continua.
  return {
    chegadas: doDia.filter((r) => r.entrada === hoje),
    saidas,
    naCasa: doDia.filter((r) => r.entrada !== hoje),
  };
}

/** Reservas que tocam o intervalo, para montar o calendário do mês. */
export async function reservasNoPeriodo(
  tx: Tx,
  de: Noite,
  ate: Noite,
): Promise<ReservaDaLista[]> {
  return listarReservas(tx, { status: STATUS_ATIVOS, de, ate });
}

/** Reservas que entram a partir de hoje, para a tela inicial. */
export async function proximasChegadas(
  tx: Tx,
  hoje: Noite,
  limite = 5,
): Promise<ReservaDaLista[]> {
  return consultaBase(tx)
    .where(
      and(
        gte(reserva.entrada, hoje),
        inArray(reserva.status, [
          "pre_reserva",
          "aguardando_aprovacao",
          "confirmada",
        ]),
      ),
    )
    .orderBy(reserva.entrada)
    .limit(limite) as Promise<ReservaDaLista[]>;
}

/**
 * As pré-reservas cujo prazo passou.
 *
 * Tratadas como vencidas NA LEITURA, não pela tarefa agendada: cron em
 * serverless tem cota e granularidade, e nenhuma regra de correção pode
 * depender de ele ter rodado no minuto certo.
 */
export async function preReservasVencidas(
  tx: Tx,
  agora: Date = new Date(),
): Promise<(typeof reserva.$inferSelect)[]> {
  return tx
    .select()
    .from(reserva)
    .where(
      and(
        inArray(reserva.status, ["pre_reserva", "aguardando_aprovacao"]),
        lte(reserva.expiraEm, agora),
      ),
    );
}

// ---------------------------------------------------------------------------
// Hóspedes
// ---------------------------------------------------------------------------

export type HospedeDaLista = {
  id: string;
  nome: string;
  telefone: string | null;
  email: string | null;
  cidade: string | null;
  uf: string | null;
  recorrente: boolean;
  estadias: number;
  ultimaSaida: Noite | null;
};

/**
 * O cadastro de hóspedes, com quantas vezes cada um ficou.
 *
 * A contagem usa só estadias que aconteceram ou vão acontecer — cancelada e
 * no-show não contam como visita, senão "hóspede recorrente" passaria a
 * significar "pessoa que já desistiu três vezes".
 */
export async function listarHospedes(
  tx: Tx,
  busca?: string,
  limite = 100,
): Promise<HospedeDaLista[]> {
  const termo = busca?.trim();

  // `hospede.id` escrito à mão, pela mesma razão de `pagoPorReserva`: esta
  // consulta tem uma tabela só, então interpolar daria `"id"` puro, que aqui
  // dentro resolve para `reserva.id` e devolve zero em todo mundo.
  const estadias = sql<number>`coalesce((
    select count(*)::int from ${reserva} r
    where r.hospede_id = hospede.id
      and r.status in ('confirmada','hospedado','concluida')
  ), 0)`;

  const ultimaSaida = sql<string | null>`(
    select max(r.saida) from ${reserva} r
    where r.hospede_id = hospede.id
      and r.status in ('confirmada','hospedado','concluida')
  )`;

  return tx
    .select({
      id: hospede.id,
      nome: hospede.nome,
      telefone: hospede.telefone,
      email: hospede.email,
      cidade: hospede.cidade,
      uf: hospede.uf,
      recorrente: hospede.recorrente,
      estadias,
      ultimaSaida,
    })
    .from(hospede)
    .where(
      termo
        ? or(
            ilike(hospede.nome, `%${termo}%`),
            ilike(hospede.telefone, `%${termo}%`),
            ilike(hospede.email, `%${termo}%`),
          )
        : undefined,
    )
    .orderBy(hospede.nome)
    .limit(limite) as Promise<HospedeDaLista[]>;
}

export type FichaDoHospede = {
  hospede: typeof hospede.$inferSelect;
  reservas: ReservaDaLista[];
};

export async function buscarHospede(
  tx: Tx,
  id: string,
): Promise<FichaDoHospede | null> {
  const [linha] = await tx
    .select()
    .from(hospede)
    .where(eq(hospede.id, id))
    .limit(1);
  if (!linha) return null;

  const reservas = (await consultaBase(tx)
    .where(eq(reserva.hospedeId, id))
    .orderBy(desc(reserva.entrada))) as ReservaDaLista[];

  return { hospede: linha, reservas };
}

/**
 * Registra que alguém abriu uma ficha com dado pessoal.
 *
 * "Cada abertura de ficha é registrada." Em tabela própria, e sempre ANTES de
 * os dados chegarem à tela: registrar depois significa que uma falha no meio
 * do caminho deixa a leitura sem rastro.
 */
export async function registrarAcessoDadoPessoal(
  tx: Tx,
  dados: {
    anfitriaoId: string;
    hospedeId: string;
    usuarioId: string | null;
    motivo?: string;
  },
): Promise<void> {
  await tx.insert(acessoDadoPessoal).values({
    anfitriaoId: dados.anfitriaoId,
    hospedeId: dados.hospedeId,
    usuarioId: dados.usuarioId,
    motivo: dados.motivo ?? null,
  });
}

/** Quem abriu esta ficha, do mais recente para o mais antigo. */
export async function listarAcessosAoHospede(
  tx: Tx,
  hospedeId: string,
  limite = 20,
): Promise<(typeof acessoDadoPessoal.$inferSelect)[]> {
  return tx
    .select()
    .from(acessoDadoPessoal)
    .where(eq(acessoDadoPessoal.hospedeId, hospedeId))
    .orderBy(desc(acessoDadoPessoal.quando))
    .limit(limite);
}

// ---------------------------------------------------------------------------
// Solicitações
// ---------------------------------------------------------------------------

export async function listarSolicitacoes(
  tx: Tx,
  apenasAbertas = true,
  limite = 100,
): Promise<(typeof solicitacao.$inferSelect)[]> {
  return tx
    .select()
    .from(solicitacao)
    .where(
      apenasAbertas
        ? inArray(solicitacao.status, ["nova", "respondida"])
        : undefined,
    )
    .orderBy(desc(solicitacao.criadoEm))
    .limit(limite);
}

// ---------------------------------------------------------------------------
// O fluxo: pedidos e reservas na mesma lista
// ---------------------------------------------------------------------------

/**
 * Uma linha da tela de reservas, venha ela de um pedido ou de uma reserva.
 *
 * As duas tabelas têm formas diferentes e a tela precisa de uma forma só. A
 * união é feita em memória, e não em SQL, de propósito: são no máximo algumas
 * centenas de linhas, e um `union` entre duas tabelas com colunas diferentes
 * exigiria encaixar `null` em cada coluna que falta nos dois lados — SQL que
 * ninguém relê sem medo.
 */
export type ItemDoFluxo = {
  /** De onde veio, porque o cartão mostra coisas diferentes em cada caso. */
  tipo: "pedido" | "reserva";
  id: string;
  codigo: string;
  etapa: Etapa;
  /**
   * O status cru da reserva, que a etapa resume e portanto perde.
   *
   * Existe para `vencida()`, que pergunta pelo status e não pela etapa: ela
   * separa `pre_reserva` de `aguardando_aprovacao`, e a etapa funde as duas em
   * "espera alguém". Derivar de volta a partir da etapa seria inventar.
   */
  statusReserva: StatusReserva | null;
  nome: string;
  telefone: string | null;
  email: string | null;
  entrada: Noite;
  saida: Noite;
  adultos: number;
  criancas: number;
  /** Do pedido vem o valor cotado, que pode não existir; da reserva, o total. */
  totalCentavos: number | null;
  pagoCentavos: number;
  /** Só reserva tem ficha. */
  fnrhStatus: string | null;
  /** `origem` no pedido, `canal` na reserva: a mesma pergunta, dois nomes. */
  origem: string;
  observacao: string | null;
  /** Só pedido: o status cru, para os botões de responder e descartar. */
  statusPedido: StatusSolicitacao | null;
  expiraEm: Date | null;
  criadoEm: Date;
};

export type FiltroDoFluxo = {
  /** Vazio ou ausente = as etapas abertas. */
  etapas?: Etapa[];
  de?: Noite;
  ate?: Noite;
  busca?: string;
};

/**
 * Tudo que está em andamento, numa lista só.
 *
 * Um pedido CONVERTIDO não entra: ele virou reserva, e a reserva já está na
 * lista representando o mesmo atendimento. Mostrar os dois seria a tela
 * contando duas vezes a mesma pessoa — que é metade do motivo de as duas
 * telas terem sido fundidas. Pedido descartado entra, porque esse não tem
 * reserva nenhuma para representá-lo.
 */
export async function listarFluxo(
  tx: Tx,
  filtro: FiltroDoFluxo = {},
): Promise<ItemDoFluxo[]> {
  const etapas = filtro.etapas?.length ? filtro.etapas : ETAPAS_ABERTAS;
  const quer = (e: Etapa) => etapas.includes(e);

  /*
    O filtro de etapa vira filtro de status antes de ir ao banco. Trazer tudo
    e peneirar aqui funcionaria com cem linhas e deixaria de funcionar sem
    aviso na primeira temporada cheia.
  */
  const statusDeReserva = TODOS_OS_STATUS.filter((s) => quer(etapaDaReserva(s)));

  const reservas = statusDeReserva.length
    ? await listarReservas(tx, {
        status: statusDeReserva,
        de: filtro.de,
        ate: filtro.ate,
        busca: filtro.busca,
      })
    : [];

  const statusDePedido = (
    ["nova", "respondida", "descartada"] as StatusSolicitacao[]
  ).filter((s) => quer(etapaDoPedido(s)));

  const condicoes = [];
  if (statusDePedido.length) {
    condicoes.push(inArray(solicitacao.status, statusDePedido));
  }
  if (filtro.de) condicoes.push(gt(solicitacao.saida, filtro.de));
  if (filtro.ate) condicoes.push(lt(solicitacao.entrada, filtro.ate));
  if (filtro.busca?.trim()) {
    const termo = `%${filtro.busca.trim()}%`;
    condicoes.push(
      or(ilike(solicitacao.nome, termo), ilike(solicitacao.codigo, termo)),
    );
  }

  const pedidos = statusDePedido.length
    ? await tx
        .select()
        .from(solicitacao)
        .where(and(...condicoes))
        .orderBy(desc(solicitacao.criadoEm))
        .limit(200)
    : [];

  const itens: ItemDoFluxo[] = [
    ...reservas.map(
      (r): ItemDoFluxo => ({
        tipo: "reserva",
        id: r.id,
        codigo: r.codigo,
        etapa: etapaDaReserva(r.status),
        statusReserva: r.status,
        nome: r.hospedeNome,
        telefone: r.hospedeTelefone,
        email: null,
        entrada: r.entrada,
        saida: r.saida,
        adultos: r.adultos,
        criancas: r.criancas,
        totalCentavos: r.totalCentavos,
        pagoCentavos: r.pagoCentavos,
        fnrhStatus: r.fnrhStatus,
        origem: r.canal,
        observacao: null,
        statusPedido: null,
        expiraEm: r.expiraEm,
        criadoEm: r.criadoEm,
      }),
    ),
    ...pedidos.map(
      (p): ItemDoFluxo => ({
        tipo: "pedido",
        id: p.id,
        codigo: p.codigo,
        etapa: etapaDoPedido(p.status as StatusSolicitacao),
        statusReserva: null,
        nome: p.nome,
        telefone: p.telefone,
        email: p.email,
        entrada: p.entrada,
        saida: p.saida,
        adultos: p.adultos,
        criancas: p.criancas,
        totalCentavos: p.totalCotadoCentavos,
        pagoCentavos: 0,
        fnrhStatus: null,
        origem: p.origem,
        observacao: p.observacao,
        statusPedido: p.status as StatusSolicitacao,
        expiraEm: null,
        criadoEm: p.criadoEm,
      }),
    ),
  ];

  /*
    A ordem: primeiro o que ainda espera alguém, da chegada mais próxima para
    a mais distante; depois o que já está encerrado, do mais recente para o
    mais antigo.

    Duas direções porque são duas perguntas. Na lista aberta, a pergunta é "do
    que eu cuido agora", e quem chega sexta vem antes de quem chega em março.
    Na parte encerrada a pergunta é "o que aconteceu", e aí o que interessa é
    o fim da fila, não o começo.
  */
  const encerrada = (i: ItemDoFluxo) => (i.etapa === "encerrada" ? 1 : 0);
  return itens.sort((a, b) => {
    const porEstado = encerrada(a) - encerrada(b);
    if (porEstado !== 0) return porEstado;
    return encerrada(a) === 1
      ? b.entrada.localeCompare(a.entrada)
      : a.entrada.localeCompare(b.entrada);
  });
}

export async function buscarSolicitacao(
  tx: Tx,
  id: string,
): Promise<typeof solicitacao.$inferSelect | null> {
  const [linha] = await tx
    .select()
    .from(solicitacao)
    .where(eq(solicitacao.id, id))
    .limit(1);
  return linha ?? null;
}

/** Para o aviso de pedidos novos sem resposta na tela inicial. */
export async function contarSolicitacoesAbertas(tx: Tx): Promise<number> {
  const [linha] = await tx
    .select({ total: sql<number>`count(*)::int` })
    .from(solicitacao)
    .where(eq(solicitacao.status, "nova"));
  return linha?.total ?? 0;
}

// ---------------------------------------------------------------------------
// Fechamento do mês
// ---------------------------------------------------------------------------

export type CaixaDoPeriodo = {
  /** Tudo que entrou, sem descontar devolução. */
  entrouCentavos: number;
  /** O que voltou para o hóspede, em módulo (positivo). */
  devolvidoCentavos: number;
  /** Entrou − devolvido. É o número que bate com o extrato. */
  liquidoCentavos: number;
  porTipo: { tipo: string; totalCentavos: number; lancamentos: number }[];
  porMetodo: { metodo: string; totalCentavos: number; lancamentos: number }[];
};

/**
 * O dinheiro que de fato se moveu no período.
 *
 * Regime de CAIXA: o que importa é a data do pagamento, não a da estadia. Uma
 * reserva de réveillon paga em outubro entra no caixa de outubro, e o sinal de
 * uma estadia que só vai acontecer em março já está aqui.
 *
 * Reembolso está gravado com valor NEGATIVO — `registrarPagamento` recusa
 * reembolso positivo —, então a soma simples já é o líquido. É a mesma
 * convenção da devolução em `despesa`.
 */
export async function caixaDoPeriodo(
  tx: Tx,
  de: Noite,
  ate: Noite,
): Promise<CaixaDoPeriodo> {
  const no = and(gte(pagamento.data, de), lte(pagamento.data, ate));
  const total = sql<number>`sum(${pagamento.valorCentavos})::int`;
  const quantos = sql<number>`count(*)::int`;

  const [porTipo, porMetodo] = await Promise.all([
    tx
      .select({ tipo: pagamento.tipo, totalCentavos: total, lancamentos: quantos })
      .from(pagamento)
      .where(no)
      .groupBy(pagamento.tipo),
    tx
      .select({ metodo: pagamento.metodo, totalCentavos: total, lancamentos: quantos })
      .from(pagamento)
      .where(no)
      .groupBy(pagamento.metodo),
  ]);

  let entrouCentavos = 0;
  let devolvidoCentavos = 0;
  for (const l of porTipo) {
    if (l.totalCentavos < 0) devolvidoCentavos += -l.totalCentavos;
    else entrouCentavos += l.totalCentavos;
  }

  return {
    entrouCentavos,
    devolvidoCentavos,
    liquidoCentavos: entrouCentavos - devolvidoCentavos,
    porTipo: porTipo.sort((a, b) => b.totalCentavos - a.totalCentavos),
    porMetodo: porMetodo.sort((a, b) => b.totalCentavos - a.totalCentavos),
  };
}

export type ReservaQueContou = {
  id: string;
  canal: string;
  pessoas: number;
};

/**
 * As reservas que de fato ocuparam a casa no período.
 *
 * Serve para o relatório saber QUAIS noites do calendário contam: o calendário
 * guarda o preço de cada noite, mas não sabe se a reserva que a segurou está
 * confirmada ou é uma pré-reserva que vai expirar.
 *
 * Note `STATUS_QUE_OCUPARAM`, e não `STATUS_ATIVOS`: esta última inclui
 * pré-reserva, porque descreve quem segura noite no calendário — que é outra
 * pergunta.
 */
export async function reservasQueContaramNoPeriodo(
  tx: Tx,
  de: Noite,
  ate: Noite,
): Promise<ReservaQueContou[]> {
  return tx
    .select({
      id: reserva.id,
      canal: reserva.canal,
      pessoas: sql<number>`(${reserva.adultos} + ${reserva.criancas})::int`,
    })
    .from(reserva)
    .where(
      and(
        inArray(reserva.status, STATUS_QUE_OCUPARAM),
        // Qualquer reserva que toque o período: entrou antes e saiu depois
        // também ocupou noites dentro dele.
        lte(reserva.entrada, ate),
        gte(reserva.saida, de),
      ),
    );
}
