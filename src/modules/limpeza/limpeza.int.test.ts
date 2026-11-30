import { config } from "dotenv";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { fecharConexao } from "@/db/client";
import * as schema from "@/db/schema";
import { withTenant } from "@/db/tenant";
import { somarDias } from "@/lib/data";
import {
  anfitriao,
  propriedade,
  tipoAcomodacao,
  unidade,
} from "@/modules/anfitriao/schema";
import { auditoria } from "@/modules/auditoria/schema";
import { noiteOcupada } from "@/modules/calendario/schema";
import { notificacao } from "@/modules/notificacoes/schema";
import { criarReserva, mudarStatus } from "@/modules/reservas";
import {
  acessoDadoPessoal,
  acompanhante,
  hospede,
  pagamento,
  reserva,
  solicitacao,
} from "@/modules/reservas/schema";
import { politicaCancelamento, regraTarifa } from "@/modules/tarifas/schema";

import { limpezaRegistro } from "./schema";
import { observacoesRecentes, registrarLimpeza, trabalhoDoDia } from "./service";

config({ path: [".env.local", ".env"], quiet: true });

const clienteOwner = postgres(process.env.DATABASE_URL_MIGRATOR!, { max: 5 });
const dbOwner = drizzle(clienteOwner, { schema });

const NOME = "__teste_limpeza";
const AUTOR = { tipo: "sistema" } as const;

/** Dados do hóspede que NÃO podem aparecer na tela da governança. */
const HOSPEDE = {
  nome: "Joana Secreta Silva",
  telefone: "62988881234",
  email: "joana.secreta@teste.local",
};

const ENTRADA = "2028-04-10";
const SAIDA = "2028-04-13";

let anfitriaoId: string;
let unidadeId: string;
let tipoId: string;

async function limpar() {
  const [a] = await dbOwner
    .select()
    .from(anfitriao)
    .where(eq(anfitriao.nome, NOME))
    .limit(1);
  if (!a) return;
  for (const t of [
    limpezaRegistro,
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
    .values({ anfitriaoId, nome: "Casa da limpeza" })
    .returning();

  const [t] = await dbOwner
    .insert(tipoAcomodacao)
    .values({
      anfitriaoId,
      propriedadeId: p!.id,
      nome: "Casa inteira",
      slug: "casa-limpeza",
      capacidade: 11,
      modoPreco: "ocupacao",
      ocupacaoBase: 4,
    })
    .returning();
  tipoId = t!.id;

  const [u] = await dbOwner
    .insert(unidade)
    .values({ anfitriaoId, tipoId, nome: "Casa principal" })
    .returning();
  unidadeId = u!.id;

  await dbOwner.insert(regraTarifa).values({
    anfitriaoId,
    propriedadeId: p!.id,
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

  const r = await withTenant(anfitriaoId, (tx) =>
    criarReserva(tx, anfitriaoId, {
      unidadeId,
      tipoId,
      entrada: ENTRADA,
      saida: SAIDA,
      adultos: 5,
      criancas: 2,
      hospede: HOSPEDE,
      autor: AUTOR,
    }),
  );
  await withTenant(anfitriaoId, (tx) =>
    mudarStatus(tx, anfitriaoId, r.id, "confirmada", { autor: AUTOR }),
  );
});

afterAll(async () => {
  await limpar();
  await clienteOwner.end();
  await fecharConexao();
});

beforeEach(async () => {
  await dbOwner
    .delete(limpezaRegistro)
    .where(eq(limpezaRegistro.anfitriaoId, anfitriaoId));
  // A auditoria também: ela acumula entre os casos, e "quantos registros
  // este caso gerou" é justamente o que um deles afirma.
  await dbOwner.delete(auditoria).where(eq(auditoria.anfitriaoId, anfitriaoId));
});

describe("o trabalho do dia", () => {
  it("a saída gera limpeza completa no dia em que o hóspede vai embora", async () => {
    const tarefas = await withTenant(anfitriaoId, (tx) =>
      trabalhoDoDia(tx, SAIDA),
    );

    // A saída é a única que não se acha por noite ocupada: a noite de 12 a 13
    // pertence ao dia 12, então no dia 13 o hóspede não tem noite nenhuma. É
    // a armadilha que já derrubou a lista "Hoje na casa".
    const saida = tarefas.find((t) => t.tipo === "saida");
    expect(saida, "a limpeza de saída não apareceu no dia da saída").toBeTruthy();
    expect(saida?.unidade).toBe("Casa principal");
    expect(saida?.pessoas).toBe(7);
    expect(saida?.concluidaEm).toBeNull();
  });

  it("a chegada aparece no dia da entrada", async () => {
    const tarefas = await withTenant(anfitriaoId, (tx) =>
      trabalhoDoDia(tx, ENTRADA),
    );
    const chegada = tarefas.find((t) => t.tipo === "chegada");
    expect(chegada?.pessoas).toBe(7);
  });

  it("dia sem movimento não inventa tarefa", async () => {
    const tarefas = await withTenant(anfitriaoId, (tx) =>
      trabalhoDoDia(tx, somarDias(ENTRADA, 1)),
    );
    expect(tarefas).toHaveLength(0);
  });

  it("a lista é DERIVADA: remarcar a reserva move a tarefa junto", async () => {
    /*
      O motivo de não haver tabela de tarefas pendentes. Se a lista fosse
      materializada, a tarefa continuaria no dia antigo depois de uma
      remarcação, e a governança limparia a casa errada.
    */
    const antes = await withTenant(anfitriaoId, (tx) =>
      trabalhoDoDia(tx, SAIDA),
    );
    expect(antes.some((t) => t.tipo === "saida")).toBe(true);

    const novaSaida = somarDias(SAIDA, 2);
    await dbOwner
      .update(reserva)
      .set({ saida: novaSaida })
      .where(eq(reserva.anfitriaoId, anfitriaoId));

    const noDiaAntigo = await withTenant(anfitriaoId, (tx) =>
      trabalhoDoDia(tx, SAIDA),
    );
    const noDiaNovo = await withTenant(anfitriaoId, (tx) =>
      trabalhoDoDia(tx, novaSaida),
    );
    expect(noDiaAntigo.some((t) => t.tipo === "saida")).toBe(false);
    expect(noDiaNovo.some((t) => t.tipo === "saida")).toBe(true);

    await dbOwner
      .update(reserva)
      .set({ saida: SAIDA })
      .where(eq(reserva.anfitriaoId, anfitriaoId));
  });
});

// ---------------------------------------------------------------------------

describe("a governança não vê o hóspede", () => {
  it("nome, telefone, e-mail e valores não saem do módulo", async () => {
    /*
      A matriz de perfis: a Governança "nunca vê valores nem contatos; vê
      apenas 'Quarto 3: saída hoje, troca completa de enxoval'".

      Garantir isso na TELA seria frágil — tela esquece. Este teste olha o que
      o módulo DEVOLVE: se o dado não sai daqui, nenhuma tela futura pode
      vazá-lo por descuido.
    */
    const tarefas = await withTenant(anfitriaoId, (tx) =>
      trabalhoDoDia(tx, SAIDA),
    );
    const texto = JSON.stringify(tarefas);

    expect(texto).not.toContain(HOSPEDE.nome);
    expect(texto).not.toContain("Joana");
    expect(texto).not.toContain(HOSPEDE.telefone);
    expect(texto).not.toContain(HOSPEDE.email);
    // Nem valores, nem o código que levaria a eles.
    expect(texto).not.toMatch(/totalCentavos|sinalCentavos|pagoCentavos/);
    expect(texto).not.toMatch(/codigo|hospedeId|reservaId/);
  });

  it("mas sabe quantas pessoas, que é o que dimensiona o enxoval", async () => {
    const tarefas = await withTenant(anfitriaoId, (tx) =>
      trabalhoDoDia(tx, SAIDA),
    );
    expect(tarefas[0]?.pessoas).toBe(7);
  });
});

// ---------------------------------------------------------------------------

describe("registrar o que foi feito", () => {
  async function marcar(concluida: boolean, observacao?: string | null) {
    await withTenant(anfitriaoId, (tx) =>
      registrarLimpeza(
        tx,
        anfitriaoId,
        {
          unidadeId,
          data: SAIDA,
          tipo: "saida",
          concluida,
          observacao,
          porQuem: "Dona Maria",
        },
        AUTOR,
      ),
    );
  }

  it("marca como feito, com quem e quando", async () => {
    await marcar(true);
    const [t] = await withTenant(anfitriaoId, (tx) => trabalhoDoDia(tx, SAIDA));
    expect(t?.concluidaEm).toBeInstanceOf(Date);
    expect(t?.concluidaPor).toBe("Dona Maria");
  });

  it("dois cliques não viram dois registros", async () => {
    // Dois celulares da equipe, ou o botão clicado duas vezes. Sem a chave
    // única, a mesma limpeza apareceria duas vezes e a contagem do mês
    // mentiria.
    await marcar(true);
    await marcar(true);

    const linhas = await dbOwner
      .select()
      .from(limpezaRegistro)
      .where(eq(limpezaRegistro.anfitriaoId, anfitriaoId));
    expect(linhas).toHaveLength(1);
  });

  it("reabrir não apaga a observação da governança", async () => {
    await marcar(true, "A cortina do quarto 2 está rasgada.");
    await marcar(false);

    const [t] = await withTenant(anfitriaoId, (tx) => trabalhoDoDia(tx, SAIDA));
    expect(t?.concluidaEm).toBeNull();
    // A observação é o canal de volta de quem entra na casa todo dia e é quem
    // vê primeiro o que estragou. Desmarcar a conclusão não pode apagá-la.
    expect(t?.observacao).toBe("A cortina do quarto 2 está rasgada.");
  });

  it("a observação chega à recepção", async () => {
    await marcar(true, "Falta uma toalha de banho.");
    const avisos = await withTenant(anfitriaoId, (tx) =>
      observacoesRecentes(tx, SAIDA),
    );
    expect(avisos).toHaveLength(1);
    expect(avisos[0]?.observacao).toBe("Falta uma toalha de banho.");
  });

  it("fica na auditoria, com autor", async () => {
    await marcar(true);
    const registros = await dbOwner
      .select()
      .from(auditoria)
      // Limitado ao anfitrião DESTE teste: sem isso a consulta varre o banco
      // inteiro e conta o que outro caso — ou um ensaio no navegador —
      // deixou. Passou sozinho e falhou na bateria, que é como esse tipo de
      // defeito se apresenta.
      .where(
        and(
          eq(auditoria.anfitriaoId, anfitriaoId),
          eq(auditoria.entidade, "limpeza_registro"),
        ),
      );
    expect(registros).toHaveLength(1);
    expect(registros[0]?.acao).toBe("concluiu-limpeza");
  });
});
