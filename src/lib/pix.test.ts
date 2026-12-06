import { describe, expect, it } from "vitest";

import { codigoPix, codigoPixValido, crc16, lerCodigoPix } from "./pix";

describe("crc16", () => {
  it("bate com o valor de referência da norma", () => {
    /*
      O cheque padrão do CRC-16/CCITT-FALSE: a string "123456789" dá 0x29B1.
      É o único jeito honesto de saber que a implementação está certa — um
      CRC errado produz um código que PARECE válido e só é recusado no
      aplicativo do banco, com "código inválido" e nenhuma explicação.
    */
    expect(crc16("123456789")).toBe("29B1");
  });

  it("devolve sempre quatro dígitos", () => {
    // Um CRC pequeno sem o zero à esquerda desloca tudo e invalida o código.
    for (const t of ["a", "bb", "ccc", "Villa Peri", ""]) {
      expect(crc16(t)).toMatch(/^[0-9A-F]{4}$/);
    }
  });
});

const BASE = {
  chave: "contato@villaperi.com.br",
  nome: "Villa Peri",
  cidade: "Pirenopolis",
};

describe("código Pix", () => {
  it("fecha com um CRC que confere", () => {
    const codigo = codigoPix({ ...BASE, valorCentavos: 162_900 });
    expect(codigoPixValido(codigo)).toBe(true);
  });

  it("carrega os campos obrigatórios do padrão", () => {
    const campos = lerCodigoPix(codigoPix({ ...BASE, valorCentavos: 48_870 }));
    expect(campos.get("00")).toBe("01");
    expect(campos.get("53")).toBe("986"); // real
    expect(campos.get("58")).toBe("BR");
    expect(campos.get("54")).toBe("488.70");
  });

  it("a chave vai dentro da conta do Pix, com o GUI do Banco Central", () => {
    const conta = lerCodigoPix(codigoPix(BASE)).get("26") ?? "";
    const dentro = lerCodigoPix(conta);
    expect(dentro.get("00")).toBe("br.gov.bcb.pix");
    expect(dentro.get("01")).toBe("contato@villaperi.com.br");
  });

  it("o valor sai com duas casas, sempre", () => {
    // "1629" em vez de "1629.00" é recusado por parte dos aplicativos.
    expect(lerCodigoPix(codigoPix({ ...BASE, valorCentavos: 162_900 })).get("54")).toBe("1629.00");
    expect(lerCodigoPix(codigoPix({ ...BASE, valorCentavos: 50_000 })).get("54")).toBe("500.00");
    expect(lerCodigoPix(codigoPix({ ...BASE, valorCentavos: 5 })).get("54")).toBe("0.05");
  });

  it("sem valor, o campo do valor nem aparece", () => {
    // Código de valor livre: quem paga digita quanto quer.
    expect(lerCodigoPix(codigoPix(BASE)).has("54")).toBe(false);
    expect(codigoPixValido(codigoPix(BASE))).toBe(true);
  });

  it("o código da reserva entra como identificador, e volta no extrato", () => {
    const extra = lerCodigoPix(
      codigoPix({ ...BASE, valorCentavos: 1000, identificador: "VP-3K2M" }),
    ).get("62") ?? "";
    // O hífen sai: o padrão só aceita letra e número aqui.
    expect(lerCodigoPix(extra).get("05")).toBe("VP3K2M");
  });

  it("sem identificador, usa o '***' que o padrão manda", () => {
    const extra = lerCodigoPix(codigoPix(BASE)).get("62") ?? "";
    expect(lerCodigoPix(extra).get("05")).toBe("***");
  });

  it("tira acento do nome e da cidade", () => {
    /*
      "Pirenópolis" com acento faz o aplicativo do banco mostrar lixo, ou
      recusar. O padrão é um subconjunto restrito do ASCII.
    */
    const campos = lerCodigoPix(
      codigoPix({ ...BASE, nome: "Pousada Água Clara", cidade: "Pirenópolis" }),
    );
    expect(campos.get("59")).toBe("POUSADA AGUA CLARA");
    expect(campos.get("60")).toBe("PIRENOPOLIS");
  });

  it("corta nome e cidade nos limites do padrão", () => {
    // 25 para o nome, 15 para a cidade. Passar disso quebra o TLV.
    const campos = lerCodigoPix(
      codigoPix({
        ...BASE,
        nome: "Villa Peri Casa de Temporada em Pirenopolis",
        cidade: "Sao Joao da Boa Vista",
      }),
    );
    expect(campos.get("59")?.length).toBe(25);
    expect(campos.get("60")?.length).toBe(15);
  });

  it("todo campo declara o tamanho certo", () => {
    /*
      O defeito que o aplicativo recusa sem explicar: um tamanho em desacordo
      com o conteúdo desloca a leitura de tudo o que vem depois. Remontar o
      código a partir do que foi lido tem de dar exatamente o original.
    */
    const codigo = codigoPix({
      ...BASE,
      valorCentavos: 162_900,
      identificador: "VP-3K2M",
    });
    const campos = lerCodigoPix(codigo);
    const remontado =
      [...campos]
        .filter(([id]) => id !== "63")
        .map(([id, v]) => `${id}${String(v.length).padStart(2, "0")}${v}`)
        .join("") + "6304";
    expect(codigo).toBe(`${remontado}${crc16(remontado)}`);
  });

  it("recusa gerar sem chave cadastrada", () => {
    // Melhor falhar aqui do que entregar ao hóspede um código que não paga
    // ninguém.
    expect(() => codigoPix({ ...BASE, chave: "  " })).toThrow(/Sem chave Pix/);
  });

  it("um código adulterado não passa na conferência", () => {
    const codigo = codigoPix({ ...BASE, valorCentavos: 10_000 });
    const adulterado = codigo.replace("100.00", "900.00");
    expect(codigoPixValido(adulterado)).toBe(false);
  });
});
