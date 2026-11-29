import { config } from "dotenv";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { fecharConexao } from "@/db/client";
import * as schema from "@/db/schema";
import { withTenant } from "@/db/tenant";
import { anfitriao, propriedade } from "@/modules/anfitriao/schema";
import { auditoria } from "@/modules/auditoria/schema";

import { despesa } from "./schema";
import {
  editarDespesa,
  lancarDespesa,
  listarDespesas,
  removerDespesa,
  totaisPorCategoria,
} from "./service";

config({ path: [".env.local", ".env"], quiet: true });

const clienteOwner = postgres(process.env.DATABASE_URL_MIGRATOR!, { max: 5 });
const dbOwner = drizzle(clienteOwner, { schema });

const NOME = "__teste_despesas";
const AUTOR = { tipo: "sistema" } as const;
let anfitriaoId: string;

async function limpar() {
  const [a] = await dbOwner
    .select()
    .from(anfitriao)
    .where(eq(anfitriao.nome, NOME))
    .limit(1);
  if (!a) return;
  for (const t of [despesa, auditoria, propriedade]) {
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
  await dbOwner
    .insert(propriedade)
    .values({ anfitriaoId, nome: "Casa das despesas" });
});

afterAll(async () => {
  await limpar();
  await clienteOwner.end();
  await fecharConexao();
});

beforeEach(async () => {
  await dbOwner.delete(despesa).where(eq(despesa.anfitriaoId, anfitriaoId));
  await dbOwner.delete(auditoria).where(eq(auditoria.anfitriaoId, anfitriaoId));
});

function lancar(
  valorCentavos: number,
  extras: Partial<Parameters<typeof lancarDespesa>[2]> = {},
) {
  return withTenant(anfitriaoId, (tx) =>
    lancarDespesa(
      tx,
      anfitriaoId,
      {
        data: "2027-03-10",
        categoria: "consumo",
        descricao: "Conta de luz de março",
        valorCentavos,
        lancadaPor: "Recepção",
        ...extras,
      },
      AUTOR,
    ),
  );
}

describe("lançar", () => {
  it("grava em centavos, com quem lançou", async () => {
    const d = await lancar(45_990);
    expect(d.valorCentavos).toBe(45_990);
    expect(d.lancadaPor).toBe("Recepção");
    expect(d.categoria).toBe("consumo");
  });

  it("recusa valor zero", async () => {
    // Zero não é despesa: é um lançamento que alguém esqueceu de preencher,
    // e no relatório vira linha que não soma nada e ocupa atenção.
    await expect(lancar(0)).rejects.toThrow(/zero não é despesa/i);
  });

  it("recusa valor fracionado", async () => {
    // O sistema inteiro é centavos inteiros. Um float aqui vira diferença de
    // centavo no fechamento do mês.
    await expect(lancar(1234.56)).rejects.toThrow(/centavos inteiros/i);
  });

  it("recusa descrição que não descreve", async () => {
    await expect(lancar(1000, { descricao: "x" })).rejects.toThrow(/Descreva/);
  });

  it("fica na auditoria com quem lançou", async () => {
    const d = await lancar(1000);
    const [r] = await dbOwner
      .select()
      .from(auditoria)
      .where(
        and(eq(auditoria.anfitriaoId, anfitriaoId), eq(auditoria.entidadeId, d.id)),
      );
    expect(r?.acao).toBe("lancou");
  });
});

describe("devolução do fornecedor", () => {
  it("entra negativa e ABATE o total, em vez de somar", async () => {
    /*
      A mesma convenção de `pagamento`, onde "reembolso entra como valor
      negativo, para a soma ser a receita". Aqui a soma é a despesa: uma
      devolução lançada positiva inflaria o custo do mês em vez de abatê-lo,
      e o fechamento mostraria a casa gastando o dobro do que gastou.
    */
    await lancar(50_000, { descricao: "Compra de toalhas" });
    await lancar(-12_000, { descricao: "Devolução de duas toalhas" });

    const { totalCentavos } = await withTenant(anfitriaoId, (tx) =>
      totaisPorCategoria(tx, "2027-03-01", "2027-03-31"),
    );
    expect(totalCentavos).toBe(38_000);
  });
});

describe("totais do período", () => {
  beforeEach(async () => {
    await lancar(30_000, { categoria: "consumo" });
    await lancar(20_000, { categoria: "limpeza", descricao: "Diarista" });
    await lancar(10_000, { categoria: "limpeza", descricao: "Produtos" });
    // Fora do mês: não pode entrar na conta.
    await lancar(99_999, { data: "2027-04-02", descricao: "Abril" });
  });

  it("soma por categoria, da maior para a menor", async () => {
    const { porCategoria, totalCentavos } = await withTenant(anfitriaoId, (tx) =>
      totaisPorCategoria(tx, "2027-03-01", "2027-03-31"),
    );

    expect(totalCentavos).toBe(60_000);
    expect(porCategoria[0]?.categoria).toBe("limpeza");
    expect(porCategoria[0]?.totalCentavos).toBe(30_000);
    expect(porCategoria[0]?.lancamentos).toBe(2);
    expect(porCategoria[1]?.categoria).toBe("consumo");
  });

  it("o mês seguinte não entra no mês que acabou", async () => {
    const { totalCentavos } = await withTenant(anfitriaoId, (tx) =>
      totaisPorCategoria(tx, "2027-03-01", "2027-03-31"),
    );
    // O limite é inclusivo nos dois lados: uma despesa do dia 31 entra, uma
    // do dia 1º do mês seguinte não. Trocar `lte` por `lt` tiraria o dia 31
    // de todo fechamento, e ninguém perceberia por meses.
    expect(totalCentavos).not.toBe(159_999);
  });

  it("o dia 31 entra no mês", async () => {
    await lancar(777, { data: "2027-03-31", descricao: "Último dia do mês" });
    const { totalCentavos } = await withTenant(anfitriaoId, (tx) =>
      totaisPorCategoria(tx, "2027-03-01", "2027-03-31"),
    );
    expect(totalCentavos).toBe(60_777);
  });

  it("lista da mais recente para a mais antiga", async () => {
    const lista = await withTenant(anfitriaoId, (tx) =>
      listarDespesas(tx, { de: "2027-01-01", ate: "2027-12-31" }),
    );
    expect(lista[0]?.data).toBe("2027-04-02");
  });

  it("filtra por categoria", async () => {
    const lista = await withTenant(anfitriaoId, (tx) =>
      listarDespesas(tx, {
        de: "2027-03-01",
        ate: "2027-03-31",
        categoria: "limpeza",
      }),
    );
    expect(lista).toHaveLength(2);
  });
});

describe("corrigir e apagar", () => {
  it("a correção guarda o valor ANTERIOR na auditoria", async () => {
    const d = await lancar(45_990);
    await withTenant(anfitriaoId, (tx) =>
      editarDespesa(
        tx,
        anfitriaoId,
        d.id,
        { valorCentavos: 54_990, descricao: "Conta de luz de março (corrigida)" },
        AUTOR,
      ),
    );

    const [depois] = await dbOwner
      .select()
      .from(despesa)
      .where(eq(despesa.id, d.id));
    expect(depois?.valorCentavos).toBe(54_990);

    const [r] = await dbOwner
      .select()
      .from(auditoria)
      .where(
        and(eq(auditoria.entidadeId, d.id), eq(auditoria.acao, "corrigiu")),
      );
    // Numa discussão sobre o fechamento do mês, a pergunta é o que MUDOU, e
    // não o que está lá agora.
    expect(r?.valorAntes).toMatchObject({ valorCentavos: 45_990 });
    expect(r?.valorDepois).toMatchObject({ valorCentavos: 54_990 });
  });

  it("apagar tira do relatório e deixa o valor na auditoria", async () => {
    const d = await lancar(45_990);
    await withTenant(anfitriaoId, (tx) =>
      removerDespesa(tx, anfitriaoId, d.id, AUTOR),
    );

    const { totalCentavos } = await withTenant(anfitriaoId, (tx) =>
      totaisPorCategoria(tx, "2027-03-01", "2027-03-31"),
    );
    expect(totalCentavos).toBe(0);

    const [r] = await dbOwner
      .select()
      .from(auditoria)
      .where(and(eq(auditoria.entidadeId, d.id), eq(auditoria.acao, "apagou")));
    // Despesa lançada por engano é engano, não histórico: a linha some do
    // relatório. O que não some é a decisão de apagá-la.
    expect(r?.valorAntes).toMatchObject({ valorCentavos: 45_990 });
  });

  it("recusa correção de despesa que não existe", async () => {
    await expect(
      withTenant(anfitriaoId, (tx) =>
        editarDespesa(
          tx,
          anfitriaoId,
          "00000000-0000-0000-0000-000000000000",
          { valorCentavos: 1 },
          AUTOR,
        ),
      ),
    ).rejects.toThrow(/não encontrada/i);
  });
});
