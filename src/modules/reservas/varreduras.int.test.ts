import { config } from "dotenv";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { fecharConexao } from "@/db/client";
import * as schema from "@/db/schema";
import { withTenant } from "@/db/tenant";
import { somarDias } from "@/lib/data";
import { formatarReais } from "@/lib/dinheiro";
import { anfitriao, propriedade, unidade } from "@/modules/anfitriao/schema";
import { notificacao } from "@/modules/notificacoes/schema";

import {
  agradecerEstadias,
  avisarChegadasDeHoje,
  avisarPreReservasAVencer,
  lembrarChegadas,
  lembrarSaidas,
} from "./lembretes";
import { hospede, pagamento, reserva } from "./schema";
import { mudarStatus } from "./service";

config({ path: [".env.local", ".env"], quiet: true });

const clienteOwner = postgres(process.env.DATABASE_URL_MIGRATOR!, { max: 5 });
const dbOwner = drizzle(clienteOwner, { schema });

const NOME = "__teste_varreduras";
const HOJE = "2027-09-10";
/** Um instante fixo, para as contas de hora não dependerem do relógio. */
const AGORA = new Date("2027-09-10T12:00:00Z");
const AUTOR = { tipo: "sistema" as const };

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
  for (const t of [notificacao, pagamento, schema.auditoria]) {
    await dbOwner.delete(t).where(eq(t.anfitriaoId, a.id));
  }
  await dbOwner.delete(schema.noiteOcupada).where(eq(schema.noiteOcupada.anfitriaoId, a.id));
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
      nome: "Casa das varreduras",
      chavePix: "contato@villaperi.com.br",
      endereco: "Rua de teste, 1",
      // A casa tem contato: sem isto o aviso de chegada do dia não teria
      // para quem ir, e o teste passaria sem testar nada.
      emailContato: "casa@exemplo.test",
      whatsappContato: "5562911111111",
      linkAvaliacao: "https://exemplo.test/avaliar",
    })
    .returning();
  const [t] = await dbOwner
    .insert(schema.tipoAcomodacao)
    .values({
      anfitriaoId,
      propriedadeId: p!.id,
      nome: "Casa inteira",
      slug: "casa-varreduras",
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
async function umaReserva(opcoes: {
  entrada: string;
  saida?: string;
  status?:
    | "confirmada"
    | "hospedado"
    | "pre_reserva"
    | "concluida"
    | "cancelada"
    | "no_show";
  expiraEm?: Date | null;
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
      codigo: `R-VD${n}`,
      unidadeId,
      tipoId,
      hospedeId: quem,
      entrada: opcoes.entrada,
      saida: opcoes.saida ?? somarDias(opcoes.entrada, 3),
      status: opcoes.status ?? "confirmada",
      adultos: 2,
      criancas: 1,
      totalCentavos: 162_900,
      sinalCentavos: 48_870,
      orcamento: { noites: [], subtotalCentavos: 162_900 },
      expiraEm: opcoes.expiraEm ?? null,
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

const avisosDe = (reservaId: string, evento: string) =>
  dbOwner
    .select()
    .from(notificacao)
    .where(
      and(
        eq(notificacao.referenciaId, reservaId),
        eq(notificacao.evento, evento),
      ),
    );

/** Daqui a N horas, a partir do instante fixo do teste. */
const emHoras = (h: number) => new Date(AGORA.getTime() + h * 60 * 60_000);

// ---------------------------------------------------------------------------

describe("pré-reserva a vencer", () => {
  const varrer = (agora = AGORA) =>
    withTenant(anfitriaoId, (tx) =>
      avisarPreReservasAVencer(tx, anfitriaoId, agora),
    );

  it("avisa quem vence dentro da janela, com o Pix do sinal", async () => {
    const r = await umaReserva({
      entrada: somarDias(HOJE, 30),
      status: "pre_reserva",
      expiraEm: emHoras(3),
    });

    const saida = await varrer();
    expect(saida.avisados).toEqual([r.codigo]);

    const avisos = await avisosDe(r.id, "pre_reserva.a_vencer");
    expect(avisos.map((a) => a.canal).sort()).toEqual(["email", "whatsapp"]);
    expect(avisos[0]!.corpo).toContain("3 horas");
    // O Pix tem de estar lá: o aviso sem meio de pagar não salva reserva
    // nenhuma, e é um erro que o olho não pega lendo o código.
    expect(avisos[0]!.corpo).toContain("Pix copia e cola");
  });

  it("arredonda as horas para cima", async () => {
    const r = await umaReserva({
      entrada: somarDias(HOJE, 30),
      status: "pre_reserva",
      // 3h50: para baixo diria "3 horas" e tiraria cinquenta minutos de
      // quem precisa deles.
      expiraEm: new Date(AGORA.getTime() + 3 * 60 * 60_000 + 50 * 60_000),
    });
    await varrer();
    const [aviso] = await avisosDe(r.id, "pre_reserva.a_vencer");
    expect(aviso!.corpo).toContain("4 horas");
  });

  it("avisa quem vence só no fim do dia, porque a varredura é uma por dia", async () => {
    /*
      20 horas de prazo: a janela antiga, de 6h, deixava este caso passar em
      branco — a varredura das 06h17 olhava e seguia, e a pré-reserva vencia
      às 02h da madrugada seguinte sem ninguém ter avisado nada, porque a
      próxima passada só viria depois do vencimento.

      A janela é de 24h para cobrir exatamente isto. Se alguém a encolher, é
      aqui que o teste grita.
    */
    const r = await umaReserva({
      entrada: somarDias(HOJE, 30),
      status: "pre_reserva",
      expiraEm: emHoras(20),
    });

    const saida = await varrer();
    expect(saida.avisados).toEqual([r.codigo]);
    expect(await avisosDe(r.id, "pre_reserva.a_vencer")).toHaveLength(2);
  });

  it("não avisa quem ainda tem muito prazo", async () => {
    const r = await umaReserva({
      entrada: somarDias(HOJE, 30),
      status: "pre_reserva",
      // 40h: fora da janela de 24h, que é a de agora. Já foi 20h aqui, com
      // a janela de 6h, e o número precisa seguir a janela — senão o teste
      // passa a afirmar o contrário do que o nome dele diz.
      expiraEm: emHoras(40),
    });
    const saida = await varrer();
    expect(saida.avisados).toEqual([]);
    expect(await avisosDe(r.id, "pre_reserva.a_vencer")).toHaveLength(0);
  });

  it("não avisa duas vezes", async () => {
    const r = await umaReserva({
      entrada: somarDias(HOJE, 30),
      status: "pre_reserva",
      expiraEm: emHoras(3),
    });
    await varrer();
    const segunda = await varrer();
    expect(segunda.avisados).toEqual([]);
    expect(await avisosDe(r.id, "pre_reserva.a_vencer")).toHaveLength(2);
  });

  it("conta quem já venceu sem nunca ter sido avisado, e não manda nada", async () => {
    const r = await umaReserva({
      entrada: somarDias(HOJE, 30),
      status: "pre_reserva",
      expiraEm: emHoras(-2),
    });
    const saida = await varrer();
    expect(saida.venceramSemAviso).toEqual([r.codigo]);
    expect(saida.avisados).toEqual([]);
    // Nada sai: avisar que a reserva vence quando ela já venceu é pior que
    // o silêncio. O valor está na contagem, que mede o buraco do cron.
    expect(await avisosDe(r.id, "pre_reserva.a_vencer")).toHaveLength(0);
  });

  it("não mexe em quem já confirmou", async () => {
    const r = await umaReserva({
      entrada: somarDias(HOJE, 30),
      status: "confirmada",
      expiraEm: emHoras(3),
    });
    const saida = await varrer();
    expect(saida.avisados).toEqual([]);
    expect(await avisosDe(r.id, "pre_reserva.a_vencer")).toHaveLength(0);
  });

  it("nomeia quem não tem e-mail nem telefone", async () => {
    const r = await umaReserva({
      entrada: somarDias(HOJE, 30),
      status: "pre_reserva",
      expiraEm: emHoras(3),
      semContato: true,
    });
    const saida = await varrer();
    expect(saida.semContato).toEqual([r.codigo]);
    expect(saida.avisados).toEqual([]);
  });
});

// ---------------------------------------------------------------------------

describe("lembrete de chegada", () => {
  const varrer = (hoje = HOJE) =>
    withTenant(anfitriaoId, (tx) => lembrarChegadas(tx, anfitriaoId, hoje));

  it("avisa quem chega amanhã, com horário e endereço", async () => {
    const r = await umaReserva({ entrada: somarDias(HOJE, 1) });
    const saida = await varrer();
    expect(saida.avisados).toEqual([r.codigo]);

    const [aviso] = await avisosDe(r.id, "chegada.lembrete");
    expect(aviso!.corpo).toContain("Amanhã");
    expect(aviso!.corpo).toContain("Rua de teste, 1");
    expect(aviso!.corpo).toContain("14:00");
  });

  it("diz HOJE quando a varredura não rodou na véspera", async () => {
    const r = await umaReserva({ entrada: HOJE });
    await varrer();
    const [aviso] = await avisosDe(r.id, "chegada.lembrete");
    // A janela existe para recuperar o dia perdido; o texto tem de saber
    // disso, senão o aviso atrasado chega dizendo a data errada.
    expect(aviso!.corpo).toContain("Hoje");
    expect(aviso!.corpo).not.toContain("Amanhã");
  });

  it("não avisa quem chega depois de amanhã", async () => {
    const r = await umaReserva({ entrada: somarDias(HOJE, 2) });
    expect((await varrer()).avisados).toEqual([]);
    expect(await avisosDe(r.id, "chegada.lembrete")).toHaveLength(0);
  });

  it("não avisa pré-reserva: ela ainda pode cair", async () => {
    const r = await umaReserva({
      entrada: somarDias(HOJE, 1),
      status: "pre_reserva",
      expiraEm: emHoras(10),
    });
    expect((await varrer()).avisados).toEqual([]);
    expect(await avisosDe(r.id, "chegada.lembrete")).toHaveLength(0);
  });

  it("mostra o saldo quando há, e cala quando está pago", async () => {
    const comSaldo = await umaReserva({
      entrada: somarDias(HOJE, 1),
      pagoCentavos: 48_870,
    });
    const quitada = await umaReserva({
      entrada: somarDias(HOJE, 1),
      pagoCentavos: 162_900,
    });
    await varrer();

    const [a] = await avisosDe(comSaldo.id, "chegada.lembrete");
    // Pelo próprio formatador: ele usa espaço não separável depois do
    // "R$", e um literal digitado aqui compara contra o espaço errado.
    expect(a!.corpo).toContain(`saldo de ${formatarReais(114_030)}`);
    const [b] = await avisosDe(quitada.id, "chegada.lembrete");
    expect(b!.corpo).not.toContain("saldo");
  });

  it("não avisa duas vezes", async () => {
    const r = await umaReserva({ entrada: somarDias(HOJE, 1) });
    await varrer();
    expect((await varrer()).avisados).toEqual([]);
    expect(await avisosDe(r.id, "chegada.lembrete")).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------

describe("chegadas de hoje, para a casa", () => {
  const varrer = (hoje = HOJE) =>
    withTenant(anfitriaoId, (tx) => avisarChegadasDeHoje(tx, anfitriaoId, hoje));

  it("vai para o anfitrião, nunca para o hóspede", async () => {
    const r = await umaReserva({ entrada: HOJE });
    expect((await varrer()).avisadas).toEqual([r.codigo]);

    const avisos = await avisosDe(r.id, "checkin.hoje");
    expect(avisos).toHaveLength(2);
    // Se isto virasse "hospede", o hóspede receberia duas mensagens sobre a
    // mesma chegada em poucas horas — e o teste de contagem não veria nada.
    expect(new Set(avisos.map((a) => a.paraQuem))).toEqual(new Set(["anfitriao"]));
    expect(new Set(avisos.map((a) => a.destinatario))).toEqual(
      new Set(["casa@exemplo.test", "5562911111111"]),
    );
  });

  it("diz a unidade e quantas pessoas", async () => {
    const r = await umaReserva({ entrada: HOJE });
    await varrer();
    const [aviso] = await avisosDe(r.id, "checkin.hoje");
    expect(aviso!.corpo).toContain("Casa");
    expect(aviso!.corpo).toContain("3 pessoas");
  });

  it("só o dia de hoje, sem janela de recuperação", async () => {
    const ontem = await umaReserva({ entrada: somarDias(HOJE, -1) });
    const amanha = await umaReserva({ entrada: somarDias(HOJE, 1) });
    expect((await varrer()).avisadas).toEqual([]);
    expect(await avisosDe(ontem.id, "checkin.hoje")).toHaveLength(0);
    expect(await avisosDe(amanha.id, "checkin.hoje")).toHaveLength(0);
  });

  it("não avisa duas vezes", async () => {
    const r = await umaReserva({ entrada: HOJE });
    await varrer();
    expect((await varrer()).avisadas).toEqual([]);
    expect(await avisosDe(r.id, "checkin.hoje")).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------

describe("lembrete de saída", () => {
  const varrer = (hoje = HOJE) =>
    withTenant(anfitriaoId, (tx) => lembrarSaidas(tx, anfitriaoId, hoje));

  it("avisa quem sai hoje, com o horário do check-out", async () => {
    const r = await umaReserva({ entrada: somarDias(HOJE, -3), saida: HOJE });
    const saida = await varrer();
    expect(saida.avisados).toEqual([r.codigo]);

    const [aviso] = await avisosDe(r.id, "saida.lembrete");
    expect(aviso!.corpo).toContain("Hoje");
    // O horário vem do cadastro da casa, e é a razão inteira da mensagem:
    // sem ele sobra um "hoje você sai" que o hóspede já sabia.
    expect(aviso!.corpo).toContain("12:00");
  });

  it("vai para o hóspede, nunca para a casa", async () => {
    const r = await umaReserva({ entrada: somarDias(HOJE, -3), saida: HOJE });
    await varrer();
    const avisos = await avisosDe(r.id, "saida.lembrete");
    expect(avisos.map((a) => a.paraQuem)).toEqual(["hospede", "hospede"]);
    expect(avisos.map((a) => a.canal).sort()).toEqual(["email", "whatsapp"]);
  });

  it("avisa também quem a casa marcou como hospedado", async () => {
    /*
      Marcar a entrada no painel é opcional, e muita casa não marca. Filtrar
      só por um dos dois status faria o aviso sair para umas reservas e não
      para outras, pelo motivo mais arbitrário possível: alguém ter clicado.
    */
    const r = await umaReserva({
      entrada: somarDias(HOJE, -3),
      saida: HOJE,
      status: "hospedado",
    });
    expect((await varrer()).avisados).toEqual([r.codigo]);
  });

  it("avisa quem a casa já encerrou na véspera, que é o que ela faz", async () => {
    /*
      Caso real, e o que fez este teste existir: em 26/12/2026 a R-4VPS, que
      sairia no dia 27, foi marcada como concluída às 20h23 da véspera —
      alguém arrumando o painel antes de dormir. O hóspede continuava na
      casa. Com o filtro de dois status o aviso teria sumido sem erro, sem
      log e sem ninguém notar, logo na primeira saída depois de a varredura
      ir ao ar.
    */
    const r = await umaReserva({
      entrada: somarDias(HOJE, -3),
      saida: HOJE,
      status: "concluida",
    });
    expect((await varrer()).avisados).toEqual([r.codigo]);
  });

  it("não avisa quem não apareceu", async () => {
    const r = await umaReserva({
      entrada: somarDias(HOJE, -3),
      saida: HOJE,
      status: "no_show",
    });
    expect((await varrer()).avisados).toEqual([]);
    expect(await avisosDe(r.id, "saida.lembrete")).toHaveLength(0);
  });

  it("não avisa quem sai amanhã, nem quem saiu ontem", async () => {
    const amanha = await umaReserva({
      entrada: somarDias(HOJE, -2),
      saida: somarDias(HOJE, 1),
    });
    const ontem = await umaReserva({
      entrada: somarDias(HOJE, -4),
      saida: somarDias(HOJE, -1),
    });
    expect((await varrer()).avisados).toEqual([]);
    expect(await avisosDe(amanha.id, "saida.lembrete")).toHaveLength(0);
    // Sem janela de recuperação: "hoje é o seu check-out" entregue no dia
    // seguinte chega a quem já foi embora.
    expect(await avisosDe(ontem.id, "saida.lembrete")).toHaveLength(0);
  });

  it("não avisa pré-reserva nem reserva cancelada", async () => {
    const pre = await umaReserva({
      entrada: somarDias(HOJE, -3),
      saida: HOJE,
      status: "pre_reserva",
      expiraEm: emHoras(10),
    });
    const cancelada = await umaReserva({
      entrada: somarDias(HOJE, -3),
      saida: HOJE,
      status: "cancelada",
    });
    expect((await varrer()).avisados).toEqual([]);
    expect(await avisosDe(pre.id, "saida.lembrete")).toHaveLength(0);
    expect(await avisosDe(cancelada.id, "saida.lembrete")).toHaveLength(0);
  });

  it("mostra o saldo quando há, e cala quando está pago", async () => {
    const comSaldo = await umaReserva({
      entrada: somarDias(HOJE, -3),
      saida: HOJE,
      pagoCentavos: 48_870,
    });
    const quitada = await umaReserva({
      entrada: somarDias(HOJE, -3),
      saida: HOJE,
      pagoCentavos: 162_900,
    });
    await varrer();

    const [a] = await avisosDe(comSaldo.id, "saida.lembrete");
    expect(a!.corpo).toContain(`saldo de ${formatarReais(114_030)}`);
    const [b] = await avisosDe(quitada.id, "saida.lembrete");
    expect(b!.corpo).not.toContain("saldo");
  });

  it("não manda Pix: quem está de mala na mão não é para ser cobrado", async () => {
    const r = await umaReserva({
      entrada: somarDias(HOJE, -3),
      saida: HOJE,
      pagoCentavos: 48_870,
    });
    await varrer();
    const [aviso] = await avisosDe(r.id, "saida.lembrete");
    expect(aviso!.corpo).not.toContain("Pix");
    expect(aviso!.corpo).not.toContain("copia e cola");
  });

  it("reporta quem não tem contato nenhum, em vez de calar", async () => {
    const r = await umaReserva({
      entrada: somarDias(HOJE, -3),
      saida: HOJE,
      semContato: true,
    });
    const saida = await varrer();
    expect(saida.avisados).toEqual([]);
    expect(saida.semContato).toEqual([r.codigo]);
    expect(await avisosDe(r.id, "saida.lembrete")).toHaveLength(0);
  });

  it("não avisa duas vezes", async () => {
    const r = await umaReserva({ entrada: somarDias(HOJE, -3), saida: HOJE });
    await varrer();
    expect((await varrer()).avisados).toEqual([]);
    expect(await avisosDe(r.id, "saida.lembrete")).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------

describe("agradecimento depois da estadia", () => {
  const varrer = (hoje = HOJE) =>
    withTenant(anfitriaoId, (tx) => agradecerEstadias(tx, anfitriaoId, hoje));

  it("agradece a quem saiu ontem, com o link de avaliação", async () => {
    const r = await umaReserva({
      entrada: somarDias(HOJE, -4),
      saida: somarDias(HOJE, -1),
      status: "concluida",
    });
    expect((await varrer()).avisados).toEqual([r.codigo]);
    const [aviso] = await avisosDe(r.id, "checkout.concluido");
    expect(aviso!.corpo).toContain("https://exemplo.test/avaliar");
  });

  it("não agradece a quem cancelou", async () => {
    const r = await umaReserva({
      entrada: somarDias(HOJE, -4),
      saida: somarDias(HOJE, -1),
      status: "cancelada",
    });
    expect((await varrer()).avisados).toEqual([]);
    // Agradecer a visita de quem não veio é o erro que faz a pessoa
    // desconfiar de todo o resto que o sistema manda.
    expect(await avisosDe(r.id, "checkout.concluido")).toHaveLength(0);
  });

  it("não agradece no próprio dia da saída", async () => {
    const r = await umaReserva({
      entrada: somarDias(HOJE, -3),
      saida: HOJE,
      status: "concluida",
    });
    expect((await varrer()).avisados).toEqual([]);
    // Quem acabou de sair está dirigindo ou desfazendo mala: a mensagem se
    // perde, e não dá para mandar de novo.
    expect(await avisosDe(r.id, "checkout.concluido")).toHaveLength(0);
  });

  it("recupera até três dias, e não mais", async () => {
    const dentro = await umaReserva({
      entrada: somarDias(HOJE, -6),
      saida: somarDias(HOJE, -3),
      status: "concluida",
    });
    const fora = await umaReserva({
      entrada: somarDias(HOJE, -7),
      saida: somarDias(HOJE, -4),
      status: "concluida",
    });
    expect((await varrer()).avisados).toEqual([dentro.codigo]);
    expect(await avisosDe(fora.id, "checkout.concluido")).toHaveLength(0);
  });

  it("não agradece duas vezes", async () => {
    const r = await umaReserva({
      entrada: somarDias(HOJE, -4),
      saida: somarDias(HOJE, -1),
      status: "concluida",
    });
    await varrer();
    expect((await varrer()).avisados).toEqual([]);
    expect(await avisosDe(r.id, "checkout.concluido")).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------

describe("confirmação de cancelamento", () => {
  const cancelar = (id: string) =>
    withTenant(anfitriaoId, (tx) =>
      mudarStatus(tx, anfitriaoId, id, "cancelada", {
        autor: AUTOR,
        hojeNaCasa: HOJE,
      }),
    );

  it("avisa hóspede e casa, com as datas liberadas", async () => {
    const r = await umaReserva({ entrada: somarDias(HOJE, 20) });
    await cancelar(r.id);

    const avisos = await avisosDe(r.id, "reserva.cancelada");
    expect(avisos).toHaveLength(4);
    expect(avisos.filter((a) => a.paraQuem === "hospede")).toHaveLength(2);
    expect(avisos.filter((a) => a.paraQuem === "anfitriao")).toHaveLength(2);

    const [doHospede] = avisos.filter((a) => a.paraQuem === "hospede");
    expect(doHospede!.corpo).toContain("foi cancelada");
  });

  it("diz que não há o que devolver quando nada foi pago", async () => {
    const r = await umaReserva({ entrada: somarDias(HOJE, 20) });
    await cancelar(r.id);
    const [aviso] = (await avisosDe(r.id, "reserva.cancelada")).filter(
      (a) => a.paraQuem === "hospede",
    );
    expect(aviso!.corpo).toContain("não há nada a devolver");
  });

  it("diz o valor pago quando houve pagamento", async () => {
    const r = await umaReserva({
      entrada: somarDias(HOJE, 20),
      pagoCentavos: 48_870,
    });
    await cancelar(r.id);
    const [aviso] = (await avisosDe(r.id, "reserva.cancelada")).filter(
      (a) => a.paraQuem === "hospede",
    );
    // Omitir o dinheiro quando não há devolução é o que parece esconder — e
    // a pessoa descobre do mesmo jeito, achando que foi enganada.
    expect(aviso!.corpo).toContain(formatarReais(48_870));
  });

  it("não avisa quem não apareceu: no_show não é cancelamento", async () => {
    const r = await umaReserva({ entrada: somarDias(HOJE, 20) });
    await withTenant(anfitriaoId, (tx) =>
      mudarStatus(tx, anfitriaoId, r.id, "no_show", {
        autor: AUTOR,
        hojeNaCasa: HOJE,
      }),
    );
    expect(await avisosDe(r.id, "reserva.cancelada")).toHaveLength(0);
  });
});
