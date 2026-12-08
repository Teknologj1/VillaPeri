import { describe, expect, it } from "vitest";

import { type ItemBuscavel, ordenarPorRelevancia, pontuar } from "./busca";

const CAFE: ItemBuscavel = {
  titulo: "Café da manhã",
  texto: "A casa não oferece café da manhã. A cozinha tem cafeteira com coador.",
  termos: ["cafe da manha", "cafe", "desjejum", "incluso"],
};

const COZINHA: ItemBuscavel = {
  titulo: "A cozinha",
  texto:
    "Cozinha completa: geladeira, cooktop e forno, airfryer, cafeteira com " +
    "coador, pratos, talheres e taças.",
  termos: ["cozinha", "geladeira", "cafeteira", "louca"],
};

const REMARCAR: ItemBuscavel = {
  titulo: "Remarcar datas",
  texto: "O sistema recalcula pelo preço de hoje e mostra a diferença.",
  termos: ["remarcar", "mudar data", "trocar"],
};

const VEM_NA_CASA: ItemBuscavel = {
  titulo: "O que já vem na casa",
  texto: "Roupas de cama e banho são fornecidas. Máquina de lavar e varal.",
  termos: ["toalha", "lencol", "roupa de cama"],
};

const SILENCIO: ItemBuscavel = {
  titulo: "Horário de silêncio",
  texto: "O silêncio vale a partir das 22 horas, na casa e na piscina.",
  termos: ["silencio", "barulho", "horario", "piscina"],
};

describe("o que casa e o que não casa", () => {
  it("não casa pedaço de palavra", () => {
    /*
      O defeito que esta busca existe para consertar: a versão antiga fazia
      `texto.includes(palavra)`, e "tem" casava dentro de "sisTEMa" — a
      pergunta "tem café da manhã?" devolvia o item de remarcar datas.

      O exemplo aqui não usa "tem" porque "tem" virou palavra de função e
      nem chega a ser comparado: o teste passaria sem a regra existir. Foi a
      mutação que mostrou isso — troquei `startsWith` por `includes` e ele
      seguiu verde. Com "porta" dentro de "suporta", ele morde.
    */
    const item = {
      titulo: "A varanda",
      texto: "A estrutura suporta rede e espreguiçadeira.",
      termos: [],
    };
    expect(pontuar(item, "tem porta de vidro?")).toBe(0);
  });

  it("casa o plural com o singular", () => {
    // "cachoeira" e "cachoeiras" são a mesma pergunta. Exigir o número certo
    // numa busca de WhatsApp é garantir que metade não ache nada.
    const item = { titulo: "Cachoeiras", texto: "", termos: [] };
    expect(pontuar(item, "tem cachoeira perto?")).toBeGreaterThan(0);
  });

  it("casa sem acento", () => {
    expect(pontuar(CAFE, "cafe da manha")).toBeGreaterThan(0);
    expect(pontuar(CAFE, "CAFÉ DA MANHÃ")).toBeGreaterThan(0);
  });

  it("o prefixo só vale de quatro letras", () => {
    /*
      Com três, "lar" alcançaria "lareira" — e, pior, os verbos curtos de
      pergunta voltariam a varrer a base inteira.

      "lar" e não "ter" de propósito: "ter" é palavra de função e some antes
      da comparação, então o teste passaria mesmo sem a regra. Descobri
      mutando o limite de 4 para 3 e vendo o verde continuar.
    */
    const item = { titulo: "Lareira", texto: "", termos: [] };
    expect(pontuar(item, "lar aconchegante")).toBe(0);
    // Quatro letras já alcançam: "lare" é começo de "lareira".
    expect(pontuar(item, "lare")).toBeGreaterThan(0);
  });
});

describe("o peso de onde a palavra aparece", () => {
  it("título pesa mais que palavra-chave, que pesa mais que corpo", () => {
    const noTitulo = { titulo: "Piscina", texto: "", termos: [] };
    const nosTermos = { titulo: "Área externa", texto: "", termos: ["piscina"] };
    const noTexto = { titulo: "Área externa", texto: "Tem piscina.", termos: [] };
    expect(pontuar(noTitulo, "piscina")).toBeGreaterThan(pontuar(nosTermos, "piscina"));
    expect(pontuar(nosTermos, "piscina")).toBeGreaterThan(pontuar(noTexto, "piscina"));
  });

  it("conta uma vez só por palavra, mesmo repetida na pergunta", () => {
    expect(pontuar(CAFE, "cafe cafe cafe")).toBe(pontuar(CAFE, "cafe"));
  });
});

describe("palavras que não dizem do que se trata", () => {
  it("'que' não faz um item vencer por casar com o título", () => {
    /*
      "pode fazer barulho até QUE horas?" devolvia "O QUE já vem na casa",
      por três pontos de título — mais que o item de horário de silêncio.
      A palavra mais comum da língua vencia a que importava.
    */
    const ordem = ordenarPorRelevancia(
      [VEM_NA_CASA, SILENCIO],
      "pode fazer barulho até que horas?",
    );
    expect(ordem[0]).toBe(SILENCIO);
  });

  it("pergunta só de palavras de função ainda tenta responder", () => {
    // Devolver nada por engano é pior que tentar: o custo de tentar é zero.
    expect(pontuar(VEM_NA_CASA, "o que")).toBeGreaterThan(0);
  });
});

describe("a ordem do resultado", () => {
  it("quem responde melhor vem primeiro", () => {
    const ordem = ordenarPorRelevancia([COZINHA, CAFE], "tem café da manhã?");
    expect(ordem[0]).toBe(CAFE);
  });

  it("quem não responde fica de fora", () => {
    // Devolver algo fraco é pior que devolver nada: a RIIA responde com o
    // que recebe, e um item errado vira uma frase errada ao hóspede.
    const ordem = ordenarPorRelevancia([REMARCAR, CAFE], "café da manhã");
    expect(ordem).toEqual([CAFE]);
  });

  it("empate mantém a ordem editorial da base", () => {
    const a = { titulo: "Piscina", texto: "", termos: [] };
    const b = { titulo: "Piscina", texto: "", termos: [] };
    expect(ordenarPorRelevancia([a, b], "piscina")).toEqual([a, b]);
    expect(ordenarPorRelevancia([b, a], "piscina")).toEqual([b, a]);
  });

  it("busca vazia não devolve tudo com pontuação", () => {
    expect(pontuar(CAFE, "")).toBe(0);
    expect(ordenarPorRelevancia([CAFE, COZINHA], "")).toEqual([]);
  });
});
