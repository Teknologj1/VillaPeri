import { describe, expect, it } from "vitest";

import { REGRAS_DA_CASA } from "./casa";
import { TERMOS_DE_USO, VERSAO_DOS_TERMOS } from "./termos";
import { hashCurto, hashDosTermos } from "./termos-hash";

/**
 * O hash dos termos, FIXADO aqui de propósito.
 *
 * Este é o único teste do projeto que falha quando o código está certo — e é
 * isso que ele faz de útil. O aceite do hóspede grava o hash do texto que ele
 * leu; se o texto mudar e a VERSAO não mudar, dois aceites diferentes passam
 * a apontar para a mesma versão com conteúdos diferentes, e a casa perde a
 * resposta para "o que exatamente eu aceitei?".
 *
 * **Mudou o texto das cláusulas?** Então, no MESMO commit:
 *
 *   1. mude `VERSAO_DOS_TERMOS` (a data do dia serve),
 *   2. rode o teste, copie o hash novo que ele imprime na falha,
 *   3. troque as duas constantes abaixo.
 *
 * O passo 1 é o que importa. Os outros dois só confirmam que você passou por
 * ele de propósito.
 */
const VERSAO_FIXADA = "2026-11-28";
const HASH_FIXADO =
  "7d747510c1e3d087099877521f7426e2a726c0317d596ea9a72b342103c33867";

describe("termos de uso", () => {
  it("o hash acompanha a versão", () => {
    const hash = hashDosTermos();

    if (VERSAO_DOS_TERMOS === VERSAO_FIXADA && hash !== HASH_FIXADO) {
      throw new Error(
        `O TEXTO DOS TERMOS MUDOU e a versão não.\n\n` +
          `  versão atual: ${VERSAO_DOS_TERMOS}\n` +
          `  hash novo:    ${hash}\n\n` +
          `O aceite do hóspede grava o hash do texto que ele leu. Se o texto\n` +
          `muda sem a versão mudar, dois aceites apontam para a mesma versão\n` +
          `com conteúdos diferentes.\n\n` +
          `No mesmo commit: mude VERSAO_DOS_TERMOS em conteudo/termos.ts, e\n` +
          `troque VERSAO_FIXADA e HASH_FIXADO neste arquivo pelos valores novos.`,
      );
    }

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("o mesmo texto dá sempre o mesmo hash", () => {
    expect(hashDosTermos()).toBe(hashDosTermos());
  });

  it("a versão é uma data, para conversar sobre ela", () => {
    expect(VERSAO_DOS_TERMOS).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("cobre o que um contrato de uso precisa cobrir", () => {
    const titulos = TERMOS_DE_USO.map((c) => c.titulo.toLowerCase()).join(" | ");
    for (const assunto of [
      "contratado",
      "casa",
      "entrada",
      "pagamento",
      "cancelamento",
      "espaço",
      "regras",
      "dados",
      "aceite",
    ]) {
      expect(titulos, `nenhuma cláusula fala de "${assunto}"`).toContain(assunto);
    }
  });

  it("as regras da casa entram no contrato, e não numa segunda lista", () => {
    const texto = TERMOS_DE_USO.flatMap((c) => c.paragrafos).join("\n");
    // Se as regras fossem copiadas para dentro do contrato, mudá-las no site
    // deixaria as duas versões divergindo — e a do contrato é a que vale.
    for (const regra of REGRAS_DA_CASA) {
      expect(texto, `a regra "${regra.slice(0, 30)}…" não está no contrato`).toContain(
        regra,
      );
    }
  });

  it("não promete prazo de cancelamento que a casa não cadastrou", () => {
    const texto = TERMOS_DE_USO.flatMap((c) => c.paragrafos).join("\n");
    // O prazo e o percentual são cadastro, e mudam na tela de tarifas. Um
    // número escrito aqui vira promessa errada no dia em que o proprietário
    // mexer na política — então o contrato REMETE à reserva, não repete.
    expect(texto).not.toMatch(/\b\d+\s*(dias|%)/);
    expect(texto).toContain("política informada na reserva");
  });

  it("diz que saída antecipada não devolve", () => {
    const texto = TERMOS_DE_USO.flatMap((c) => c.paragrafos).join("\n");
    // A decisão do proprietário: "cliente foi embora antes, já fez pagamento,
    // por regra padrão não há reembolso". O contrato tem de dizer isso, e o
    // motor já calcula assim.
    expect(texto).toContain("Saída antes da data contratada não gera devolução");
  });

  it("o hash curto serve para citar", () => {
    expect(hashCurto(hashDosTermos())).toHaveLength(12);
  });
});
