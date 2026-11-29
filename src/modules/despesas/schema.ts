import { date, index, integer, pgEnum, pgTable, text, uuid } from "drizzle-orm/pg-core";

import { anfitriaoId, colunasBase, politicaAnfitriao } from "@/db/comum";
import { anfitriao, unidade } from "@/modules/anfitriao/schema";
import { reserva } from "@/modules/reservas/schema";

/**
 * As categorias de despesa da casa.
 *
 * Enum e não tabela, ao contrário dos perfis. A diferença é o que muda: perfil
 * novo é cadastro do dia a dia ("criar Manutenção é cadastrar permissões"),
 * enquanto categoria de despesa é a espinha do relatório — acrescentar uma
 * muda o que o fechamento mensal compara com os meses anteriores, e isso é
 * decisão de quem lê o relatório, não do dia a dia.
 *
 * Com enum, o banco recusa valor inventado e o TypeScript lista as opções. O
 * custo é uma migração para acrescentar categoria, e é um custo que vale.
 */
export const categoriaDespesa = pgEnum("categoria_despesa", [
  "limpeza",
  "enxoval",
  "manutencao",
  "consumo",
  "suprimentos",
  "pessoal",
  "impostos",
  "marketing",
  "comissao",
  "outros",
]);

export const formaDePagamento = pgEnum("forma_de_pagamento", [
  "pix",
  "cartao",
  "dinheiro",
  "transferencia",
  "boleto",
  "outro",
]);

/**
 * O que a casa gastou.
 *
 * A Recepção LANÇA e não edita; quem corrige é o Gerente, o Financeiro ou o
 * Proprietário. É para isso que o nível `lancar` existe na matriz de perfis —
 * quem está no balcão registra a conta de luz que chegou, e não reescreve o
 * que já foi lançado na semana passada.
 */
export const despesa = pgTable(
  "despesa",
  {
    ...colunasBase,
    anfitriaoId: anfitriaoId().references(() => anfitriao.id),

    /** O DIA do gasto, não o instante: despesa é competência de data. */
    data: date("data", { mode: "string" }).notNull(),
    categoria: categoriaDespesa("categoria").notNull(),
    descricao: text("descricao").notNull(),

    /**
     * Em centavos, inteiro, como todo dinheiro do sistema.
     *
     * NEGATIVO é devolução do fornecedor — mesma convenção de `pagamento`,
     * onde "reembolso entra como valor negativo, para a soma ser a receita".
     * Aqui a soma é a despesa, e uma devolução que entrasse positiva inflaria
     * o custo do mês em vez de abatê-lo.
     */
    valorCentavos: integer("valor_centavos").notNull(),

    forma: formaDePagamento("forma").notNull().default("pix"),
    fornecedor: text("fornecedor"),
    comprovante: text("comprovante"),
    observacao: text("observacao"),

    /**
     * A reserva a que o gasto pertence, quando pertence a alguma.
     *
     * Opcional de propósito: conta de luz é da casa, não de um hóspede. Quando
     * preenchida, é o que permite responder "quanto custou aquela estadia?".
     */
    reservaId: uuid("reserva_id").references(() => reserva.id),
    unidadeId: uuid("unidade_id").references(() => unidade.id),

    /** Quem lançou. Texto, porque aponta para a tabela global de usuários. */
    lancadaPor: text("lancada_por"),
  },
  (t) => [
    // O relatório é sempre por período, e quase sempre por categoria dentro
    // dele. É a consulta que vai existir todo mês.
    index("despesa_periodo").on(t.anfitriaoId, t.data),
    index("despesa_categoria").on(t.anfitriaoId, t.categoria, t.data),
    index("despesa_reserva").on(t.reservaId),
    politicaAnfitriao("despesa_isolamento"),
  ],
);
