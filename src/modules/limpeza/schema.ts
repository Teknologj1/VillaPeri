import { date, index, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { anfitriaoId, colunasBase, politicaAnfitriao } from "@/db/comum";
import { anfitriao, unidade } from "@/modules/anfitriao/schema";

/**
 * O tipo de trabalho do dia numa unidade.
 *
 *   saida      hóspede foi embora: limpeza completa e troca de enxoval
 *   chegada    hóspede chega hoje: a casa tem de estar pronta no horário
 *   periodica  casa vazia por vários dias: manutenção da limpeza
 *   avulsa     o que a governança ou a recepção acrescenta à mão
 */
export const tipoDeLimpeza = pgEnum("tipo_de_limpeza", [
  "saida",
  "chegada",
  "periodica",
  "avulsa",
]);

/**
 * O que FOI FEITO na limpeza — e só isso.
 *
 * A lista de trabalho do dia NÃO mora aqui: ela é derivada do calendário, na
 * leitura. Quem saiu hoje precisa de limpeza de saída; quem chega hoje
 * precisa da casa pronta. Isso é consequência das noites ocupadas, e
 * materializar a lista criaria uma segunda verdade que diverge no dia em que
 * uma reserva for remarcada depois de a tarefa ter sido gerada.
 *
 * É o mesmo raciocínio da expiração de pré-reserva: calcular na leitura em
 * vez de depender de uma rotina que gera linhas. Nenhuma tarefa "some" porque
 * o cron não rodou, e nenhuma sobra apontando para uma reserva que mudou.
 *
 * Esta tabela guarda o que o calendário NÃO sabe: que alguém concluiu o
 * trabalho, quando, e o que observou. Mais as tarefas avulsas, que não vêm de
 * reserva nenhuma.
 */
export const limpezaRegistro = pgTable(
  "limpeza_registro",
  {
    ...colunasBase,
    anfitriaoId: anfitriaoId().references(() => anfitriao.id),
    unidadeId: uuid("unidade_id")
      .notNull()
      .references(() => unidade.id),
    /** O DIA do trabalho, não o instante: a diária é por data. */
    data: date("data", { mode: "string" }).notNull(),
    tipo: tipoDeLimpeza("tipo").notNull(),

    /**
     * Quando ficou pronto. Nulo é tarefa avulsa ainda aberta.
     *
     * Para as tarefas derivadas do calendário, a existência da linha JÁ
     * significa concluída — é o que a chave única garante. Para as avulsas, a
     * linha nasce aberta e este campo é preenchido depois.
     */
    concluidaEm: timestamp("concluida_em", { withTimezone: true }),
    /** Quem concluiu. Texto, porque aponta para a tabela global de usuários. */
    concluidaPor: text("concluida_por"),

    /**
     * O que a governança anotou: item faltando, algo quebrado, o que for.
     *
     * É o canal de volta de quem entra na casa todo dia e é quem vê primeiro
     * o que estragou.
     */
    observacao: text("observacao"),
  },
  (t) => [
    /*
      Uma linha por unidade, dia e tipo.

      É o que torna "marcar como feito" idempotente: dois cliques, ou dois
      celulares da equipe, e continua havendo um registro. Sem isto, a mesma
      limpeza apareceria duas vezes no histórico e a contagem do mês mentiria.
    */
    uniqueIndex("limpeza_registro_unico").on(t.unidadeId, t.data, t.tipo),
    index("limpeza_registro_dia").on(t.anfitriaoId, t.data),
    politicaAnfitriao("limpeza_registro_isolamento"),
  ],
);
