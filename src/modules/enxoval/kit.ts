import { type PecaDeEnxoval, contar } from "./rotulos";

/**
 * Um quarto, do ponto de vista do enxoval: as camas que existem nele.
 *
 * Só isto. O kit NÃO é cadastrado quarto por quarto, e essa é a decisão de
 * desenho deste módulo: ele é DERIVADO das camas. Cadastrar o kit à mão
 * criaria uma segunda verdade — no dia em que alguém trocar uma cama de
 * solteiro por uma de casal, o cadastro continuaria mandando o jogo errado, e
 * ninguém lembraria de ir atualizar as duas coisas.
 */
export type QuartoComCamas = {
  nome: string;
  camasCasal: number;
  camasSolteiro: number;
  banheiros: number;
};

/** Quantas peças de cada tipo, para um destino nomeado. */
export type Kit = {
  /** O quarto, ou "a casa" para o que não é de quarto nenhum. */
  destino: string;
  pecas: { peca: PecaDeEnxoval; quantidade: number }[];
};

/**
 * Quantas fronhas por cama.
 *
 * Duas na de casal, uma na de solteiro — é o que está na cama, não o que
 * existe no armário. A troca leva o que vai ser usado.
 */
const FRONHAS_CASAL = 2;
const FRONHAS_SOLTEIRO = 1;

/**
 * O que levar para UM quarto, numa troca completa.
 *
 * Em lençol a casa trabalha com dois por cama (o de baixo, com elástico, e o
 * de cima), e é assim que a governança conta ao sair do armário.
 */
export function kitDoQuarto(q: QuartoComCamas): Kit {
  const pecas: Kit["pecas"] = [];
  const por = (peca: PecaDeEnxoval, quantidade: number) => {
    if (quantidade > 0) pecas.push({ peca, quantidade });
  };

  por("lencol_casal", q.camasCasal * 2);
  por("lencol_solteiro", q.camasSolteiro * 2);
  por("fronha", q.camasCasal * FRONHAS_CASAL + q.camasSolteiro * FRONHAS_SOLTEIRO);
  por("cobre_leito_casal", q.camasCasal);
  por("cobre_leito_solteiro", q.camasSolteiro);
  por("toalha_piso", q.banheiros);

  return { destino: q.nome, pecas };
}

/**
 * As toalhas, que são da CASA e não do quarto.
 *
 * A Villa Peri é locada inteira para uma única reserva, e por isso ninguém
 * sabe — nem precisa saber — quem vai dormir em qual suíte: os hóspedes se
 * distribuem quando chegam. Lençol vai para uma cama específica, então é do
 * quarto; toalha de banho é por pessoa, então é da casa.
 *
 * Contar toalha por quarto obrigaria a adivinhar a distribuição, e a
 * governança acabaria levando cinco toalhas para uma suíte de casal e
 * nenhuma para a outra.
 */
export function kitDeToalhas(pessoas: number): Kit {
  const pecas: Kit["pecas"] = [];
  if (pessoas > 0) {
    pecas.push({ peca: "toalha_banho", quantidade: pessoas });
    pecas.push({ peca: "toalha_rosto", quantidade: pessoas });
  }
  return { destino: "Para a casa", pecas };
}

/**
 * A troca completa da casa: um kit por quarto, mais as toalhas.
 *
 * Todas as camas entram, inclusive quando chegam menos hóspedes do que a casa
 * acomoda. A casa é locada inteira e com as três suítes abertas; cama
 * desarrumada numa suíte que o hóspede vai abrir para olhar é cama
 * desarrumada. Toalha, não: essa segue o número de pessoas que chega, para a
 * casa não lavar toalha que ninguém usou.
 */
export function trocaCompleta(
  quartos: QuartoComCamas[],
  pessoas: number,
): Kit[] {
  const kits = quartos.map(kitDoQuarto);
  const toalhas = kitDeToalhas(pessoas);
  return toalhas.pecas.length > 0 ? [...kits, toalhas] : kits;
}

/** Soma as peças de vários kits, para contar o que sai do armário. */
export function somarPecas(kits: Kit[]): Map<PecaDeEnxoval, number> {
  const total = new Map<PecaDeEnxoval, number>();
  for (const k of kits) {
    for (const { peca, quantidade } of k.pecas) {
      total.set(peca, (total.get(peca) ?? 0) + quantidade);
    }
  }
  return total;
}

/**
 * Quantas trocas completas o estoque cobre, e qual peça é o gargalo.
 *
 * O número que interessa não é "quantos lençóis a casa tem", é "quantas
 * viradas eu consigo fazer antes de depender da máquina de lavar". Numa
 * saída e chegada no mesmo dia, o jogo que saiu da cama está sujo: se o
 * estoque cobre uma troca só, a casa está apostando na lavagem ficar pronta
 * no intervalo entre o check-out e o check-in.
 *
 * Devolve o mínimo entre as peças, porque é a peça mais escassa que limita —
 * e devolve QUAL é, que é a informação que faz alguém comprar a coisa certa.
 * Normalmente é a fronha.
 */
export function coberturaDeTrocas(
  quartos: QuartoComCamas[],
  pessoas: number,
  estoque: Map<PecaDeEnxoval, number>,
): { trocas: number; gargalo: { peca: PecaDeEnxoval; falta: number } | null } {
  const porTroca = somarPecas(trocaCompleta(quartos, pessoas));
  if (porTroca.size === 0) return { trocas: 0, gargalo: null };

  let trocas = Infinity;
  let gargalo: { peca: PecaDeEnxoval; falta: number } | null = null;

  for (const [peca, necessario] of porTroca) {
    const tem = estoque.get(peca) ?? 0;
    const cabe = Math.floor(tem / necessario);
    if (cabe < trocas) {
      trocas = cabe;
      // Quanto falta para fechar a PRÓXIMA troca inteira.
      gargalo = { peca, falta: necessario * (cabe + 1) - tem };
    }
  }

  return { trocas: trocas === Infinity ? 0 : trocas, gargalo };
}

/** O kit em uma linha, do jeito que a governança lê no celular. */
export function kitEmTexto(kit: Kit): string {
  return kit.pecas.map((p) => contar(p.peca, p.quantidade)).join(" · ");
}
