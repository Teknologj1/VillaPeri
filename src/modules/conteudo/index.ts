/**
 * Superfície pública do módulo Conteúdo.
 *
 * Alimenta o site e, a partir da Fase 2, a base de conhecimento que a RIIA
 * consulta no WhatsApp — a mesma fonte para os dois, para a secretária de IA
 * nunca responder diferente do que está publicado.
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

export {
  CATEGORIAS,
  FOTOS,
  FOTOS_DESTAQUE,
  FOTO_CAPA,
  caminhoFoto,
  fotosDaCategoria,
  type CategoriaFoto,
  type Foto,
} from "./fotos";

export { TERMOS_DE_USO, VERSAO_DOS_TERMOS, type ClausulaDosTermos } from "./termos";
export { hashCurto, hashDosTermos } from "./termos-hash";
