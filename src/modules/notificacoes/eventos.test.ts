import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { EVENTOS, EVENTOS_COM_PIX, TODOS_OS_EVENTOS } from "./eventos";

/**
 * O registro de eventos e o documento do parceiro dizem a mesma coisa.
 *
 * O defeito que este teste existe para não deixar repetir: `cobranca.enviada`
 * ficou meses fora da tabela de `docs/envios-para-a-riia.md`. Onze eventos
 * emitidos, dez documentados — e o que faltava era justamente a mensagem com
 * o Pix dentro, que é a que mais importa para quem recebe.
 *
 * Nada ligava as duas listas: o código espalhava as strings por quatro
 * arquivos e o documento era escrito à mão. Nenhum teste, nenhum tipo e
 * nenhuma revisão pegariam — não há erro em lugar nenhum, só uma linha que
 * não foi escrita.
 */
const DOC = join(process.cwd(), "docs/envios-para-a-riia.md");

function eventosDoDocumento(): string[] {
  const texto = readFileSync(DOC, "utf8");
  const tabela = texto.slice(texto.indexOf("## 5."));
  const fim = tabela.indexOf("\n## ", 3);
  const secao = fim === -1 ? tabela : tabela.slice(0, fim);

  // As linhas de tabela cujo primeiro campo é um `evento` entre crases.
  const achados: string[] = [];
  for (const linha of secao.split("\n")) {
    const m = /^\|\s*`([a-z_]+\.[a-z_]+)`\s*\|/.exec(linha);
    if (m) achados.push(m[1]!);
  }
  return achados;
}

describe("o registro de eventos e o documento da RIIA", () => {
  it("a tabela do documento tem exatamente os eventos que o código emite", () => {
    expect(eventosDoDocumento().sort()).toEqual([...TODOS_OS_EVENTOS].sort());
  });

  it("a tabela está na mesma ordem do registro, que é a ordem do fluxo", () => {
    // Não é frescura: o parceiro lê a tabela de cima para baixo para entender
    // a sequência do atendimento. Fora de ordem, ela vira lista alfabética de
    // fatos soltos.
    expect(eventosDoDocumento()).toEqual(TODOS_OS_EVENTOS);
  });

  it("a descrição de cada evento é a que o documento publica", () => {
    const texto = readFileSync(DOC, "utf8");
    for (const [evento, quando] of Object.entries(EVENTOS)) {
      const linha = texto
        .split("\n")
        .find((l) => l.startsWith(`| \`${evento}\``));
      expect(linha, `sem linha para ${evento}`).toBeTruthy();
      // Sem os asteriscos: o documento pode pôr um trecho em negrito, e isso
      // é decisão de quem escreve para o parceiro, não divergência de dado.
      expect(linha!.replaceAll("*", ""), `descrição divergente de ${evento}`)
        .toContain(quando);
    }
  });

  /*
    A lista dos que levam Pix é conferida contra os CONSTRUTORES, não contra a
    minha contagem.

    Eu escrevi "três" e errei: `saldo.a_vencer` também manda Pix copia e cola,
    e eu o deixei de fora da lista e da ressalva que escrevi para o parceiro —
    o mesmo defeito que este arquivo existe para impedir, cometido de novo no
    mesmo dia. Quem achou foi a mutação, não eu.

    Conta os blocos de Pix no `textos.ts` em vez de os nomear: assim, o quarto
    construtor que nascer com Pix derruba este teste em vez de sair calado.
  */
  it("todo construtor que monta Pix tem evento marcado no registro", () => {
    const textos = readFileSync(
      join(process.cwd(), "src/modules/notificacoes/textos.ts"),
      "utf8",
    );
    const comPix = textos.match(/^\s+codigoPix: string( \| null)?;$/gm) ?? [];
    expect(
      comPix.length,
      "um construtor ganhou ou perdeu bloco de Pix: acerte EVENTOS_COM_PIX e a ressalva da seção 1 do documento",
    ).toBe(EVENTOS_COM_PIX.length);
  });

  it("os eventos com Pix estão no registro e avisados no documento", () => {
    for (const e of EVENTOS_COM_PIX) {
      expect(TODOS_OS_EVENTOS).toContain(e);
    }
    const texto = readFileSync(DOC, "utf8");
    // A ressalva existe e nomeia os três: sem os nomes, ela é conselho vago.
    expect(texto).toContain("bloco do Pix");
    for (const e of EVENTOS_COM_PIX) {
      const depoisDaRessalva = texto.slice(texto.indexOf("bloco do Pix"));
      expect(depoisDaRessalva, `${e} não é nomeado na ressalva`).toContain(e);
    }
  });
});
