import { describe, expect, it } from "vitest";

import { comSinal, marcada } from "./sinal";

describe("comSinal", () => {
  it("despesa normal entra positiva", () => {
    expect(comSinal(45_990, false)).toBe(45_990);
  });

  it("devolução entra negativa", () => {
    expect(comSinal(5_990, true)).toBe(-5_990);
  });

  it("corrigir uma devolução NÃO a transforma em despesa", () => {
    /*
      A regressão que motivou esta função. A tela de correção pré-enche o
      valor em módulo (é o que a pessoa quer digitar: "59,90", não "-59,90"),
      e antes gravava sempre positivo. Quem entrasse numa devolução para
      arrumar a descrição virava o sinal sem ver: o mês deixava de receber um
      abatimento de R$ 59,90 e passava a receber uma cobrança de R$ 59,90.
    */
    const naTela = Math.abs(-5_990);
    expect(comSinal(naTela, true)).toBe(-5_990);
  });

  it("desmarcar a caixa conserta um sinal lançado errado", () => {
    // O caminho inverso tem de funcionar: a devolução que foi lançada como
    // despesa é justamente a correção mais útil da tela.
    expect(comSinal(5_990, false)).toBe(5_990);
  });

  it("não deixa o sinal entrar duas vezes", () => {
    // Se o valor já chegar negativo, marcar "devolução" não pode devolvê-lo
    // ao positivo. O sinal é a caixa, e só ela.
    expect(comSinal(-5_990, true)).toBe(-5_990);
    expect(comSinal(-5_990, false)).toBe(5_990);
  });
});

describe("marcada", () => {
  it("caixa não enviada é caixa desmarcada", () => {
    // O navegador não envia a caixa desmarcada: o campo chega `undefined`.
    expect(marcada(undefined)).toBe(false);
    expect(marcada("")).toBe(false);
  });

  it("'on' é marcada", () => {
    expect(marcada("on")).toBe(true);
  });

  it("qualquer valor presente é marcada", () => {
    // Não vale comparar com `"on"` e só: o `value` é editável no HTML, e uma
    // caixa com `value="sim"` tem de contar.
    expect(marcada("sim")).toBe(true);
  });
});
