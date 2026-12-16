import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";

import { config } from "dotenv";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { fecharConexao } from "@/db/client";
import * as schema from "@/db/schema";
import { withTenant } from "@/db/tenant";
import { anfitriao } from "@/modules/anfitriao/schema";

import { notificacao } from "./schema";
import { drenarFila, enfileirar } from "./service";

config({ path: [".env.local", ".env"], quiet: true });

const clienteOwner = postgres(process.env.DATABASE_URL_MIGRATOR!, { max: 5 });
const dbOwner = drizzle(clienteOwner, { schema });

const NOME = "__teste_contrato_riia";
const SEGREDO = "segredo-de-ensaio-com-tamanho-suficiente-0000";
/** O número que a DisparaAI responde como "sem WhatsApp". */
const SEM_WHATSAPP = "5562999000001";

let anfitriaoId: string;
let servidor: Server;
let porta: number;

/**
 * O que o validador do outro lado recebeu.
 *
 * Guarda o corpo CRU, não o decodificado: a assinatura é sobre os bytes que
 * foram enviados, e qualquer reserialização pelo caminho (ordem de chaves,
 * espaços) invalidaria a conferência sem que o teste notasse.
 */
type Recebida = {
  cru: string;
  cabecalho: string | undefined;
  id: string;
  telefone: string;
  assinaturaValida: boolean;
  dentroDoPrazo: boolean;
  status: number;
};

const recebidas: Recebida[] = [];
/** Ids já entregues, como a DisparaAI guarda por 7 dias. */
const jaEntregues = new Set<string>();

/**
 * A validação da assinatura como a DisparaAI a descreveu, reimplementada AQUI
 * de propósito.
 *
 * Não reusa o nosso `assinar()`. Se reusasse, um erro no formato do que
 * assinamos — assinar o corpo sem o `t`, assinar o objeto em vez do texto
 * enviado, trocar a ordem — passaria pelos dois lados e o teste diria que
 * está tudo bem. O valor deste teste está exatamente em ser uma segunda
 * implementação, a partir da descrição do parceiro e não do nosso código:
 *
 *   HMAC-SHA256 sobre `t.<corpo cru>`, comparação em tempo constante,
 *   e `t` recusado fora de cinco minutos.
 */
function validar(
  cabecalho: string | undefined,
  cru: string,
): { assinaturaValida: boolean; dentroDoPrazo: boolean } {
  if (!cabecalho) return { assinaturaValida: false, dentroDoPrazo: false };

  const partes = new Map(
    cabecalho.split(",").map((p) => {
      const i = p.indexOf("=");
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()] as const;
    }),
  );
  const t = Number(partes.get("t"));
  const v1 = partes.get("v1") ?? "";
  if (!Number.isFinite(t)) return { assinaturaValida: false, dentroDoPrazo: false };

  const esperado = createHmac("sha256", SEGREDO).update(`${t}.${cru}`).digest();
  const recebido = Buffer.from(v1, "hex");

  const assinaturaValida =
    recebido.length === esperado.length && timingSafeEqual(recebido, esperado);
  const dentroDoPrazo = Math.abs(Date.now() / 1000 - t) <= 300;

  return { assinaturaValida, dentroDoPrazo };
}

beforeAll(async () => {
  servidor = createServer((req, res) => {
    const pedacos: Buffer[] = [];
    req.on("data", (p: Buffer) => pedacos.push(p));
    req.on("end", () => {
      const cru = Buffer.concat(pedacos).toString("utf8");
      const cabecalho = req.headers["x-villaperi-assinatura"] as
        | string
        | undefined;
      const { assinaturaValida, dentroDoPrazo } = validar(cabecalho, cru);

      let status: number;
      let corpoResposta = "";
      let id = "";
      let telefone = "";

      if (!assinaturaValida || !dentroDoPrazo) {
        status = 401;
        corpoResposta = JSON.stringify({ erro: "assinatura inválida" });
      } else {
        const d = JSON.parse(cru) as { id: string; telefone: string };
        id = d.id;
        telefone = d.telefone;

        if (telefone === SEM_WHATSAPP) {
          // O combinado: não adianta reenviar.
          status = 422;
          corpoResposta = JSON.stringify({ erro: "número sem WhatsApp" });
        } else if (jaEntregues.has(id)) {
          // Repetição de mensagem já entregue: 200, sem entregar de novo.
          status = 200;
          corpoResposta = JSON.stringify({ repetida: true });
        } else {
          jaEntregues.add(id);
          // Aceita e enfileira; não espera o WhatsApp.
          status = 202;
          corpoResposta = JSON.stringify({ enfileirada: true });
        }
      }

      recebidas.push({
        cru,
        cabecalho,
        id,
        telefone,
        assinaturaValida,
        dentroDoPrazo,
        status,
      });
      res.writeHead(status, { "content-type": "application/json" });
      res.end(corpoResposta);
    });
  });

  await new Promise<void>((pronto) => {
    servidor.listen(0, "127.0.0.1", () => pronto());
  });
  const endereco = servidor.address();
  porta = typeof endereco === "object" && endereco ? endereco.port : 0;

  process.env.RIIA_WEBHOOK_URL = `http://127.0.0.1:${porta}/webhook/villaperi/ensaio`;
  process.env.RIIA_WEBHOOK_SEGREDO = SEGREDO;

  const [existente] = await dbOwner
    .select()
    .from(anfitriao)
    .where(eq(anfitriao.nome, NOME))
    .limit(1);
  if (existente) {
    await dbOwner
      .delete(notificacao)
      .where(eq(notificacao.anfitriaoId, existente.id));
    await dbOwner.delete(anfitriao).where(eq(anfitriao.id, existente.id));
  }
  const [criado] = await dbOwner
    .insert(anfitriao)
    .values({ nome: NOME, status: "ativa" })
    .returning();
  anfitriaoId = criado!.id;
});

afterAll(async () => {
  await dbOwner.delete(notificacao).where(eq(notificacao.anfitriaoId, anfitriaoId));
  await dbOwner.delete(anfitriao).where(eq(anfitriao.id, anfitriaoId));
  await new Promise<void>((pronto) => servidor.close(() => pronto()));
  await clienteOwner.end();
  await fecharConexao();
});

beforeEach(async () => {
  recebidas.length = 0;
  jaEntregues.clear();
  await dbOwner.delete(notificacao).where(eq(notificacao.anfitriaoId, anfitriaoId));
});

async function enfileirarWhatsapp(
  telefone: string,
  texto: string,
  paraQuem: "hospede" | "anfitriao" = "hospede",
) {
  return withTenant(anfitriaoId, (tx) =>
    enfileirar(tx, [
      {
        anfitriaoId,
        canal: "whatsapp",
        paraQuem,
        destinatario: telefone,
        nomeDestinatario: "Hóspede de Ensaio",
        corpo: texto,
        evento: "reserva.confirmada",
        referenciaTipo: "reserva",
        referenciaId: randomUUID(),
      },
    ]),
  );
}

async function linhas() {
  return dbOwner
    .select()
    .from(notificacao)
    .where(eq(notificacao.anfitriaoId, anfitriaoId));
}

describe("contrato de envio com a DisparaAI", () => {
  it("manda assinatura que um validador independente aceita", async () => {
    await enfileirarWhatsapp("5562999000002", "Olá do ensaio.");
    const r = await drenarFila(anfitriaoId);

    expect(r.enviadas).toBe(1);
    expect(recebidas).toHaveLength(1);

    const rec = recebidas[0]!;
    // A conferência que importa: a assinatura foi calculada sobre `t.<corpo
    // cru>` e bate numa implementação escrita a partir da descrição deles.
    expect(rec.assinaturaValida, "assinatura recusada pelo validador").toBe(true);
    expect(rec.dentroDoPrazo, "o `t` chegou fora dos cinco minutos").toBe(true);
    expect(rec.cabecalho).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    expect(rec.status).toBe(202);
  });

  it("aceita 202 como entregue — não espera o WhatsApp", async () => {
    await enfileirarWhatsapp("5562999000003", "Mensagem.");
    const r = await drenarFila(anfitriaoId);

    // 202 é o normal no contrato deles. Um emissor que só aceitasse 200
    // marcaria tudo como falha e reenviaria cinco vezes a mesma mensagem.
    expect(r.enviadas).toBe(1);
    expect(r.falharam).toBe(0);
    expect((await linhas())[0]?.status).toBe("enviada");
  });

  it("manda o MESMO id na repetição, que é o que deixa eles descartarem", async () => {
    await enfileirarWhatsapp("5562999000004", "Mensagem repetida.");
    const [linha] = await linhas();

    await drenarFila(anfitriaoId);
    // Força o reenvio da mesma linha, como aconteceria se a nossa resposta
    // tivesse se perdido e a fila a devolvesse.
    await dbOwner
      .update(notificacao)
      .set({ status: "pendente", reservadaEm: null })
      .where(eq(notificacao.id, linha!.id));
    await drenarFila(anfitriaoId);

    expect(recebidas).toHaveLength(2);
    expect(recebidas[0]!.id).toBe(recebidas[1]!.id);
    // Eles reconhecem a repetição e respondem 200 sem entregar de novo.
    expect(recebidas[0]!.status).toBe(202);
    expect(recebidas[1]!.status).toBe(200);
    // E o 200 conta como sucesso aqui: a mensagem CHEGOU, na primeira vez.
    expect((await linhas())[0]?.status).toBe("enviada");
  });

  it("número sem WhatsApp falha de uma vez, sem gastar as tentativas", async () => {
    await enfileirarWhatsapp(SEM_WHATSAPP, "Para quem não tem WhatsApp.");

    const r = await drenarFila(anfitriaoId);
    expect(r.falharam).toBe(1);

    const [linha] = await linhas();
    expect(linha?.status).toBe("falhou");
    // Uma tentativa só. Insistir num 422 atrasa em cinco rodadas o aviso à
    // recepção de que o hóspede não foi avisado.
    expect(linha?.tentativas).toBe(1);
    expect(recebidas).toHaveLength(1);
    expect(recebidas[0]!.status).toBe(422);
  });

  it("assina com o segredo configurado, e o errado é recusado", async () => {
    // Prova que a assinatura é conferível de verdade, e não um cabeçalho
    // decorativo que o outro lado aceitaria de qualquer forma.
    process.env.RIIA_WEBHOOK_SEGREDO = "segredo-errado-mas-do-tamanho-certo-000000";
    try {
      await enfileirarWhatsapp("5562999000005", "Com segredo errado.");
      const r = await drenarFila(anfitriaoId);

      expect(r.enviadas).toBe(0);
      expect(recebidas[0]!.assinaturaValida).toBe(false);
      expect(recebidas[0]!.status).toBe(401);
      // 401 não está na lista de permanentes: é falha passageira e a fila
      // tenta de novo, que é o certo — segredo errado se conserta no painel,
      // e a mensagem não deve ser perdida nesse meio-tempo.
      expect((await linhas())[0]?.status).toBe("pendente");
    } finally {
      process.env.RIIA_WEBHOOK_SEGREDO = SEGREDO;
    }
  });

  it("o corpo leva tudo que eles precisam para atender", async () => {
    await enfileirarWhatsapp("5562999000006", "Texto da mensagem.");
    await drenarFila(anfitriaoId);

    const d = JSON.parse(recebidas[0]!.cru) as Record<string, unknown>;
    expect(Object.keys(d).sort()).toEqual(
      [
        "canal",
        "evento",
        "id",
        "nome",
        "para_quem",
        "referencia",
        "telefone",
        "tentativa",
        "texto",
      ].sort(),
    );
    expect(d.canal).toBe("whatsapp");
    expect(d.para_quem).toBe("hospede");
    expect(d.texto).toBe("Texto da mensagem.");
    expect(d.nome).toBe("Hóspede de Ensaio");
    expect(d.tentativa).toBe(1);
    // O texto vai cru, sem modelo aprovado: eles usam o WhatsApp do aparelho
    // da casa, não a API oficial da Meta, então a janela de 24 horas não se
    // aplica. Se um dia mudarem para a API oficial, este teste continua
    // passando e o envio começa a ser recusado lá — por isso está escrito
    // aqui, para a próxima pessoa saber de que premissa dependemos.
    expect(typeof d.texto).toBe("string");
  });

  /*
    `para_quem` existe por um pedido da DisparaAI, e vale a pena registrar o
    motivo: o aviso de chegada e os que vão aos dois lados caem no número do
    ANFITRIÃO. Sem este campo a IA deles lia a resposta dele como se fosse de
    um hóspede e abria atendimento. Com ele, dá para separar quem é quem antes
    de responder.
  */
  it("diz que a mensagem é do anfitrião quando o destino é a casa", async () => {
    await enfileirarWhatsapp("5562999000007", "Chegada de hoje.", "anfitriao");
    await drenarFila(anfitriaoId);

    const d = JSON.parse(recebidas[0]!.cru) as Record<string, unknown>;
    expect(d.para_quem).toBe("anfitriao");
  });
});

/**
 * E o que NÃO temos, dito aqui para ninguém prometer ao parceiro.
 *
 * A resposta deles menciona "horário de atendimento cadastrado": mensagem que
 * chega com a casa fechada é guardada e entregue quando abrir. Isso é do lado
 * DELES. Do nosso lado não existe horário de atendimento nenhum: a fila
 * entrega assim que o `after()` ou o cron roda, a qualquer hora.
 *
 * Fica como teste para que a ausência seja uma decisão visível, e não uma
 * surpresa no dia em que alguém reclamar de aviso à meia-noite.
 */
describe("o que é do lado deles, e não do nosso", () => {
  it("não temos horário de atendimento", () => {
    const fonte = [
      "src/modules/notificacoes/service.ts",
      "src/modules/notificacoes/enviadores.ts",
    ]
      .map((f) => readFileSync(f, "utf8"))
      .join("\n");

    expect(
      /horarioAtendimento|horario_atendimento|expediente/.test(fonte),
      "se isto passou a existir, atualize o combinado com a DisparaAI: hoje " +
        "quem segura mensagem fora do horário é o lado deles",
    ).toBe(false);
  });
});
