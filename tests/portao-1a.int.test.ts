import { config } from "dotenv";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { NextRequest } from "next/server";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fecharConexao } from "@/db/client";
import * as schema from "@/db/schema";
import { withTenant } from "@/db/tenant";
import { hojeNaPropriedade, noitesDaEstadia, somarDias } from "@/lib/data";
import { buscarPropriedade, listarTipos } from "@/modules/anfitriao";
import {
  anfitriao,
  idempotencia,
  propriedade,
  tipoAcomodacao,
  unidade,
} from "@/modules/anfitriao/schema";
import { auditoria } from "@/modules/auditoria/schema";
import { consultarDisponibilidade } from "@/modules/calendario";
import { noiteOcupada } from "@/modules/calendario/schema";
import { notificacao } from "@/modules/notificacoes/schema";
import { criarReserva, vencida } from "@/modules/reservas";
import {
  acessoDadoPessoal,
  acompanhante,
  hospede,
  pagamento,
  reserva,
  solicitacao,
} from "@/modules/reservas/schema";
import { criarChave } from "@/modules/riia";
import { acaoRiia, chaveApi, conversa } from "@/modules/riia/schema";
import { orcarEstadia } from "@/modules/tarifas";
import { politicaCancelamento, regraTarifa } from "@/modules/tarifas/schema";

import { POST as disponibilidadeApi } from "@/app/api/v1/disponibilidade/route";
import { POST as preReservaApi } from "@/app/api/v1/pre-reservas/route";

config({ path: [".env.local", ".env"], quiet: true });

/**
 * O PORTÃO DA FASE 1A.
 *
 * Três critérios, tirados da especificação. Não são testes de unidade de uma
 * função: são as três afirmações que, se forem falsas, tornam o sistema
 * inadequado para uso real, por mais que todo o resto passe.
 *
 *   1. Site, simulador e reserva dão o MESMO valor em centavos.
 *   2. Reservas concorrentes não produzem noite duplicada.
 *   3. Uma chave de nível 2 cria pré-reserva pela API, ela aparece no
 *      calendário, e expira sozinha.
 *
 * O arquivo é `.int.test.ts` e não `.test.ts` como o plano escreveu: o
 * projeto de unidade só olha `src/**`, e um `tests/portao-1a.test.ts` não
 * seria executado por ninguém — um portão que nunca roda é pior que portão
 * nenhum, porque dá a impressão de que existe.
 */
const clienteOwner = postgres(process.env.DATABASE_URL_MIGRATOR!, { max: 6 });
const dbOwner = drizzle(clienteOwner, { schema });

const NOME = "__teste_portao_1a";
const FUSO = "America/Sao_Paulo";

let anfitriaoId: string;
let propriedadeId: string;
let tipoId: string;
let unidadeId: string;
let chaveNivel2 = "";

/** Relativo a hoje: datas fixas envelhecem e caem na janela máxima. */
const ENTRADA = somarDias(hojeNaPropriedade(FUSO), 120);
const SAIDA = somarDias(ENTRADA, 3);
const ADULTOS = 6;
const CRIANCAS = 0;

async function limpar() {
  const [a] = await dbOwner
    .select()
    .from(anfitriao)
    .where(eq(anfitriao.nome, NOME))
    .limit(1);
  if (!a) return;
  for (const t of [
    idempotencia,
    acaoRiia,
    conversa,
    chaveApi,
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
    .values({ anfitriaoId, nome: "Casa do portão", sinalPontosBase: 3_000 })
    .returning();
  propriedadeId = p!.id;

  const [t] = await dbOwner
    .insert(tipoAcomodacao)
    .values({
      anfitriaoId,
      propriedadeId,
      nome: "Casa inteira",
      slug: "casa-portao-1a",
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
  });

  await dbOwner.insert(politicaCancelamento).values({
    anfitriaoId,
    nome: "Padrão",
    faixas: [{ diasAntes: 7, percentualPontosBase: 10_000 }],
    padrao: true,
  });

  const chave = await withTenant(anfitriaoId, (tx) =>
    criarChave(tx, anfitriaoId, { nome: "portão nível 2", nivelAutonomia: 2 }),
  );
  chaveNivel2 = chave.chave;
});

afterAll(async () => {
  await limpar();
  await clienteOwner.end();
  await fecharConexao();
});

function pedido(caminho: string, corpo: unknown): NextRequest {
  return new NextRequest(`http://teste.local/api/v1${caminho}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${chaveNivel2}`,
    },
    body: JSON.stringify(corpo),
  });
}

/** A cotação como o SITE e o SIMULADOR a calculam: mesmo motor, mesma entrada. */
async function cotar() {
  return withTenant(anfitriaoId, async (tx) => {
    const { ofertas } = await consultarDisponibilidade(
      tx,
      {
        entrada: ENTRADA,
        saida: SAIDA,
        adultos: ADULTOS,
        criancas: CRIANCAS,
        tipoId,
      },
      new Date(),
    );
    const oferta = ofertas[0];
    if (!oferta?.disponivel) {
      throw new Error(
        `Sem oferta para o caso do portão: ${JSON.stringify(oferta?.motivos)}`,
      );
    }
    // Exatamente a chamada que `(site)/reservar/Cotacao.tsx` e
    // `painel/simulador/Resultado.tsx` fazem — mesmos campos, mesma ordem de
    // montagem. Se um dos dois passar a montar diferente, é aqui que aparece.
    const prop = await buscarPropriedade(tx);
    const tipo = (await listarTipos(tx)).find((t) => t.id === tipoId)!;
    return orcarEstadia(tx, {
      noites: noitesDaEstadia(ENTRADA, SAIDA),
      adultos: ADULTOS,
      criancas: CRIANCAS,
      tipo: {
        id: tipo.id,
        modoPreco: tipo.modoPreco,
        ocupacaoBase: tipo.ocupacaoBase,
      },
      propriedadeId: prop.id,
      sinalPontosBase: prop.sinalPontosBase,
    });
  });
}

// ---------------------------------------------------------------------------

describe("1. o mesmo preço em todo lugar", () => {
  it("site, API e reserva gravada dão o mesmo valor em centavos", async () => {
    // (a) o que o site e o simulador mostram: os dois chamam este motor, com
    //     estes mesmos argumentos.
    const orcamento = await cotar();
    expect(orcamento.totalCentavos).toBeGreaterThan(0);

    // (b) o que a API responde à RIIA. Passa por HTTP, autenticação, escopo e
    //     serialização — é uma superfície de verdade, não o motor de novo.
    const r = await disponibilidadeApi(
      pedido("/disponibilidade", {
        entrada: ENTRADA,
        saida: SAIDA,
        adultos: ADULTOS,
        criancas: CRIANCAS,
      }),
    );
    expect(r.status).toBe(200);
    const corpo = (await r.json()) as {
      disponivel: boolean;
      preco: { totalCentavos: number; sinalCentavos: number } | null;
    };
    expect(corpo.disponivel).toBe(true);
    expect(corpo.preco?.totalCentavos).toBe(orcamento.totalCentavos);
    // O sinal também: é o número que a RIIA diz ao hóspede no WhatsApp, e
    // divergir dele é pedir transferência de valor errado.
    expect(corpo.preco?.sinalCentavos).toBe(orcamento.sinalCentavos);

    // (c) o que fica GRAVADO na reserva. É o número que vira cobrança, e o
    //     único dos três que sobrevive à mudança da tabela de preços.
    const criada = await withTenant(anfitriaoId, (tx) =>
      criarReserva(tx, anfitriaoId, {
        unidadeId,
        tipoId,
        entrada: ENTRADA,
        saida: SAIDA,
        adultos: ADULTOS,
        criancas: CRIANCAS,
        hospede: { nome: "Portão Um", telefone: "5562988880001" },
        autor: { tipo: "sistema" },
      }),
    );

    expect(criada.totalCentavos).toBe(orcamento.totalCentavos);

    // Limpa para os critérios seguintes usarem as mesmas noites.
    await dbOwner.delete(noiteOcupada).where(eq(noiteOcupada.origemId, criada.id));
    await dbOwner.delete(reserva).where(eq(reserva.id, criada.id));
  });
});

// ---------------------------------------------------------------------------

describe("2. concorrência não duplica noite", () => {
  it("duas reservas simultâneas na mesma noite: exatamente uma passa", async () => {
    /*
      O teste que o plano pedia desde o começo e que não existia.

      Não adianta "consultar disponibilidade e depois inserir": entre a
      consulta e a inserção cabe outra reserva. O que garante é a chave única
      (unidade, noite) — e é ela que este caso exercita, com as duas
      transações de verdade, em conexões diferentes, ao mesmo tempo.
    */
    const fazer = (nome: string, telefone: string) =>
      withTenant(anfitriaoId, (tx) =>
        criarReserva(tx, anfitriaoId, {
          unidadeId,
          tipoId,
          entrada: ENTRADA,
          saida: SAIDA,
          adultos: 2,
          criancas: 0,
          hospede: { nome, telefone },
          autor: { tipo: "sistema" },
        }),
      );

    const resultados = await Promise.allSettled([
      fazer("Disputa A", "5562988880002"),
      fazer("Disputa B", "5562988880003"),
    ]);

    const ganhas = resultados.filter((r) => r.status === "fulfilled");
    const perdidas = resultados.filter((r) => r.status === "rejected");

    expect(ganhas, "mais de uma reserva passou na mesma noite").toHaveLength(1);
    expect(perdidas).toHaveLength(1);

    // A que perdeu falha INTEIRA: nada de meia reserva com algumas noites.
    const reservas = await dbOwner
      .select()
      .from(reserva)
      .where(eq(reserva.anfitriaoId, anfitriaoId));
    expect(reservas).toHaveLength(1);

    // E o calendário fica com uma noite por data, nem uma a mais.
    const noites = await dbOwner
      .select()
      .from(noiteOcupada)
      .where(eq(noiteOcupada.anfitriaoId, anfitriaoId));
    expect(noites).toHaveLength(3);
    expect(new Set(noites.map((n) => n.noite)).size).toBe(3);

    const vencedora = (ganhas[0] as PromiseFulfilledResult<{ id: string }>).value;
    await dbOwner.delete(noiteOcupada).where(eq(noiteOcupada.origemId, vencedora.id));
    await dbOwner.delete(reserva).where(eq(reserva.id, vencedora.id));
  });
});

// ---------------------------------------------------------------------------

describe("3. a RIIA cria pré-reserva pela API", () => {
  it("nível 2 cria, aparece no calendário, e expira sozinha", async () => {
    const r = await preReservaApi(
      pedido("/pre-reservas", {
        entrada: ENTRADA,
        saida: SAIDA,
        adultos: ADULTOS,
        criancas: CRIANCAS,
        nome: "Hóspede da RIIA",
        telefone: "5562988880004",
      }),
    );

    expect(r.status).toBe(201);
    const corpo = (await r.json()) as { codigo: string; expiraEm: string };
    expect(corpo.codigo).toBeTruthy();

    const [criada] = await dbOwner
      .select()
      .from(reserva)
      .where(eq(reserva.codigo, corpo.codigo));
    expect(criada?.status).toBe("pre_reserva");

    // De que veio da RIIA quem guarda é a TRILHA, não uma coluna na reserva:
    // é lá que se audita o que a secretária de IA fez em nome da casa.
    const acoes = await dbOwner
      .select()
      .from(acaoRiia)
      .where(eq(acaoRiia.anfitriaoId, anfitriaoId));
    expect(acoes.some((a) => a.ferramenta === "criar_pre_reserva")).toBe(true);

    // APARECE NO CALENDÁRIO: é o que impede a casa de vender a mesma noite
    // duas vezes enquanto a pré-reserva está de pé.
    const noites = await dbOwner
      .select()
      .from(noiteOcupada)
      .where(eq(noiteOcupada.origemId, criada!.id));
    expect(noites).toHaveLength(3);
    expect(noites.map((n) => n.noite).sort()).toEqual(
      [ENTRADA, somarDias(ENTRADA, 1), somarDias(ENTRADA, 2)].sort(),
    );

    // E EXPIRA SOZINHA. A expiração é calculada na LEITURA e não depende do
    // cron: cron na Vercel tem cota e granularidade limitadas, e nenhuma
    // regra de correção pode depender dele.
    expect(criada!.expiraEm).toBeInstanceOf(Date);
    expect(vencida(criada!, new Date())).toBe(false);

    const depoisDoPrazo = new Date(criada!.expiraEm!.getTime() + 1000);
    expect(
      vencida(criada!, depoisDoPrazo),
      "a pré-reserva não expira sozinha: a noite ficaria presa até alguém reparar",
    ).toBe(true);
  });

  it("a mesma chave de idempotência não cria duas reservas", async () => {
    const corpo = {
      entrada: somarDias(ENTRADA, 30),
      saida: somarDias(ENTRADA, 33),
      adultos: 2,
      criancas: 0,
      nome: "Repetida",
      telefone: "5562988880005",
    };
    const comChave = () => {
      const req = new NextRequest("http://teste.local/api/v1/pre-reservas", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${chaveNivel2}`,
          "Idempotency-Key": "portao-1a-repete",
        },
        body: JSON.stringify(corpo),
      });
      return preReservaApi(req);
    };

    const primeira = await comChave();
    const segunda = await comChave();
    expect(primeira.status).toBe(201);
    expect(segunda.status).toBe(201);

    const a = (await primeira.json()) as { codigo: string };
    const b = (await segunda.json()) as { codigo: string };
    // A conversa do WhatsApp reenvia a mesma mensagem; sem isto, viram duas
    // reservas e duas noites disputadas pelo mesmo hóspede.
    expect(b.codigo).toBe(a.codigo);

    const reservas = await dbOwner
      .select()
      .from(reserva)
      .where(eq(reserva.codigo, a.codigo));
    expect(reservas).toHaveLength(1);
  });
});
