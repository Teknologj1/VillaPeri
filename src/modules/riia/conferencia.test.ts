import { describe, expect, it } from "vitest";

import { CASA } from "@/modules/conteudo";

import { contradicoesNoTexto } from "./conferencia";

describe("contradições entre a base e o cadastro", () => {
  it("acha o defeito real de 28/12/2026", () => {
    // O texto, palavra por palavra, como estava gravado em produção.
    const achadas = contradicoesNoTexto(
      "A Villa Peri é locada INTEIRA e exclusiva para uma única reserva. " +
        "Não dividimos a casa entre grupos: são 3 suítes, 6 camas e 3 " +
        "banheiros para até 11 hóspedes do mesmo grupo.",
    );
    expect(achadas).toEqual([
      { trecho: "6 camas", sobre: "camas", noTexto: 6, noCadastro: CASA.camas },
    ]);
  });

  it("cala quando o texto está certo", () => {
    expect(
      contradicoesNoTexto(
        "No total são 3 suítes, 7 camas e 3 banheiros, para até 11 hóspedes.",
      ),
    ).toEqual([]);
  });

  it("entende número por extenso, com acento ou sem", () => {
    expect(contradicoesNoTexto("são três suítes")).toEqual([]);
    expect(contradicoesNoTexto("são tres suites")).toEqual([]);
    expect(contradicoesNoTexto("são duas suítes")).toEqual([
      { trecho: "duas suítes", sobre: "suítes", noTexto: 2, noCadastro: 3 },
    ]);
  });

  it("ENTENDE cada palavra, e não apenas a ignora", () => {
    /*
      As duas primeiras afirmações do teste acima passariam iguais se a
      palavra não estivesse na tabela: número que ela não entende vira
      `undefined` e é pulado, e pular também devolve lista vazia. Foi uma
      mutação que mostrou isso — tirar "tres" da tabela não matou teste
      nenhum.

      Só prova entendimento quem acusa o número ERRADO escrito do mesmo
      jeito. Por isso cada palavra aparece aqui numa frase em que ela
      contradiz o cadastro.
    */
    const erradas: [string, number][] = [
      ["uma", 1], ["duas", 2], ["três", 3], ["tres", 3], ["quatro", 4],
      ["cinco", 5], ["seis", 6], ["oito", 8], ["nove", 9], ["dez", 10],
      ["onze", 11], ["doze", 12],
    ];
    for (const [palavra, valor] of erradas) {
      expect(contradicoesNoTexto(`a casa tem ${palavra} camas`)).toEqual([
        {
          trecho: `${palavra} camas`,
          sobre: "camas",
          noTexto: valor,
          noCadastro: CASA.camas,
        },
      ]);
    }
    // E "sete", que é o número certo, cala.
    expect(contradicoesNoTexto("a casa tem sete camas")).toEqual([]);
  });

  it("cala no texto que descreve UMA suíte", () => {
    /*
      Este texto é inteiramente verdadeiro: o mezanino tem mesmo duas camas
      de casal, uma de solteiro, e acomoda 5 pessoas. Na primeira versão a
      guarda gritou três vezes aqui — e uma guarda que grita no texto certo é
      desligada na terceira vez, e aí não está lá no dia em que o número que
      importa fica errado.
    */
    expect(
      contradicoesNoTexto(
        "Suíte 03 (Mezanino): duas camas de casal e uma cama de solteiro no " +
          "mezanino. Acomoda 5 pessoas.",
      ),
    ).toEqual([]);
  });

  it("cala em 'Acomoda 3 pessoas', e fala em '11 hóspedes' errado", () => {
    // A casa é descrita em hóspedes; cada suíte, em pessoas. Conferir
    // "pessoas" seria conferir a soma contra uma das parcelas.
    expect(contradicoesNoTexto("Acomoda 3 pessoas.")).toEqual([]);
    expect(contradicoesNoTexto("para até 9 hóspedes")).toEqual([
      { trecho: "9 hóspedes", sobre: "hóspedes", noTexto: 9, noCadastro: 11 },
    ]);
  });

  it("não inventa contradição onde o número não fala do substantivo", () => {
    expect(contradicoesNoTexto("são 7, e as camas ficam nas suítes")).toEqual(
      [],
    );
  });

  it("acha mais de uma no mesmo texto", () => {
    expect(
      contradicoesNoTexto("2 suítes, 6 camas e 1 banheiro").map((c) => c.sobre),
    ).toEqual(["suítes", "camas", "banheiros"]);
  });
});

describe("o que a guarda NÃO pode acusar", () => {
  it('"as outras duas suítes" fala de duas das três', () => {
    /*
      Texto real, publicado, correto — e o segundo falso positivo que esta
      guarda deu, na primeira vez que rodou contra produção. Guarda nova que
      acusa texto certo no dia da estreia não chega à segunda semana.
    */
    expect(
      contradicoesNoTexto(
        "Ar-condicionado split na Suíte 02; as outras duas suítes têm " +
          "ventilador de teto.",
      ),
    ).toEqual([]);
  });

  it('mas "são duas suítes" continua errado', () => {
    expect(contradicoesNoTexto("são duas suítes")).toHaveLength(1);
  });
});
