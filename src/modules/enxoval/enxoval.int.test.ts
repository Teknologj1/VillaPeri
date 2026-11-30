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

import { PECAS } from "./rotulos";
import { enxovalEstoque, quarto } from "./schema";
import {
  cadastrarQuarto,
  cobertura,
  contarPeca,
  editarQuarto,
  estoqueCompleto,
  kitDoQuartoPorId,
  quartosDaUnidade,
  trocaDaUnidade,
} from "./service";

config({ path: [".env.local", ".env"], quiet: true });

const clienteOwner = postgres(process.env.DATABASE_URL_MIGRATOR!, { max: 5 });
const dbOwner = drizzle(clienteOwner, { schema });

const NOME = "__teste_enxoval";
const AUTOR = { tipo: "sistema" } as const;
let anfitriaoId: string;
let unidadeId: string;

async function limpar() {
  const [a] = await dbOwner
    .select()
    .from(anfitriao)
    .where(eq(anfitriao.nome, NOME))
    .limit(1);
  if (!a) return;
  await dbOwner.delete(quarto).where(eq(quarto.anfitriaoId, a.id));
  await dbOwner.delete(enxovalEstoque).where(eq(enxovalEstoque.anfitriaoId, a.id));
  await dbOwner.delete(auditoria).where(eq(auditoria.anfitriaoId, a.id));
  await dbOwner.delete(unidade).where(eq(unidade.anfitriaoId, a.id));
  // O tipo sai ANTES da propriedade: é ele que a referencia.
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
    .values({ anfitriaoId, nome: "Casa do enxoval" })
    .returning();
  const [tipo] = await dbOwner
    .insert(schema.tipoAcomodacao)
    .values({
      anfitriaoId,
      propriedadeId: p!.id,
      nome: "Casa inteira",
      slug: "casa-inteira-enxoval",
      capacidade: 11,
      ocupacaoBase: 4,
      quartos: 3,
      camas: 7,
      banheiros: 3,
    })
    .returning();
  const [u] = await dbOwner
    .insert(unidade)
    .values({ anfitriaoId, tipoId: tipo!.id, nome: "Casa" })
    .returning();
  unidadeId = u!.id;
});

afterAll(async () => {
  await limpar();
  await clienteOwner.end();
  await fecharConexao();
});

beforeEach(async () => {
  await dbOwner.delete(quarto).where(eq(quarto.anfitriaoId, anfitriaoId));
  await dbOwner
    .delete(enxovalEstoque)
    .where(eq(enxovalEstoque.anfitriaoId, anfitriaoId));
  await dbOwner.delete(auditoria).where(eq(auditoria.anfitriaoId, anfitriaoId));
});

/**
 * As três suítes reais da Villa Peri, confirmadas pelo proprietário em
 * 30/11/2026: as térreas com uma cama de casal e uma de solteiro cada, e a
 * Suíte 03 — o chalé de dois andares — com duas de casal mais uma de solteiro
 * no mezanino. 7 camas, 11 pessoas.
 */
async function cadastrarAsTres() {
  return withTenant(anfitriaoId, async (tx) => {
    const a = await cadastrarQuarto(
      tx,
      anfitriaoId,
      { unidadeId, nome: "Suíte 01", camasCasal: 1, camasSolteiro: 1, ordem: 1 },
      AUTOR,
    );
    const b = await cadastrarQuarto(
      tx,
      anfitriaoId,
      { unidadeId, nome: "Suíte 02", camasCasal: 1, camasSolteiro: 1, ordem: 2 },
      AUTOR,
    );
    const c = await cadastrarQuarto(
      tx,
      anfitriaoId,
      {
        unidadeId,
        nome: "Suíte 03 — Mezanino",
        camasCasal: 2,
        camasSolteiro: 1,
        ordem: 3,
      },
      AUTOR,
    );
    return { a, b, c };
  });
}

describe("o enum do banco e a lista do código não podem divergir", () => {
  it("as peças são as mesmas nos dois lugares", async () => {
    /*
      A lista de peças existe duas vezes: como tipo do Postgres e como
      constante em `rotulos.ts`, que as telas de cliente importam. Acrescentar
      uma peça num lugar só passa no typecheck e explode na gravação.
    */
    const linhas = await dbOwner.execute<{ enumlabel: string }>(
      `select enumlabel from pg_enum e
       join pg_type t on t.oid = e.enumtypid
       where t.typname = 'peca_de_enxoval' order by e.enumsortorder`,
    );
    expect(linhas.map((l) => l.enumlabel)).toEqual([...PECAS]);
  });
});

describe("cadastro de quarto", () => {
  it("guarda as camas e fica na auditoria", async () => {
    const { c } = await cadastrarAsTres();
    expect(c.camasCasal).toBe(2);
    expect(c.camasSolteiro).toBe(1);
    expect(c.banheiros).toBe(1);

    const [r] = await dbOwner
      .select()
      .from(auditoria)
      .where(
        and(eq(auditoria.entidadeId, c.id), eq(auditoria.acao, "cadastrou")),
      );
    expect(r?.valorDepois).toMatchObject({ nome: "Suíte 03 — Mezanino" });
  });

  it("recusa quarto sem cama nenhuma", async () => {
    // Um quarto sem cama não entra na troca, e cadastrá-lo só cria uma linha
    // vazia na lista do dia da governança.
    await expect(
      withTenant(anfitriaoId, (tx) =>
        cadastrarQuarto(
          tx,
          anfitriaoId,
          { unidadeId, nome: "Sala", camasCasal: 0, camasSolteiro: 0 },
          AUTOR,
        ),
      ),
    ).rejects.toThrow(/sem cama nenhuma/i);
  });

  it("recusa cama fracionada", async () => {
    await expect(
      withTenant(anfitriaoId, (tx) =>
        cadastrarQuarto(
          tx,
          anfitriaoId,
          { unidadeId, nome: "Meia suíte", camasCasal: 1.5, camasSolteiro: 0 },
          AUTOR,
        ),
      ),
    ).rejects.toThrow(/inteiro/i);
  });

  it("recusa dois quartos com o mesmo nome na mesma unidade", async () => {
    /*
      A governança diz "a suíte do mezanino", não um uuid. Dois quartos com o
      mesmo nome tornariam a lista do dia ambígua exatamente onde ela precisa
      ser literal.
    */
    await cadastrarAsTres();
    await expect(
      withTenant(anfitriaoId, (tx) =>
        cadastrarQuarto(
          tx,
          anfitriaoId,
          { unidadeId, nome: "Suíte 01", camasCasal: 1, camasSolteiro: 0 },
          AUTOR,
        ),
      ),
    ).rejects.toThrow();
  });

  it("vem na ordem da lista do dia", async () => {
    await cadastrarAsTres();
    const lista = await withTenant(anfitriaoId, (tx) =>
      quartosDaUnidade(tx, unidadeId),
    );
    expect(lista.map((q) => q.nome)).toEqual([
      "Suíte 01",
      "Suíte 02",
      "Suíte 03 — Mezanino",
    ]);
  });
});

describe("o kit acompanha a cama", () => {
  it("trocar a cama do quarto muda o kit, sem ninguém editar kit nenhum", async () => {
    /*
      O ponto do módulo. O kit é derivado: trocar a cama de solteiro do
      mezanino por uma de casal muda o que a governança leva, na hora, sem
      um segundo cadastro para alguém esquecer de atualizar.
    */
    const { c } = await cadastrarAsTres();

    const antes = await withTenant(anfitriaoId, (tx) =>
      kitDoQuartoPorId(tx, anfitriaoId, c.id),
    );
    expect(
      antes.pecas.find((p) => p.peca === "lencol_solteiro")?.quantidade,
    ).toBe(2);
    expect(antes.pecas.find((p) => p.peca === "fronha")?.quantidade).toBe(5);

    await withTenant(anfitriaoId, (tx) =>
      editarQuarto(
        tx,
        anfitriaoId,
        c.id,
        { camasCasal: 3, camasSolteiro: 0 },
        AUTOR,
      ),
    );

    const depois = await withTenant(anfitriaoId, (tx) =>
      kitDoQuartoPorId(tx, anfitriaoId, c.id),
    );
    expect(depois.pecas.find((p) => p.peca === "lencol_solteiro")).toBeUndefined();
    expect(depois.pecas.find((p) => p.peca === "lencol_casal")?.quantidade).toBe(6);
    expect(depois.pecas.find((p) => p.peca === "fronha")?.quantidade).toBe(6);
  });

  it("a correção guarda as camas ANTERIORES na auditoria", async () => {
    const { c } = await cadastrarAsTres();
    await withTenant(anfitriaoId, (tx) =>
      editarQuarto(tx, anfitriaoId, c.id, { camasSolteiro: 2 }, AUTOR),
    );
    const [r] = await dbOwner
      .select()
      .from(auditoria)
      .where(and(eq(auditoria.entidadeId, c.id), eq(auditoria.acao, "corrigiu")));
    expect(r?.valorAntes).toMatchObject({ camasSolteiro: 1 });
    expect(r?.valorDepois).toMatchObject({ camasSolteiro: 2 });
  });
});

describe("a troca da unidade", () => {
  it("um kit por quarto, mais as toalhas da casa", async () => {
    await cadastrarAsTres();
    const kits = await withTenant(anfitriaoId, (tx) =>
      trocaDaUnidade(tx, unidadeId, 7),
    );
    expect(kits.map((k) => k.destino)).toEqual([
      "Suíte 01",
      "Suíte 02",
      "Suíte 03 — Mezanino",
      "Para a casa",
    ]);
    const toalhas = kits.at(-1)!;
    expect(toalhas.pecas.find((p) => p.peca === "toalha_banho")?.quantidade).toBe(7);
  });

  it("casa vazia: as camas entram, as toalhas não", async () => {
    // Todas as camas são arrumadas mesmo sem hóspede chegando — e nenhuma
    // toalha sai do armário para ser lavada sem uso.
    await cadastrarAsTres();
    const kits = await withTenant(anfitriaoId, (tx) =>
      trocaDaUnidade(tx, unidadeId, 0),
    );
    expect(kits).toHaveLength(3);
  });
});

describe("estoque", () => {
  it("toda peça aparece, mesmo sem ninguém ter contado", async () => {
    // Peça ausente da tela é peça que ninguém conta — e é a que falta na hora.
    const estoque = await withTenant(anfitriaoId, (tx) =>
      estoqueCompleto(tx, anfitriaoId),
    );
    expect(estoque).toHaveLength(PECAS.length);
    expect(estoque.every((e) => e.quantidade === 0)).toBe(true);
  });

  it("contar duas vezes a mesma peça SUBSTITUI, não soma", async () => {
    /*
      É contagem, não movimento: a governança abre o armário, conta e escreve
      quantas são. Se a segunda contagem somasse, recontar viraria duplicar —
      e o número do armário nunca mais fecharia com a realidade.
    */
    await withTenant(anfitriaoId, (tx) =>
      contarPeca(tx, anfitriaoId, "fronha", 20, AUTOR),
    );
    await withTenant(anfitriaoId, (tx) =>
      contarPeca(tx, anfitriaoId, "fronha", 18, AUTOR),
    );
    const estoque = await withTenant(anfitriaoId, (tx) =>
      estoqueCompleto(tx, anfitriaoId),
    );
    expect(estoque.find((e) => e.peca === "fronha")?.quantidade).toBe(18);
  });

  it("a recontagem guarda o número anterior na auditoria", async () => {
    // É a auditoria que mostra a peça que está sumindo: 20 → 18 → 15.
    await withTenant(anfitriaoId, (tx) =>
      contarPeca(tx, anfitriaoId, "fronha", 20, AUTOR),
    );
    await withTenant(anfitriaoId, (tx) =>
      contarPeca(tx, anfitriaoId, "fronha", 18, AUTOR),
    );
    const linhas = await dbOwner
      .select()
      .from(auditoria)
      .where(
        and(
          eq(auditoria.anfitriaoId, anfitriaoId),
          eq(auditoria.entidade, "enxoval_estoque"),
          eq(auditoria.acao, "corrigiu"),
        ),
      );
    expect(linhas[0]?.valorAntes).toMatchObject({ quantidade: 20 });
    expect(linhas[0]?.valorDepois).toMatchObject({ quantidade: 18 });
  });

  it("recusa contagem negativa", async () => {
    await expect(
      withTenant(anfitriaoId, (tx) =>
        contarPeca(tx, anfitriaoId, "fronha", -1, AUTOR),
      ),
    ).rejects.toThrow(/inteiro a partir de 0/i);
  });
});

describe("cobertura de trocas", () => {
  it("diz quantas viradas o armário aguenta e qual peça limita", async () => {
    await cadastrarAsTres();
    // Uma troca completa da casa lotada pede 8 lençóis de casal, 6 de
    // solteiro, 11 fronhas, 4 cobre-leitos de casal, 3 de solteiro,
    // 3 toalhas de piso e 11 de cada toalha. Tudo com folga, menos a fronha.
    for (const [peca, q] of [
      ["lencol_casal", 24],
      ["lencol_solteiro", 18],
      ["fronha", 20],
      ["cobre_leito_casal", 12],
      ["cobre_leito_solteiro", 9],
      ["toalha_piso", 9],
      ["toalha_banho", 33],
      ["toalha_rosto", 33],
    ] as const) {
      await withTenant(anfitriaoId, (tx) =>
        contarPeca(tx, anfitriaoId, peca, q, AUTOR),
      );
    }

    const { trocas, gargalo } = await withTenant(anfitriaoId, (tx) =>
      cobertura(tx, anfitriaoId, unidadeId, 11),
    );
    // 20 fronhas dão para uma troca de 11 e sobram 9: faltam 2 para a segunda.
    expect(trocas).toBe(1);
    expect(gargalo?.peca).toBe("fronha");
    expect(gargalo?.falta).toBe(2);
  });

  it("sem quarto cadastrado, a resposta é zero — e não 'infinitas'", async () => {
    await withTenant(anfitriaoId, (tx) =>
      contarPeca(tx, anfitriaoId, "fronha", 99, AUTOR),
    );
    const { trocas } = await withTenant(anfitriaoId, (tx) =>
      cobertura(tx, anfitriaoId, unidadeId, 11),
    );
    expect(trocas).toBe(0);
  });
});

describe("isolamento", () => {
  it("o quarto de um anfitrião não aparece para outro", async () => {
    await cadastrarAsTres();
    const [outro] = await dbOwner
      .insert(anfitriao)
      .values({ nome: `${NOME}_outro`, status: "ativa" })
      .returning();
    try {
      const vistos = await withTenant(outro!.id, (tx) =>
        quartosDaUnidade(tx, unidadeId),
      );
      expect(vistos).toHaveLength(0);
    } finally {
      await dbOwner.delete(anfitriao).where(eq(anfitriao.id, outro!.id));
    }
  });
});
