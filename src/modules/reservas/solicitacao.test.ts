import { describe, expect, it } from "vitest";

import { notaDaCasa, separarObservacao } from "./status";

describe("as duas vozes da observação", () => {
  it("sem nota, tudo é do hóspede", () => {
    const r = separarObservacao("Chegamos por volta das 22h.");
    expect(r.doHospede).toBe("Chegamos por volta das 22h.");
    expect(r.dasNotas).toEqual([]);
  });

  it("separa a nota da casa da fala do hóspede", () => {
    /*
      O defeito que isto conserta só apareceu no navegador: a nota aparecia
      DENTRO das aspas da fala do hóspede, pondo na boca de quem pediu o que
      a recepção anotou.
    */
    const texto = ["Chegamos por volta das 22h.", notaDaCasa("descartada", "era teste")].join("\n");
    const r = separarObservacao(texto);
    expect(r.doHospede).toBe("Chegamos por volta das 22h.");
    expect(r.dasNotas).toEqual(["era teste"]);
  });

  it("guarda as notas na ordem em que foram escritas", () => {
    const texto = [
      notaDaCasa("descartada", "não respondeu"),
      notaDaCasa("nova", "voltou a procurar"),
    ].join("\n");
    const r = separarObservacao(texto);
    expect(r.doHospede).toBeNull();
    expect(r.dasNotas).toEqual(["não respondeu", "voltou a procurar"]);
  });

  it("pedido sem observação nenhuma", () => {
    expect(separarObservacao(null)).toEqual({ doHospede: null, dasNotas: [] });
  });

  it("colchete no meio da frase do hóspede continua sendo dele", () => {
    // A marca só vale no COMEÇO da linha, e com um rótulo conhecido.
    const r = separarObservacao("Vamos levar o cachorro [pequeno] conosco.");
    expect(r.doHospede).toBe("Vamos levar o cachorro [pequeno] conosco.");
    expect(r.dasNotas).toEqual([]);
  });

  it("um rótulo inventado não vira nota da casa", () => {
    const r = separarObservacao("[urgente] por favor confirmem hoje");
    expect(r.doHospede).toBe("[urgente] por favor confirmem hoje");
    expect(r.dasNotas).toEqual([]);
  });
});
