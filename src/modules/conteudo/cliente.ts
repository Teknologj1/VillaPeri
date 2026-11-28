/**
 * A segunda porta do módulo: o que pode atravessar para o navegador.
 *
 * O índice (`@/modules/conteudo`) exporta também `hashDosTermos`, que importa
 * `node:crypto`. Um componente de cliente que importe dali arrasta o crypto do
 * Node para o pacote do navegador, e o `next build` recusa.
 *
 * Aqui só sai o que é dado puro, sem `import` nenhum. É a mesma regra de
 * `@/modules/reservas/cliente`, e é fácil de verificar: se precisar importar
 * algo, não é para cá.
 */
export {
  CASA,
  COMODIDADES,
  PIRENOPOLIS,
  PRECOS,
  REGRAS_DA_CASA,
  SUITES,
  WHATSAPP,
  linkWhatsApp,
  type GrupoComodidades,
  type Suite,
} from "./casa";

export { TERMOS_DE_USO, VERSAO_DOS_TERMOS, type ClausulaDosTermos } from "./termos";
