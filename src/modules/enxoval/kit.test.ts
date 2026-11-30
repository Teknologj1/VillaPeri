import { describe, expect, it } from "vitest";

import type { PecaDeEnxoval } from "./rotulos";

import {
  type QuartoComCamas,
  coberturaDeTrocas,
  kitDeToalhas,
  kitDoQuarto,
  kitEmTexto,
  somarPecas,
  trocaCompleta,
} from "./kit";

/**
 * As três suítes da Villa Peri, como o proprietário as confirmou em 30/11/2026.
 *
 * As duas térreas com uma cama de casal e uma de solteiro cada; a Suíte 03, o
 * chalé de dois andares, com duas de casal mais uma de solteiro no mezanino.
 *
 *   (1+1) + (1+1) + (2+1) = 7 camas
 *   3 + 3 + 5 = 11 pessoas
 */
const CASA: QuartoComCamas[] = [
  { nome: "Suíte 01", camasCasal: 1, camasSolteiro: 1, banheiros: 1 },
  { nome: "Suíte 02", camasCasal: 1, camasSolteiro: 1, banheiros: 1 },
  { nome: "Suíte 03 — Mezanino", camasCasal: 2, camasSolteiro: 1, banheiros: 1 },
];

describe("a casa cadastrada fecha com a realidade", () => {
  it("são 7 camas", () => {
    const camas = CASA.reduce((s, q) => s + q.camasCasal + q.camasSolteiro, 0);
    expect(camas).toBe(7);
  });

  it("e 11 pessoas", () => {
    // É a capacidade que está no cadastro do tipo de acomodação. Se alguém
    // mexer nas camas e este teste cair, o cadastro é que ficou errado.
    const pessoas = CASA.reduce(
      (s, q) => s + q.camasCasal * 2 + q.camasSolteiro,
      0,
    );
    expect(pessoas).toBe(11);
  });
});

describe("kit de um quarto", () => {
  it("uma de casal e uma de solteiro: dois lençóis por cama, fronhas 2 e 1", () => {
    const kit = kitDoQuarto(CASA[0]!);
    expect(kit.destino).toBe("Suíte 01");
    expect(new Map(kit.pecas.map((p) => [p.peca, p.quantidade]))).toEqual(
      new Map([
        ["lencol_casal", 2],
        ["lencol_solteiro", 2],
        ["fronha", 3],
        ["cobre_leito_casal", 1],
        ["cobre_leito_solteiro", 1],
        ["toalha_piso", 1],
      ]),
    );
  });

  it("o mezanino leva o jogo de solteiro ALÉM dos dois de casal", () => {
    /*
      A suíte do mezanino tem 2 camas de casal e 1 de solteiro. Era a dúvida
      que travava este módulo: se o mezanino fosse a suíte com uma cama de
      casal só, a governança levaria 2 lençóis a menos e uma fronha a mais
      para o quarto errado, todo dia de troca.
    */
    const kit = kitDoQuarto(CASA[2]!);
    const por = new Map(kit.pecas.map((p) => [p.peca, p.quantidade]));
    expect(por.get("lencol_casal")).toBe(4);
    expect(por.get("lencol_solteiro")).toBe(2);
    // 2 fronhas por cama de casal + 1 na de solteiro
    expect(por.get("fronha")).toBe(5);
    expect(por.get("cobre_leito_solteiro")).toBe(1);
  });

  it("não lista peça que o quarto não usa", () => {
    // Um quarto sem cama de solteiro não pode aparecer com "0 lençóis de
    // solteiro" na lista: é linha para a governança ler e ignorar. Hoje as
    // três suítes têm solteiro, mas a regra vale para a cama que mudar.
    const kit = kitDoQuarto({
      nome: "Só casal",
      camasCasal: 1,
      camasSolteiro: 0,
      banheiros: 1,
    });
    expect(kit.pecas.map((p) => p.peca)).not.toContain("lencol_solteiro");
    expect(kit.pecas.map((p) => p.peca)).not.toContain("cobre_leito_solteiro");
  });
});

describe("toalhas", () => {
  it("são por pessoa, e da casa — não do quarto", () => {
    /*
      A casa é locada inteira: os hóspedes se distribuem pelas suítes quando
      chegam, e ninguém sabe quem dorme onde. Contar toalha por quarto
      obrigaria a adivinhar, e a governança levaria cinco toalhas para uma
      suíte e nenhuma para a outra.
    */
    const kit = kitDeToalhas(7);
    expect(kit.destino).toBe("Para a casa");
    expect(new Map(kit.pecas.map((p) => [p.peca, p.quantidade]))).toEqual(
      new Map([
        ["toalha_banho", 7],
        ["toalha_rosto", 7],
      ]),
    );
  });

  it("nenhuma pessoa, nenhuma toalha", () => {
    expect(kitDeToalhas(0).pecas).toHaveLength(0);
  });

  it("nenhum quarto fica sem toalha de piso", () => {
    // Essa é do quarto, porque é do banheiro: cada suíte tem o seu.
    for (const q of CASA) {
      const por = new Map(kitDoQuarto(q).pecas.map((p) => [p.peca, p.quantidade]));
      expect(por.get("toalha_piso")).toBe(1);
    }
  });
});

describe("troca completa da casa", () => {
  it("arruma TODAS as camas, mesmo com poucos hóspedes", () => {
    /*
      Dois hóspedes alugando a casa inteira continuam com as três suítes
      abertas, e vão olhar as três. Cama desarrumada numa suíte que o hóspede
      abre é cama desarrumada. Toalha, não: essa segue quem chega.
    */
    const kits = trocaCompleta(CASA, 2);
    expect(kits).toHaveLength(4); // três quartos + as toalhas
    const total = somarPecas(kits);
    expect(total.get("lencol_casal")).toBe(8); // 4 camas de casal × 2
    expect(total.get("lencol_solteiro")).toBe(6); // 3 de solteiro × 2
    expect(total.get("toalha_banho")).toBe(2); // e não 11
  });

  it("a casa lotada: 11 toalhas de banho", () => {
    expect(somarPecas(trocaCompleta(CASA, 11)).get("toalha_banho")).toBe(11);
  });

  it("casa vazia não gera kit de toalha nenhum", () => {
    const kits = trocaCompleta(CASA, 0);
    expect(kits).toHaveLength(3);
    expect(kits.some((k) => k.destino === "Para a casa")).toBe(false);
  });

  it("a conta da troca completa, peça por peça", () => {
    const total = somarPecas(trocaCompleta(CASA, 11));
    expect(Object.fromEntries(total)).toEqual({
      lencol_casal: 8,
      lencol_solteiro: 6,
      // 4 camas de casal × 2 + 3 de solteiro × 1 = 11
      fronha: 11,
      cobre_leito_casal: 4,
      cobre_leito_solteiro: 3,
      toalha_piso: 3,
      toalha_banho: 11,
      toalha_rosto: 11,
    });
  });
});

describe("cobertura de trocas", () => {
  /** Três trocas completas de folga em cada peça. */
  const estoqueFolgado = new Map<PecaDeEnxoval, number>([
    ["lencol_casal", 24],
    ["lencol_solteiro", 18],
    ["fronha", 39],
    ["cobre_leito_casal", 12],
    ["cobre_leito_solteiro", 9],
    ["toalha_piso", 9],
    ["toalha_banho", 33],
    ["toalha_rosto", 33],
  ]);

  it("conta quantas viradas o estoque aguenta", () => {
    const { trocas } = coberturaDeTrocas(CASA, 11, new Map(estoqueFolgado));
    expect(trocas).toBe(3);
  });

  it("aponta a peça que é o gargalo, e quanto falta", () => {
    /*
      O número útil não é "quantos lençóis a casa tem", é "quantas viradas eu
      faço antes de depender da máquina de lavar". Numa saída e chegada no
      mesmo dia, o jogo que saiu da cama está sujo — se o estoque cobre uma
      troca só, a casa está apostando na lavagem ficar pronta no intervalo.
      E a peça que falta primeiro é quase sempre a fronha.
    */
    const magro = new Map(estoqueFolgado);
    magro.set("fronha", 20); // dá para uma troca (11) e sobram 9
    const { trocas, gargalo } = coberturaDeTrocas(CASA, 11, magro);
    expect(trocas).toBe(1);
    expect(gargalo?.peca).toBe("fronha");
    expect(gargalo?.falta).toBe(2); // 22 − 20
  });

  it("estoque vazio é zero trocas, não uma", () => {
    const { trocas, gargalo } = coberturaDeTrocas(CASA, 11, new Map());
    expect(trocas).toBe(0);
    expect(gargalo).not.toBeNull();
  });

  it("casa sem quarto cadastrado não finge cobertura infinita", () => {
    // Antes de alguém cadastrar os quartos, a resposta honesta é zero — e não
    // "Infinity trocas", que é o que um mínimo sobre conjunto vazio devolve.
    const { trocas } = coberturaDeTrocas([], 0, new Map(estoqueFolgado));
    expect(trocas).toBe(0);
  });
});

describe("kit em texto", () => {
  it("lê como a governança lê no celular", () => {
    expect(kitEmTexto(kitDoQuarto(CASA[2]!))).toBe(
      "4 lençóis de casal · 2 lençóis de solteiro · 5 fronhas · " +
        "2 cobre-leitos de casal · 1 cobre-leito de solteiro · 1 toalha de piso",
    );
  });

  it("singular e plural, cada um no seu lugar", () => {
    expect(kitEmTexto(kitDeToalhas(1))).toBe("1 toalha de banho · 1 toalha de rosto");
  });
});
