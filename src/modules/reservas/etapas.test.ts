import { describe, expect, it } from "vitest";

import {
  COR_ETAPA,
  type Etapa,
  ETAPAS_ABERTAS,
  ROTULO_ETAPA,
  TODAS_AS_ETAPAS,
  etapaDaReserva,
  etapaDoPedido,
  oQueFalta,
} from "./etapas";
import {
  TODOS_OS_STATUS,
  TODOS_OS_STATUS_SOLICITACAO,
  seguraNoites,
} from "./status";

describe("a etapa sai do status", () => {
  it("pedido aberto é pedido; fechado é encerrada", () => {
    expect(etapaDoPedido("nova")).toBe("pedido");
    expect(etapaDoPedido("respondida")).toBe("pedido");
    expect(etapaDoPedido("convertida")).toBe("encerrada");
    expect(etapaDoPedido("descartada")).toBe("encerrada");
  });

  it("a pré-reserva aparece como o que ela é: esperando sinal", () => {
    expect(etapaDaReserva("pre_reserva")).toBe("aguardando_sinal");
  });

  it("os finais da reserva caem todos em encerrada", () => {
    expect(etapaDaReserva("concluida")).toBe("encerrada");
    expect(etapaDaReserva("cancelada")).toBe("encerrada");
    expect(etapaDaReserva("no_show")).toBe("encerrada");
  });

  /*
    Acrescentar um status e esquecer de mapeá-lo faria a tela esconder
    atendimentos sem ninguém notar — o mesmo motivo pelo qual TODOS_OS_STATUS é
    derivado da tabela de transições em vez de escrito à mão.
  */
  it("todo status das duas máquinas tem etapa", () => {
    for (const s of TODOS_OS_STATUS) {
      expect(TODAS_AS_ETAPAS).toContain(etapaDaReserva(s));
    }
    for (const s of TODOS_OS_STATUS_SOLICITACAO) {
      expect(TODAS_AS_ETAPAS).toContain(etapaDoPedido(s));
    }
  });

  it("toda etapa tem rótulo e cor", () => {
    for (const e of TODAS_AS_ETAPAS) {
      expect(ROTULO_ETAPA[e]).toBeTruthy();
      expect(COR_ETAPA[e]).toBeTruthy();
    }
  });

  /*
    Uma etapa aberta é uma que ainda pede algo de alguém. Se "encerrada"
    entrasse aqui, o filtro padrão da tela mostraria o histórico inteiro e a
    recepção perderia de vista o que depende dela.
  */
  it("só encerrada fica fora das abertas", () => {
    const fechadas = TODAS_AS_ETAPAS.filter((e) => !ETAPAS_ABERTAS.includes(e));
    expect(fechadas).toEqual(["encerrada"]);
  });

  /* As etapas abertas são exatamente os status que seguram noites, menos
     `concluida` — que segura o calendário mas já não pede nada de ninguém. */
  it("etapa aberta e noite segurada andam juntas na reserva", () => {
    for (const s of TODOS_OS_STATUS) {
      const aberta = ETAPAS_ABERTAS.includes(etapaDaReserva(s));
      expect(aberta).toBe(seguraNoites(s) && s !== "concluida");
    }
  });
});

describe("o que falta, e de quem é a bola", () => {
  it("num pedido, a bola é da casa", () => {
    expect(oQueFalta({ etapa: "pedido" })).toEqual({
      deQuem: "casa",
      frase: "responder e criar a pré-reserva",
    });
  });

  it("sem pagamento nenhum, espera o hóspede pagar", () => {
    const r = oQueFalta({ etapa: "aguardando_sinal", pagoCentavos: 0 });
    expect(r.deQuem).toBe("hospede");
    expect(r.frase).toBe("pagar o sinal");
  });

  /* O passo que o pedido desta mudança deixou humano de propósito: entrou
     dinheiro, alguém tem de olhar o comprovante. */
  it("com pagamento lançado, a bola volta para a casa confirmar", () => {
    const r = oQueFalta({ etapa: "aguardando_sinal", pagoCentavos: 55_080 });
    expect(r.deQuem).toBe("casa");
    expect(r.frase).toBe("confirmar o pagamento");
  });

  /*
    Sem chave Pix a mensagem do sinal saiu sem código. Cobrar o hóspede neste
    caso é cobrar o que nunca foi pedido — e a falha é da casa, não dele.
  */
  it("sem chave Pix e sem pagamento, o que falta é cadastrar a chave", () => {
    const r = oQueFalta({
      etapa: "aguardando_sinal",
      pagoCentavos: 0,
      temChavePix: false,
    });
    expect(r.deQuem).toBe("casa");
    expect(r.frase).toContain("chave Pix");
  });

  /*
    O caso que decide a ORDEM dos dois `if`, e que faltava: sem chave Pix mas
    com pagamento lançado. O hóspede pagou por outro caminho, e o que trava é
    alguém olhar o comprovante — não a configuração que falta.

    Sem este teste a ordem podia ser invertida sem nada acusar: o outro caso
    usa `pagoCentavos: 0`, então passa dos dois jeitos. Foi a mutação que
    mostrou isso, e ela estava certa — a ordem que escrevi primeiro era a
    errada.
  */
  it("sem chave Pix mas com pagamento, o dinheiro vence a configuração", () => {
    const r = oQueFalta({
      etapa: "aguardando_sinal",
      pagoCentavos: 55_080,
      temChavePix: false,
    });
    expect(r.frase).toBe("confirmar o pagamento");
  });

  /*
    Vencida, a pré-reserva continua segurando as noites até alguém confirmar
    ou cancelar. A lista dizia "com o hóspede · pagar o sinal · segura até" com
    data no passado: errada no dono e mentindo na data. Quem tem de agir é a
    casa, porque é ela quem destrava o calendário.
  */
  it("prazo vencido devolve a bola para a casa", () => {
    const r = oQueFalta({
      etapa: "aguardando_sinal",
      pagoCentavos: 0,
      temChavePix: true,
      vencida: true,
    });
    expect(r.deQuem).toBe("casa");
    expect(r.frase).toContain("prazo venceu");
  });

  /*
    E a ordem outra vez: pagamento lançado numa pré-reserva vencida é hóspede
    que pagou em cima da hora. O passo é confirmar, não cancelar — cancelar
    aqui devolveria o dinheiro de alguém que fez tudo certo.
  */
  it("pagamento numa pré-reserva vencida ainda manda confirmar", () => {
    const r = oQueFalta({
      etapa: "aguardando_sinal",
      pagoCentavos: 55_080,
      vencida: true,
    });
    expect(r.frase).toBe("confirmar o pagamento");
  });

  it("sem chave Pix, o prazo vencido vem primeiro: a data está presa", () => {
    const r = oQueFalta({
      etapa: "aguardando_sinal",
      pagoCentavos: 0,
      temChavePix: false,
      vencida: true,
    });
    expect(r.frase).toContain("prazo venceu");
  });

  it("aprovação vencida também pede decisão, não espera", () => {
    const r = oQueFalta({ etapa: "aguardando_aprovacao", vencida: true });
    expect(r.deQuem).toBe("casa");
    expect(r.frase).toContain("prazo venceu");
  });

  /*
    Reserva confirmada cuja estadia já acabou é reserva que ninguém fechou. A
    tela mandava enviar a ficha de registro de uma hospedagem terminada —
    ficha de entrada para quem já foi embora.
  */
  it("estadia terminada pede fecho, não ficha", () => {
    const r = oQueFalta({
      etapa: "confirmada",
      fnrhStatus: "nao_enviada",
      estadiaPassou: true,
    });
    expect(r.deQuem).toBe("casa");
    expect(r.frase).toContain("já terminou");
  });

  it("estadia por vir segue pedindo a ficha", () => {
    const r = oQueFalta({
      etapa: "confirmada",
      fnrhStatus: "nao_enviada",
      estadiaPassou: false,
    });
    expect(r.frase).toBe("enviar a ficha de registro");
  });

  it("a aprovação de desconto é de quem pode aprovar", () => {
    const r = oQueFalta({ etapa: "aguardando_aprovacao" });
    expect(r.deQuem).toBe("casa");
    expect(r.frase).toContain("Gerente");
  });

  it("confirmada, a ficha anda de mão em mão até ser conferida", () => {
    const casos: [string, string, string][] = [
      ["nao_enviada", "casa", "enviar a ficha de registro"],
      ["link_enviado", "hospede", "preencher a ficha de registro"],
      ["preenchida", "casa", "conferir a ficha de registro"],
    ];
    for (const [fnrhStatus, deQuem, frase] of casos) {
      const r = oQueFalta({ etapa: "confirmada", fnrhStatus });
      expect(r.deQuem).toBe(deQuem);
      expect(r.frase).toBe(frase);
    }
  });

  /* Com a ficha conferida ninguém precisa fazer nada: as varreduras diárias
     avisam na hora certa. Dizer "nada" aqui esconderia que o saldo vem. */
  it("ficha conferida e saldo em aberto: o sistema avisa", () => {
    const r = oQueFalta({
      etapa: "confirmada",
      fnrhStatus: "conferida",
      totalCentavos: 183_600,
      pagoCentavos: 55_080,
    });
    expect(r.deQuem).toBe("sistema");
    expect(r.frase).toContain("saldo");
  });

  it("ficha conferida e tudo pago: só a chegada", () => {
    const r = oQueFalta({
      etapa: "confirmada",
      fnrhStatus: "conferida",
      totalCentavos: 183_600,
      pagoCentavos: 183_600,
    });
    expect(r.deQuem).toBe("sistema");
    expect(r.frase).not.toContain("saldo");
  });

  it("encerrada não pede nada de ninguém", () => {
    expect(oQueFalta({ etapa: "encerrada" }).deQuem).toBe("ninguem");
  });

  it("toda etapa responde com uma frase", () => {
    for (const e of TODAS_AS_ETAPAS) {
      const r = oQueFalta({ etapa: e as Etapa });
      expect(r.frase.length).toBeGreaterThan(0);
    }
  });
});
