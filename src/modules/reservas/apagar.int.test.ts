import { config } from "dotenv";
import { and, eq } from "drizzle-orm";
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

import { acompanhante, hospede, pagamento, reserva } from "./schema";
import { apagarReserva } from "./service";

config({ path: [".env.local", ".env"], quiet: true });

const clienteOwner = postgres(process.env.DATABASE_URL_MIGRATOR!, { max: 5 });
const dbOwner = drizzle(clienteOwner, { schema });

const NOME = "__teste_apagar";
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
  await dbOwner.delete(acompanhante).where(eq(acompanhante.anfitriaoId, a.id));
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
    .values({ anfitriaoId, nome: "Casa de apagar" })
    .returning();
  const [t] = await dbOwner
    .insert(schema.tipoAcomodacao)
    .values({
      anfitriaoId,
      propriedadeId: p!.id,
      nome: "Casa inteira",
      slug: "casa-apagar",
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
  await dbOwner.delete(acompanhante).where(eq(acompanhante.anfitriaoId, anfitriaoId));
  await dbOwner.delete(reserva).where(eq(reserva.anfitriaoId, anfitriaoId));
});

let n = 0;
async function reservaCom(status: "concluida" | "confirmada" | "cancelada" = "concluida") {
  n += 1;
  const noites = ["2027-08-10", "2027-08-11", "2027-08-12"];
  const [r] = await dbOwner
    .insert(reserva)
    .values({
      anfitriaoId,
      codigo: `R-AP${n}`,
      unidadeId,
      tipoId,
      hospedeId,
      entrada: "2027-08-10",
      saida: "2027-08-13",
      status,
      adultos: 2,
      criancas: 0,
      totalCentavos: 162_900,
      orcamento: { noites: [], subtotalCentavos: 162_900 },
    })
    .returning();

  await withTenant(anfitriaoId, (tx) =>
    ocuparNoites(tx, {
      anfitriaoId,
      unidadeId,
      origem: "reserva",
      origemId: r!.id,
      noites: noites.map((noite) => ({ noite, precoCentavos: 54_300 })),
    }),
  );
  return r!;
}

const apagar = (id: string, motivo = "reserva de teste") =>
  withTenant(anfitriaoId, (tx) => apagarReserva(tx, anfitriaoId, id, motivo, AUTOR));

const noitesDe = (id: string) =>
  dbOwner.select().from(noiteOcupada).where(eq(noiteOcupada.origemId, id));

describe("apagar uma reserva lançada por engano", () => {
  it("LIBERA o calendário — que é o ponto", async () => {
    const r = await reservaCom();
    expect(await noitesDe(r.id)).toHaveLength(3);

    const { noitesLiberadas } = await apagar(r.id);

    expect(noitesLiberadas).toBe(3);
    expect(await noitesDe(r.id)).toHaveLength(0);
  });

  it("funciona em CONCLUÍDA, que é estado final e não tem para onde ir", async () => {
    /*
      O caso que motivou tudo: uma reserva de teste levada até o fim do fluxo
      ficava presa. `concluida` não tem transição de saída, então o painel não
      oferecia nada — e ela seguia segurando noites que a casa poderia vender.
    */
    const r = await reservaCom("concluida");
    await apagar(r.id);
    const sobrou = await dbOwner.select().from(reserva).where(eq(reserva.id, r.id));
    expect(sobrou).toHaveLength(0);
  });

  it("a decisão fica na auditoria, com o que a reserva era", async () => {
    // Engano não é histórico, mas apagar é uma decisão — e essa fica.
    const r = await reservaCom();
    await apagar(r.id, "dupla do mesmo hóspede");

    const [registro] = await dbOwner
      .select()
      .from(auditoria)
      .where(and(eq(auditoria.entidadeId, r.id), eq(auditoria.acao, "apagou")));
    expect(registro?.valorAntes).toMatchObject({
      codigo: r.codigo,
      status: "concluida",
      totalCentavos: 162_900,
    });
    expect(registro?.valorDepois).toMatchObject({ motivo: "dupla do mesmo hóspede" });
  });

  it("RECUSA quando há pagamento: dinheiro que entrou não é engano", async () => {
    /*
      Apagar levaria o lançamento do caixa junto, e o fechamento do mês
      passaria a mentir. Para esses casos existe o cancelamento, que calcula
      a devolução pela política.
    */
    const r = await reservaCom("confirmada");
    await dbOwner.insert(pagamento).values({
      anfitriaoId,
      reservaId: r.id,
      tipo: "sinal",
      valorCentavos: 48_870,
      metodo: "pix",
      data: "2027-07-01",
    });

    await expect(apagar(r.id)).rejects.toThrow(/pagamento lançado/i);
    // E nada foi tocado: as noites continuam seguradas.
    expect(await noitesDe(r.id)).toHaveLength(3);
  });

  it("a despesa da reserva PERDE O VÍNCULO, mas não some", async () => {
    // É dinheiro que a casa gastou: existe mesmo que a reserva não devesse.
    const r = await reservaCom();
    const d = await withTenant(anfitriaoId, (tx) =>
      lancarDespesa(
        tx,
        anfitriaoId,
        {
          data: "2027-08-11",
          categoria: "limpeza",
          descricao: "Diarista da estadia",
          valorCentavos: 20_000,
          lancadaPor: "Recepção",
          reservaId: r.id,
        },
        AUTOR,
      ),
    );

    await apagar(r.id);

    const [depois] = await dbOwner.select().from(despesa).where(eq(despesa.id, d.id));
    expect(depois).toBeDefined();
    expect(depois?.reservaId).toBeNull();
    expect(depois?.valorCentavos).toBe(20_000);
  });

  it("os acompanhantes vão junto: só existem por causa da reserva", async () => {
    const r = await reservaCom();
    await dbOwner
      .insert(acompanhante)
      .values({ anfitriaoId, reservaId: r.id, nome: "Acompanhante" });

    await apagar(r.id);

    const sobrou = await dbOwner
      .select()
      .from(acompanhante)
      .where(eq(acompanhante.reservaId, r.id));
    expect(sobrou).toHaveLength(0);
  });

  it("exige um motivo", async () => {
    const r = await reservaCom();
    await expect(apagar(r.id, "  ")).rejects.toThrow(/por que está apagando/i);
    // E não apagou nada ao recusar.
    expect(await noitesDe(r.id)).toHaveLength(3);
  });

  it("recusa reserva que não existe", async () => {
    await expect(
      apagar("00000000-0000-0000-0000-000000000000"),
    ).rejects.toThrow(/não encontrada/i);
  });
});
