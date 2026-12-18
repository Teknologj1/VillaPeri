/**
 * O fluxo inteiro, de ponta a ponta.
 *
 * Os outros testes de integração deste módulo olham cada função de perto. Este
 * olha o encadeamento: o que o pedido do site dispara, o que a pré-reserva
 * manda, o que o sinal confirma e o que a confirmação manda em seguida. É um
 * teste de costura — se alguém desligar um elo, os testes de unidade continuam
 * verdes e só este acusa.
 */
import { config } from "dotenv";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { fecharConexao } from "@/db/client";
import * as schema from "@/db/schema";
import { withTenant } from "@/db/tenant";
import {
  anfitriao,
  propriedade,
  tipoAcomodacao,
  unidade,
} from "@/modules/anfitriao/schema";
import { auditoria } from "@/modules/auditoria/schema";
import { noiteOcupada } from "@/modules/calendario/schema";
import { notificacao } from "@/modules/notificacoes/schema";
import { politicaCancelamento, regraTarifa } from "@/modules/tarifas/schema";

import { formatarReais } from "@/lib/dinheiro";

import { ajustarDesconto } from "./alteracoes";
import { enviarCobrancaAoHospede } from "./lembretes";
import { hospede, pagamento, reserva, solicitacao } from "./schema";
import { listarFluxo } from "./consultas";
import { ETAPAS_ABERTAS } from "./etapas";
import {
  criarReserva,
  criarSolicitacao,
  mudarStatus,
  mudarStatusDoPedido,
  pedirComoPreReserva,
  registrarPagamento,
} from "./service";

config({ path: [".env.local", ".env"], quiet: true });

const clienteOwner = postgres(process.env.DATABASE_URL_MIGRATOR!, { max: 5 });
const dbOwner = drizzle(clienteOwner, { schema });

const NOME = "__teste_fluxo";
const AUTOR = { tipo: "sistema" } as const;
const PIX = "pix@villaperi.teste";

let anfitriaoId: string;
let propriedadeId: string;
let tipoId: string;
let unidadeId: string;

async function limpar() {
  const [a] = await dbOwner
    .select()
    .from(anfitriao)
    .where(eq(anfitriao.nome, NOME))
    .limit(1);
  if (!a) return;
  for (const t of [
    notificacao,
    auditoria,
    noiteOcupada,
    pagamento,
    reserva,
    solicitacao,
    hospede,
    regraTarifa,
    politicaCancelamento,
    unidade,
    tipoAcomodacao,
    propriedade,
  ]) {
    await dbOwner.delete(t).where(eq(t.anfitriaoId, a.id));
  }
  await dbOwner.delete(anfitriao).where(eq(anfitriao.id, a.id));
}

beforeAll(async () => {
  await limpar();

  const [a] = await dbOwner
    .insert(anfitriao)
    .values({ nome: NOME, status: "ativa" })
    .returning();
  anfitriaoId = a!.id;

  const [p] = await dbOwner
    .insert(propriedade)
    .values({
      anfitriaoId,
      nome: "Casa do fluxo",
      sinalPontosBase: 3_000,
      emailContato: "casa@teste.local",
      whatsappContato: "5562900000000",
      chavePix: PIX,
    })
    .returning();
  propriedadeId = p!.id;

  const [t] = await dbOwner
    .insert(tipoAcomodacao)
    .values({
      anfitriaoId,
      propriedadeId,
      nome: "Casa inteira",
      slug: "casa-teste-fluxo",
      capacidade: 11,
      modoPreco: "ocupacao",
      ocupacaoBase: 4,
    })
    .returning();
  tipoId = t!.id;

  const [u] = await dbOwner
    .insert(unidade)
    .values({ anfitriaoId, tipoId, nome: "Casa" })
    .returning();
  unidadeId = u!.id;

  await dbOwner.insert(regraTarifa).values({
    anfitriaoId,
    propriedadeId,
    nome: "Diária padrão",
    nivel: "padrao",
    precoSemanaCentavos: 54_300,
    precoFimDeSemanaCentavos: 75_000,
    valorPessoaExtraCentavos: 11_000,
    valorCriancaCentavos: 5_500,
  });

  await dbOwner.insert(politicaCancelamento).values({
    anfitriaoId,
    nome: "Padrão",
    faixas: [{ diasAntes: 7, percentualPontosBase: 10_000 }],
    padrao: true,
  });
});

beforeEach(async () => {
  for (const t of [notificacao, noiteOcupada, pagamento, reserva, solicitacao]) {
    await dbOwner.delete(t).where(eq(t.anfitriaoId, anfitriaoId));
  }
  await dbOwner
    .update(propriedade)
    .set({ chavePix: PIX })
    .where(eq(propriedade.anfitriaoId, anfitriaoId));
});

afterAll(async () => {
  await limpar();
  await clienteOwner.end();
  await fecharConexao();
});

async function avisos(evento?: string) {
  const onde = evento
    ? and(eq(notificacao.anfitriaoId, anfitriaoId), eq(notificacao.evento, evento))
    : eq(notificacao.anfitriaoId, anfitriaoId);
  return dbOwner.select().from(notificacao).where(onde);
}

/**
 * Exatamente o que a server action do site chama, com os mesmos argumentos.
 *
 * Chamar a função de verdade, e não reproduzi-la aqui, é o ponto: um teste que
 * copia a lógica passa a testar a cópia.
 */
async function pedirPeloSite(ajustes: Record<string, unknown> = {}) {
  const presa = await withTenant(anfitriaoId, (tx) =>
    pedirComoPreReserva(tx, anfitriaoId, {
      nome: "Maria",
      telefone: "62988887777",
      email: "maria@teste.local",
      entrada: "2027-03-08",
      saida: "2027-03-10",
      adultos: 4,
      criancas: 0,
      origem: "site",
      minutosParaExpirar: 360,
      autor: AUTOR,
      ...ajustes,
    }),
  );
  if (!presa) throw new Error("as datas deviam estar livres neste teste");

  const [r] = await dbOwner
    .select()
    .from(reserva)
    .where(eq(reserva.id, presa.reservaId))
    .limit(1);
  return { reserva: r! };
}

// ---------------------------------------------------------------------------

describe("do pedido do site até a ficha de registro", () => {
  it("encadeia os quatro passos sem ninguém apertar botão", async () => {
    const { reserva: pre } = await pedirPeloSite();

    // Passo 1: o pedido virou pré-reserva e as noites estão presas.
    expect(pre.status).toBe("pre_reserva");
    expect(pre.expiraEm).toBeTruthy();
    const presas = await dbOwner
      .select()
      .from(noiteOcupada)
      .where(eq(noiteOcupada.anfitriaoId, anfitriaoId));
    expect(presas).toHaveLength(2);

    const [convertida] = await dbOwner
      .select()
      .from(solicitacao)
      .where(eq(solicitacao.anfitriaoId, anfitriaoId))
      .limit(1);
    expect(convertida!.status).toBe("convertida");
    expect(convertida!.origem).toBe("site");

    // Passo 2: uma mensagem só, e ela traz o Pix.
    expect(await avisos("solicitacao.criada")).toHaveLength(0);
    const nascimento = await avisos("pre_reserva.criada");
    expect(nascimento).toHaveLength(4);
    const aoHospede = nascimento.filter((n) => n.paraQuem === "hospede");
    expect(aoHospede).toHaveLength(2);
    for (const n of aoHospede) {
      expect(n.corpo).toContain(pre.codigo);
      expect(n.corpo).toContain(PIX);
      expect(n.corpo).toContain("Pix");
    }

    // Passo 3: o sinal confirma a reserva, sem segunda chamada.
    await withTenant(anfitriaoId, (tx) =>
      registrarPagamento(tx, anfitriaoId, {
        reservaId: pre.id,
        tipo: "sinal",
        metodo: "pix",
        valorCentavos: pre.sinalCentavos,
        data: "2027-03-01",
        autor: AUTOR,
      }),
    );

    const [depois] = await dbOwner
      .select()
      .from(reserva)
      .where(eq(reserva.id, pre.id))
      .limit(1);
    expect(depois!.status).toBe("confirmada");
    expect(await avisos("reserva.confirmada")).toHaveLength(4);

    // Passo 4: a ficha sai junto da confirmação.
    const ficha = await avisos("fnrh.link_enviado");
    expect(ficha.length).toBeGreaterThan(0);
    expect(ficha.every((n) => n.paraQuem === "hospede")).toBe(true);
    expect(depois!.fnrhStatus).toBe("link_enviado");
    expect(depois!.fnrhToken).toBeTruthy();
  });

  it("datas ocupadas não viram pré-reserva: cai no pedido de sempre", async () => {
    // A casa tem uma unidade só, então a primeira reserva fecha as noites.
    await pedirPeloSite();
    const avisosDoPrimeiro = (await avisos("pre_reserva.criada")).length;

    const segunda = await withTenant(anfitriaoId, (tx) =>
      pedirComoPreReserva(tx, anfitriaoId, {
        nome: "João",
        telefone: "62977776666",
        email: "joao@teste.local",
        entrada: "2027-03-08",
        saida: "2027-03-10",
        adultos: 2,
        criancas: 0,
        origem: "site",
        minutosParaExpirar: 360,
        autor: AUTOR,
      }),
    );

    // Nada de reserva, e nada de solicitação pela metade: a função devolve
    // null ANTES de gravar o pedido, senão sobraria lixo no painel.
    expect(segunda).toBeNull();
    expect(await avisos("pre_reserva.criada")).toHaveLength(avisosDoPrimeiro);
    const pedidos = await dbOwner
      .select()
      .from(solicitacao)
      .where(eq(solicitacao.anfitriaoId, anfitriaoId));
    expect(pedidos).toHaveLength(1);

    // E o caminho de baixo registra o pedido simples, com os quatro avisos.
    const simples = await withTenant(anfitriaoId, (tx) =>
      criarSolicitacao(tx, anfitriaoId, {
        nome: "João",
        telefone: "62977776666",
        email: "joao@teste.local",
        entrada: "2027-03-08",
        saida: "2027-03-10",
        adultos: 2,
        criancas: 0,
        origem: "site",
      }),
    );
    expect(simples.status).toBe("nova");
    expect(await avisos("solicitacao.criada")).toHaveLength(4);
  });

  it("sem chave Pix a reserva nasce assim mesmo, só que sem o bloco do Pix", async () => {
    await dbOwner
      .update(propriedade)
      .set({ chavePix: null })
      .where(eq(propriedade.anfitriaoId, anfitriaoId));

    const { reserva: pre } = await pedirPeloSite();
    expect(pre.status).toBe("pre_reserva");

    const aoHospede = (await avisos("pre_reserva.criada")).filter(
      (n) => n.paraQuem === "hospede",
    );
    expect(aoHospede.length).toBeGreaterThan(0);
    for (const n of aoHospede) {
      expect(n.corpo).not.toContain("o Pix do sinal:");
      expect(n.corpo).toContain("te passamos os dados para o pagamento");
    }

    // E a casa é avisada de que falta configuração, senão ninguém descobre.
    const aCasa = (await avisos("pre_reserva.criada")).filter(
      (n) => n.paraQuem === "anfitriao",
    );
    expect(
      aCasa.some((n) => n.corpo.includes("não tem chave Pix cadastrada")),
    ).toBe(true);
  });

  it("hóspede sem e-mail nem telefone não derruba a reserva", async () => {
    const r = await withTenant(anfitriaoId, (tx) =>
      criarReserva(tx, anfitriaoId, {
        unidadeId,
        tipoId,
        entrada: "2027-04-05",
        saida: "2027-04-07",
        adultos: 2,
        criancas: 0,
        hospede: { nome: "Anônimo" },
        canal: "balcao",
        autor: AUTOR,
      }),
    );

    expect(r.status).toBe("pre_reserva");
    const aoHospede = (await avisos("pre_reserva.criada")).filter(
      (n) => n.paraQuem === "hospede",
    );
    expect(aoHospede).toHaveLength(0);
    // A casa continua sabendo que entrou reserva.
    expect(
      (await avisos("pre_reserva.criada")).filter((n) => n.paraQuem === "anfitriao")
        .length,
    ).toBeGreaterThan(0);
  });
});

describe("o freio da confirmação manual", () => {
  it('"não confirmar ainda" lança o dinheiro e deixa o status onde está', async () => {
    const { reserva: pre } = await pedirPeloSite();

    await withTenant(anfitriaoId, (tx) =>
      registrarPagamento(tx, anfitriaoId, {
        reservaId: pre.id,
        tipo: "sinal",
        metodo: "pix",
        valorCentavos: pre.sinalCentavos,
        data: "2027-03-01",
        confirmarAoReceber: false,
        autor: AUTOR,
      }),
    );

    const [depois] = await dbOwner
      .select()
      .from(reserva)
      .where(eq(reserva.id, pre.id))
      .limit(1);
    expect(depois!.status).toBe("pre_reserva");
    expect(await avisos("reserva.confirmada")).toHaveLength(0);
    // Mas o pagamento entrou: o freio é sobre o status, não sobre o caixa.
    const caixa = await dbOwner
      .select()
      .from(pagamento)
      .where(eq(pagamento.reservaId, pre.id));
    expect(caixa).toHaveLength(1);
  });

  it("saldo não confirma reserva nenhuma", async () => {
    const { reserva: pre } = await pedirPeloSite();

    await withTenant(anfitriaoId, (tx) =>
      registrarPagamento(tx, anfitriaoId, {
        reservaId: pre.id,
        tipo: "saldo",
        metodo: "pix",
        valorCentavos: 10_000,
        data: "2027-03-01",
        autor: AUTOR,
      }),
    );

    const [depois] = await dbOwner
      .select()
      .from(reserva)
      .where(eq(reserva.id, pre.id))
      .limit(1);
    expect(depois!.status).toBe("pre_reserva");
  });

  it("desconto à espera de aprovação não se confirma por causa de um Pix", async () => {
    const r = await withTenant(anfitriaoId, (tx) =>
      criarReserva(tx, anfitriaoId, {
        unidadeId,
        tipoId,
        entrada: "2027-05-10",
        saida: "2027-05-12",
        adultos: 2,
        criancas: 0,
        hospede: { nome: "Carla", telefone: "62977776666" },
        statusInicial: "aguardando_aprovacao",
        descontoPontosBase: 2_000,
        autor: AUTOR,
      }),
    );
    expect(r.status).toBe("aguardando_aprovacao");

    await withTenant(anfitriaoId, (tx) =>
      registrarPagamento(tx, anfitriaoId, {
        reservaId: r.id,
        tipo: "sinal",
        metodo: "pix",
        valorCentavos: r.sinalCentavos,
        data: "2027-05-01",
        autor: AUTOR,
      }),
    );

    const [depois] = await dbOwner
      .select()
      .from(reserva)
      .where(eq(reserva.id, r.id))
      .limit(1);
    // Quem decide desconto acima do limite é Gerente ou Proprietário, e um
    // pagamento não vota.
    expect(depois!.status).toBe("aguardando_aprovacao");
    expect(await avisos("reserva.confirmada")).toHaveLength(0);
  });

  it("confirmar à mão duas vezes não manda a ficha duas vezes", async () => {
    const { reserva: pre } = await pedirPeloSite();

    await withTenant(anfitriaoId, (tx) =>
      mudarStatus(tx, anfitriaoId, pre.id, "confirmada", { autor: AUTOR }),
    );
    const primeira = await avisos("fnrh.link_enviado");
    expect(primeira.length).toBeGreaterThan(0);

    // O sinal chega depois da confirmação por telefone: não há status a mudar,
    // e portanto não há ficha nova.
    await withTenant(anfitriaoId, (tx) =>
      registrarPagamento(tx, anfitriaoId, {
        reservaId: pre.id,
        tipo: "sinal",
        metodo: "pix",
        valorCentavos: pre.sinalCentavos,
        data: "2027-03-01",
        autor: AUTOR,
      }),
    );

    expect(await avisos("fnrh.link_enviado")).toHaveLength(primeira.length);
  });
});

describe("a lista única", () => {
  it("junta pedido e reserva, sem contar duas vezes quem virou os dois", async () => {
    // Um pedido que vira pré-reserva, e um pedido solto que fica pedido.
    const { reserva: pre } = await pedirPeloSite();
    const solto = await withTenant(anfitriaoId, (tx) =>
      criarSolicitacao(tx, anfitriaoId, {
        nome: "João",
        telefone: "62977776666",
        entrada: "2027-09-10",
        saida: "2027-09-12",
        adultos: 2,
        criancas: 0,
        origem: "whatsapp",
      }),
    );

    const itens = await withTenant(anfitriaoId, (tx) => listarFluxo(tx));

    /*
      Duas linhas, não três. O pedido que virou pré-reserva está representado
      pela reserva: mostrar os dois seria a tela contando duas vezes a mesma
      pessoa, que é metade do motivo de as duas telas terem sido fundidas.
    */
    expect(itens).toHaveLength(2);
    expect(itens.map((i) => i.codigo).sort()).toEqual(
      [pre.codigo, solto.codigo].sort(),
    );

    const daReserva = itens.find((i) => i.tipo === "reserva")!;
    expect(daReserva.etapa).toBe("aguardando_sinal");
    expect(daReserva.statusReserva).toBe("pre_reserva");
    expect(daReserva.expiraEm).toBeTruthy();

    const doPedido = itens.find((i) => i.tipo === "pedido")!;
    expect(doPedido.etapa).toBe("pedido");
    expect(doPedido.statusPedido).toBe("nova");
    expect(doPedido.statusReserva).toBeNull();
    expect(doPedido.pagoCentavos).toBe(0);
  });

  it("o descartado some da lista aberta e volta na encerrada", async () => {
    await withTenant(anfitriaoId, async (tx) => {
      const p = await criarSolicitacao(tx, anfitriaoId, {
        nome: "Quem desistiu",
        telefone: "62966665555",
        entrada: "2027-10-01",
        saida: "2027-10-03",
        adultos: 2,
        criancas: 0,
      });
      await mudarStatusDoPedido(tx, anfitriaoId, p.id, "descartada", {}, AUTOR);
    });

    const abertas = await withTenant(anfitriaoId, (tx) => listarFluxo(tx));
    expect(abertas).toHaveLength(0);

    const encerradas = await withTenant(anfitriaoId, (tx) =>
      listarFluxo(tx, { etapas: ["encerrada"] }),
    );
    expect(encerradas).toHaveLength(1);
    expect(encerradas[0]!.nome).toBe("Quem desistiu");
  });

  it("as abertas vêm da chegada mais próxima; as encerradas, da mais recente", async () => {
    await withTenant(anfitriaoId, async (tx) => {
      for (const [entrada, saida] of [
        ["2027-08-10", "2027-08-12"],
        ["2027-02-10", "2027-02-12"],
        ["2027-05-10", "2027-05-12"],
      ]) {
        await criarSolicitacao(tx, anfitriaoId, {
          nome: `Pedido ${entrada}`,
          telefone: "62955554444",
          entrada: entrada!,
          saida: saida!,
          adultos: 2,
          criancas: 0,
        });
      }
    });

    const abertas = await withTenant(anfitriaoId, (tx) => listarFluxo(tx));
    expect(abertas.map((i) => i.entrada)).toEqual([
      "2027-02-10",
      "2027-05-10",
      "2027-08-10",
    ]);

    // Encerrados: o fim da fila é o que interessa, então a ordem se inverte.
    await withTenant(anfitriaoId, async (tx) => {
      for (const i of abertas) {
        await mudarStatusDoPedido(tx, anfitriaoId, i.id, "descartada", {}, AUTOR);
      }
    });
    const encerradas = await withTenant(anfitriaoId, (tx) =>
      listarFluxo(tx, { etapas: ["encerrada"] }),
    );
    expect(encerradas.map((i) => i.entrada)).toEqual([
      "2027-08-10",
      "2027-05-10",
      "2027-02-10",
    ]);
  });

  it("a busca acha tanto pelo nome do pedido quanto pelo código da reserva", async () => {
    const { reserva: pre } = await pedirPeloSite();
    await withTenant(anfitriaoId, (tx) =>
      criarSolicitacao(tx, anfitriaoId, {
        nome: "Procurada Silva",
        telefone: "62944443333",
        entrada: "2027-11-01",
        saida: "2027-11-03",
        adultos: 2,
        criancas: 0,
      }),
    );

    const porNome = await withTenant(anfitriaoId, (tx) =>
      listarFluxo(tx, { busca: "Procurada" }),
    );
    expect(porNome).toHaveLength(1);
    expect(porNome[0]!.tipo).toBe("pedido");

    const porCodigo = await withTenant(anfitriaoId, (tx) =>
      listarFluxo(tx, { busca: pre.codigo }),
    );
    expect(porCodigo).toHaveLength(1);
    expect(porCodigo[0]!.tipo).toBe("reserva");

    /*
      E pelo código do PEDIDO, que é o caso que faltava: eu tinha testado nome
      de pedido e código de reserva, e a combinação que sobrava — código de
      pedido — passava dos dois jeitos. Tirar `solicitacao.codigo` do `or` não
      derrubava nada. É o código que o hóspede tem na mão, no e-mail que
      recebeu; buscar por ele é o que a recepção faz quando ele liga.
    */
    const peloCodigoDoPedido = await withTenant(anfitriaoId, (tx) =>
      listarFluxo(tx, { busca: porNome[0]!.codigo }),
    );
    expect(peloCodigoDoPedido).toHaveLength(1);
    expect(peloCodigoDoPedido[0]!.nome).toBe("Procurada Silva");
  });

  /*
    As duas pontas na MESMA lista, que era o que faltava: eu tinha testado a
    ordem das abertas numa chamada e a das encerradas noutra, e a primeira
    chave da ordenação — aberto antes de encerrado — não era exercida por
    nenhuma das duas. Embaralhar as duas metades não derrubava teste nenhum.
  */
  it("numa lista com os dois, o que espera alguém vem antes do que fechou", async () => {
    await withTenant(anfitriaoId, async (tx) => {
      // O encerrado tem chegada MAIS PRÓXIMA que a aberta, de propósito: se a
      // ordem olhasse só a data, ele viria primeiro.
      const velho = await criarSolicitacao(tx, anfitriaoId, {
        nome: "Fechado e antigo",
        telefone: "62933332222",
        entrada: "2027-01-05",
        saida: "2027-01-07",
        adultos: 2,
        criancas: 0,
      });
      await mudarStatusDoPedido(tx, anfitriaoId, velho.id, "descartada", {}, AUTOR);

      await criarSolicitacao(tx, anfitriaoId, {
        nome: "Aberto e distante",
        telefone: "62922221111",
        entrada: "2027-12-20",
        saida: "2027-12-22",
        adultos: 2,
        criancas: 0,
      });
    });

    const tudo = await withTenant(anfitriaoId, (tx) =>
      listarFluxo(tx, { etapas: [...ETAPAS_ABERTAS, "encerrada"] }),
    );
    expect(tudo.map((i) => i.nome)).toEqual(["Aberto e distante", "Fechado e antigo"]);
  });
});

// ---------------------------------------------------------------------------

/*
  O desconto no meio do fluxo automático.

  É o caso que motivou a mudança: a pré-reserva nasce sozinha com o preço
  cheio, o Pix do sinal já saiu, e o proprietário decide dar desconto. O que
  não pode acontecer é o hóspede ficar com um Pix do valor antigo.
*/
describe("desconto depois da pré-reserva automática", () => {
  it("manda o Pix novo com o valor novo", async () => {
    const { reserva: pre } = await pedirPeloSite();
    const totalCheio = pre.totalCentavos;

    const ajuste = await withTenant(anfitriaoId, (tx) =>
      ajustarDesconto(tx, anfitriaoId, pre.id, {
        descontoPontosBase: 1_500,
        irParaAprovacao: false,
        autor: AUTOR,
      }),
    );
    expect(ajuste.totalCentavos).toBeLessThan(totalCheio);

    /*
      A parte a cobrar vem do próprio ajuste, não escrita à mão aqui.

      É assim na tela também, e por isso: quem sabe que nada foi pago é a
      função do ajuste, que tem a guarda. Um "saldo" no lugar do "sinal"
      cobraria a estadia inteira de quem ainda não deu entrada — e, escrito na
      tela, nenhum teste o alcançaria.
    */
    expect(ajuste.parteACobrar).toBe("sinal");

    const envio = await withTenant(anfitriaoId, (tx) =>
      enviarCobrancaAoHospede(tx, anfitriaoId, pre.id, ajuste.parteACobrar!, AUTOR),
    );
    expect(envio.valorCentavos).toBe(ajuste.sinalCentavos);
    expect(envio.valorCentavos).not.toBe(ajuste.totalCentavos);

    const cobrancas = await avisos("cobranca.enviada");
    expect(cobrancas.length).toBeGreaterThan(0);

    /*
      O valor NOVO no corpo, e o antigo em lugar nenhum.

      Conferir só a presença do novo deixaria passar o defeito real: uma
      mensagem que trouxesse os dois valores, o velho em cima e o novo embaixo,
      é pior do que não mandar — o hóspede paga o primeiro que vê.
    */
    // O sinal antigo vem da própria linha, não de uma conta refeita aqui:
    // refazer a conta faria o teste errar junto com o código se o
    // arredondamento mudasse.
    const novo = formatarReais(ajuste.sinalCentavos);
    const antigo = formatarReais(pre.sinalCentavos);
    expect(novo).not.toBe(antigo);
    for (const c of cobrancas) {
      expect(c.corpo).toContain(novo);
      expect(c.corpo).not.toContain(antigo);
    }
  });

  it("a mensagem da pré-reserva, essa sim, fica com o valor de quando saiu", async () => {
    /*
      A primeira mensagem não se reescreve: ela é o registro do que foi dito
      naquele momento, e a fila já pode tê-la entregue. É a cobrança nova que
      corrige — e é por isso que o ajuste manda uma, em vez de tentar consertar
      a anterior.
    */
    const { reserva: pre } = await pedirPeloSite();
    const antesDoAjuste = (await avisos("pre_reserva.criada")).map((n) => n.corpo);

    await withTenant(anfitriaoId, (tx) =>
      ajustarDesconto(tx, anfitriaoId, pre.id, {
        descontoPontosBase: 1_500,
        irParaAprovacao: false,
        autor: AUTOR,
      }),
    );

    expect((await avisos("pre_reserva.criada")).map((n) => n.corpo)).toEqual(
      antesDoAjuste,
    );
  });
});
