/**
 * Superfície pública do módulo Enxoval.
 *
 * O que vai para cada cama, e quanto a casa tem no armário.
 *
 * A decisão central do módulo: o kit é DERIVADO das camas do quarto, nunca
 * cadastrado por quarto. Camas são fato físico e mudam raramente; kit
 * cadastrado à mão é uma segunda verdade que começa certa e envelhece calada
 * — no dia em que uma cama de solteiro virar de casal, o cadastro continua
 * mandando o jogo antigo e ninguém lembra de atualizar os dois lugares.
 *
 * O que sai daqui para a Governança é contagem de peça e nome de quarto. Nem
 * valor, nem contato, nem nome de hóspede: as toalhas seguem o NÚMERO de
 * pessoas que chega, como manda a matriz de perfis.
 */
export {
  type ItemDeEstoque,
  type Kit,
  type PecaDeEnxoval,
  type Quarto,
  type QuartoComCamas,
  type QuartoNovo,
  PECAS,
  ROTULO_PECA,
  ROTULO_PECA_PLURAL,
  cadastrarQuarto,
  cobertura,
  comoCamas,
  contar,
  contarPeca,
  editarQuarto,
  estoqueCompleto,
  kitDeToalhas,
  kitDoQuarto,
  kitDoQuartoPorId,
  kitEmTexto,
  quartosDaUnidade,
  somarPecas,
  trocaCompleta,
  trocaDaUnidade,
} from "./service";
