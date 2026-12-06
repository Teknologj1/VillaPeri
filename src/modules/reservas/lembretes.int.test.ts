import { config } from "dotenv";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { fecharConexao } from "@/db/client";
import * as schema from "@/db/schema";
import { withTenant } from "@/db/tenant";
import { somarDias } from "@/lib/data";
import { anfitriao, propriedade, unidade } from "@/modules/anfitriao/schema";
import { notificacao } from "@/modules/notificacoes/schema";

import { avisarSaldosAVencer } from "./lembretes";
import { hospede, pagamento, reserva } from "./schema";

config({ path: [".env.local", ".env"], quiet: true });

const clienteOwner = postgres(process.env.DATABASE_URL_MIGRATOR!, { max: 5 });
const dbOwner = drizzle(clienteOwner, { schema });

const NOME = "__teste_lembretes";
const HOJE = "2027-06-10";
let anfitriaoId: string;
let unidadeId: string;
let tipoId: string;
let hospedeId: string;

async function limpar() {
  const [a] = await dbOwner
    .select()
    .from(anfitriao)
    .where(eq(anfitriao.nome, NOME))
    .limit(1);
  if (!a) return;
  for (const t of [notificacao, pagamento]) {
    await dbOwner.delete(t).where(eq(t.anfitriaoId, a.id));
  }
  await dbOwner.delete(reserva).where(eq(reserva.anfitriaoId, a.id));
  await dbOwner.delete(hospede).where(eq(hospede.anfitriaoId, a.id));
  await dbOwner.delete(unidade).where(eq(unidade.anfitriaoId, a.id));
  await dbOwner
    .delete(schema.tipoAcomodacao)
    .where(eq(schema.tipoAcomodacao.anfitriaoId, a.id));
  await dbOwner.delete(propriedade).where(eq(propriedade.anfitriaoId, a.id));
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
      nome: "Casa dos lembretes",
      chavePix: "contato@villaperi.com.br",
    })
    .returning();
  const [t] = await dbOwner
    .insert(schema.tipoAcomodacao)
    .values({
      anfitriaoId,
      propriedadeId: p!.id,
      nome: "Casa inteira",
      slug: "casa-lembretes",
      capacidade: 11,
      ocupacaoBase: 4,
      quartos: 3,
      camas: 7,
      banheiros: 3,
    })
    .returning();
  tipoId = t!.id;
  const [u] = await dbOwner
    .insert(unidade)
    .values({ anfitriaoId, tipoId, nome: "Casa" })
    .returning();
  unidadeId = u!.id;
  const [h] = await dbOwner
    .insert(hospede)
    .values({
      anfitriaoId,
      nome: "Quem reservou",
      email: "quem@exemplo.test",
      telefone: "+5562900000000",
    })
    .returning();
  hospedeId = h!.id;
});

afterAll(async () => {
  await limpar();
  await clienteOwner.end();
  await fecharConexao();
});

beforeEach(async () => {
  await dbOwner.delete(notificacao).where(eq(notificacao.anfitriaoId, anfitriaoId));
  await dbOwner.delete(pagamento).where(eq(pagamento.anfitriaoId, anfitriaoId));
  await dbOwner.delete(reserva).where(eq(reserva.anfitriaoId, anfitriaoId));
});

let n = 0;
async function reservaCom(opcoes: {
  entrada: string;
  status?: "confirmada" | "pre_reserva" | "hospedado" | "cancelada";
  pagoCentavos?: number;
  semContato?: boolean;
}) {
  n += 1;
  let quem = hospedeId;
  if (opcoes.semContato) {
    const [h] = await dbOwner
      .insert(hospede)
      .values({ anfitriaoId, nome: `Sem contato ${n}` })
      .returning();
    quem = h!.id;
  }

  const [r] = await dbOwner
    .insert(reserva)
    .values({
      anfitriaoId,
      codigo: `R-LB${n}`,
      unidadeId,
      tipoId,
      hospedeId: quem,
      entrada: opcoes.entrada,
      saida: somarDias(opcoes.entrada, 3),
      status: opcoes.status ?? "confirmada",
      adultos: 2,
      criancas: 0,
      totalCentavos: 162_900,
      sinalCentavos: 48_870,
      orcamento: { noites: [], subtotalCentavos: 162_900 },
    })
    .returning();

  if (opcoes.pagoCentavos) {
    await dbOwner.insert(pagamento).values({
      anfitriaoId,
      reservaId: r!.id,
      tipo: "sinal",
      valorCentavos: opcoes.pagoCentavos,
      metodo: "pix",
      data: HOJE,
    });
  }
  return r!;
}

const avisar = (hoje = HOJE) =>
  withTenant(anfitriaoId, (tx) => avisarSaldosAVencer(tx, anfitriaoId, hoje));

const avisosDe = (reservaId: string) =>
  dbOwner
    .select()
    .from(notificacao)
    .where(
      and(
        eq(notificacao.referenciaId, reservaId),
        eq(notificacao.evento, "saldo.a_vencer"),
      ),
    );

describe("quem é avisado", () => {
  it("quem tem saldo e entra em três dias", async () => {
    const r = await reservaCom({
      entrada: somarDias(HOJE, 3),
      pagoCentavos: 48_870,
    });
    const resultado = await avisar();

    expect(resultado.avisados).toEqual([
      { codigo: r.codigo, saldoCentavos: 114_030 },
    ]);
    // Pelos dois canais que o hóspede tem.
    expect((await avisosDe(r.id)).map((a) => a.canal).sort()).toEqual([
      "email",
      "whatsapp",
    ]);
  });

  it("quem já quitou NÃO é avisado", async () => {
    const r = await reservaCom({
      entrada: somarDias(HOJE, 2),
      pagoCentavos: 162_900,
    });
    expect((await avisar()).avisados).toHaveLength(0);
    expect(await avisosDe(r.id)).toHaveLength(0);
  });

  it("entrada distante ainda não entra na janela", async () => {
    // Avisar com duas semanas é ruído: a pessoa arquiva e esquece.
    const r = await reservaCom({ entrada: somarDias(HOJE, 10) });
    await avisar();
    expect(await avisosDe(r.id)).toHaveLength(0);
  });

  it("quem entra HOJE já passou da hora: a recepção resolve pessoalmente", async () => {
    const r = await reservaCom({ entrada: HOJE });
    await avisar();
    expect(await avisosDe(r.id)).toHaveLength(0);
  });

  it("pré-reserva não recebe cobrança de saldo", async () => {
    // Ela ainda pode cair sozinha; cobrar saldo de quem talvez nem venha é
    // pedir dinheiro de uma reserva que não existe.
    const r = await reservaCom({
      entrada: somarDias(HOJE, 2),
      status: "pre_reserva",
    });
    await avisar();
    expect(await avisosDe(r.id)).toHaveLength(0);
  });

  it("quem já está hospedado não recebe: isso é conversa de balcão", async () => {
    const r = await reservaCom({
      entrada: somarDias(HOJE, 1),
      status: "hospedado",
    });
    await avisar();
    expect(await avisosDe(r.id)).toHaveLength(0);
  });

  it("cancelada não recebe nada", async () => {
    const r = await reservaCom({
      entrada: somarDias(HOJE, 2),
      status: "cancelada",
    });
    await avisar();
    expect(await avisosDe(r.id)).toHaveLength(0);
  });
});

describe("não avisar duas vezes", () => {
  it("rodar de novo no mesmo dia não repete", async () => {
    const r = await reservaCom({ entrada: somarDias(HOJE, 3) });
    await avisar();
    await avisar();
    expect(await avisosDe(r.id)).toHaveLength(2); // e-mail + whatsapp, uma vez
  });

  it("rodar nos dias seguintes da janela também não repete", async () => {
    /*
      A janela é um intervalo justamente para recuperar um dia em que a
      varredura não rodou. Sem a marca de "já avisei", esse mesmo intervalo
      mandaria a mesma mensagem três dias seguidos — pior que não mandar.
    */
    const r = await reservaCom({ entrada: somarDias(HOJE, 3) });
    await avisar(HOJE);
    await avisar(somarDias(HOJE, 1));
    await avisar(somarDias(HOJE, 2));
    expect(await avisosDe(r.id)).toHaveLength(2);
  });

  it("o dia perdido é recuperado no dia seguinte", async () => {
    // A varredura não rodou quando faltavam 3 dias; roda com 2, e o aviso
    // sai assim mesmo.
    const r = await reservaCom({ entrada: somarDias(HOJE, 2) });
    expect((await avisar()).avisados).toHaveLength(1);
    expect(await avisosDe(r.id)).toHaveLength(2);
  });
});

describe("o conteúdo do aviso", () => {
  it("leva o valor do saldo, o vencimento e o Pix", async () => {
    const r = await reservaCom({
      entrada: somarDias(HOJE, 3),
      pagoCentavos: 48_870,
    });
    await avisar();

    const [email] = (await avisosDe(r.id)).filter((a) => a.canal === "email");
    expect(email?.corpo).toContain("1.140,30");
    // O vencimento é a véspera da entrada: entra em 13/06, vence em 12/06.
    expect(email?.corpo).toContain("12/06/2027");
    // O payload começa em 000201 (formato) e só depois traz o campo 26,
    // da conta Pix — "00020126" seria o começo de um código SEM o campo 01.
    expect(email?.corpo).toMatch(/\n000201\d/);
  });

  it("sem chave Pix, avisa mesmo assim — e diz como pedir os dados", async () => {
    /*
      Lembrar sem o meio de pagar ainda é melhor do que não lembrar: a pessoa
      responde a mensagem perguntando como pagar, e aí a recepção resolve.
    */
    await dbOwner
      .update(propriedade)
      .set({ chavePix: null })
      .where(eq(propriedade.anfitriaoId, anfitriaoId));

    const r = await reservaCom({ entrada: somarDias(HOJE, 3) });
    await avisar();

    const [email] = (await avisosDe(r.id)).filter((a) => a.canal === "email");
    expect(email?.corpo).not.toMatch(/\n000201\d/);
    expect(email?.corpo).toMatch(/Responda esta mensagem/);

    await dbOwner
      .update(propriedade)
      .set({ chavePix: "contato@villaperi.com.br" })
      .where(eq(propriedade.anfitriaoId, anfitriaoId));
  });
});

describe("quem não tem como receber", () => {
  it("é NOMEADO no resultado, em vez de sumir", async () => {
    // A recepção precisa saber que este hóspede não recebeu aviso nenhum.
    const r = await reservaCom({
      entrada: somarDias(HOJE, 2),
      semContato: true,
    });
    const resultado = await avisar();
    expect(resultado.semContato).toEqual([r.codigo]);
    expect(resultado.avisados).toHaveLength(0);
  });
});
