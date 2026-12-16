import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { FERRAMENTAS } from "./ferramentas";

/**
 * O registro de ferramentas e o documento do parceiro dizem a mesma coisa.
 *
 * O defeito que este teste existe para não deixar repetir: `obter_cobranca`
 * ficou fora da tabela de `docs/integracao-riia.md` desde que foi criada. Quem
 * implementou do lado de lá leu a tabela, não achou a rota do Pix e seguiu sem
 * ela — e o Pix é o passo que converte pré-reserva em reserva.
 *
 * Nada ligava as duas listas: o registro é código, a tabela é escrita à mão, e
 * uma ferramenta nova entra no código sem que nada peça a linha do documento.
 * Não há erro em lugar nenhum para alguém encontrar — só uma linha que não foi
 * escrita.
 */
const DOC = join(process.cwd(), "docs/integracao-riia.md");

/** As linhas da tabela "Ferramenta | Rota | Nível", na ordem em que aparecem. */
function ferramentasDoDocumento(): { nome: string; nivel: number }[] {
  const texto = readFileSync(DOC, "utf8");
  const inicio = texto.indexOf("| Ferramenta | Rota | Nível |");
  expect(inicio, "a tabela de ferramentas sumiu do documento").toBeGreaterThan(0);

  const achados: { nome: string; nivel: number }[] = [];
  for (const linha of texto.slice(inicio).split("\n")) {
    if (!linha.startsWith("|")) break;
    const campos = linha.split("|").map((c) => c.trim());
    const nome = campos[1]?.match(/^`([a-z_]+)`$/)?.[1];
    if (nome) achados.push({ nome, nivel: Number(campos[3]) });
  }
  return achados;
}

/** As do registro que já existem como rota: níveis 1 e 2. */
const IMPLEMENTADAS = Object.entries(FERRAMENTAS)
  .filter(([, f]) => f.nivel <= 2)
  .map(([nome]) => nome);

describe("as ferramentas documentadas", () => {
  it("são exatamente as implementadas, na mesma ordem", () => {
    expect(ferramentasDoDocumento().map((f) => f.nome)).toEqual(IMPLEMENTADAS);
  });

  it("não prometem rota para o que é da Fase 3", () => {
    // `gerar_cobranca` é nível 3 e não tem rota. Pôr uma linha com endereço
    // nesta tabela faria a RIIA chamar um endereço que não existe — e a
    // própria seção 2 do documento diz que o nível 3 não está implementado.
    const nivel3 = Object.entries(FERRAMENTAS)
      .filter(([, f]) => f.nivel === 3)
      .map(([nome]) => nome);
    expect(nivel3.length, "sem nível 3 este teste não afirma nada").toBeGreaterThan(0);

    const documentadas = ferramentasDoDocumento().map((f) => f.nome);
    for (const nome of nivel3) expect(documentadas).not.toContain(nome);
  });

  it("estão no documento com o mesmo nível de autonomia", () => {
    // O nível é o teto do que a chave pode fazer. Documentar 1 onde o código
    // exige 2 faz a RIIA chamar com a chave errada e levar 403 — e quem lê o
    // documento conclui que a nossa API está quebrada.
    for (const { nome, nivel } of ferramentasDoDocumento()) {
      expect(nivel, `nível de \`${nome}\``).toBe(
        FERRAMENTAS[nome as keyof typeof FERRAMENTAS].nivel,
      );
    }
  });
});
