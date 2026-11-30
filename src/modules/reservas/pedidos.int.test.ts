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
import { notificacao } from "@/modules/notificacoes/schema";

import { solicitacao } from "./schema";
import { mudarStatusDoPedido } from "./service";

config({ path: [".env.local", ".env"], quiet: true });

const clienteOwner = postgres(process.env.DATABASE_URL_MIGRATOR!, { max: 5 });
const dbOwner = drizzle(clienteOwner, { schema });

const NOME = "__teste_pedidos";
const AUTOR = { tipo: "sistema" } as const;
let anfitriaoId: string;

async function limpar() {
  const [a] = await dbOwner
    .select()
    .from(anfitriao)
    .where(eq(anfitriao.nome, NOME))
    .limit(1);
  if (!a) return;
  for (const t of [solicitacao, notificacao, auditoria, propriedade]) {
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
    .values({ anfitriaoId, nome: "Casa dos pedidos" });
});

afterAll(async () => {
  await limpar();
  await clienteOwner.end();
  await fecharConexao();
});

beforeEach(async () => {
  for (const t of [solicitacao, notificacao, auditoria]) {
    await dbOwner.delete(t).where(eq(t.anfitriaoId, anfitriaoId));
  }
});

let n = 0;
async function pedido(extras: Partial<typeof solicitacao.$inferInsert> = {}) {
  n += 1;
  const [s] = await dbOwner
    .insert(solicitacao)
    .values({
      anfitriaoId,
      codigo: `VP-TST${n}`,
      nome: "Quem pediu",
      telefone: "+5562900000000",
      email: "quempediu@exemplo.test",
      entrada: "2027-05-10",
      saida: "2027-05-13",
      adultos: 2,
      criancas: 0,
      totalCotadoCentavos: 162_900,
      ...extras,
    })
    .returning();
  return s!;
}

const mover = (
  id: string,
  novo: Parameters<typeof mudarStatusDoPedido>[3],
  mudanca: Parameters<typeof mudarStatusDoPedido>[4] = {},
) =>
  withTenant(anfitriaoId, (tx) =>
    mudarStatusDoPedido(tx, anfitriaoId, id, novo, mudanca, AUTOR),
  );

const notificacoesDoPedido = (id: string) =>
  dbOwner
    .select()
    .from(notificacao)
    .where(
      and(
        eq(notificacao.anfitriaoId, anfitriaoId),
        eq(notificacao.referenciaId, id),
      ),
    );

describe("descartar", () => {
  it("fecha o pedido e guarda o motivo", async () => {
    const p = await pedido();
    const depois = await mover(p.id, "descartada", { motivo: "datas ocupadas" });
    expect(depois.status).toBe("descartada");
    expect(depois.observacao).toContain("datas ocupadas");
  });

  it("ACRESCENTA o motivo à observação, sem apagar a do hóspede", async () => {
    /*
      O campo guarda o que o hóspede escreveu no site. Sobrescrever apagaria a
      única coisa que ele disse por conta própria — e é justamente o que se
      quer reler quando alguém pergunta por que o pedido foi recusado.
    */
    const p = await pedido({ observacao: "Chegamos tarde, por volta das 23h." });
    const depois = await mover(p.id, "descartada", { motivo: "não respondeu" });
    expect(depois.observacao).toContain("Chegamos tarde");
    expect(depois.observacao).toContain("não respondeu");
  });

  it("sem motivo, a observação do hóspede fica intacta", async () => {
    const p = await pedido({ observacao: "Levamos um cachorro pequeno." });
    const depois = await mover(p.id, "descartada", {});
    expect(depois.observacao).toBe("Levamos um cachorro pequeno.");
  });

  it("fica na auditoria, com o estado anterior", async () => {
    const p = await pedido();
    await mover(p.id, "descartada", { motivo: "era teste" });
    const [r] = await dbOwner
      .select()
      .from(auditoria)
      .where(
        and(eq(auditoria.entidadeId, p.id), eq(auditoria.acao, "descartou")),
      );
    expect(r?.valorAntes).toMatchObject({ status: "nova" });
    expect(r?.valorDepois).toMatchObject({ status: "descartada", motivo: "era teste" });
  });
});

describe("avisar quem pediu", () => {
  it("só avisa quando alguém pede", async () => {
    // Recusa é conversa: o painel traz o WhatsApp ao lado do botão, e o
    // sistema não escreve para um hóspede sem que alguém mande.
    const p = await pedido();
    await mover(p.id, "descartada", { motivo: "datas ocupadas" });
    expect(await notificacoesDoPedido(p.id)).toHaveLength(0);
  });

  it("avisa pelos canais em que o pedido trouxe contato", async () => {
    const p = await pedido();
    await mover(p.id, "descartada", { avisarHospede: true });
    const enviadas = await notificacoesDoPedido(p.id);
    expect(enviadas.map((e) => e.canal).sort()).toEqual(["email", "whatsapp"]);
  });

  it("sem e-mail, vai só pelo WhatsApp", async () => {
    // É o caso do VP-WXJN, que chegou pelo site só com telefone.
    const p = await pedido({ email: null });
    await mover(p.id, "descartada", { avisarHospede: true });
    const enviadas = await notificacoesDoPedido(p.id);
    expect(enviadas.map((e) => e.canal)).toEqual(["whatsapp"]);
  });

  it("sem contato nenhum, não enfileira nada — e não quebra", async () => {
    const p = await pedido({ email: null, telefone: null });
    await mover(p.id, "descartada", { avisarHospede: true });
    expect(await notificacoesDoPedido(p.id)).toHaveLength(0);
  });

  it("o MOTIVO interno não vai para o hóspede", async () => {
    /*
      "achei que era teste" é nota da casa, escrita para a equipe. Mandar isso
      a quem pediu seria mostrar o que não era para ele ver.
    */
    const p = await pedido();
    await mover(p.id, "descartada", {
      motivo: "achei que era teste do Renato",
      avisarHospede: true,
    });
    for (const e of await notificacoesDoPedido(p.id)) {
      expect(e.corpo).not.toContain("teste do Renato");
    }
  });

  it("marcar como respondido não escreve para ninguém", async () => {
    const p = await pedido();
    await mover(p.id, "respondida", {});
    expect(await notificacoesDoPedido(p.id)).toHaveLength(0);
  });
});

describe("os caminhos possíveis", () => {
  it("novo → respondido → descartado", async () => {
    const p = await pedido();
    expect((await mover(p.id, "respondida", {})).status).toBe("respondida");
    expect((await mover(p.id, "descartada", {})).status).toBe("descartada");
  });

  it("descartado volta a novo: errar o descarte é fácil", async () => {
    const p = await pedido();
    await mover(p.id, "descartada", { motivo: "engano" });
    expect((await mover(p.id, "nova", {})).status).toBe("nova");

    const viradas = await dbOwner
      .select()
      .from(auditoria)
      .where(eq(auditoria.entidadeId, p.id));
    expect(viradas).toHaveLength(2);
  });

  it("virar reserva NÃO é um botão", async () => {
    /*
      `convertida` só é escrito por `criarReserva`, na mesma transação que
      ocupa as noites. Um atalho aqui deixaria o pedido marcado como
      convertido sem reserva nenhuma do outro lado.
    */
    const p = await pedido();
    await expect(mover(p.id, "convertida", {})).rejects.toThrow(
      /Não é possível ir de "nova" para "convertida"/,
    );
  });

  it("a recusa explica o caminho, em vez de só negar", async () => {
    const p = await pedido();
    await mover(p.id, "descartada", {});
    await expect(mover(p.id, "respondida", {})).rejects.toThrow(
      /Caminhos possíveis: nova/,
    );
  });

  it("recusa pedido que não existe", async () => {
    await expect(
      mover("00000000-0000-0000-0000-000000000000", "descartada", {}),
    ).rejects.toThrow(/não encontrado/i);
  });
});
