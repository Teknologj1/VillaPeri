/**
 * Categorias e rótulos: dado puro, sem `import` nenhum.
 *
 * Separado do serviço porque a tela de lançamento é componente de cliente e
 * precisa da lista — e o serviço importa o banco. Mesma regra de
 * `@/modules/conteudo/cliente` e `@/modules/reservas/cliente`.
 */
export type CategoriaDespesa =
  | "limpeza"
  | "enxoval"
  | "manutencao"
  | "consumo"
  | "suprimentos"
  | "pessoal"
  | "impostos"
  | "marketing"
  | "comissao"
  | "outros";

export type FormaDePagamento =
  | "pix"
  | "cartao"
  | "dinheiro"
  | "transferencia"
  | "boleto"
  | "outro";

/** Como a tela nomeia cada categoria. */
export const ROTULO_CATEGORIA: Record<CategoriaDespesa, string> = {
  limpeza: "Limpeza",
  enxoval: "Enxoval",
  manutencao: "Manutenção",
  consumo: "Água, luz, gás e internet",
  suprimentos: "Suprimentos",
  pessoal: "Pessoal",
  impostos: "Impostos e taxas",
  marketing: "Divulgação",
  comissao: "Comissões",
  outros: "Outros",
};

export const CATEGORIAS = Object.keys(ROTULO_CATEGORIA) as CategoriaDespesa[];

