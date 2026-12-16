import { config } from "dotenv";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { db, fecharConexao } from "@/db/client";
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
import { VERSAO_DOS_TERMOS } from "@/modules/conteudo";
import { hashDosTermos } from "@/modules/conteudo/termos-hash";
import { notificacao } from "@/modules/notificacoes/schema";
import { politicaCancelamento, regraTarifa } from "@/modules/tarifas/schema";

import {
  conferirFnrh,
  enviarLinkDaFnrh,
  TermosJaAceitosError,
  aceitarTermos,
  fichaPorToken,
  preencherFnrh,
} from "./fnrh";
import { registrarPagamento } from "./service";
import {
  acessoDadoPessoal,
  acompanhante,
  hospede,
  pagamento,
  reserva,
  solicitacao,
} from "./schema";
import { criarReserva, mudarStatus } from "./service";

config({ path: [".env.local", ".env"], quiet: true });

const clienteOwner = postgres(process.env.DATABASE_URL_MIGRATOR!, { max: 5 });
const dbOwner = drizzle(clienteOwner, { schema });

const NOME = "__teste_fnrh";
const AUTOR = { tipo: "sistema" } as const;

let anfitriaoId: string;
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
    acompanhante,
    reserva,
    solicitacao,
    acessoDadoPessoal,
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
    .values({ anfitriaoId, nome: "Casa de teste", sinalPontosBase: 3_000 })
    .returning();

  const [t] = await dbOwner
    .insert(tipoAcomodacao)
    .values({
      anfitriaoId,
      propriedadeId: p!.id,
      nome: "Casa inteira",
      slug: "casa-teste-fnrh",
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
    propriedadeId: p!.id,
    nome: "Diária padrão",
    nivel: "padrao",
    precoSemanaCentavos: 54_300,
    precoFimDeSemanaCentavos: 75_000,
  });

  await dbOwner.insert(politicaCancelamento).values({
    anfitriaoId,
    nome: "Padrão",
    faixas: [{ diasAntes: 7, percentualPontosBase: 10_000 }],
    padrao: true,
  });
});

beforeEach(async () => {
  for (const t of [
    notificacao,
    noiteOcupada,
    pagamento,
    acompanhante,
    reserva,
    acessoDadoPessoal,
    hospede,
  ]) {
    await dbOwner.delete(t).where(eq(t.anfitriaoId, anfitriaoId));
  }
});

afterAll(async () => {
  await limpar();
  await clienteOwner.end();
  await fecharConexao();
});

/** Uma reserva confirmada — é a partir daí que a ficha faz sentido. */
async function reservaConfirmada(
  nome = "Joana",
  entrada = "2027-05-10",
  saida = "2027-05-13",
) {
  const r = await withTenant(anfitriaoId, (tx) =>
    criarReserva(tx, anfitriaoId, {
      unidadeId,
      tipoId,
      entrada,
      saida,
      adultos: 4,
      criancas: 1,
      hospede: { nome, telefone: "62988887777", email: "joana@teste.local" },
      autor: AUTOR,
    }),
  );
  await withTenant(anfitriaoId, (tx) =>
    mudarStatus(tx, anfitriaoId, r.id, "confirmada", { autor: AUTOR }),
  );
  return r;
}

const PREENCHIDO = {
  documento: "1234567 SSP-GO",
  nascimento: "1988-03-14",
  nacionalidade: "Brasileira",
  cidade: "Goiânia",
  uf: "go",
  motivoViagem: "Lazer",
  acompanhantes: [
    { nome: "Pedro Silva", documento: "7654321", nascimento: "1990-07-02" },
    { nome: "Lia Silva", documento: null, nascimento: "2019-01-20" },
  ],
};

// ---------------------------------------------------------------------------

/**
 * Os avisos de ficha desta conta.
 *
 * Filtrado pelo anfitrião: `dbOwner` tem BYPASSRLS e enxerga TODAS as contas
 * do banco local. Sem este `and`, qualquer link gerado para a conta real
 * durante o desenvolvimento entra na contagem, e o teste passa a falhar
 * conforme o que mais existe no banco.
 */
async function avisosDaFicha() {
  return dbOwner
    .select()
    .from(notificacao)
    .where(
      and(
        eq(notificacao.anfitriaoId, anfitriaoId),
        eq(notificacao.evento, "fnrh.link_enviado"),
      ),
    );
}

describe("o link da ficha", () => {
  it("gera token, enfileira os dois avisos e marca como enviada", async () => {
    const r = await reservaConfirmada();

    /*
      Confirmar a reserva JÁ manda a ficha — passou a mandar quando o fluxo
      virou automático. Então aqui se mede o que ESTA chamada acrescenta, e
      não o total da fila: contar o total faria o teste afirmar o efeito
      somado de duas coisas e quebrar sempre que uma das duas mudasse.
    */
    const antes = await avisosDaFicha();

    const { token, url } = await withTenant(anfitriaoId, (tx) =>
      enviarLinkDaFnrh(tx, anfitriaoId, r.id, AUTOR),
    );

    expect(token.length).toBeGreaterThan(20);
    expect(url).toContain(`/fnrh/${token}`);

    const [depois] = await dbOwner
      .select()
      .from(reserva)
      .where(eq(reserva.id, r.id));
    expect(depois!.fnrhStatus).toBe("link_enviado");
    expect(depois!.fnrhExpiraEm!.getTime()).toBeGreaterThan(Date.now());

    const depoisDaFila = await avisosDaFicha();
    const novos = depoisDaFila.filter(
      (a) => !antes.some((b) => b.id === a.id),
    );
    expect(novos.map((a) => a.canal).sort()).toEqual(["email", "whatsapp"]);
    // O link tem de estar no corpo, senão a mensagem não serve para nada.
    for (const a of novos) expect(a.corpo).toContain(token);
  });

  it("reaproveita o token ainda válido ao reenviar", async () => {
    // O hóspede pode ter guardado o link da primeira mensagem. Trocar o token
    // a cada reenvio quebraria justamente quem estava tentando usá-lo.
    const r = await reservaConfirmada();
    const primeiro = await withTenant(anfitriaoId, (tx) =>
      enviarLinkDaFnrh(tx, anfitriaoId, r.id, AUTOR),
    );
    const segundo = await withTenant(anfitriaoId, (tx) =>
      enviarLinkDaFnrh(tx, anfitriaoId, r.id, AUTOR),
    );
    expect(segundo.token).toBe(primeiro.token);
  });

  it("reenviar não faz a ficha preenchida voltar para 'enviada'", async () => {
    const r = await reservaConfirmada();
    const { token } = await withTenant(anfitriaoId, (tx) =>
      enviarLinkDaFnrh(tx, anfitriaoId, r.id, AUTOR),
    );
    await withTenant(anfitriaoId, (tx) =>
      preencherFnrh(tx, anfitriaoId, token, PREENCHIDO),
    );

    await withTenant(anfitriaoId, (tx) =>
      enviarLinkDaFnrh(tx, anfitriaoId, r.id, AUTOR),
    );

    const [depois] = await dbOwner
      .select()
      .from(reserva)
      .where(eq(reserva.id, r.id));
    expect(depois!.fnrhStatus).toBe("preenchida");
  });
});

// ---------------------------------------------------------------------------

describe("a função que descobre o anfitrião pelo token", () => {
  /** Como a página pública chama: pela conexão da aplicação, sem contexto. */
  async function anfitriaoPorToken(token: string) {
    const linhas = await db.execute<{ anfitriao_por_token_fnrh: string | null }>(
      sql`select anfitriao_por_token_fnrh(${token})`,
    );
    return linhas[0]?.anfitriao_por_token_fnrh ?? null;
  }

  it("devolve o anfitrião para token válido", async () => {
    const r = await reservaConfirmada();
    const { token } = await withTenant(anfitriaoId, (tx) =>
      enviarLinkDaFnrh(tx, anfitriaoId, r.id, AUTOR),
    );
    expect(await anfitriaoPorToken(token)).toBe(anfitriaoId);
  });

  it("devolve nada para token inventado", async () => {
    expect(await anfitriaoPorToken("nao-existe")).toBeNull();
    expect(await anfitriaoPorToken("")).toBeNull();
  });

  it("devolve nada quando o prazo venceu", async () => {
    const r = await reservaConfirmada();
    const { token } = await withTenant(anfitriaoId, (tx) =>
      enviarLinkDaFnrh(tx, anfitriaoId, r.id, AUTOR),
    );
    await dbOwner
      .update(reserva)
      .set({ fnrhExpiraEm: new Date(Date.now() - 60_000) })
      .where(eq(reserva.id, r.id));

    expect(await anfitriaoPorToken(token)).toBeNull();
  });

  it("devolve nada quando a reserva foi cancelada", async () => {
    // Link antigo de reserva desfeita não pode continuar aberto.
    const r = await reservaConfirmada();
    const { token } = await withTenant(anfitriaoId, (tx) =>
      enviarLinkDaFnrh(tx, anfitriaoId, r.id, AUTOR),
    );
    await withTenant(anfitriaoId, (tx) =>
      mudarStatus(tx, anfitriaoId, r.id, "cancelada", {
        autor: AUTOR,
        motivo: "teste",
        hojeNaCasa: "2027-05-01",
      }),
    );

    expect(await anfitriaoPorToken(token)).toBeNull();
  });
});

// ---------------------------------------------------------------------------

describe("preencher a ficha", () => {
  it("grava o titular, os acompanhantes e o consentimento", async () => {
    const r = await reservaConfirmada();
    const { token } = await withTenant(anfitriaoId, (tx) =>
      enviarLinkDaFnrh(tx, anfitriaoId, r.id, AUTOR),
    );

    const resultado = await withTenant(anfitriaoId, (tx) =>
      preencherFnrh(tx, anfitriaoId, token, PREENCHIDO),
    );
    expect(resultado?.codigo).toBe(r.codigo);

    const [h] = await dbOwner
      .select()
      .from(hospede)
      .where(eq(hospede.id, r.hospedeId));
    expect(h!.documento).toBe("1234567 SSP-GO");
    expect(h!.nascimento).toBe("1988-03-14");
    expect(h!.cidade).toBe("Goiânia");
    // A UF é normalizada: a pessoa digita "go", o registro guarda "GO".
    expect(h!.uf).toBe("GO");
    expect(h!.aceiteLgpd).toBe(true);
    expect(h!.aceiteLgpdEm).not.toBeNull();

    const acs = await dbOwner
      .select()
      .from(acompanhante)
      .where(eq(acompanhante.reservaId, r.id));
    expect(acs.map((a) => a.nome).sort()).toEqual(["Lia Silva", "Pedro Silva"]);

    const [depois] = await dbOwner
      .select()
      .from(reserva)
      .where(eq(reserva.id, r.id));
    expect(depois!.fnrhStatus).toBe("preenchida");
  });

  it("substitui os acompanhantes em vez de somar", async () => {
    // Quem corrige um nome e reenvia espera ver a lista que digitou, não a
    // antiga com a nova grudada embaixo.
    const r = await reservaConfirmada();
    const { token } = await withTenant(anfitriaoId, (tx) =>
      enviarLinkDaFnrh(tx, anfitriaoId, r.id, AUTOR),
    );

    await withTenant(anfitriaoId, (tx) =>
      preencherFnrh(tx, anfitriaoId, token, PREENCHIDO),
    );
    await withTenant(anfitriaoId, (tx) =>
      preencherFnrh(tx, anfitriaoId, token, {
        ...PREENCHIDO,
        acompanhantes: [{ nome: "Pedro da Silva", documento: "7654321" }],
      }),
    );

    const acs = await dbOwner
      .select()
      .from(acompanhante)
      .where(eq(acompanhante.reservaId, r.id));
    expect(acs.map((a) => a.nome)).toEqual(["Pedro da Silva"]);
  });

  it("recusa token vencido, mesmo com a página já aberta", async () => {
    // Entre abrir o formulário e enviá-lo pode ter passado um mês. Validar só
    // na exibição é confiar que o mundo não muda entre duas requisições.
    const r = await reservaConfirmada();
    const { token } = await withTenant(anfitriaoId, (tx) =>
      enviarLinkDaFnrh(tx, anfitriaoId, r.id, AUTOR),
    );
    await dbOwner
      .update(reserva)
      .set({ fnrhExpiraEm: new Date(Date.now() - 1000) })
      .where(eq(reserva.id, r.id));

    const resultado = await withTenant(anfitriaoId, (tx) =>
      preencherFnrh(tx, anfitriaoId, token, PREENCHIDO),
    );
    expect(resultado).toBeNull();

    const [h] = await dbOwner
      .select()
      .from(hospede)
      .where(eq(hospede.id, r.hospedeId));
    expect(h!.documento).toBeNull();
  });

  it("recusa token de outra reserva qualquer", async () => {
    await reservaConfirmada();
    const resultado = await withTenant(anfitriaoId, (tx) =>
      preencherFnrh(tx, anfitriaoId, "token-inventado", PREENCHIDO),
    );
    expect(resultado).toBeNull();
  });
});

// ---------------------------------------------------------------------------

describe("o que a página pública enxerga", () => {
  it("mostra a estadia, o titular e os valores DELE", async () => {
    const r = await reservaConfirmada();
    const { token } = await withTenant(anfitriaoId, (tx) =>
      enviarLinkDaFnrh(tx, anfitriaoId, r.id, AUTOR),
    );

    const ficha = await withTenant(anfitriaoId, (tx) =>
      fichaPorToken(tx, token),
    );

    expect(ficha?.codigo).toBe(r.codigo);
    expect(ficha?.titular.nome).toBe("Joana");
    expect(ficha?.adultos).toBe(4);

    // Os valores da própria reserva, que o hóspede já tem: foi cotado,
    // aceitou e pagou o sinal. A tela existe para ele não precisar procurar a
    // conversa do WhatsApp para saber quanto falta.
    expect(ficha?.estadia.totalCentavos).toBe(r.totalCentavos);
    expect(ficha?.estadia.noites).toHaveLength(3);
    expect(ficha?.estadia.checkin).toMatch(/^\d{2}:\d{2}$/);
    expect(ficha?.estadia.checkout).toMatch(/^\d{2}:\d{2}$/);
    expect(ficha?.estadia.acomodacao).toBeTruthy();

    /*
      Este teste já afirmou o contrário — "e nada de dinheiro", com a
      justificativa de que um link que vaza não pode virar acesso ao
      financeiro da casa.

      A frase soava prudente e media a coisa errada: a página SEMPRE devolveu
      o CPF do titular, porque o formulário o pré-preenche para ele poder
      corrigir. Retinha o número inofensivo e entregava o sensível. O total de
      uma reserva não é o financeiro da casa; é o extrato de quem está lendo.

      O que limita o estrago de um link vazado continua valendo e é outra
      coisa: token de uma reserva só, 60 dias, e morto assim que a reserva sai
      de confirmada/hospedado — os dois testes seguintes.
    */
  });

  it("os valores somam, e o saldo acompanha o que foi pago", async () => {
    const r = await reservaConfirmada();
    const { token } = await withTenant(anfitriaoId, (tx) =>
      enviarLinkDaFnrh(tx, anfitriaoId, r.id, AUTOR),
    );

    const antes = await withTenant(anfitriaoId, (tx) =>
      fichaPorToken(tx, token),
    );
    const e = antes!.estadia;

    // A conta fechada: as partes somam o total gravado. Se o motor e a
    // reserva divergirem, a tela do hóspede mostra uma conta que não fecha —
    // e é ele quem percebe, na frente da recepção.
    const somaDasNoites = e.noites.reduce((t, n) => t + n.precoCentavos, 0);
    expect(somaDasNoites).toBe(e.subtotalNoitesCentavos);

    const extras = e.extras.reduce((t, x) => t + x.valorCentavos, 0);
    expect(
      e.subtotalNoitesCentavos +
        e.adicionalOcupacaoCentavos +
        extras -
        e.descontoCentavos,
    ).toBe(e.totalCentavos);

    expect(e.pagoCentavos).toBe(0);
    expect(e.saldoCentavos).toBe(e.totalCentavos);

    // Pago o sinal, o saldo cai exatamente o que entrou.
    await withTenant(anfitriaoId, (tx) =>
      registrarPagamento(tx, anfitriaoId, {
        reservaId: r.id,
        tipo: "sinal",
        metodo: "pix",
        valorCentavos: r.sinalCentavos,
        data: "2027-04-01",
        autor: AUTOR,
      }),
    );

    const depois = await withTenant(anfitriaoId, (tx) =>
      fichaPorToken(tx, token),
    );
    expect(depois!.estadia.pagoCentavos).toBe(r.sinalCentavos);
    expect(depois!.estadia.saldoCentavos).toBe(
      r.totalCentavos - r.sinalCentavos,
    );
  });

  it("pagamento a mais não vira saldo devedor da casa para o hóspede", async () => {
    const r = await reservaConfirmada();
    const { token } = await withTenant(anfitriaoId, (tx) =>
      enviarLinkDaFnrh(tx, anfitriaoId, r.id, AUTOR),
    );
    await withTenant(anfitriaoId, (tx) =>
      registrarPagamento(tx, anfitriaoId, {
        reservaId: r.id,
        tipo: "saldo",
        metodo: "pix",
        valorCentavos: r.totalCentavos + 50_000,
        data: "2027-04-01",
        autor: AUTOR,
      }),
    );

    const ficha = await withTenant(anfitriaoId, (tx) =>
      fichaPorToken(tx, token),
    );
    // Zero, e não um número negativo: "nada a pagar". Quem resolve devolução
    // é a recepção, com a ficha na mão, e não uma tela dizendo ao hóspede que
    // a casa deve a ele.
    expect(ficha!.estadia.saldoCentavos).toBe(0);
    expect(ficha!.estadia.pagoCentavos).toBeGreaterThan(r.totalCentavos);
  });

  it("não devolve nomenclatura interna de tarifa nem ids de regra", async () => {
    const r = await reservaConfirmada();
    const { token } = await withTenant(anfitriaoId, (tx) =>
      enviarLinkDaFnrh(tx, anfitriaoId, r.id, AUTOR),
    );
    const ficha = await withTenant(anfitriaoId, (tx) =>
      fichaPorToken(tx, token),
    );

    // O que explica o preço para quem está lendo é o feriado e o fim de
    // semana. "Especial Réveillon 2027/2028 — ajuste" é vocabulário da casa.
    const noite = ficha!.estadia.noites[0]!;
    expect(Object.keys(noite).sort()).toEqual(
      ["ehFimDeSemana", "feriado", "noite", "precoCentavos"].sort(),
    );
    expect(JSON.stringify(ficha)).not.toContain("regraId");
    expect(JSON.stringify(ficha)).not.toContain("regraNome");
  });

  it("não devolve aceite antes de haver aceite", async () => {
    const r = await reservaConfirmada();
    const { token } = await withTenant(anfitriaoId, (tx) =>
      enviarLinkDaFnrh(tx, anfitriaoId, r.id, AUTOR),
    );
    const ficha = await withTenant(anfitriaoId, (tx) =>
      fichaPorToken(tx, token),
    );
    expect(ficha?.termos).toBeNull();
  });

  it("não devolve nada para token vencido", async () => {
    const r = await reservaConfirmada();
    const { token } = await withTenant(anfitriaoId, (tx) =>
      enviarLinkDaFnrh(tx, anfitriaoId, r.id, AUTOR),
    );
    await dbOwner
      .update(reserva)
      .set({ fnrhExpiraEm: new Date(Date.now() - 1000) })
      .where(eq(reserva.id, r.id));

    expect(
      await withTenant(anfitriaoId, (tx) => fichaPorToken(tx, token)),
    ).toBeNull();
  });
});

// ---------------------------------------------------------------------------

describe("conferir", () => {
  it("só confere o que foi preenchido", async () => {
    const r = await reservaConfirmada();
    await withTenant(anfitriaoId, (tx) =>
      enviarLinkDaFnrh(tx, anfitriaoId, r.id, AUTOR),
    );

    await expect(
      withTenant(anfitriaoId, (tx) =>
        conferirFnrh(tx, anfitriaoId, r.id, AUTOR),
      ),
    ).rejects.toThrow(/Só se confere/);
  });

  it("confere a ficha preenchida", async () => {
    const r = await reservaConfirmada();
    const { token } = await withTenant(anfitriaoId, (tx) =>
      enviarLinkDaFnrh(tx, anfitriaoId, r.id, AUTOR),
    );
    await withTenant(anfitriaoId, (tx) =>
      preencherFnrh(tx, anfitriaoId, token, PREENCHIDO),
    );

    await withTenant(anfitriaoId, (tx) =>
      conferirFnrh(tx, anfitriaoId, r.id, AUTOR),
    );

    const [depois] = await dbOwner
      .select()
      .from(reserva)
      .where(eq(reserva.id, r.id));
    expect(depois!.fnrhStatus).toBe("conferida");
  });

  it("corrigir depois de conferida volta para preenchida", async () => {
    // A conferência valeu para o que a recepção viu, não para o que veio
    // depois.
    const r = await reservaConfirmada();
    const { token } = await withTenant(anfitriaoId, (tx) =>
      enviarLinkDaFnrh(tx, anfitriaoId, r.id, AUTOR),
    );
    await withTenant(anfitriaoId, (tx) =>
      preencherFnrh(tx, anfitriaoId, token, PREENCHIDO),
    );
    await withTenant(anfitriaoId, (tx) =>
      conferirFnrh(tx, anfitriaoId, r.id, AUTOR),
    );

    await withTenant(anfitriaoId, (tx) =>
      preencherFnrh(tx, anfitriaoId, token, {
        ...PREENCHIDO,
        documento: "outro documento",
      }),
    );

    const [depois] = await dbOwner
      .select()
      .from(reserva)
      .where(eq(reserva.id, r.id));
    expect(depois!.fnrhStatus).toBe("preenchida");
  });
});

// ---------------------------------------------------------------------------

describe("aceite do contrato de uso", () => {
  const ONDE = { ip: "189.0.0.7", agente: "Mozilla/5.0 (teste)" };

  async function comToken(entrada?: string, saida?: string) {
    const r = await reservaConfirmada("Joana", entrada, saida);
    const { token } = await withTenant(anfitriaoId, (tx) =>
      enviarLinkDaFnrh(tx, anfitriaoId, r.id, AUTOR),
    );
    return { r, token };
  }

  it("grava versão, hash e instante", async () => {
    const { r, token } = await comToken();

    const aceite = await withTenant(anfitriaoId, (tx) =>
      aceitarTermos(tx, anfitriaoId, token, ONDE, AUTOR),
    );

    expect(aceite.versao).toBe(VERSAO_DOS_TERMOS);
    expect(aceite.hash).toBe(hashDosTermos());
    expect(aceite.desatualizado).toBe(false);

    const [linha] = await dbOwner
      .select()
      .from(reserva)
      .where(eq(reserva.id, r.id));
    expect(linha?.termosVersao).toBe(VERSAO_DOS_TERMOS);
    expect(linha?.termosHash).toBe(hashDosTermos());
    expect(linha?.termosAceitoEm).toBeInstanceOf(Date);
    expect(linha?.termosIp).toBe(ONDE.ip);
    expect(linha?.termosAgente).toBe(ONDE.agente);
  });

  it("NÃO sobrescreve o aceite que já existe", async () => {
    const { r, token } = await comToken();
    const primeiro = await withTenant(anfitriaoId, (tx) =>
      aceitarTermos(tx, anfitriaoId, token, ONDE, AUTOR),
    );

    // Dois cliques, ou o link aberto em dois aparelhos. O PRIMEIRO aceite é a
    // evidência: um segundo `update` apagaria justamente o que a coluna
    // existe para guardar.
    await expect(
      withTenant(anfitriaoId, (tx) =>
        aceitarTermos(
          tx,
          anfitriaoId,
          token,
          { ip: "10.0.0.1", agente: "outro" },
          AUTOR,
        ),
      ),
    ).rejects.toThrow(TermosJaAceitosError);

    const [linha] = await dbOwner
      .select()
      .from(reserva)
      .where(eq(reserva.id, r.id));
    expect(linha?.termosAceitoEm?.getTime()).toBe(primeiro.aceitoEm.getTime());
    expect(linha?.termosIp).toBe(ONDE.ip);
  });

  it("o IP vai para a auditoria, e não para a resposta ao hóspede", async () => {
    const { r, token } = await comToken();
    const aceite = await withTenant(anfitriaoId, (tx) =>
      aceitarTermos(tx, anfitriaoId, token, ONDE, AUTOR),
    );

    // Na resposta não entra.
    expect(JSON.stringify(aceite)).not.toContain(ONDE.ip);
    const ficha = await withTenant(anfitriaoId, (tx) =>
      fichaPorToken(tx, token),
    );
    expect(JSON.stringify(ficha)).not.toContain(ONDE.ip);
    expect(JSON.stringify(ficha)).not.toContain(ONDE.agente);

    // Na auditoria, sim: é o registro de quem fez o quê.
    const [registro] = await dbOwner
      .select()
      .from(auditoria)
      .where(
        and(eq(auditoria.entidadeId, r.id), eq(auditoria.acao, "aceitou-termos")),
      );
    expect(JSON.stringify(registro?.valorDepois)).toContain(ONDE.ip);
  });

  it("texto mudado desde o aceite marca o aceite como desatualizado", async () => {
    const { r, token } = await comToken();
    await withTenant(anfitriaoId, (tx) =>
      aceitarTermos(tx, anfitriaoId, token, ONDE, AUTOR),
    );

    // Simula o texto das cláusulas tendo mudado: o hash gravado deixa de
    // corresponder ao que está no ar.
    await dbOwner
      .update(reserva)
      .set({ termosHash: "0".repeat(64) })
      .where(eq(reserva.id, r.id));

    const ficha = await withTenant(anfitriaoId, (tx) =>
      fichaPorToken(tx, token),
    );
    expect(ficha?.termos?.desatualizado).toBe(true);

    // E aí um aceite novo é aceito, em vez de recusado como repetição.
    const novo = await withTenant(anfitriaoId, (tx) =>
      aceitarTermos(tx, anfitriaoId, token, ONDE, AUTOR),
    );
    expect(novo.hash).toBe(hashDosTermos());

    // A auditoria guarda os dois, com o antigo no `valorAntes`.
    const registros = await dbOwner
      .select()
      .from(auditoria)
      .where(
        and(
          eq(auditoria.entidadeId, r.id),
          eq(auditoria.acao, "reaceitou-termos"),
        ),
      );
    expect(registros).toHaveLength(1);
    expect(JSON.stringify(registros[0]?.valorAntes)).toContain("0".repeat(64));
  });

  it("recusa token vencido e reserva cancelada", async () => {
    const { r, token } = await comToken();
    await dbOwner
      .update(reserva)
      .set({ fnrhExpiraEm: new Date(Date.now() - 1000) })
      .where(eq(reserva.id, r.id));

    await expect(
      withTenant(anfitriaoId, (tx) =>
        aceitarTermos(tx, anfitriaoId, token, ONDE, AUTOR),
      ),
    ).rejects.toThrow(/inválido ou vencido/i);

    // O aceite revalida o token NA HORA DE GRAVAR, e não só quando a página
    // foi exibida: entre abrir a tela e clicar, a reserva pode ter sido
    // cancelada e o prazo pode ter vencido.
    // Noites diferentes: a chave única (unidade, noite) é o que impede
    // overbooking, e ela não abre exceção para teste.
    const { r: r2, token: t2 } = await comToken("2027-06-10", "2027-06-13");
    await withTenant(anfitriaoId, (tx) =>
      mudarStatus(tx, anfitriaoId, r2.id, "cancelada", {
        autor: AUTOR,
        motivo: "teste",
      }),
    );
    await expect(
      withTenant(anfitriaoId, (tx) =>
        aceitarTermos(tx, anfitriaoId, t2, ONDE, AUTOR),
      ),
    ).rejects.toThrow(/inválido ou vencido/i);
  });
});
