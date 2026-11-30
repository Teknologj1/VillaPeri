import { desc, eq, gte } from "drizzle-orm";

import type { Tx } from "@/db/tenant";
import { type Noite, somarDias } from "@/lib/data";
import { listarUnidadesAtivas } from "@/modules/anfitriao";
import { type Autor, auditar } from "@/modules/auditoria";
import { ocupacaoDoDia } from "@/modules/reservas";

import { limpezaRegistro } from "./schema";

export type TipoDeLimpeza = "saida" | "chegada" | "periodica" | "avulsa";

/**
 * Uma linha do trabalho do dia.
 *
 * Note o que NÃO existe aqui: nome de hóspede, telefone, valor, código de
 * reserva. Não é esquecimento — é o desenho. A matriz de perfis diz que a
 * Governança "nunca vê valores nem contatos; vê apenas 'Quarto 3: saída hoje,
 * troca completa de enxoval'".
 *
 * O jeito de garantir isso não é a tela lembrar de esconder: é o dado nunca
 * sair daqui. Tela esquece; tipo não.
 */
export type TarefaDeLimpeza = {
  unidadeId: string;
  unidade: string;
  data: Noite;
  tipo: TipoDeLimpeza;
  /** Quantas pessoas a casa recebeu ou vai receber: dimensiona o enxoval. */
  pessoas: number | null;
  concluidaEm: Date | null;
  concluidaPor: string | null;
  observacao: string | null;
};

/**
 * O trabalho do dia, DERIVADO do calendário.
 *
 * Não há tabela de tarefas pendentes, e é de propósito. A lista é consequência
 * das reservas: quem sai hoje gera limpeza de saída, quem chega hoje exige a
 * casa pronta. Materializar isso criaria uma segunda verdade, que diverge no
 * dia em que uma reserva for remarcada depois de a tarefa ter sido gerada — e
 * aí a governança limpa a casa errada.
 *
 * É o mesmo raciocínio da expiração de pré-reserva: calcular na leitura, em
 * vez de depender de uma rotina que gera linhas. Nenhuma tarefa some porque o
 * cron não rodou.
 *
 * O que vem da tabela é só o que o calendário não sabe: o que já foi
 * concluído, por quem, e o que a governança anotou.
 */
export async function trabalhoDoDia(
  tx: Tx,
  dia: Noite,
): Promise<TarefaDeLimpeza[]> {
  const [unidades, ocupacao, registros] = await Promise.all([
    listarUnidadesAtivas(tx),
    // Pela porta do módulo de Reservas que devolve SÓ CONTAGEM. O dado
    // pessoal não entra neste módulo, em vez de entrar e ser descartado.
    ocupacaoDoDia(tx, dia),
    tx.select().from(limpezaRegistro).where(eq(limpezaRegistro.data, dia)),
  ]);

  const porUnidade = new Map(ocupacao.map((o) => [o.unidadeId, o]));
  const feito = new Map(
    registros.map((r) => [`${r.unidadeId}|${r.tipo}`, r] as const),
  );

  const tarefas: TarefaDeLimpeza[] = [];

  for (const u of unidades) {
    const s = porUnidade.get(u.id);

    const candidatas: { tipo: TipoDeLimpeza; pessoas: number | null }[] = [];
    if (s?.pessoasQueSaem != null) {
      candidatas.push({ tipo: "saida", pessoas: s.pessoasQueSaem });
    }
    if (s?.pessoasQueChegam != null) {
      candidatas.push({ tipo: "chegada", pessoas: s.pessoasQueChegam });
    }

    for (const c of candidatas) {
      const r = feito.get(`${u.id}|${c.tipo}`);
      tarefas.push({
        unidadeId: u.id,
        unidade: u.nome,
        data: dia,
        tipo: c.tipo,
        pessoas: c.pessoas,
        concluidaEm: r?.concluidaEm ?? null,
        concluidaPor: r?.concluidaPor ?? null,
        observacao: r?.observacao ?? null,
      });
    }

    // As avulsas não vêm do calendário: alguém as criou à mão.
    for (const r of registros) {
      if (r.unidadeId !== u.id || r.tipo === "saida" || r.tipo === "chegada") {
        continue;
      }
      tarefas.push({
        unidadeId: u.id,
        unidade: u.nome,
        data: dia,
        tipo: r.tipo as TipoDeLimpeza,
        pessoas: null,
        concluidaEm: r.concluidaEm,
        concluidaPor: r.concluidaPor,
        observacao: r.observacao,
      });
    }
  }

  // Saída antes de chegada: numa casa com as duas no mesmo dia, a ordem do
  // trabalho é essa, e a lista é o roteiro de quem está com a chave na mão.
  const ordem: Record<TipoDeLimpeza, number> = {
    saida: 0,
    chegada: 1,
    periodica: 2,
    avulsa: 3,
  };
  return tarefas.sort(
    (a, b) => a.unidade.localeCompare(b.unidade) || ordem[a.tipo] - ordem[b.tipo],
  );
}

/**
 * Marca o trabalho como feito, ou desfaz.
 *
 * Idempotente pela chave única `(unidade, dia, tipo)`: dois cliques, ou dois
 * celulares da equipe, e continua havendo um registro só. Sem isso a mesma
 * limpeza apareceria duas vezes no histórico, e a contagem do mês mentiria.
 */
export async function registrarLimpeza(
  tx: Tx,
  anfitriaoId: string,
  dados: {
    unidadeId: string;
    data: Noite;
    tipo: TipoDeLimpeza;
    concluida: boolean;
    observacao?: string | null;
    porQuem: string;
  },
  autor: Autor,
): Promise<void> {
  const agora = new Date();

  const [linha] = await tx
    .insert(limpezaRegistro)
    .values({
      anfitriaoId,
      unidadeId: dados.unidadeId,
      data: dados.data,
      tipo: dados.tipo,
      concluidaEm: dados.concluida ? agora : null,
      concluidaPor: dados.concluida ? dados.porQuem : null,
      observacao: dados.observacao ?? null,
    })
    .onConflictDoUpdate({
      target: [limpezaRegistro.unidadeId, limpezaRegistro.data, limpezaRegistro.tipo],
      set: {
        concluidaEm: dados.concluida ? agora : null,
        concluidaPor: dados.concluida ? dados.porQuem : null,
        // A observação só é sobrescrita quando veio alguma: desmarcar a
        // conclusão não apaga o que a governança anotou sobre a casa.
        ...(dados.observacao === undefined
          ? {}
          : { observacao: dados.observacao }),
        atualizadoEm: agora,
      },
    })
    .returning({ id: limpezaRegistro.id });

  await auditar(tx, {
    anfitriaoId,
    entidade: "limpeza_registro",
    entidadeId: linha!.id,
    acao: dados.concluida ? "concluiu-limpeza" : "reabriu-limpeza",
    valorDepois: {
      unidadeId: dados.unidadeId,
      data: dados.data,
      tipo: dados.tipo,
      observacao: dados.observacao ?? null,
    },
    autor,
  });
}

/** O que a governança anotou nos últimos dias, para a recepção ler. */
export async function observacoesRecentes(
  tx: Tx,
  desde: Noite,
): Promise<
  { data: Noite; unidadeId: string; tipo: TipoDeLimpeza; observacao: string }[]
> {
  const linhas = await tx
    .select()
    .from(limpezaRegistro)
    .where(gte(limpezaRegistro.data, desde))
    .orderBy(desc(limpezaRegistro.data));

  return linhas
    .filter((l) => l.observacao && l.observacao.trim().length > 0)
    .map((l) => ({
      data: l.data,
      unidadeId: l.unidadeId,
      tipo: l.tipo as TipoDeLimpeza,
      observacao: l.observacao!,
    }));
}

/** Os dias com trabalho em aberto, do dia a sete dias à frente. */
export async function proximosDias(tx: Tx, hoje: Noite): Promise<Noite[]> {
  return Array.from({ length: 8 }, (_, i) => somarDias(hoje, i));
}
