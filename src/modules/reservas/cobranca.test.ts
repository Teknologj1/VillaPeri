import { describe, expect, it } from "vitest";

import { codigoPixValido, lerCodigoPix } from "@/lib/pix";

import {
  type DadosDaCobranca,
  cobrar,
  oQueFaltaCobrar,
  saldoCentavos,
  vencimentoDoSaldo,
} from "./cobranca";

const RESERVA: DadosDaCobranca = {
  codigo: "VP-3K2M",
  entrada: "2026-12-15",
  totalCentavos: 162_900,
  sinalCentavos: 48_870, // 30%
  pagoCentavos: 0,
  recebedor: {
    chavePix: "contato@villaperi.com.br",
    nome: "Villa Peri",
    cidade: "Pirenopolis",
  },
};

describe("quando o saldo vence", () => {
  it("é a VÉSPERA da entrada, não o dia do check-in", () => {
    /*
      Decisão do proprietário. Chegar com saldo em aberto vira conversa de
      dinheiro na porta, com a mala na mão — o pior momento possível para as
      duas partes.
    */
    expect(vencimentoDoSaldo("2026-12-15")).toBe("2026-12-14");
  });

  it("atravessa a virada do mês", () => {
    expect(vencimentoDoSaldo("2027-01-01")).toBe("2026-12-31");
  });

  it("atravessa a virada do ano bissexto", () => {
    expect(vencimentoDoSaldo("2028-03-01")).toBe("2028-02-29");
  });
});

describe("quanto cobrar", () => {
  it("o total é o total, quando nada foi pago", () => {
    expect(cobrar(RESERVA, "total").valorCentavos).toBe(162_900);
  });

  it("o sinal é o sinal", () => {
    expect(cobrar(RESERVA, "sinal").valorCentavos).toBe(48_870);
  });

  it("o saldo desconta o que já entrou", () => {
    const comSinalPago = { ...RESERVA, pagoCentavos: 48_870 };
    expect(saldoCentavos(comSinalPago)).toBe(114_030);
    expect(cobrar(comSinalPago, "saldo").valorCentavos).toBe(114_030);
  });

  it("pagar a mais não vira cobrança negativa", () => {
    // Um lançamento errado não pode gerar um Pix de valor negativo, que o
    // aplicativo do banco recusaria sem explicar.
    const pagouDemais = { ...RESERVA, pagoCentavos: 200_000 };
    expect(saldoCentavos(pagouDemais)).toBe(0);
  });

  it("o sinal nunca passa do que falta", () => {
    // Se o hóspede já pagou quase tudo, cobrar "o sinal" cheio pediria mais
    // do que ele deve.
    const quaseTudo = { ...RESERVA, pagoCentavos: 150_000 };
    expect(cobrar(quaseTudo, "sinal").valorCentavos).toBe(12_900);
  });

  it("só o saldo tem prazo; sinal e total são para agora", () => {
    expect(cobrar(RESERVA, "sinal").vence).toBeNull();
    expect(cobrar(RESERVA, "total").vence).toBeNull();
    expect(cobrar(RESERVA, "saldo").vence).toBe("2026-12-14");
  });
});

describe("o código Pix da cobrança", () => {
  it("sai válido e com o valor da parte cobrada", () => {
    const c = cobrar(RESERVA, "sinal");
    expect(c.codigoPix).not.toBeNull();
    expect(codigoPixValido(c.codigoPix!)).toBe(true);
    expect(lerCodigoPix(c.codigoPix!).get("54")).toBe("488.70");
  });

  it("leva o código da reserva, para a casa reconhecer no extrato", () => {
    /*
      É o que torna o lançamento manual possível sem adivinhação: o Pix cai
      no banco com VP3K2M na identificação, e quem lança sabe de qual reserva
      é sem perguntar a ninguém.
    */
    const extra = lerCodigoPix(cobrar(RESERVA, "total").codigoPix!).get("62") ?? "";
    expect(lerCodigoPix(extra).get("05")).toBe("VP3K2M");
  });

  it("sem chave Pix cadastrada, não inventa código", () => {
    // Melhor a tela dizer "cadastre a chave" do que entregar ao hóspede um
    // código que não paga ninguém.
    const semChave = {
      ...RESERVA,
      recebedor: { ...RESERVA.recebedor, chavePix: null },
    };
    const c = cobrar(semChave, "sinal");
    expect(c.codigoPix).toBeNull();
    // E o valor continua certo: a tela mostra quanto é, mesmo sem o código.
    expect(c.valorCentavos).toBe(48_870);
  });
});

describe("o que ainda falta cobrar", () => {
  it("nada pago: cobra o total", () => {
    expect(oQueFaltaCobrar(RESERVA)?.valorCentavos).toBe(162_900);
  });

  it("sinal pago: cobra o saldo, com prazo", () => {
    const c = oQueFaltaCobrar({ ...RESERVA, pagoCentavos: 48_870 });
    expect(c?.parte).toBe("saldo");
    expect(c?.valorCentavos).toBe(114_030);
    expect(c?.vence).toBe("2026-12-14");
  });

  it("tudo pago: não oferece cobrança nenhuma", () => {
    expect(oQueFaltaCobrar({ ...RESERVA, pagoCentavos: 162_900 })).toBeNull();
  });
});
