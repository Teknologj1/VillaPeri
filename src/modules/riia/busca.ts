/**
 * Como a base de conhecimento é procurada.
 *
 * Mora fora do serviço por ser pura, e porque o defeito que ela conserta é
 * invisível de olhar: a busca antiga dizia `texto.includes(palavra)`, então
 * "tem" casava dentro de "sis**tem**a" e a pergunta "tem café da manhã?"
 * devolvia o item de remarcar datas. Pior: não havia ordenação nenhuma — o
 * item certo até aparecia, mas em quinto lugar, e a RIIA pede os dois
 * primeiros.
 *
 * Continua sendo busca por termo, sem semântica: quem interpreta a pergunta
 * é a RIIA, que é um modelo de linguagem. O papel daqui é pôr o texto certo
 * em primeiro lugar, e não adivinhar o que foi perguntado.
 */

/** Sem acento e sem caixa: ninguém digita "Pirenópolis" no WhatsApp. */
export function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

function palavrasDe(texto: string): string[] {
  return normalizar(texto)
    .split(/[^a-z0-9]+/)
    .filter((p) => p.length > 0);
}

/**
 * Uma palavra da pergunta casa com uma palavra do item.
 *
 * Por PREFIXO nos dois sentidos, e não por pedaço solto. É o que separa
 * "cachoeira" de "cachoeiras" — que tem de casar — de "tem" dentro de
 * "sistema", que não tem.
 *
 * O prefixo só vale a partir de quatro letras. Com três, "ter" voltaria a
 * alcançar "terraço", e a pergunta mais comum do WhatsApp — "vocês têm..." —
 * passaria a casar com meia base de novo.
 */
function casa(daPergunta: string, doItem: string): boolean {
  if (daPergunta === doItem) return true;
  const menor = Math.min(daPergunta.length, doItem.length);
  if (menor < 4) return false;
  return daPergunta.startsWith(doItem) || doItem.startsWith(daPergunta);
}

/**
 * Palavras que não dizem do que a pergunta trata.
 *
 * Sem esta lista, "pode fazer barulho até QUE horas?" devolvia o item "O
 * QUE já vem na casa" — três pontos por casar com o título, mais que o item
 * sobre horário de silêncio. A palavra mais comum da língua vencia a palavra
 * que importava.
 *
 * Só entram aqui palavras de função e os verbos com que se faz pergunta. O
 * filtro de três letras já derruba "de", "da", "no", "se"; estas são as que
 * passam por ele. "casa" NÃO está na lista, apesar de aparecer em quase todo
 * item: é o assunto do negócio, e quem pergunta "como é a casa?" merece
 * resposta.
 */
const SEM_ASSUNTO = new Set([
  "uma", "uns", "umas", "dos", "das", "nos", "nas", "por", "pelo", "pela",
  "para", "pra", "com", "sem", "que", "qual", "quais", "quando", "onde",
  "como", "quanto", "quantos", "quantas", "mas", "ser", "sao", "esta",
  "estao", "estou", "tem", "tens", "tenho", "temos", "ter", "vai", "vou",
  "pode", "posso", "podem", "poderia", "fazer", "faz", "preciso", "precisa",
  "quero", "queria", "gostaria", "voce", "voces", "vcs", "meu", "minha",
  "seu", "sua", "isso", "esse", "essa", "este", "aqui", "ali", "mais",
  "menos", "muito", "bem", "tambem", "qualquer", "algum", "alguma", "tudo",
  "todo", "toda", "nao", "sim",
]);

export type ItemBuscavel = {
  titulo: string;
  texto: string;
  termos: string[];
};

/**
 * Quanto um item responde à pergunta.
 *
 * O título e as palavras-chave pesam mais que o corpo porque é neles que
 * está o ASSUNTO do item; o corpo menciona de passagem meia dúzia de coisas.
 * Sem esse peso, o item sobre a cozinha — que cita café, louça, geladeira e
 * mais dez palavras — venceria o item que existe só para responder sobre
 * café da manhã.
 *
 * Zero significa "não responde", e aí o item não aparece: devolver algo
 * fraco é pior que devolver nada, porque a RIIA responde com o que recebe.
 */
export function pontuar(item: ItemBuscavel, pergunta: string): number {
  const todas = [...new Set(palavrasDe(pergunta))].filter((p) => p.length > 2);
  const comAssunto = todas.filter((p) => !SEM_ASSUNTO.has(p));
  /*
    Se a pergunta inteira for palavra de função, usa-a assim mesmo. Devolver
    nada para "pode?" seria defensável, mas devolver nada por engano — numa
    pergunta que só parecia vazia — não é; o custo de tentar é zero.
  */
  const daPergunta = comAssunto.length > 0 ? comAssunto : todas;
  if (daPergunta.length === 0) return 0;

  const noTitulo = palavrasDe(item.titulo);
  const nosTermos = item.termos.flatMap(palavrasDe);
  const noTexto = palavrasDe(item.texto);

  let total = 0;
  for (const palavra of daPergunta) {
    if (noTitulo.some((p) => casa(palavra, p))) total += 3;
    else if (nosTermos.some((p) => casa(palavra, p))) total += 2;
    else if (noTexto.some((p) => casa(palavra, p))) total += 1;
  }
  return total;
}

/**
 * Os itens que respondem, do que mais responde para o que menos.
 *
 * Empate fica na ordem original, que é a ordem editorial da base.
 */
export function ordenarPorRelevancia<T extends ItemBuscavel>(
  itens: T[],
  pergunta: string,
): T[] {
  return itens
    .map((item, posicao) => ({ item, posicao, pontos: pontuar(item, pergunta) }))
    .filter((c) => c.pontos > 0)
    .sort((a, b) => b.pontos - a.pontos || a.posicao - b.posicao)
    .map((c) => c.item);
}
