import { CASA } from "@/modules/conteudo";

/**
 * Procura, num texto da base de conhecimento, número que discorde do cadastro.
 *
 * ## Por que isto existe
 *
 * Em 30/11/2026 a casa passou de 6 para 7 camas. A constante `CASA` foi
 * corrigida, `obter_acomodacoes` passou a devolver 7, e nós dissemos à
 * DisparaAI, por escrito, que do nosso lado estava tudo indo — que se ainda
 * saísse "6 camas" numa conversa, seria prompt deles.
 *
 * Estava errado. O item "A casa é locada inteira" seguiu dizendo 6 camas no
 * banco de produção por 28 dias, e a RIIA o recebeu inteiro em toda chamada
 * a `consultar_base_local`. Nós afirmamos uma coisa sobre nós mesmos sem ter
 * conferido o lugar onde ela era falsa.
 *
 * O texto do seed sempre esteve certo — ele interpola `CASA.camas`. O que
 * ficou para trás foi a LINHA GRAVADA: o seed usa `onConflictDoNothing`, de
 * propósito, para não pisar no que o proprietário editou pelo painel. Logo,
 * nenhuma correção de constante alcança uma linha que já existe, e nenhum
 * teste do código vê o problema, porque o problema não está no código.
 *
 * Por isso a conferência é sobre DADO, e roda contra o banco.
 *
 * ## O que ela acha, e o que não acha
 *
 * Acha número seguido do substantivo, em algarismo ou por extenso até doze:
 * "6 camas", "três suítes", "11 hóspedes". É o formato em que estes números
 * aparecem na prática, porque são frases escritas para serem lidas em voz de
 * atendimento.
 *
 * NÃO acha número embutido em outra ideia ("a Suíte 03 acomoda 5 pessoas",
 * que é verdade e não contradiz nada), nem texto que descreve uma parte da
 * casa. A conferência é deliberadamente estreita: uma guarda que grita por
 * qualquer coisa é desligada na terceira vez.
 */
export type Contradicao = {
  /** O que o texto diz, como está escrito lá. */
  trecho: string;
  /** O substantivo em questão: "camas", "suítes", ... */
  sobre: string;
  /** O número que o texto afirma. */
  noTexto: number;
  /** O número do cadastro. */
  noCadastro: number;
};

const POR_EXTENSO: Record<string, number> = {
  uma: 1, um: 1, duas: 2, dois: 2, tres: 3, quatro: 4, cinco: 5, seis: 6,
  sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12,
};

/**
 * Os substantivos que valem conferir, e de onde vem a verdade de cada um.
 *
 * `camas` e `banheiros` aceitam o singular no mesmo padrão porque "1 cama"
 * aparece; os outros nunca aparecem no singular numa frase sobre a casa
 * toda, e aceitar o singular traria "o quarto" de qualquer frase solta.
 */
const CONFERIDOS: { palavras: string[]; sobre: string; verdade: number }[] = [
  { palavras: ["suítes", "suites", "suíte", "suite"], sobre: "suítes", verdade: CASA.quartos },
  { palavras: ["quartos"], sobre: "quartos", verdade: CASA.quartos },
  { palavras: ["camas", "cama"], sobre: "camas", verdade: CASA.camas },
  { palavras: ["banheiros", "banheiro"], sobre: "banheiros", verdade: CASA.banheiros },
  { palavras: ["hóspedes", "hospedes"], sobre: "hóspedes", verdade: CASA.capacidade },
];

/**
 * O que vem DEPOIS do substantivo e muda o assunto para uma parte da casa.
 *
 * "duas camas de casal" é verdade sobre o mezanino e não contradiz as 7 da
 * casa. O primeiro teste desta guarda a pegou reclamando exatamente disso —
 * três gritos falsos num texto inteiramente correto.
 *
 * Pela mesma razão "pessoas" não está na lista acima e "hóspedes" está: a
 * casa é descrita em hóspedes ("para até 11 hóspedes") e cada suíte em
 * pessoas ("Acomoda 5 pessoas"). Conferir "pessoas" seria conferir a soma
 * contra uma das parcelas.
 */
const QUALIFICADORES = /^\s*(de\s+casal|de\s+solteiro|extra|beliche)\b/i;

/**
 * O que vem ANTES do número e o transforma em parcela, não em total.
 *
 * "as outras duas suítes têm ventilador de teto" é verdade sobre duas das
 * três, e foi o segundo falso positivo que esta guarda deu — na primeira vez
 * que rodou contra produção, num texto que nunca esteve errado. Uma guarda
 * nova que acusa texto certo no dia da estreia não sobrevive à segunda
 * semana.
 */
const PARCIAIS = /\b(outras?|outros?|demais|restantes?)\s*$/i;

/** Tira acento, para "três" e "tres" caírem na mesma chave. */
function semAcento(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function contradicoesNoTexto(texto: string): Contradicao[] {
  const achadas: Contradicao[] = [];

  for (const { palavras, sobre, verdade } of CONFERIDOS) {
    for (const palavra of palavras) {
      /*
        O número tem de estar COLADO no substantivo, com no máximo um espaço.
        "7 camas" conta; "7 suítes, 3 banheiros e 11 camas" também, cada um
        com o seu. Já "são 7, e as camas" não conta — e é bom que não conte:
        o número ali não está falando de cama nenhuma.
      */
      const re = new RegExp(`(\\d+|\\p{L}+)\\s+${palavra}\\b`, "giu");
      for (const m of texto.matchAll(re)) {
        const bruto = m[1]!;
        const n = /^\d+$/.test(bruto)
          ? Number(bruto)
          : POR_EXTENSO[semAcento(bruto.toLowerCase())];
        if (n === undefined) continue;
        if (n === verdade) continue;
        if (QUALIFICADORES.test(texto.slice(m.index + m[0].length))) continue;
        if (PARCIAIS.test(texto.slice(0, m.index))) continue;
        achadas.push({ trecho: m[0], sobre, noTexto: n, noCadastro: verdade });
      }
    }
  }

  return achadas;
}
