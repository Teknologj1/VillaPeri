import { config } from "dotenv";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { conectar } from "./conectar";

import {
  anfitriao,
  assinatura,
  perfil,
  permissao,
  plano,
  propriedade,
  tipoAcomodacao,
  unidade,
} from "@/modules/anfitriao/schema";

import { regraEstadia } from "@/modules/calendario/schema";
import {
  CASA,
  COMODIDADES as GRUPOS_COMODIDADES,
  PERGUNTAS_FREQUENTES,
  PIRENOPOLIS,
  PRECOS,
  REGRAS_DA_CASA,
  SUITES,
} from "@/modules/conteudo";
import { baseConhecimento } from "@/modules/riia/schema";
import { feriadosNoPeriodo, periodosEspeciais } from "@/modules/tarifas/feriados";
import {
  feriado,
  politicaCancelamento,
  regraTarifa,
} from "@/modules/tarifas/schema";

import * as schema from "./schema";

config({ path: [".env.local", ".env"], quiet: true });

/**
 * Seed roda com o papel de migração (BYPASSRLS). Precisa: a primeira linha de
 * `anfitriao` é quem define o contexto que as políticas de RLS leem, então não
 * há contexto para definir antes dela existir.
 */
const url = process.env.DATABASE_URL_MIGRATOR;
if (!url) {
  throw new Error(
    "O seed precisa de DATABASE_URL_MIGRATOR (papel villaperi_owner).\n" +
      "Com a conexão da aplicação ele falharia na primeira inserção, por RLS.",
  );
}

const cliente = conectar(url, { max: 1 });
const db = drizzle(cliente, { schema });

// ---------------------------------------------------------------------------
// Planos
// ---------------------------------------------------------------------------

/** Percentuais em pontos-base: 10% = 1000. Mensalidade em centavos. */
const PLANOS = [
  { nome: "Própria", comissaoPontosBase: 0, mensalidadeCentavos: 0 },
  { nome: "Gratuito", comissaoPontosBase: 1000, mensalidadeCentavos: 0 },
  { nome: "Profissional", comissaoPontosBase: 700, mensalidadeCentavos: 4990 },
  { nome: "Premium", comissaoPontosBase: 500, mensalidadeCentavos: 9990 },
] as const;

// ---------------------------------------------------------------------------
// Matriz de perfis
// ---------------------------------------------------------------------------

type Nivel = "nenhum" | "ver" | "lancar" | "editar";
type Modulo = (typeof MODULOS)[number];

const MODULOS = [
  "calendario",
  "tarifas",
  "reservas",
  "hospedes",
  "checkin",
  "limpeza",
  "enxoval",
  "despesas",
  "relatorios",
  "usuarios",
  "auditoria",
] as const;

/**
 * A matriz de perfis da especificação, transcrita. E = editar, V = ver,
 * — = nenhum. As ressalvas que lá aparecem entre parênteses viram a coluna
 * `observacao`, para que a regra não se perca ao virar código.
 */
const MATRIZ: Record<
  string,
  {
    descontoMaximoPontosBase: number;
    exigeDoisFatores: boolean;
    permissoes: Partial<Record<Modulo, [Nivel, string?]>>;
  }
> = {
  Proprietário: {
    descontoMaximoPontosBase: 10_000, // 100%: decide preço e dinheiro
    exigeDoisFatores: true, // obrigatório, pela especificação
    permissoes: {
      calendario: ["editar"],
      tarifas: ["editar"],
      reservas: ["editar"],
      hospedes: ["editar"],
      checkin: ["editar"],
      limpeza: ["editar"],
      enxoval: ["editar"],
      despesas: ["editar"],
      relatorios: ["ver"],
      usuarios: ["editar"],
      auditoria: ["ver"],
    },
  },
  Gerente: {
    descontoMaximoPontosBase: 10_000, // aprova desconto da recepção
    exigeDoisFatores: false,
    permissoes: {
      calendario: ["editar"],
      tarifas: ["ver"],
      reservas: ["editar"],
      hospedes: ["editar"],
      checkin: ["editar"],
      limpeza: ["editar"],
      enxoval: ["editar"],
      despesas: ["editar"],
      relatorios: ["ver"],
      usuarios: ["nenhum"],
      auditoria: ["nenhum"],
    },
  },
  Recepção: {
    // Acima disto a reserva fica "aguardando aprovação". Valor inicial;
    // o proprietário ajusta.
    descontoMaximoPontosBase: 1_000, // 10%
    exigeDoisFatores: false,
    permissoes: {
      calendario: ["ver"],
      tarifas: ["ver"],
      reservas: ["editar", "Desconto até o limite do perfil"],
      hospedes: ["editar"],
      checkin: ["editar"],
      limpeza: ["ver"],
      enxoval: ["ver"],
      despesas: ["lancar"],
      relatorios: ["nenhum"],
      usuarios: ["nenhum"],
      auditoria: ["nenhum"],
    },
  },
  Governança: {
    descontoMaximoPontosBase: 0,
    exigeDoisFatores: false,
    permissoes: {
      // "Governança nunca vê valores nem contatos. Vê apenas
      //  'Quarto 3: saída hoje, troca completa de enxoval'."
      calendario: ["ver", "Só a ocupação do dia: sem valores e sem contatos"],
      tarifas: ["nenhum"],
      reservas: ["nenhum"],
      hospedes: ["nenhum"],
      checkin: ["nenhum"],
      limpeza: ["editar"],
      enxoval: ["editar", "Movimentações de enxoval"],
      despesas: ["nenhum"],
      relatorios: ["nenhum"],
      usuarios: ["nenhum"],
      auditoria: ["nenhum"],
    },
  },
  Financeiro: {
    descontoMaximoPontosBase: 0,
    exigeDoisFatores: false,
    permissoes: {
      calendario: ["ver"],
      tarifas: ["ver"],
      reservas: ["ver"],
      hospedes: ["ver", "Sem o documento do hóspede (LGPD)"],
      checkin: ["nenhum"],
      limpeza: ["nenhum"],
      enxoval: ["ver"],
      despesas: ["editar"],
      relatorios: ["ver"],
      usuarios: ["nenhum"],
      auditoria: ["nenhum"],
    },
  },
};

// ---------------------------------------------------------------------------
// A casa
// ---------------------------------------------------------------------------

/**
 * A Villa Peri é **uma** acomodação, não três.
 *
 * O anúncio diz "Locada INTEIRA e EXCLUSIVA para uma ÚNICA reserva": as três
 * suítes são cômodos de uma casa que se aluga fechada, não quartos vendidos
 * em separado. Por isso existe um tipo e uma unidade — e é sobre essa unidade
 * que a chave única `(unidade, noite)` protege o calendário.
 *
 * A diferença não é cosmética: com três unidades, o sistema aceitaria três
 * reservas simultâneas para a mesma casa.
 *
 * Os dados da casa vêm do módulo Conteúdo, que é a fonte única: o site e o
 * banco liam cópias separadas das mesmas listas, e duas cópias divergem.
 */

/** O banco guarda uma lista só; o site agrupa por seção. */
const COMODIDADES = GRUPOS_COMODIDADES.flatMap((g) => g.itens);

const DESCRICAO = CASA.descricao.join("\n\n");

const TARIFA = {
  semanaCentavos: PRECOS.diariaSemanaCentavos,
  fimDeSemanaCentavos: PRECOS.diariaFimDeSemanaCentavos,
  feriadoCentavos: PRECOS.diariaFeriadoCentavos,
  especialCentavos: PRECOS.diariaEspecialCentavos,
  pessoaExtraCentavos: PRECOS.pessoaAdicionalCentavos,
  /** Criança de 5 a 9 anos paga meia; de 10 em diante, valor de adulto. */
  criancaCentavos: Math.round(PRECOS.pessoaAdicionalCentavos / 2),
  sinalPontosBase: PRECOS.sinalPercentual * 100,
} as const;

const OCUPACAO_BASE = PRECOS.ocupacaoBase;

const ESTADIA = {
  minimoNoites: PRECOS.minimoNoites,
  minimoNoitesFeriado: PRECOS.minimoNoitesFeriado,
  checkin: "14:00",
  checkout: "12:00",
} as const;

/**
 * "Devolução no mínimo uma semana antes, salvo caso de força maior."
 *
 * Uma faixa só: com 7 dias ou mais devolve tudo; abaixo disso, nada. Força
 * maior não vira faixa porque não é prazo — é exceção que alguém decide, e
 * entra como devolução manual registrada na reserva.
 */

const FAIXAS_CANCELAMENTO = [{ diasAntes: 7, percentualPontosBase: 10_000 }];

// ---------------------------------------------------------------------------

async function semear() {
  console.log("Semeando planos…");
  for (const p of PLANOS) {
    const existente = await db
      .select()
      .from(plano)
      .where(eq(plano.nome, p.nome))
      .limit(1);
    if (existente.length === 0) {
      await db.insert(plano).values(p);
    }
  }

  const [planoPropria] = await db
    .select()
    .from(plano)
    .where(eq(plano.nome, "Própria"))
    .limit(1);
  if (!planoPropria) throw new Error('Plano "Própria" não foi criado.');

  console.log("Semeando a Villa Peri…");
  let [villaPeri] = await db
    .select()
    .from(anfitriao)
    .where(eq(anfitriao.nome, "Villa Peri"))
    .limit(1);

  if (!villaPeri) {
    [villaPeri] = await db
      .insert(anfitriao)
      .values({ nome: "Villa Peri", status: "ativa" })
      .returning();
  }
  if (!villaPeri) throw new Error("Não foi possível criar o anfitrião.");

  const assinaturas = await db
    .select()
    .from(assinatura)
    .where(eq(assinatura.anfitriaoId, villaPeri.id))
    .limit(1);
  if (assinaturas.length === 0) {
    await db.insert(assinatura).values({
      anfitriaoId: villaPeri.id,
      planoId: planoPropria.id,
      inicio: new Date().toISOString().slice(0, 10),
      ciclo: "mensal",
      statusCobranca: "ativa",
    });
  }

  let [prop] = await db
    .select()
    .from(propriedade)
    .where(eq(propriedade.anfitriaoId, villaPeri.id))
    .limit(1);
  if (!prop) {
    [prop] = await db
      .insert(propriedade)
      .values({
        anfitriaoId: villaPeri.id,
        nome: "Villa Peri",
        endereco: "Jardim Santa Bárbara",
        cidade: "Pirenópolis",
        uf: "GO",
        fuso: "America/Sao_Paulo",
        moeda: "BRL",
        regrasDaCasa: REGRAS_DA_CASA,
      })
      .returning();
  }
  if (!prop) throw new Error("Não foi possível criar a propriedade.");

  // Idempotente: atualiza as regras mesmo se a propriedade já existia.
  await db
    .update(propriedade)
    .set({ regrasDaCasa: REGRAS_DA_CASA })
    .where(eq(propriedade.id, prop.id));

  console.log("Semeando a casa…");
  const camas = SUITES.reduce((n, s) => n + s.camasCasal + s.camasSolteiro, 0);
  const capacidadeDasSuites = SUITES.reduce((n, s) => n + s.capacidade, 0);

  let [tipo] = await db
    .select()
    .from(tipoAcomodacao)
    .where(eq(tipoAcomodacao.slug, "casa-inteira"))
    .limit(1);

  if (!tipo) {
    [tipo] = await db
      .insert(tipoAcomodacao)
      .values({
        anfitriaoId: villaPeri.id,
        propriedadeId: prop.id,
        nome: "Villa Peri — casa inteira",
        slug: "casa-inteira",
        descricao: DESCRICAO,
        // 11 é o número do anúncio. As três suítes somam 10 camas-pessoa;
        // ver a nota no fim deste arquivo.
        capacidade: 11,
        quartos: SUITES.length,
        camas,
        banheiros: 3,
        // Por ocupação: um casal não paga o mesmo que onze pessoas numa casa
        // alugada inteira. O valor por pessoa adicional entra com a tabela de
        // tarifas.
        modoPreco: "ocupacao",
        ocupacaoBase: OCUPACAO_BASE,
        comodidades: COMODIDADES,
        fotos: [],
      })
      .returning();
  }
  if (!tipo) throw new Error("Não foi possível criar o tipo de acomodação.");

  // Reaplica a configuração a cada execução. Sem isto o seed é insert-only:
  // mudar uma constante aqui não chega ao banco porque a linha já existe, e o
  // valor antigo segue valendo sem ninguém perceber — foi o que aconteceu com
  // a ocupação base.
  [tipo] = await db
    .update(tipoAcomodacao)
    .set({
      descricao: DESCRICAO,
      capacidade: 11,
      quartos: SUITES.length,
      camas,
      banheiros: 3,
      modoPreco: "ocupacao",
      ocupacaoBase: OCUPACAO_BASE,
      idadeMinimaCrianca: 5,
      idadeMaximaCrianca: 9,
      comodidades: COMODIDADES,
    })
    .where(eq(tipoAcomodacao.id, tipo.id))
    .returning();
  if (!tipo) throw new Error("Falha ao atualizar o tipo de acomodação.");

  const unidades = await db
    .select()
    .from(unidade)
    .where(eq(unidade.tipoId, tipo.id))
    .limit(1);
  if (unidades.length === 0) {
    // UMA unidade: a casa se aluga fechada. Com três, o sistema aceitaria
    // três reservas simultâneas para a mesma casa.
    await db.insert(unidade).values({
      anfitriaoId: villaPeri.id,
      tipoId: tipo.id,
      nome: "Villa Peri",
    });
  }
  const [aUnidade] = await db
    .select()
    .from(unidade)
    .where(eq(unidade.tipoId, tipo.id))
    .limit(1);
  if (!aUnidade) throw new Error("Não foi possível criar a unidade.");

  console.log("Semeando os quartos…");
  /*
    Os quartos saem de SUITES, que é onde as camas já estavam declaradas para
    o site. Repetir as camas aqui criaria dois lugares para manter em
    sincronia, e o segundo envelheceria calado.

    Camas confirmadas pelo proprietário em 30/11/2026: as duas suítes térreas
    com uma cama de casal e uma de solteiro cada, e a Suíte 03 — o chalé de
    dois andares — com duas de casal mais uma de solteiro no mezanino.

      (1+1) + (1+1) + (2+1) = 7 camas
      3 + 3 + 5 = 11 pessoas

    Fecha com a capacidade do anúncio. Daqui sai o kit de enxoval, por
    derivação: as camas são CADASTRO, e o proprietário as corrige na tela de
    enxoval sem ninguém mexer em arquivo nenhum.
  */
  for (const [i, s] of SUITES.entries()) {
    await db
      .insert(schema.quarto)
      .values({
        anfitriaoId: villaPeri.id,
        unidadeId: aUnidade.id,
        // Na rotina a governança diz "a suíte do mezanino", não "Suíte 03".
        nome: s.apelido ? `${s.nome} — ${s.apelido}` : s.nome,
        camasCasal: s.camasCasal,
        camasSolteiro: s.camasSolteiro,
        banheiros: 1,
        ordem: i + 1,
      })
      // Idempotente, e NÃO sobrescreve: se o proprietário já corrigiu as camas
      // na tela, rodar o seed de novo não pode desfazer a correção dele.
      .onConflictDoNothing();
  }

  console.log("Semeando os feriados nacionais…");
  const ANO = new Date().getUTCFullYear();
  const feriadosGerados = feriadosNoPeriodo(ANO, ANO + 4);
  const feriadosNovos = await db
    .insert(feriado)
    .values(
      feriadosGerados.map((f) => ({
        anfitriaoId: villaPeri.id,
        data: f.data,
        nome: f.nome,
        ambito: f.ambito,
      })),
    )
    .onConflictDoNothing()
    .returning({ id: feriado.id });

  console.log("Semeando tarifas, regras de estadia e cancelamento…");

  // Horários, sinal e pets ficam na propriedade; idempotente de propósito,
  // para o seed poder rodar de novo depois de o proprietário mudar um valor.
  await db
    .update(propriedade)
    .set({
      checkinPadrao: ESTADIA.checkin,
      checkoutPadrao: ESTADIA.checkout,
      sinalPontosBase: TARIFA.sinalPontosBase,
      aceitaPets: false,
      // Para onde vão os avisos de pedido e de reserva confirmada. Vêm do
      // ambiente só para semear; depois o proprietário troca pelo painel,
      // porque é dado do anfitrião e não configuração de deploy.
      emailContato: process.env.EMAIL_ANFITRIAO ?? null,
      whatsappContato: process.env.NEXT_PUBLIC_WHATSAPP ?? null,
    })
    .where(eq(propriedade.id, prop.id));

  const tarifas = [
    {
      nome: "Diária padrão",
      nivel: "padrao" as const,
      precoSemanaCentavos: TARIFA.semanaCentavos,
      precoFimDeSemanaCentavos: TARIFA.fimDeSemanaCentavos,
      valorPessoaExtraCentavos: TARIFA.pessoaExtraCentavos,
      valorCriancaCentavos: TARIFA.criancaCentavos,
    },
    {
      // Vale em qualquer noite que a tabela de feriados marcar, inclusive os
      // móveis. Preço fixo, não ajuste percentual, porque foi assim que o
      // proprietário informou.
      nome: "Feriado",
      nivel: "feriado" as const,
      precoFixoCentavos: TARIFA.feriadoCentavos,
      valorPessoaExtraCentavos: TARIFA.pessoaExtraCentavos,
      valorCriancaCentavos: TARIFA.criancaCentavos,
    },
  ];

  for (const t of tarifas) {
    const existente = await db
      .select()
      .from(regraTarifa)
      .where(eq(regraTarifa.nome, t.nome))
      .limit(1);
    if (existente.length === 0) {
      await db
        .insert(regraTarifa)
        .values({ anfitriaoId: villaPeri.id, propriedadeId: prop.id, ...t });
    }
  }

  // Réveillon e Carnaval: nível "especial", que vence o de feriado na pilha
  // de preços. Uma regra por período e por ano, porque a vigência de cada
  // regra é um intervalo só — e o Carnaval muda de data todo ano.
  let especiaisNovas = 0;
  for (let ano = ANO; ano <= ANO + 4; ano++) {
    for (const periodo of periodosEspeciais(ano)) {
      const existente = await db
        .select()
        .from(regraTarifa)
        .where(eq(regraTarifa.nome, periodo.nome))
        .limit(1);
      if (existente.length > 0) continue;

      await db.insert(regraTarifa).values({
        anfitriaoId: villaPeri.id,
        propriedadeId: prop.id,
        nome: periodo.nome,
        nivel: "especial",
        vigenciaInicio: periodo.inicio,
        vigenciaFim: periodo.fim,
        precoFixoCentavos: TARIFA.especialCentavos,
        valorPessoaExtraCentavos: TARIFA.pessoaExtraCentavos,
        valorCriancaCentavos: TARIFA.criancaCentavos,
        prioridade: 10,
      });
      especiaisNovas++;
    }
  }

  const regrasEstadia = [
    {
      nome: "Mínimo de noites",
      minimoDiarias: ESTADIA.minimoNoites,
      somenteEmFeriado: false,
      prioridade: 0,
    },
    {
      nome: "Feriado prolongado",
      minimoDiarias: ESTADIA.minimoNoitesFeriado,
      somenteEmFeriado: true,
      prioridade: 10,
    },
  ];

  for (const r of regrasEstadia) {
    const existente = await db
      .select()
      .from(regraEstadia)
      .where(eq(regraEstadia.nome, r.nome))
      .limit(1);
    if (existente.length === 0) {
      await db
        .insert(regraEstadia)
        .values({ anfitriaoId: villaPeri.id, propriedadeId: prop.id, ...r });
    }
  }

  const politicas = await db
    .select()
    .from(politicaCancelamento)
    .where(eq(politicaCancelamento.nome, "Padrão"))
    .limit(1);
  if (politicas.length === 0) {
    await db.insert(politicaCancelamento).values({
      anfitriaoId: villaPeri.id,
      nome: "Padrão",
      faixas: FAIXAS_CANCELAMENTO,
      padrao: true,
    });
  }

  console.log("Semeando os cinco perfis e a matriz de permissões…");
  for (const [nome, cfg] of Object.entries(MATRIZ)) {
    let [p] = await db
      .select()
      .from(perfil)
      .where(eq(perfil.nome, nome))
      .limit(1);

    if (!p) {
      [p] = await db
        .insert(perfil)
        .values({
          anfitriaoId: villaPeri.id,
          nome,
          sistema: true,
          descontoMaximoPontosBase: cfg.descontoMaximoPontosBase,
          exigeDoisFatores: cfg.exigeDoisFatores,
        })
        .returning();
    }
    if (!p) throw new Error(`Não foi possível criar o perfil ${nome}.`);

    for (const modulo of MODULOS) {
      const celula = cfg.permissoes[modulo] ?? (["nenhum"] as [Nivel]);
      await db
        .insert(permissao)
        .values({
          anfitriaoId: villaPeri.id,
          perfilId: p.id,
          modulo,
          nivel: celula[0],
          observacao: celula[1] ?? null,
        })
        .onConflictDoNothing();
    }
  }

  // -------------------------------------------------------------------------
  // Base de conhecimento: o que a RIIA responde, e o site também
  // -------------------------------------------------------------------------
  //
  // Uma fonte só para os dois é o que impede a secretária de IA dizer uma
  // coisa e o site outra sobre o mesmo assunto — e o hóspede descobrir a
  // diferença na hora da reclamação. O conteúdo nasce do módulo Conteúdo, que
  // já alimenta as páginas; o proprietário edita depois pelo painel.

  const conhecimento: {
    tema: "politica" | "passeio" | "como_chegar" | "pergunta_frequente" | "a_casa";
    titulo: string;
    texto: string;
    termos: string[];
  }[] = [
    {
      tema: "a_casa",
      titulo: "A casa é locada inteira",
      /*
        Diz NÃO alugamos quarto avulso, e não só "locada inteira".

        Em 28/12/2026 uma cliente perguntou "não tem uma menor?" — queria um
        quarto em vez da casa. A RIIA tinha este item na mão, acabara de lê-lo
        inteiro, e respondeu com o de berço e cama extra. "Locada inteira"
        responde a pergunta "divido com estranhos?"; não responde "tem opção
        menor?", que é outra pergunta e a que o hóspede de fato faz.

        Os termos de busca seguem a mesma lição: "menor", "parte da casa" e
        "diária por quarto" são as palavras do hóspede, não as nossas.
      */
      texto:
        `A ${CASA.nome} é locada INTEIRA e exclusiva para uma única reserva. ` +
        "Não dividimos a casa entre grupos e NÃO alugamos quarto ou suíte " +
        "avulsa: não há diária por quarto, nem opção menor. Quem reserva " +
        `leva a casa toda — ${CASA.quartos} suítes, ${CASA.camas} camas e ` +
        `${CASA.banheiros} banheiros, com quintal, piscina e cozinha só do ` +
        `seu grupo, para até ${CASA.capacidade} hóspedes. Um casal sozinho ` +
        "paga a casa inteira.",
      termos: [
        "quarto",
        "suite",
        "dividir",
        "sozinho",
        "grupo",
        "casa inteira",
        "menor",
        "so um quarto",
        "parte da casa",
        "diaria por quarto",
        "avulso",
      ],
    },
    {
      tema: "politica" as const,
      titulo: "Saída antecipada",
      texto:
        "Se o hóspede decidir ir embora antes da data marcada, a estadia é " +
        "cobrada por inteiro. A devolução depende de cancelar com " +
        "antecedência — pela política, no mínimo uma semana antes, salvo caso " +
        "de força maior. Quem já está hospedado e decide sair antes não entra " +
        "nesse prazo. As noites não usadas são liberadas no calendário, para " +
        "a casa poder voltar a vender.",
      termos: [
        "sair",
        "embora",
        "antes",
        "antecipada",
        "desistir",
        "devolucao",
        "reembolso",
        "estorno",
      ],
    },
    {
      tema: "politica" as const,
      titulo: "Remarcar datas",
      texto:
        "Dá para remarcar: o sistema confere se as novas datas estão livres e " +
        "dentro das regras, recalcula pelo preço do dia da alteração e cobra " +
        "ou credita a diferença. Mudar para um feriado custa o feriado. Quem " +
        "remarca fala com a recepção.",
      termos: ["remarcar", "mudar", "trocar", "adiar", "data", "alterar"],
    },
    // -- A casa ------------------------------------------------------------
    {
      tema: "a_casa" as const,
      titulo: "As suítes e as camas",
      texto:
        SUITES.map(
          (q) =>
            `${q.nome}${q.apelido ? ` (${q.apelido})` : ""}: ${q.descricao} ` +
            `Acomoda ${q.capacidade} ${q.capacidade === 1 ? "pessoa" : "pessoas"}.`,
        ).join(" ") +
        ` No total são ${CASA.quartos} suítes, ${CASA.camas} camas e ` +
        `${CASA.banheiros} banheiros, para até ${CASA.capacidade} hóspedes.`,
      termos: ["suite", "quarto", "cama", "casal", "solteiro", "mezanino", "dormir"],
    },
    {
      tema: "a_casa" as const,
      titulo: "Piscina e área externa",
      texto:
        "Piscina privativa com aquecimento solar, quintal privado totalmente " +
        "cercado, churrasqueira com pia e bancada, fogão caipira a lenha, " +
        "área de jantar ao ar livre, varandas com redes, espreguiçadeiras e " +
        "guarda-sol. A Villa é bem arborizada, o que deixa o ambiente mais " +
        "fresco.",
      termos: ["piscina", "aquecida", "quintal", "churrasqueira", "varanda", "rede", "area externa"],
    },
    {
      tema: "a_casa" as const,
      titulo: "A cozinha",
      texto:
        "Cozinha completa equipada: geladeira e frigobar, cooktop e forno " +
        "elétrico, airfryer, grill e sanduicheira, cafeteira com coador, " +
        "liquidificador e espremedor de laranja, panela elétrica de arroz e " +
        "chaleira elétrica, pratos, talheres e taças de vinho, mesa de " +
        "jantar e cooler térmico para uso dos hóspedes.",
      termos: ["cozinha", "fogao", "geladeira", "cafeteira", "panela", "louca", "prato", "cozinhar"],
    },
    {
      tema: "a_casa" as const,
      titulo: "Conforto e clima",
      texto:
        "Wi-Fi e conexão Ethernet, TV de 32 polegadas, ventilador de teto, " +
        "lareira interna, água quente e chuveiro externo. Ar-condicionado " +
        "split na Suíte 02; as outras duas suítes têm ventilador de teto.",
      termos: ["wifi", "internet", "tv", "ar condicionado", "ventilador", "lareira", "frio", "calor"],
    },
    {
      tema: "a_casa" as const,
      titulo: "Chegada, garagem e segurança",
      texto:
        "Garagem para 4 carros, sombreada, mais estacionamento gratuito na " +
        "rua. Portão automático e casa murada, com entrada independente para " +
        "cada suíte e extintor de incêndio. O anfitrião recebe você.",
      termos: ["garagem", "carro", "estacionar", "vaga", "portao", "seguranca", "chegada"],
    },
    {
      tema: "a_casa" as const,
      titulo: "O que já vem na casa",
      texto:
        "Roupas de cama e banho são fornecidas. A casa tem máquina de lavar, " +
        "ferro de passar e varal, e guarda-volumes para quem chega cedo ou " +
        "sai tarde.",
      termos: ["toalha", "lencol", "roupa de cama", "maquina de lavar", "ferro", "mala", "bagagem"],
    },

    // -- Políticas ----------------------------------------------------------
    {
      tema: "politica" as const,
      titulo: "Horários de entrada e saída",
      texto:
        `Check-in a partir das ${CASA.checkin} e check-out até as ` +
        `${CASA.checkout}. Quem chega mais cedo ou sai mais tarde pode deixar ` +
        "a bagagem no guarda-volumes da casa.",
      termos: ["checkin", "check-in", "checkout", "check-out", "horario", "chegar", "sair", "entrada"],
    },
    {
      tema: "politica" as const,
      titulo: "Mínimo de noites",
      texto:
        `A estadia mínima é de ${ESTADIA.minimoNoites} noites, e de ` +
        `${ESTADIA.minimoNoitesFeriado} noites em feriados. Quando as datas ` +
        "pedidas não alcançam o mínimo, o sistema diz qual é o mínimo daquele " +
        "período e sugere datas próximas que cabem.",
      termos: ["minimo", "noites", "uma noite", "final de semana", "feriado", "diaria"],
    },
    {
      tema: "politica" as const,
      titulo: "Sinal e pagamento",
      texto:
        `A reserva é confirmada com um sinal de ${TARIFA.sinalPontosBase / 100}% ` +
        "do total. O saldo é pago conforme combinado com a recepção. A " +
        "pré-reserva segura as datas por um prazo curto; passado o prazo sem " +
        "o sinal, as noites voltam ao calendário.",
      termos: ["sinal", "entrada", "pagamento", "pagar", "pix", "deposito", "reservar"],
    },
    {
      tema: "politica" as const,
      titulo: "Cancelamento e devolução",
      texto:
        `Cancelando com pelo menos ${PRECOS.diasParaCancelar} dias de ` +
        "antecedência, a devolução é integral. Dentro desse prazo, a " +
        "devolução segue a política de cancelamento da reserva, que o sistema " +
        "calcula e informa antes de confirmar qualquer pedido.",
      termos: ["cancelar", "cancelamento", "devolucao", "reembolso", "desistir", "estorno"],
    },
    {
      tema: "politica" as const,
      titulo: "Crianças",
      texto:
        `Crianças de ${PRECOS.idadeMinimaCrianca} a ${PRECOS.idadeMaximaCrianca} anos pagam ` +
        `meia. Abaixo de ${PRECOS.idadeMinimaCrianca} anos é cortesia: não paga e não ` +
        "conta como pessoa adicional.",
      termos: ["crianca", "filho", "bebe", "menor", "idade", "meia"],
    },
    {
      tema: "politica" as const,
      titulo: "Pessoas além da ocupação base",
      texto:
        `O preço inclui até ${OCUPACAO_BASE} pessoas. Cada pessoa além disso ` +
        `custa R$ ${(TARIFA.pessoaExtraCentavos / 100).toFixed(2).replace(".", ",")} ` +
        `por noite, até o limite de ${CASA.capacidade} hóspedes.`,
      termos: ["pessoa", "adicional", "extra", "quantas pessoas", "acompanhante", "cabe"],
    },
    {
      tema: "politica" as const,
      titulo: "Animais de estimação",
      texto:
        "A casa não aceita animais de estimação. Recebemos com frequência a " +
        "visita de animais silvestres, principalmente micos, e pedimos que " +
        "não sejam alimentados.",
      termos: ["pet", "cachorro", "gato", "animal", "cao", "bicho"],
    },

    // -- Perguntas frequentes ----------------------------------------------
    {
      tema: "pergunta_frequente" as const,
      titulo: "Dá para fazer churrasco?",
      texto:
        "Sim: a casa tem churrasqueira com pia e bancada, fogão caipira a " +
        "lenha e área de jantar ao ar livre. Vale só para as pessoas da " +
        "reserva — não é permitido churrasco ou festa com gente além da " +
        "contratada na hospedagem.",
      termos: ["churrasco", "churrasqueira", "grelha", "fogao caipira", "assar"],
    },
    {
      tema: "pergunta_frequente" as const,
      titulo: "A piscina é aquecida?",
      texto:
        "A piscina é privativa e tem aquecimento solar, então a temperatura " +
        "acompanha o sol dos dias anteriores. Em dias seguidos de céu aberto " +
        "ela fica bem agradável; depois de uma sequência de dias nublados ou " +
        "frios, esfria.",
      termos: ["piscina", "aquecida", "aquecimento", "quente", "fria", "solar"],
    },
    {
      tema: "pergunta_frequente" as const,
      titulo: "Precisa de carro?",
      texto:
        "Ajuda bastante. A casa fica no Jardim Santa Bárbara, a seis minutos " +
        "de carro do Centro Histórico, e a maioria das cachoeiras está a menos " +
        "de 30 minutos. Há garagem para 4 carros, sombreada, e estacionamento " +
        "gratuito na rua.",
      termos: ["carro", "uber", "taxi", "transporte", "longe", "perto", "distancia"],
    },
    {
      tema: "pergunta_frequente" as const,
      titulo: "A casa é dividida com outros hóspedes?",
      texto:
        "Não. A casa é locada inteira e exclusiva para uma única reserva, com " +
        "quintal, piscina e cozinha só do seu grupo.",
      termos: ["dividir", "compartilhar", "outros hospedes", "exclusiva", "sozinho", "privativa"],
    },

    // As sete que o proprietário respondeu, vindas de `conteudo/casa.ts`
    // como todo fato da casa. Quatro são negativas, e é por isso que valem:
    // sem elas a assistente não achava nada, deduzia que talvez tivesse, e
    // quem precisava de berço só descobria na chegada.
    ...PERGUNTAS_FREQUENTES,

    ...PIRENOPOLIS.map((item) => ({
      tema:
        item.titulo === "Como chegar"
          ? ("como_chegar" as const)
          : ("passeio" as const),
      titulo: item.titulo,
      texto: item.texto,
      termos: item.titulo.toLowerCase().split(/\s+/),
    })),
    ...REGRAS_DA_CASA.map((regra, i) => ({
      tema: "politica" as const,
      titulo: `Regra da casa ${i + 1}`,
      texto: regra,
      termos: ["regra", "barulho", "festa", "som", "mico", "silencio"],
    })),
  ];

  let conhecimentoNovo = 0;
  for (const [i, item] of conhecimento.entries()) {
    const resultado = await db
      .insert(baseConhecimento)
      .values({
        anfitriaoId: villaPeri.id,
        tema: item.tema,
        titulo: item.titulo,
        texto: item.texto,
        termos: item.termos,
        ordem: i,
      })
      .onConflictDoNothing()
      .returning();
    conhecimentoNovo += resultado.length;
  }

  console.log("\nPronto:");
  console.log(`  anfitrião    Villa Peri (${villaPeri.id})`);
  console.log(`  plano        Própria, 0% de comissão, sem mensalidade`);
  console.log(`  perfis       ${Object.keys(MATRIZ).join(", ")}`);
  console.log(
    `  acomodação   casa inteira, 1 unidade, ${tipo.capacidade} hóspedes, ` +
      `${tipo.quartos} suítes, ${tipo.camas} camas, ${tipo.banheiros} banheiros`,
  );
  console.log(`  comodidades  ${COMODIDADES.length} itens`);
  console.log(
    `  feriados     ${feriadosGerados.length} nacionais de ${ANO} a ${ANO + 4}` +
      ` (${feriadosNovos.length} novos)`,
  );

  console.log(
    `  quartos      ${SUITES.length} suítes, ${camas} camas, ` +
      `${capacidadeDasSuites} pessoas (o kit de enxoval é derivado daqui)`,
  );

  /*
    As suítes têm de somar a capacidade anunciada. Até 30/11/2026 somavam 10
    contra 11 do anúncio, e a diferença era exatamente a cama de solteiro do
    mezanino, que faltava no cadastro. Se esta nota voltar a aparecer, é
    porque alguém mexeu numa das duas pontas e deixou a outra atrás.
  */
  if (capacidadeDasSuites !== tipo.capacidade) {
    console.log(
      `\n  ATENÇÃO: as suítes em conteudo/casa.ts somam ${capacidadeDasSuites} pessoas e a\n` +
        `  capacidade cadastrada é ${tipo.capacidade}. Uma das duas está errada.`,
    );
  }

  console.log(
    `  tarifa       semana R$ ${(TARIFA.semanaCentavos / 100).toFixed(2)} · ` +
      `fim de semana R$ ${(TARIFA.fimDeSemanaCentavos / 100).toFixed(2)} · ` +
      `feriado R$ ${(TARIFA.feriadoCentavos / 100).toFixed(2)}`,
  );
  console.log(
    `  especiais    R$ ${(TARIFA.especialCentavos / 100).toFixed(2)} em réveillon e Carnaval, ` +
      `${ANO} a ${ANO + 4} (${especiaisNovas} novas)`,
  );
  console.log(
    `  por pessoa   R$ ${(TARIFA.pessoaExtraCentavos / 100).toFixed(2)} além da ocupação base ` +
      `(${tipo.ocupacaoBase}); criança de ${tipo.idadeMinimaCrianca} a ${tipo.idadeMaximaCrianca} anos paga meia`,
  );
  console.log(
    `  estadia      mínimo ${ESTADIA.minimoNoites} noites, ${ESTADIA.minimoNoitesFeriado} em feriado · ` +
      `check-in ${ESTADIA.checkin}, check-out ${ESTADIA.checkout} · sinal ${TARIFA.sinalPontosBase / 100}%`,
  );
  console.log(
    `  conhecimento ${conhecimento.length} itens para a RIIA e o site ` +
      `(${conhecimentoNovo} novos)`,
  );

}

semear()
  .then(() => cliente.end())
  .catch(async (erro) => {
    console.error(erro);
    await cliente.end();
    process.exit(1);
  });
