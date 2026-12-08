import { describe, expect, it } from "vitest";

import { escondeFlutuante } from "./onde-flutua";

describe("onde o flutuante do WhatsApp não aparece", () => {
  it("some em /reservar, onde cobriria o botão de enviar o pedido", () => {
    expect(escondeFlutuante("/reservar")).toBe(true);
  });

  it("aparece na página de pedido enviado", () => {
    /*
      Separado do caso acima de propósito: trocar a comparação exata por
      `startsWith("/reservar")` esconderia o botão aqui também, e esta é a
      página em que mais gente quer falar com a casa — acabou de mandar o
      pedido e quer saber quando responde.
    */
    expect(escondeFlutuante("/reservar/enviado")).toBe(false);
  });

  it("aparece no resto do site", () => {
    for (const caminho of ["/", "/a-casa", "/galeria", "/pirenopolis", "/politicas", "/contato"]) {
      expect(escondeFlutuante(caminho)).toBe(false);
    }
  });
});
