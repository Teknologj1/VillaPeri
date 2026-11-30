import { config } from "dotenv";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { fecharConexao } from "@/db/client";
import * as schema from "@/db/schema";
import { withTenant } from "@/db/tenant";
import { anfitriao, propriedade, unidade } from "@/modules/anfitriao/schema";
import { auditoria } from "@/modules/auditoria/schema";
import { ocuparNoites } from "@/modules/calendario";
import { noiteOcupada } from "@/modules/calendario/schema";
import { lancarDespesa } from "@/modules/despesas";
import { despesa } from "@/modules/despesas/schema";
import type { StatusReserva } from "@/modules/reservas";
import { hospede, pagamento, reserva } from "@/modules/reservas/schema";

import { fechamentoDoMes } from "./service";

config({ path: [".env.local", ".env"], quiet: true });

const clienteOwner = postgres(process.env.DATABASE_URL_MIGRATOR!, { max: 5 });
const dbOwner = drizzle(clienteOwner, { schema });

const NOME = "__teste_relatorios";
const AUTOR = { tipo: "sistema" } as const;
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
  for (const t of [noiteOcupada, pagamento, despesa, auditoria]) {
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
    .values({ anfitriaoId, nome: "Casa do relatório" })
    .returning();
  const [t] = await dbOwner
    .insert(schema.tipoAcomodacao)
    .values({
      anfitriaoId,
      propriedadeId: p!.id,
      nome: "Casa inteira",
      slug: "casa-relatorio",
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
    .values({ anfitriaoId, nome: "Hóspede de teste" })
    .returning();
  hospedeId = h!.id;
});

afterAll(async () => {
  await limpar();
  await clienteOwner.end();
  await fecharConexao();
});

beforeEach(async () => {
  for (const t of [noiteOcupada, pagamento, despesa, auditoria]) {
    await dbOwner.delete(t).where(eq(t.anfitriaoId, anfitriaoId));
  }
  await dbOwner.delete(reserva).where(eq(reserva.anfitriaoId, anfitriaoId));
});

/** Uma reserva com as noites ocupadas e o preço de cada uma. */
async function reservaCom(opcoes: {
  entrada: string;
  saida: string;
  noites: { noite: string; precoCentavos: number }[];
  status?: StatusReserva;
  canal?: "site" | "riia" | "balcao" | "airbnb";
  adultos?: number;
}) {
  const [r] = await dbOwner
    .insert(reserva)
    .values({
      anfitriaoId,
      codigo: `R-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      unidadeId,
      tipoId,
      hospedeId,
      entrada: opcoes.entrada,
      saida: opcoes.saida,
      status: opcoes.status ?? "confirmada",
      canal: opcoes.canal ?? "balcao",
      adultos: opcoes.adultos ?? 2,
      criancas: 0,
      totalCentavos: opcoes.noites.reduce((s, n) => s + n.precoCentavos, 0),
      // `orcamento` é NOT NULL: guarda a cotação congelada na reserva. Aqui
      // basta o detalhe das noites, que é o que o relatório poderia consultar
      // — embora ele leia os preços do calendário, que é a fonte viva.
      orcamento: {
        noites: opcoes.noites.map((n) => ({
          noite: n.noite,
          precoCentavos: n.precoCentavos,
        })),
        subtotalCentavos: opcoes.noites.reduce((s, n) => s + n.precoCentavos, 0),
      },
    })
    .returning();

  await withTenant(anfitriaoId, (tx) =>
    ocuparNoites(tx, {
      anfitriaoId,
      unidadeId,
      origem: "reserva",
      origemId: r!.id,
      noites: opcoes.noites,
    }),
  );
  return r!;
}

async function pagar(
  reservaId: string,
  data: string,
  valorCentavos: number,
  tipo: "sinal" | "saldo" | "extra" | "reembolso" = "saldo",
  metodo: "pix" | "cartao" | "dinheiro" = "pix",
) {
  await dbOwner
    .insert(pagamento)
    .values({ anfitriaoId, reservaId, tipo, valorCentavos, metodo, data });
}

const MARCO = ["2027-03-01", "2027-03-31"];
const fechar = (de: string = MARCO[0]!, ate: string = MARCO[1]!) =>
  withTenant(anfitriaoId, (tx) => fechamentoDoMes(tx, de, ate));

describe("caixa", () => {
  it("soma o que entrou no mês, pela data do PAGAMENTO", async () => {
    const r = await reservaCom({
      entrada: "2027-06-10",
      saida: "2027-06-12",
      noites: [
        { noite: "2027-06-10", precoCentavos: 75_000 },
        { noite: "2027-06-11", precoCentavos: 75_000 },
      ],
    });
    // Estadia em junho, sinal pago em março: o caixa de março conta.
    await pagar(r.id, "2027-03-15", 45_000, "sinal");

    const f = await fechar();
    expect(f.caixa.entrouCentavos).toBe(45_000);
    expect(f.caixa.liquidoCentavos).toBe(45_000);
    // E a hospedagem de março não viu nada: as noites são de junho.
    expect(f.hospedagem.receitaCentavos).toBe(0);
  });

  it("o reembolso ABATE o caixa, em vez de somar", async () => {
    /*
      Mesma convenção da devolução em `despesa` e do reembolso em `pagamento`:
      o valor guarda o sinal. Um reembolso somando inflaria o caixa do mês
      exatamente no mês em que a casa devolveu dinheiro.
    */
    const r = await reservaCom({
      entrada: "2027-03-10",
      saida: "2027-03-11",
      noites: [{ noite: "2027-03-10", precoCentavos: 50_000 }],
    });
    await pagar(r.id, "2027-03-05", 50_000, "sinal");
    await pagar(r.id, "2027-03-20", -15_000, "reembolso");

    const f = await fechar();
    expect(f.caixa.entrouCentavos).toBe(50_000);
    expect(f.caixa.devolvidoCentavos).toBe(15_000);
    expect(f.caixa.liquidoCentavos).toBe(35_000);
  });

  it("separa por método, para bater com o extrato", async () => {
    const r = await reservaCom({
      entrada: "2027-03-10",
      saida: "2027-03-11",
      noites: [{ noite: "2027-03-10", precoCentavos: 50_000 }],
    });
    await pagar(r.id, "2027-03-05", 30_000, "sinal", "pix");
    await pagar(r.id, "2027-03-09", 20_000, "saldo", "dinheiro");

    const f = await fechar();
    expect(
      f.caixa.porMetodo.find((m) => m.metodo === "pix")?.totalCentavos,
    ).toBe(30_000);
    expect(
      f.caixa.porMetodo.find((m) => m.metodo === "dinheiro")?.totalCentavos,
    ).toBe(20_000);
  });

  it("o pagamento do mês seguinte não entra", async () => {
    const r = await reservaCom({
      entrada: "2027-03-10",
      saida: "2027-03-11",
      noites: [{ noite: "2027-03-10", precoCentavos: 50_000 }],
    });
    await pagar(r.id, "2027-04-01", 50_000);
    expect((await fechar()).caixa.liquidoCentavos).toBe(0);
  });

  it("o pagamento do dia 31 entra", async () => {
    const r = await reservaCom({
      entrada: "2027-03-30",
      saida: "2027-03-31",
      noites: [{ noite: "2027-03-30", precoCentavos: 50_000 }],
    });
    await pagar(r.id, "2027-03-31", 50_000);
    expect((await fechar()).caixa.liquidoCentavos).toBe(50_000);
  });
});

describe("hospedagem", () => {
  it("a reserva que atravessa o mês entra PROPORCIONAL às noites", async () => {
    /*
      O caso que decidiu o desenho. Uma estadia de 29/03 a 02/04 tem 4 noites:
      três em março e uma em abril. Atribuir a reserva inteira ao mês da
      entrada — ou ao da saída — daria a março 100% ou 0% de uma receita que
      foi das duas pontas, e a diária média do mês sairia errada nos dois.
    */
    await reservaCom({
      entrada: "2027-03-29",
      saida: "2027-04-02",
      noites: [
        { noite: "2027-03-29", precoCentavos: 60_000 },
        { noite: "2027-03-30", precoCentavos: 60_000 },
        { noite: "2027-03-31", precoCentavos: 60_000 },
        { noite: "2027-04-01", precoCentavos: 90_000 },
      ],
    });

    const marco = await fechar();
    expect(marco.hospedagem.noitesVendidas).toBe(3);
    expect(marco.hospedagem.receitaCentavos).toBe(180_000);

    const abril = await fechar("2027-04-01", "2027-04-30");
    expect(abril.hospedagem.noitesVendidas).toBe(1);
    expect(abril.hospedagem.receitaCentavos).toBe(90_000);
  });

  it("a diária média é a receita dividida pelas noites", async () => {
    await reservaCom({
      entrada: "2027-03-10",
      saida: "2027-03-13",
      noites: [
        { noite: "2027-03-10", precoCentavos: 54_300 },
        { noite: "2027-03-11", precoCentavos: 75_000 },
        { noite: "2027-03-12", precoCentavos: 75_000 },
      ],
    });
    const f = await fechar();
    expect(f.hospedagem.diariaMediaCentavos).toBe(68_100);
  });

  it("sem noite vendida, a diária média é NULA e não zero", async () => {
    // "A diária média foi R$ 0,00" é uma afirmação falsa sobre um mês sem
    // hóspede; "não houve" é a verdadeira.
    const f = await fechar();
    expect(f.hospedagem.diariaMediaCentavos).toBeNull();
    expect(f.hospedagem.noitesVendidas).toBe(0);
  });

  it("a PRÉ-RESERVA não conta como receita nem como ocupação", async () => {
    /*
      A armadilha deste módulo. Pré-reserva segura noite no calendário — é
      para isso que ela existe —, mas pode expirar. Contá-la faria o mês
      parecer ótimo justamente quando entra muita pré-reserva que não fecha.

      `STATUS_ATIVOS`, em consultas.ts, INCLUI pré-reserva: é a constante
      errada para esta pergunta, e trocar uma pela outra derruba este teste.
    */
    await reservaCom({
      entrada: "2027-03-10",
      saida: "2027-03-12",
      status: "pre_reserva",
      noites: [
        { noite: "2027-03-10", precoCentavos: 75_000 },
        { noite: "2027-03-11", precoCentavos: 75_000 },
      ],
    });

    const f = await fechar();
    expect(f.hospedagem.receitaCentavos).toBe(0);
    expect(f.ocupacao.noitesVendidas).toBe(0);
  });

  it("a reserva CONCLUÍDA conta: a estadia aconteceu", async () => {
    await reservaCom({
      entrada: "2027-03-10",
      saida: "2027-03-11",
      status: "concluida",
      noites: [{ noite: "2027-03-10", precoCentavos: 75_000 }],
    });
    expect((await fechar()).hospedagem.receitaCentavos).toBe(75_000);
  });
});

describe("ocupação", () => {
  it("é noites vendidas sobre noites à venda", async () => {
    await reservaCom({
      entrada: "2027-03-10",
      saida: "2027-03-20",
      noites: Array.from({ length: 10 }, (_, i) => ({
        noite: `2027-03-${String(10 + i).padStart(2, "0")}`,
        precoCentavos: 50_000,
      })),
    });

    const f = await fechar();
    expect(f.ocupacao.diasNoPeriodo).toBe(31);
    expect(f.ocupacao.unidades).toBe(1);
    expect(f.ocupacao.noitesAVenda).toBe(31);
    expect(f.ocupacao.noitesVendidas).toBe(10);
    expect(f.ocupacao.taxa).toBeCloseTo(10 / 31, 6);
  });

  it("a noite bloqueada sai do DENOMINADOR, não entra como vazia", async () => {
    /*
      Uma casa fechada para reforma em metade do mês não teve 50% de ocupação:
      teve 100% do que estava à venda. Misturar as duas coisas derruba a taxa
      exatamente no mês em que a decisão de fechar foi deliberada, e a decisão
      do mês seguinte passa a ser tomada sobre um número que mente.
    */
    await withTenant(anfitriaoId, (tx) =>
      ocuparNoites(tx, {
        anfitriaoId,
        unidadeId,
        origem: "bloqueio",
        origemId: crypto.randomUUID(),
        noites: Array.from({ length: 21 }, (_, i) => ({
          noite: `2027-03-${String(11 + i).padStart(2, "0")}`,
        })),
      }),
    );
    await reservaCom({
      entrada: "2027-03-01",
      saida: "2027-03-11",
      noites: Array.from({ length: 10 }, (_, i) => ({
        noite: `2027-03-${String(1 + i).padStart(2, "0")}`,
        precoCentavos: 50_000,
      })),
    });

    const f = await fechar();
    expect(f.ocupacao.noitesForaDeVenda).toBe(21);
    expect(f.ocupacao.noitesAVenda).toBe(10);
    expect(f.ocupacao.taxa).toBe(1);
  });

  it("nada à venda: a taxa é NULA, e não NaN", async () => {
    // 0/0 em JavaScript é NaN, que na tela vira "NaN%". A resposta honesta
    // para um período sem nada à venda é "não há taxa".
    await withTenant(anfitriaoId, (tx) =>
      ocuparNoites(tx, {
        anfitriaoId,
        unidadeId,
        origem: "bloqueio",
        origemId: crypto.randomUUID(),
        noites: Array.from({ length: 31 }, (_, i) => ({
          noite: `2027-03-${String(1 + i).padStart(2, "0")}`,
        })),
      }),
    );
    const f = await fechar();
    expect(f.ocupacao.noitesAVenda).toBe(0);
    expect(f.ocupacao.taxa).toBeNull();
  });
});

describe("resultado e despesas", () => {
  it("resultado é o caixa líquido menos as despesas do mês", async () => {
    const r = await reservaCom({
      entrada: "2027-03-10",
      saida: "2027-03-11",
      noites: [{ noite: "2027-03-10", precoCentavos: 50_000 }],
    });
    await pagar(r.id, "2027-03-10", 50_000);

    await withTenant(anfitriaoId, (tx) =>
      lancarDespesa(
        tx,
        anfitriaoId,
        {
          data: "2027-03-12",
          categoria: "consumo",
          descricao: "Conta de luz de março",
          valorCentavos: 18_000,
          lancadaPor: "Recepção",
        },
        AUTOR,
      ),
    );

    const f = await fechar();
    expect(f.despesas.totalCentavos).toBe(18_000);
    expect(f.resultadoCentavos).toBe(32_000);
  });

  it("a despesa do mês seguinte não entra no resultado", async () => {
    await withTenant(anfitriaoId, (tx) =>
      lancarDespesa(
        tx,
        anfitriaoId,
        {
          data: "2027-04-01",
          categoria: "consumo",
          descricao: "Conta de abril",
          valorCentavos: 99_000,
          lancadaPor: "Recepção",
        },
        AUTOR,
      ),
    );
    expect((await fechar()).resultadoCentavos).toBe(0);
  });
});

describe("canais", () => {
  it("a receita por noite vai para o canal da reserva", async () => {
    await reservaCom({
      entrada: "2027-03-01",
      saida: "2027-03-03",
      canal: "site",
      noites: [
        { noite: "2027-03-01", precoCentavos: 50_000 },
        { noite: "2027-03-02", precoCentavos: 50_000 },
      ],
    });
    await reservaCom({
      entrada: "2027-03-10",
      saida: "2027-03-11",
      canal: "riia",
      noites: [{ noite: "2027-03-10", precoCentavos: 75_000 }],
    });

    const f = await fechar();
    expect(f.canais.map((c) => c.canal)).toEqual(["site", "riia"]);
    expect(f.canais[0]?.receitaCentavos).toBe(100_000);
    expect(f.canais[0]?.noites).toBe(2);
    expect(f.canais[1]?.receitaCentavos).toBe(75_000);
  });
});
