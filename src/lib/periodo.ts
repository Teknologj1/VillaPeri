import { type Noite, comoNoite, diasNoMes, diaDaSemana } from "./data";

/**
 * As regras do seletor de período, sem tela.
 *
 * Moram aqui porque são as duas coisas do calendário que dá para errar em
 * silêncio: montar a grade do mês com o dia na coluna errada, e decidir o que
 * um clique faz quando já existe meia seleção. As duas são puras e passam por
 * teste; o componente que as usa cuida só de pintar.
 */

/** Uma célula da grade: a noite, ou `null` no preenchimento antes do dia 1. */
export type Celula = Noite | null;

/**
 * A grade de um mês, em semanas que começam no domingo.
 *
 * Devolve sempre semanas inteiras de 7 células, com `null` no que sobra nas
 * pontas. Linhas de tamanho variável fariam a grade pular de altura ao trocar
 * de mês, e o dia que o olho procurava sai do lugar embaixo do cursor.
 */
export function gradeDoMes(mes: Noite): Celula[][] {
  const primeiro = `${mes.slice(0, 7)}-01` as Noite;
  const total = diasNoMes(primeiro);
  const antes = diaDaSemana(primeiro);

  const celulas: Celula[] = Array.from({ length: antes }, () => null);
  for (let d = 1; d <= total; d++) {
    celulas.push(`${mes.slice(0, 7)}-${String(d).padStart(2, "0")}` as Noite);
  }
  while (celulas.length % 7 !== 0) celulas.push(null);

  const semanas: Celula[][] = [];
  for (let i = 0; i < celulas.length; i += 7) {
    semanas.push(celulas.slice(i, i + 7));
  }
  return semanas;
}

/** O mês N meses depois (ou antes, com N negativo), como AAAA-MM-01. */
export function somarMeses(mes: Noite, n: number): Noite {
  const [ano, m] = mes.split("-").map(Number);
  const total = ano! * 12 + (m! - 1) + n;
  const novoAno = Math.floor(total / 12);
  const novoMes = (total % 12) + 1;
  return comoNoite(`${novoAno}-${String(novoMes).padStart(2, "0")}-01`);
}

export type Periodo = { de: Noite | null; ate: Noite | null };

/**
 * O que um clique faz com a seleção que já existe.
 *
 * Um só gesto para as duas datas, como nos sites de hospedagem: o primeiro
 * clique marca a entrada, o segundo a saída. É o ponto do pedido — dois
 * campos soltos obrigam a abrir, escolher e confirmar duas vezes.
 *
 * Clicar antes da entrada, ou nela mesma, RECOMEÇA em vez de recusar. Quem
 * errou o mês quer marcar outra entrada, não ouvir que a saída é inválida; e
 * uma estadia de zero noite não existe, então o mesmo dia duas vezes também
 * recomeça.
 */
export function aoClicar(atual: Periodo, clicada: Noite): Periodo {
  if (!atual.de || atual.ate) return { de: clicada, ate: null };
  if (clicada <= atual.de) return { de: clicada, ate: null };
  return { de: atual.de, ate: clicada };
}

/** Se a noite cai dentro do período já escolhido, ou do que está em prévia. */
export function dentro(noite: Noite, de: Noite | null, ate: Noite | null): boolean {
  if (!de || !ate) return false;
  return noite > de && noite < ate;
}
