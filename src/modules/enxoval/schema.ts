import { integer, pgEnum, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { anfitriaoId, colunasBase, politicaAnfitriao } from "@/db/comum";
import { anfitriao, unidade } from "@/modules/anfitriao/schema";

/**
 * Os QUARTOS de uma unidade, com as camas de cada um.
 *
 * Até agora o sistema sabia "3 quartos, 6 camas" como contagem no tipo de
 * acomodação — o bastante para o anúncio, e insuficiente para a governança,
 * que precisa saber quais camas estão em QUAL quarto para levar o jogo certo.
 *
 * As camas ficam aqui, e o kit é derivado delas. Cadastrar o kit por quarto
 * criaria uma segunda verdade: no dia em que uma cama de solteiro virar de
 * casal, o cadastro continuaria mandando o jogo antigo, e ninguém lembraria
 * de atualizar os dois lugares.
 */
export const quarto = pgTable(
  "quarto",
  {
    ...colunasBase,
    anfitriaoId: anfitriaoId().references(() => anfitriao.id),
    unidadeId: uuid("unidade_id")
      .notNull()
      .references(() => unidade.id),
    /** Como a governança chama o quarto: "Suíte do Mezanino". */
    nome: text("nome").notNull(),
    camasCasal: integer("camas_casal").notNull().default(0),
    camasSolteiro: integer("camas_solteiro").notNull().default(0),
    /** Banheiros do quarto — é o que define a toalha de piso. */
    banheiros: integer("banheiros").notNull().default(1),
    /** A ordem em que aparecem na lista do dia. */
    ordem: integer("ordem").notNull().default(0),
    observacao: text("observacao"),
  },
  (t) => [
    /*
      O nome é a chave para quem usa: a governança diz "a suíte do mezanino",
      não um uuid. Dois quartos com o mesmo nome na mesma unidade tornariam a
      lista do dia ambígua exatamente onde ela precisa ser literal.
    */
    uniqueIndex("quarto_nome_unico").on(t.unidadeId, t.nome),
    politicaAnfitriao("quarto_isolamento"),
  ],
);

/**
 * As peças de enxoval que a casa tem. Mesmo enum de `rotulos.ts`.
 *
 * Duplicar a lista aqui é o preço de o Postgres ter o tipo: o teste
 * `enxoval.int.test.ts` compara os dois e falha se alguém acrescentar peça
 * num lugar só.
 */
export const pecaDeEnxoval = pgEnum("peca_de_enxoval", [
  "lencol_casal",
  "lencol_solteiro",
  "fronha",
  "cobre_leito_casal",
  "cobre_leito_solteiro",
  "toalha_banho",
  "toalha_rosto",
  "toalha_piso",
]);

/**
 * Quanto a casa TEM de cada peça.
 *
 * Uma linha por peça, com a quantidade — e não uma linha por item físico.
 * Numerar cada fronha seria um inventário que ninguém mantém: na segunda
 * semana a etiqueta saiu na lavagem e o cadastro mente. A quantidade é o que
 * se conta no armário, e é o que responde à única pergunta que importa:
 * quantas trocas completas dá para fazer antes de depender da máquina.
 */
export const enxovalEstoque = pgTable(
  "enxoval_estoque",
  {
    ...colunasBase,
    anfitriaoId: anfitriaoId().references(() => anfitriao.id),
    peca: pecaDeEnxoval("peca").notNull(),
    /** Em uso e em condição de uso. Peça manchada ou rasgada sai da conta. */
    quantidade: integer("quantidade").notNull().default(0),
    /** Onde fica guardado, para quem vai buscar. */
    onde: text("onde"),
    observacao: text("observacao"),
  },
  (t) => [
    /*
      Uma linha por peça. Sem isto, duas linhas de "fronha" se somariam ou se
      contradiriam, e a cobertura de trocas passaria a depender de qual delas
      a consulta leu primeiro.
    */
    uniqueIndex("enxoval_estoque_unico").on(t.anfitriaoId, t.peca),
    politicaAnfitriao("enxoval_estoque_isolamento"),
  ],
);
