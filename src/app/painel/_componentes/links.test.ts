import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { GRUPOS, TODOS_OS_LINKS } from "./links";

const RAIZ = join(process.cwd(), "src/app/painel");

/** O arquivo onde a tela de um destino aplica o seu portão. */
function fontesDaTela(href: string): string {
  const pasta = href.replace("/painel", "").replace(/^\//, "");
  const caminhos = [
    join(RAIZ, pasta, "page.tsx"),
    // Várias telas põem o portão num componente ao lado da página, porque é
    // ele que fica dentro do <Suspense>.
    ...["Lista.tsx", "Mes.tsx", "Dia.tsx", "Resultado.tsx", "Conteudo.tsx"].map(
      (f) => join(RAIZ, pasta, f),
    ),
  ];
  return caminhos
    .map((c) => {
      try {
        return readFileSync(c, "utf8");
      } catch {
        return "";
      }
    })
    .join("\n");
}

describe("o menu e as telas concordam", () => {
  it.each(TODOS_OS_LINKS.filter((l) => l.modulo !== null))(
    "$texto exige $modulo, e a tela verifica isso",
    ({ href, modulo }) => {
      /*
        O menu declara o portão ao lado do link para não oferecer o que a
        pessoa não pode abrir. Se a tela passar a exigir outro módulo e este
        arquivo ficar para trás, o menu volta a prometer o que o perfil não
        faz — que é exatamente o defeito que ele veio consertar.

        O menu nunca LIBERA nada: quem decide é a tela. Este teste cuida da
        outra direção, a de esconder demais ou de menos.
      */
      const fonte = fontesDaTela(href);
      expect(fonte).toContain(`"${modulo}", "ver"`);
    },
  );

  it("Início não tem portão, e por isso não declara módulo", () => {
    const inicio = TODOS_OS_LINKS.find((l) => l.href === "/painel");
    expect(inicio?.modulo).toBeNull();
  });

  it("todo destino do menu existe como tela", () => {
    for (const l of TODOS_OS_LINKS) {
      const pasta = l.href.replace("/painel", "").replace(/^\//, "");
      const pagina = join(RAIZ, pasta, "page.tsx");
      expect(() => readFileSync(pagina, "utf8")).not.toThrow();
    }
  });

  it("nenhum destino aparece em dois grupos", () => {
    const hrefs = TODOS_OS_LINKS.map((l) => l.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it("todo grupo tem nome e pelo menos um destino", () => {
    for (const g of GRUPOS) {
      expect(g.titulo.length).toBeGreaterThan(2);
      expect(g.links.length).toBeGreaterThan(0);
    }
  });
});
