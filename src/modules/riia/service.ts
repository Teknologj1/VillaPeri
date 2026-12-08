import { and, desc, eq, gte, isNotNull, isNull } from "drizzle-orm";

import type { Tx } from "@/db/tenant";

import { acaoRiia, baseConhecimento, conversa } from "./schema";

/**
 * A conversa, a trilha de ações e a base de conhecimento.
 *
 * O que NÃO está aqui: regra de negócio. A RIIA propõe e o sistema decide —
 * e quem decide são os módulos de Calendário, Tarifas e Reservas, chamados
 * pelas rotas. Este módulo cuida de quem está falando e do que já foi feito.
 */

// ---------------------------------------------------------------------------
// Conversa
// ---------------------------------------------------------------------------

export type Conversa = typeof conversa.$inferSelect;

/** Como a conversa é identificada: pelo telefone, pelo id do parceiro, ou ambos. */
export type IdentidadeDaConversa = {
  /** Canônico, só dígitos com código do país. */
  telefone?: string | null;
  /** O id que o parceiro usa para a mesma conversa (cabeçalho X-Conversa-Externa). */
  idExterno?: string | null;
  nome?: string | null;
};

/**
 * A conversa de quem está falando, criada na primeira chamada.
 *
 * Duas identidades, com precedência clara: **o telefone manda**. É por ele que
 * `consultar_reserva` decide se quem pergunta é o titular, então uma conversa
 * encontrada pelo telefone nunca é trocada por outra.
 *
 * O id do parceiro existe porque as ferramentas de consulta não levam
 * telefone. Antes disto, a conversa só nascia na primeira chamada que levasse
 * telefone — ou seja, quase nunca — e as chamadas ficavam órfãs. Com o id, a
 * conversa nasce na primeira consulta e as chamadas seguintes entram nela; ao
 * chegar o telefone, ele é anexado à MESMA conversa em vez de abrir uma
 * segunda.
 *
 * Devolve `null` quando não veio nenhuma das duas: chamada anônima é melhor
 * registrada sem conversa do que pendurada numa conversa inventada.
 */
export async function acharOuCriarConversa(
  tx: Tx,
  anfitriaoId: string,
  identidade: IdentidadeDaConversa,
): Promise<string | null> {
  const { telefone, idExterno, nome } = identidade;
  if (!telefone && !idExterno) return null;

  const agora = () => ({ ultimaMensagemEm: new Date(), ...(nome ? { nome } : {}) });

  const porTelefone = telefone
    ? (
        await tx
          .select({ id: conversa.id, idExterno: conversa.idExterno })
          .from(conversa)
          .where(eq(conversa.telefone, telefone))
          .limit(1)
      )[0]
    : undefined;

  const porExterno = idExterno
    ? (
        await tx
          .select({ id: conversa.id, telefone: conversa.telefone })
          .from(conversa)
          .where(eq(conversa.idExterno, idExterno))
          .limit(1)
      )[0]
    : undefined;

  if (porTelefone) {
    /*
      O telefone ganha. Se a linha dele ainda não tem o id do parceiro e esse
      id está livre, anexa — mas sem derrubar a chamada se não der: o índice
      único pode recusar porque outra conversa já carrega esse id, e perder a
      conversa inteira por causa de um rótulo seria trocar o certo pelo
      bonito.
    */
    const podeAnexar = idExterno && !porTelefone.idExterno && !porExterno;
    await tx
      .update(conversa)
      .set({ ...agora(), ...(podeAnexar ? { idExterno } : {}) })
      .where(eq(conversa.id, porTelefone.id));
    return porTelefone.id;
  }

  if (porExterno) {
    // A conversa nasceu numa consulta sem telefone; agora o telefone chegou.
    const podeAnexar = telefone && !porExterno.telefone;
    await tx
      .update(conversa)
      .set({ ...agora(), ...(podeAnexar ? { telefone } : {}) })
      .where(eq(conversa.id, porExterno.id));
    return porExterno.id;
  }

  const [criada] = await tx
    .insert(conversa)
    .values({
      anfitriaoId,
      telefone: telefone ?? null,
      idExterno: idExterno ?? null,
      nome: nome ?? null,
      ultimaMensagemEm: new Date(),
    })
    .returning({ id: conversa.id });

  if (!criada) throw new Error("Não foi possível abrir a conversa.");
  return criada.id;
}

export async function buscarConversa(
  tx: Tx,
  id: string,
): Promise<Conversa | null> {
  const [linha] = await tx
    .select()
    .from(conversa)
    .where(eq(conversa.id, id))
    .limit(1);
  return linha ?? null;
}

/**
 * Passa a conversa para uma pessoa.
 *
 * Vira tarefa da recepção: a conversa muda de dono e entra na lista de
 * transferências do painel com o resumo que a RIIA escreveu. É o que a
 * especificação pede em desconto acima do limite, exceção ao mínimo,
 * reclamação e em qualquer pedido que nenhuma ferramenta cobre.
 */
export async function transferirParaHumano(
  tx: Tx,
  id: string,
  dados: { motivo: string; resumo?: string | null },
): Promise<void> {
  await tx
    .update(conversa)
    .set({
      atendidaPor: "pessoa",
      transferidaEm: new Date(),
      motivoTransferencia: dados.motivo,
      ...(dados.resumo ? { resumo: dados.resumo } : {}),
      // Uma transferência nova volta a esperar alguém, mesmo que a anterior
      // já tivesse sido assumida.
      assumidaPor: null,
      assumidaEm: null,
      atualizadoEm: new Date(),
    })
    .where(eq(conversa.id, id));
}

/** A recepção assume o atendimento transferido. */
export async function assumirConversa(
  tx: Tx,
  id: string,
  usuarioId: string,
): Promise<void> {
  await tx
    .update(conversa)
    .set({ assumidaPor: usuarioId, assumidaEm: new Date() })
    .where(eq(conversa.id, id));
}

/** As transferências esperando alguém da recepção. */
export async function transferenciasAbertas(tx: Tx): Promise<Conversa[]> {
  return tx
    .select()
    .from(conversa)
    .where(and(isNotNull(conversa.transferidaEm), isNull(conversa.assumidaPor)))
    .orderBy(desc(conversa.transferidaEm));
}

/** Liga a conversa ao hóspede e à reserva, quando a reserva é criada. */
export async function vincularConversa(
  tx: Tx,
  id: string,
  dados: { hospedeId?: string; reservaId?: string },
): Promise<void> {
  await tx
    .update(conversa)
    .set({
      ...(dados.hospedeId ? { hospedeId: dados.hospedeId } : {}),
      ...(dados.reservaId ? { reservaId: dados.reservaId } : {}),
      atualizadoEm: new Date(),
    })
    .where(eq(conversa.id, id));
}

// ---------------------------------------------------------------------------
// Trilha de ações
// ---------------------------------------------------------------------------

export type AcaoParaRegistrar = {
  chaveApiId: string | null;
  conversaId: string | null;
  ferramenta: string;
  chaveIdempotencia?: string | null;
  parametros?: unknown;
  resultado?: unknown;
  statusHttp: number;
};

/**
 * Registra cada chamada de ferramenta, inclusive as recusadas.
 *
 * As recusas são o registro mais útil: é por elas que se descobre que a RIIA
 * está tentando algo que o nível não permite, ou que uma chave está sem um
 * escopo que deveria ter.
 */
export async function registrarAcao(
  tx: Tx,
  anfitriaoId: string,
  acao: AcaoParaRegistrar,
): Promise<void> {
  await tx.insert(acaoRiia).values({
    anfitriaoId,
    chaveApiId: acao.chaveApiId,
    conversaId: acao.conversaId,
    ferramenta: acao.ferramenta,
    chaveIdempotencia: acao.chaveIdempotencia ?? null,
    parametros: (acao.parametros ?? null) as object,
    resultado: (acao.resultado ?? null) as object,
    statusHttp: acao.statusHttp,
  });
}

export async function acoesDaConversa(
  tx: Tx,
  conversaId: string,
  limite = 50,
): Promise<(typeof acaoRiia.$inferSelect)[]> {
  return tx
    .select()
    .from(acaoRiia)
    .where(eq(acaoRiia.conversaId, conversaId))
    .orderBy(desc(acaoRiia.criadoEm))
    .limit(limite);
}

// ---------------------------------------------------------------------------
// Base de conhecimento
// ---------------------------------------------------------------------------

export type ItemDeConhecimento = typeof baseConhecimento.$inferSelect;

export type TemaDeConhecimento =
  | "politica"
  | "passeio"
  | "como_chegar"
  | "pergunta_frequente"
  | "a_casa";

/**
 * O que responder sobre passeios, como chegar e perguntas frequentes.
 *
 * A busca é por termo simples sobre título, texto e palavras-chave — sem
 * busca semântica de propósito. Quem faz a interpretação da pergunta é a
 * RIIA, que é um modelo de linguagem; o papel daqui é entregar o texto certo
 * sem inventar nada. Uma base de algumas dezenas de itens não precisa de mais.
 */
export async function consultarBase(
  tx: Tx,
  filtro: { tema?: TemaDeConhecimento; busca?: string; limite?: number } = {},
): Promise<ItemDeConhecimento[]> {
  const itens = await tx
    .select()
    .from(baseConhecimento)
    .where(
      filtro.tema
        ? and(
            eq(baseConhecimento.publicado, true),
            eq(baseConhecimento.tema, filtro.tema),
          )
        : eq(baseConhecimento.publicado, true),
    )
    .orderBy(baseConhecimento.ordem, baseConhecimento.titulo);

  const termo = filtro.busca?.trim().toLowerCase();
  const escolhidos = termo
    ? itens.filter((i) => combina(i, termo))
    : itens;

  return escolhidos.slice(0, filtro.limite ?? 20);
}

/**
 * Compara sem acento e sem caixa.
 *
 * O hóspede escreve "cachoeira" e o item diz "Cachoeiras"; escreve "pirenopolis"
 * e o item diz "Pirenópolis". Exigir o acento certo numa busca de WhatsApp é
 * garantir que metade das perguntas não ache nada.
 */
function normalizar(t: string): string {
  return t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

function combina(item: ItemDeConhecimento, termo: string): boolean {
  const alvo = normalizar(termo);
  const palavras = alvo.split(/\s+/).filter((p) => p.length > 2);
  const texto = normalizar(
    `${item.titulo} ${item.texto} ${item.termos.join(" ")}`,
  );
  if (palavras.length === 0) return texto.includes(alvo);
  return palavras.some((p) => texto.includes(p));
}

/**
 * Tira o vínculo das conversas com uma reserva que vai ser apagada.
 *
 * A conversa NÃO some junto: é registro do que a RIIA falou com alguém, e
 * isso aconteceu de verdade, mesmo que a reserva tenha sido engano.
 */
export async function desvincularConversasDaReserva(
  tx: Tx,
  anfitriaoId: string,
  reservaId: string,
): Promise<number> {
  const soltas = await tx
    .update(conversa)
    .set({ reservaId: null })
    .where(
      and(eq(conversa.anfitriaoId, anfitriaoId), eq(conversa.reservaId, reservaId)),
    )
    .returning({ id: conversa.id });
  return soltas.length;
}

export type UsoDaFerramenta = {
  ferramenta: string;
  chamadas: number;
  recusadas: number;
  ultima: Date | null;
  /** O motivo da última recusa, para a tela dizer o que corrigir. */
  ultimoProblema: unknown;
};

/**
 * Quais ferramentas a RIIA está chamando, e quais estão sendo recusadas.
 *
 * Existe porque isto só se via consultando o banco à mão. Quando a secretária
 * deixou de consultar o calendário numa conversa real, a pergunta "ela
 * chamou?" não tinha resposta no painel — e a chamada recusada nem rastro
 * deixava. Agora deixa, e aqui ela aparece.
 *
 * Mostra TODAS as ferramentas chamadas, e não só as que deram certo: uma
 * ferramenta com 20 chamadas e 20 recusas é o diagnóstico mais importante que
 * esta tela pode dar.
 */
export async function usoDasFerramentas(
  tx: Tx,
  desde: Date,
): Promise<UsoDaFerramenta[]> {
  const linhas = await tx
    .select({
      ferramenta: acaoRiia.ferramenta,
      statusHttp: acaoRiia.statusHttp,
      criadoEm: acaoRiia.criadoEm,
      resultado: acaoRiia.resultado,
    })
    .from(acaoRiia)
    .where(gte(acaoRiia.criadoEm, desde))
    .orderBy(desc(acaoRiia.criadoEm));

  const por = new Map<string, UsoDaFerramenta>();
  for (const l of linhas) {
    const atual = por.get(l.ferramenta) ?? {
      ferramenta: l.ferramenta,
      chamadas: 0,
      recusadas: 0,
      ultima: null,
      ultimoProblema: null,
    };
    atual.chamadas += 1;
    if (l.statusHttp >= 400) {
      atual.recusadas += 1;
      // As linhas vêm da mais recente para a mais antiga, então a primeira
      // recusa que aparece é a última que aconteceu.
      atual.ultimoProblema ??= l.resultado;
    }
    atual.ultima ??= l.criadoEm;
    por.set(l.ferramenta, atual);
  }

  return [...por.values()].sort((a, b) => b.chamadas - a.chamadas);
}
