import { createHash } from "node:crypto";

import { TERMOS_DE_USO, VERSAO_DOS_TERMOS } from "./termos";

/**
 * Separado de `termos.ts` por uma razão de empacotamento, não de organização.
 *
 * As cláusulas atravessam para o navegador — a tela do hóspede as mostra
 * abertas, num componente de cliente. `node:crypto` não atravessa: arrastá-lo
 * para o pacote do navegador faz o `next build` recusar, e com razão.
 *
 * Então o texto fica num arquivo sem `import` nenhum, e o hash, que precisa de
 * crypto, fica aqui. Quem calcula hash é servidor.
 */
/**
 * O hash do texto exato das cláusulas.
 *
 * Serializa de forma canônica — título e parágrafos na ordem, separados por
 * delimitadores que não aparecem no texto — e inclui a versão. Dois textos
 * diferentes nunca dão o mesmo hash, e o mesmo texto sempre dá o mesmo,
 * independentemente de formatação de código.
 *
 * Não inclui nada da reserva: o hash é do CONTRATO, não do contrato
 * preenchido. É o que permite um aceite apontar para o texto sem guardar uma
 * cópia por reserva.
 */
export function hashDosTermos(): string {
  const canonico = [
    VERSAO_DOS_TERMOS,
    ...TERMOS_DE_USO.map((c) => [c.titulo, ...c.paragrafos].join("\u001f")),
  ].join("\u001e");
  return createHash("sha256").update(canonico, "utf8").digest("hex");
}

/** Os primeiros doze caracteres do hash, para mostrar e citar. */
export function hashCurto(hash: string): string {
  return hash.slice(0, 12);
}
