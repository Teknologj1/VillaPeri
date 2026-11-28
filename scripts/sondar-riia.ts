import { createHmac, randomUUID } from "node:crypto";

import { config } from "dotenv";

config({ path: [".env.local", ".env"], quiet: true });

/**
 * Confere o aperto de mão com a RIIA sem entregar mensagem a ninguém.
 *
 * Existe porque a pergunta mais provável de quebrar o primeiro teste ao vivo
 * não é o nosso código: é se o segredo gravado aqui é o mesmo que o parceiro
 * gravou lá. Descobrir isso com uma mensagem de verdade custa um WhatsApp
 * enviado para alguém e um "não chegou" sem explicação.
 *
 * Duas requisições que, juntas, respondem:
 *
 *   A) assinatura com segredo ERRADO  → esperado 401. Prova que eles validam.
 *   B) assinatura com o segredo CERTO, telefone impossível ("0")
 *                                     → esperado 4xx que NÃO seja 401, o que
 *                                       prova que o segredo bate. O telefone
 *                                       impossível é o que garante que nada
 *                                       seja entregue a ninguém.
 *
 * O valor do segredo nunca é impresso — só o tamanho.
 *
 * Uso:
 *   npm run riia:sondar
 *
 * Precisa de RIIA_WEBHOOK_URL e RIIA_WEBHOOK_SEGREDO no ambiente. Para sondar
 * produção de fora dela, exporte as duas antes de rodar.
 */
type Resultado = { status: number; corpo: string };

function assinar(corpo: string, segredo: string): string {
  const t = Math.floor(Date.now() / 1000);
  const hex = createHmac("sha256", segredo).update(`${t}.${corpo}`).digest("hex");
  return `t=${t},v1=${hex}`;
}

async function sondar(
  url: string,
  rotulo: string,
  segredo: string,
  telefone: string,
): Promise<Resultado> {
  const corpo = JSON.stringify({
    id: `sondagem-${randomUUID()}`,
    canal: "whatsapp",
    telefone,
    nome: "Sondagem Villa Peri",
    texto: "Sondagem de integração. Não entregar.",
    evento: "sondagem",
    tentativa: 1,
    referencia: null,
  });

  const t0 = Date.now();
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-VillaPeri-Assinatura": assinar(corpo, segredo),
      },
      body: corpo,
    });
    const texto = (await r.text().catch(() => "")).slice(0, 220).replace(/\s+/g, " ");
    console.log(`${rotulo}  HTTP ${r.status}  ${Date.now() - t0}ms  ${texto}`);
    return { status: r.status, corpo: texto };
  } catch (erro) {
    const mensagem = erro instanceof Error ? erro.message : String(erro);
    console.log(`${rotulo}  não respondeu em ${Date.now() - t0}ms — ${mensagem.slice(0, 160)}`);
    return { status: 0, corpo: mensagem };
  }
}

async function principal() {
  const url = process.env.RIIA_WEBHOOK_URL;
  const segredo = process.env.RIIA_WEBHOOK_SEGREDO;
  if (!url || !segredo) {
    console.error(
      "Faltam RIIA_WEBHOOK_URL e RIIA_WEBHOOK_SEGREDO.\n" +
        "Em produção elas estão nas variáveis do projeto na Vercel.",
    );
    process.exit(1);
  }

  console.log(`endpoint: ${url}`);
  console.log(`segredo:  ${segredo.length} caracteres (valor nunca impresso)\n`);

  const a = await sondar(url, "A (segredo errado)", `${segredo}-errado`, "5562999000000");
  const b = await sondar(url, "B (segredo certo) ", segredo, "0");

  console.log("\n--- leitura ---");
  if (a.status === 0 && b.status === 0) {
    console.log("Nenhuma das duas chegou: o endpoint não respondeu.");
  } else if (a.status === 401 && b.status !== 401 && b.status !== 0) {
    console.log("Eles validam a assinatura, e o nosso segredo BATE.");
    console.log("O teste ao vivo pode ir.");
  } else if (b.status === 401) {
    console.log(
      "O segredo NÃO bate: assinatura correta do nosso lado e 401 do lado deles.\n" +
        "Toda mensagem falharia. Combine o segredo de novo antes do teste ao vivo.",
    );
  } else if (a.status === b.status) {
    // O caso que aconteceu na primeira sondagem: 404 nas duas, com
    // "integração não configurada para esta instância" — e o MESMO 404 para um
    // nome de instância inexistente. Quando as duas respostas são iguais, a
    // assinatura nem foi avaliada: o pedido parou antes disso.
    console.log(
      `As duas respostas são iguais (${a.status}), então a assinatura nem foi\n` +
        "avaliada: o pedido para antes disso. Isso é configuração do lado do\n" +
        "parceiro, não do nosso. O corpo da resposta diz o quê.",
    );
  } else {
    console.log(`Inconclusivo: A=${a.status}, B=${b.status}.`);
  }
}

principal().catch((erro) => {
  console.error(erro instanceof Error ? erro.message : erro);
  process.exit(1);
});
