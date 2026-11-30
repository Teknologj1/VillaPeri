/**
 * O que as telas de cliente podem importar: rótulos e a derivação pura.
 *
 * Nada daqui toca o banco, e é isso que permite a um componente `"use client"`
 * mostrar o kit de um quarto sem arrastar o Drizzle para o navegador.
 */
export {
  PECAS,
  ROTULO_PECA,
  ROTULO_PECA_PLURAL,
  type PecaDeEnxoval,
  contar,
} from "./rotulos";

export {
  type Kit,
  type QuartoComCamas,
  kitDeToalhas,
  kitDoQuarto,
  kitEmTexto,
  somarPecas,
  trocaCompleta,
} from "./kit";
