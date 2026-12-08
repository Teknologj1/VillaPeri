import { describe, expect, it } from "vitest";

import { comoNoite } from "./data";
import { aoClicar, dentro, gradeDoMes, somarMeses } from "./periodo";

const n = comoNoite;

describe("grade do mês", () => {
  it("põe o dia 1 na coluna do seu dia da semana", () => {
    // 01/12/2026 é uma terça — índice 2, com domingo em 0.
    const g = gradeDoMes(n("2026-12-01"));
    expect(g[0]!.slice(0, 3)).toEqual([null, null, "2026-12-01"]);
  });

  it("devolve só semanas inteiras, para a grade não mudar de altura", () => {
    for (const mes of ["2026-02-01", "2026-12-01", "2027-05-01", "2028-02-01"]) {
      const g = gradeDoMes(n(mes));
      for (const semana of g) expect(semana).toHaveLength(7);
    }
  });

  it("não perde nem inventa dia nenhum, inclusive em ano bissexto", () => {
    const dias = gradeDoMes(n("2028-02-01")).flat().filter(Boolean);
    expect(dias).toHaveLength(29);
    expect(dias[0]).toBe("2028-02-01");
    expect(dias[28]).toBe("2028-02-29");
  });

  it("fevereiro comum tem 28", () => {
    expect(gradeDoMes(n("2026-02-01")).flat().filter(Boolean)).toHaveLength(28);
  });
});

describe("somar meses", () => {
  it("atravessa o ano para frente e para trás", () => {
    expect(somarMeses(n("2026-12-01"), 1)).toBe("2027-01-01");
    expect(somarMeses(n("2026-01-01"), -1)).toBe("2025-12-01");
  });

  it("anda mais de um ano de uma vez", () => {
    expect(somarMeses(n("2026-06-01"), 14)).toBe("2027-08-01");
    expect(somarMeses(n("2026-06-01"), -14)).toBe("2025-04-01");
  });
});

describe("o que um clique faz", () => {
  it("o primeiro marca a entrada", () => {
    expect(aoClicar({ de: null, ate: null }, n("2026-12-25"))).toEqual({
      de: "2026-12-25",
      ate: null,
    });
  });

  it("o segundo, depois da entrada, fecha o período", () => {
    expect(aoClicar({ de: n("2026-12-25"), ate: null }, n("2026-12-28"))).toEqual({
      de: "2026-12-25",
      ate: "2026-12-28",
    });
  });

  it("clicar antes da entrada recomeça, em vez de recusar", () => {
    // Quem errou o mês quer marcar outra entrada, não ouvir que a saída é
    // inválida.
    expect(aoClicar({ de: n("2026-12-25"), ate: null }, n("2026-12-20"))).toEqual({
      de: "2026-12-20",
      ate: null,
    });
  });

  it("clicar no mesmo dia recomeça: estadia de zero noite não existe", () => {
    expect(aoClicar({ de: n("2026-12-25"), ate: null }, n("2026-12-25"))).toEqual({
      de: "2026-12-25",
      ate: null,
    });
  });

  it("com o período fechado, o clique seguinte começa outro", () => {
    expect(
      aoClicar({ de: n("2026-12-25"), ate: n("2026-12-28") }, n("2027-01-02")),
    ).toEqual({ de: "2027-01-02", ate: null });
  });
});

describe("dentro do período", () => {
  it("as pontas não contam como miolo", () => {
    const de = n("2026-12-25");
    const ate = n("2026-12-28");
    expect(dentro(n("2026-12-25"), de, ate)).toBe(false);
    expect(dentro(n("2026-12-26"), de, ate)).toBe(true);
    expect(dentro(n("2026-12-27"), de, ate)).toBe(true);
    expect(dentro(n("2026-12-28"), de, ate)).toBe(false);
  });

  it("sem período fechado, nada está dentro", () => {
    expect(dentro(n("2026-12-26"), n("2026-12-25"), null)).toBe(false);
    expect(dentro(n("2026-12-26"), null, null)).toBe(false);
  });
});
