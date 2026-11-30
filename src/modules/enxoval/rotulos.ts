/**
 * Tipos de peça e rótulos: dado puro, sem `import` nenhum.
 *
 * Separado do serviço porque as telas de enxoval são componentes de cliente e
 * precisam das listas — e o serviço importa o banco. Mesma regra de
 * `@/modules/despesas/rotulos` e `@/modules/conteudo/cliente`.
 */

/**
 * As peças que a casa controla.
 *
 * A lista é curta de propósito: é o que a governança carrega para o quarto e
 * conta no armário. Fronha entra separada de lençol porque se perde e se
 * mancha em ritmo diferente — é a peça que falta primeiro.
 */
export type PecaDeEnxoval =
  | "lencol_casal"
  | "lencol_solteiro"
  | "fronha"
  | "cobre_leito_casal"
  | "cobre_leito_solteiro"
  | "toalha_banho"
  | "toalha_rosto"
  | "toalha_piso";

export const PECAS = [
  "lencol_casal",
  "lencol_solteiro",
  "fronha",
  "cobre_leito_casal",
  "cobre_leito_solteiro",
  "toalha_banho",
  "toalha_rosto",
  "toalha_piso",
] as const satisfies readonly PecaDeEnxoval[];

/** Como a tela nomeia cada peça, no singular. */
export const ROTULO_PECA: Record<PecaDeEnxoval, string> = {
  lencol_casal: "Lençol de casal",
  lencol_solteiro: "Lençol de solteiro",
  fronha: "Fronha",
  cobre_leito_casal: "Cobre-leito de casal",
  cobre_leito_solteiro: "Cobre-leito de solteiro",
  toalha_banho: "Toalha de banho",
  toalha_rosto: "Toalha de rosto",
  toalha_piso: "Toalha de piso",
};

/** No plural, para a contagem ("3 fronhas"). */
export const ROTULO_PECA_PLURAL: Record<PecaDeEnxoval, string> = {
  lencol_casal: "lençóis de casal",
  lencol_solteiro: "lençóis de solteiro",
  fronha: "fronhas",
  cobre_leito_casal: "cobre-leitos de casal",
  cobre_leito_solteiro: "cobre-leitos de solteiro",
  toalha_banho: "toalhas de banho",
  toalha_rosto: "toalhas de rosto",
  toalha_piso: "toalhas de piso",
};

/** "1 fronha" / "3 fronhas", com o rótulo certo nos dois casos. */
export function contar(peca: PecaDeEnxoval, quantas: number): string {
  return quantas === 1
    ? `1 ${ROTULO_PECA[peca].toLowerCase()}`
    : `${quantas} ${ROTULO_PECA_PLURAL[peca]}`;
}
