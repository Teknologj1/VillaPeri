import { readFileSync } from "node:fs";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { linkDoWhatsApp } from "./contato-da-casa";

function arquivos(dir: string): string[] {
  const achados: string[] = [];
  for (const nome of readdirSync(dir)) {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) achados.push(...arquivos(caminho));
    else if (/\.tsx?$/.test(nome)) achados.push(caminho);
  }
  return achados;
}

describe("o número tem UMA fonte", () => {
  /*
    O site lia `NEXT_PUBLIC_WHATSAPP`, que o Next fixa no momento do build, e
    as notificações liam `propriedade.whatsapp_contato`, que o proprietário
    edita no painel. Ele trocou o número no painel, o banco mudou, e o site
    seguiu publicando o antigo — sem nada na tela que denunciasse.

    Agora a variável de ambiente serve só ao seed, como valor inicial de uma
    instalação nova. Qualquer outro uso traz a divergência de volta.
  */
  it("NEXT_PUBLIC_WHATSAPP só é LIDA pelo seed", () => {
    // A leitura, não a menção: os comentários que contam esta história citam
    // o nome da variável, e proibir a palavra proibiria explicar o porquê.
    const usos = arquivos(join(process.cwd(), "src"))
      .filter((c) => !c.includes(".test."))
      .filter((c) =>
        /process\.env\.NEXT_PUBLIC_WHATSAPP/.test(readFileSync(c, "utf8")),
      )
      .map((c) => c.replace(process.cwd() + "/", ""));

    expect(usos).toEqual(["src/db/seed.ts"]);
  });

  it("nenhuma página pública monta o link da casa à mão", () => {
    /*
      Quem precisa do link usa `linkDoWhatsApp`, que recebe o número do
      cadastro. Montar a URL na página é o caminho de volta para o número
      escrito em dois lugares.

      Vale só para as páginas públicas: as telas do painel também têm `wa.me`,
      mas para falar com o HÓSPEDE, com o telefone da reserva. É outro número
      e outro assunto.
    */
    const publicas = [join(process.cwd(), "src/app/(site)"), join(process.cwd(), "src/app/fnrh")];
    const soltos = publicas
      .flatMap((d) => arquivos(d))
      .filter((c) => !c.includes(".test."))
      .filter((c) => /wa\.me\//.test(readFileSync(c, "utf8")))
      .map((c) => c.replace(process.cwd() + "/", ""));

    expect(soltos).toEqual([]);
  });
});

describe("linkDoWhatsApp", () => {
  it("monta o link com a mensagem escapada", () => {
    expect(linkDoWhatsApp("5562993046606", "Olá! Tudo bem?")).toBe(
      "https://wa.me/5562993046606?text=Ol%C3%A1!%20Tudo%20bem%3F",
    );
  });

  it("sem número cadastrado, devolve nulo", () => {
    // Quem chama cai na página de contato: um botão que não leva a lugar
    // nenhum é pior que um desvio.
    expect(linkDoWhatsApp(null, "oi")).toBeNull();
  });
});
