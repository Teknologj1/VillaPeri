import { eq } from "drizzle-orm";

import type { Tx } from "@/db/tenant";
import { type Autor, auditar } from "@/modules/auditoria";

import {
  anfitriao,
  idempotencia,
  moduloSistema,
  type nivelPermissao,
  perfil,
  permissao,
  propriedade,
  tipoAcomodacao,
  unidade,
} from "./schema";

export type Modulo = (typeof moduloSistema.enumValues)[number];
export type Nivel = (typeof nivelPermissao.enumValues)[number];

export type PerfilComPermissoes = {
  id: string;
  nome: string;
  descontoMaximoPontosBase: number;
  exigeDoisFatores: boolean;
  permissoes: Record<Modulo, Nivel>;
};

/**
 * O perfil e a matriz de permissões dele, já num mapa pronto para consulta.
 *
 * Módulo sem linha na tabela resolve como `nenhum`: o padrão é negar. Um
 * módulo novo que ainda não foi cadastrado em nenhum perfil fica invisível
 * para todo mundo até alguém decidir quem pode vê-lo, em vez de nascer aberto.
 */
export async function buscarPerfilComPermissoes(
  tx: Tx,
  perfilId: string,
): Promise<PerfilComPermissoes | null> {
  const [p] = await tx.select().from(perfil).where(eq(perfil.id, perfilId)).limit(1);
  if (!p) return null;

  const linhas = await tx
    .select()
    .from(permissao)
    .where(eq(permissao.perfilId, perfilId));

  const permissoes = Object.fromEntries(
    moduloSistema.enumValues.map((m) => [m, "nenhum" as Nivel]),
  ) as Record<Modulo, Nivel>;
  for (const l of linhas) permissoes[l.modulo] = l.nivel;

  return {
    id: p.id,
    nome: p.nome,
    descontoMaximoPontosBase: p.descontoMaximoPontosBase,
    exigeDoisFatores: p.exigeDoisFatores,
    permissoes,
  };
}

/**
 * Os perfis do anfitrião, para a tela de usuários escolher um.
 *
 * Em ordem alfabética e não pela matriz de poder: a ordem de poder é uma
 * leitura nossa ("Proprietário > Gerente > Recepção"), e um perfil novo
 * cadastrado pelo proprietário não tem lugar nela. Alfabética é previsível.
 */
export async function listarPerfis(tx: Tx): Promise<PerfilResumido[]> {
  const linhas = await tx.select().from(perfil).orderBy(perfil.nome);
  return linhas.map((p) => ({
    id: p.id,
    nome: p.nome,
    sistema: p.sistema,
    exigeDoisFatores: p.exigeDoisFatores,
    descontoMaximoPontosBase: p.descontoMaximoPontosBase,
  }));
}

/** Um perfil pelo id. `null` quando não é deste anfitrião — o RLS o esconde. */
export async function buscarPerfil(
  tx: Tx,
  perfilId: string,
): Promise<PerfilResumido | null> {
  const [p] = await tx.select().from(perfil).where(eq(perfil.id, perfilId)).limit(1);
  if (!p) return null;
  return {
    id: p.id,
    nome: p.nome,
    sistema: p.sistema,
    exigeDoisFatores: p.exigeDoisFatores,
    descontoMaximoPontosBase: p.descontoMaximoPontosBase,
  };
}

export type PerfilResumido = {
  id: string;
  nome: string;
  sistema: boolean;
  exigeDoisFatores: boolean;
  descontoMaximoPontosBase: number;
};

export type Anfitriao = typeof anfitriao.$inferSelect;
export type Propriedade = typeof propriedade.$inferSelect;
export type TipoAcomodacao = typeof tipoAcomodacao.$inferSelect;
export type Unidade = typeof unidade.$inferSelect;

/**
 * A conta em si — razão social, documento, Cadastur.
 *
 * Lida sob o contexto do anfitrião, como tudo: a política da tabela compara
 * `id` com o contexto, e não `anfitriao_id`, porque aqui o anfitrião é a raiz
 * e não um filho. Quem precisa disto é o recibo, que sem CNPJ ou CPF não vale
 * como comprovante.
 */
export async function buscarAnfitriao(tx: Tx): Promise<Anfitriao> {
  const [a] = await tx.select().from(anfitriao).limit(1);
  if (!a) {
    throw new Error("Contexto de anfitrião não definido, ou conta inexistente.");
  }
  return a;
}

/**
 * A propriedade do anfitrião em curso.
 *
 * O modelo aceita várias por anfitrião; a Villa Peri tem uma. Quando houver
 * mais, isto vira um parâmetro em vez de "a primeira".
 */
export async function buscarPropriedade(tx: Tx): Promise<Propriedade> {
  const [p] = await tx.select().from(propriedade).limit(1);
  if (!p) {
    throw new Error(
      "Nenhuma propriedade cadastrada para este anfitrião. Rode o seed.",
    );
  }
  return p;
}

export async function listarTipos(tx: Tx): Promise<TipoAcomodacao[]> {
  return tx.select().from(tipoAcomodacao).where(eq(tipoAcomodacao.ativo, true));
}

export async function buscarTipoPorSlug(
  tx: Tx,
  slug: string,
): Promise<TipoAcomodacao | undefined> {
  const [t] = await tx
    .select()
    .from(tipoAcomodacao)
    .where(eq(tipoAcomodacao.slug, slug))
    .limit(1);
  return t;
}

export async function listarUnidades(tx: Tx): Promise<Unidade[]> {
  return tx.select().from(unidade);
}

export async function listarUnidadesAtivas(tx: Tx): Promise<Unidade[]> {
  return tx.select().from(unidade).where(eq(unidade.ativa, true));
}

// ---------------------------------------------------------------------------
// Idempotência
// ---------------------------------------------------------------------------

export type RespostaGuardada = {
  hashRequisicao: string;
  resposta: unknown;
  statusHttp: number;
};

/**
 * A resposta já produzida para uma chave de idempotência, se houver.
 *
 * A RIIA repete uma chamada quando a conversa do WhatsApp reenvia a mesma
 * mensagem — e "criar pré-reserva" repetido viraria duas reservas. Mora no
 * módulo Anfitrião porque a tabela é da plataforma, não de um domínio: a
 * mesma porta serve a API da RIIA, ao marketplace e a qualquer integração que
 * venha depois.
 */
export async function respostaGuardada(
  tx: Tx,
  chave: string,
): Promise<RespostaGuardada | null> {
  const [linha] = await tx
    .select()
    .from(idempotencia)
    .where(eq(idempotencia.chave, chave))
    .limit(1);
  if (!linha) return null;
  return {
    hashRequisicao: linha.hashRequisicao,
    resposta: linha.resposta,
    statusHttp: linha.statusHttp,
  };
}

export async function lembrarResposta(
  tx: Tx,
  anfitriaoId: string,
  dados: {
    chave: string;
    rota: string;
    hashRequisicao: string;
    resposta: unknown;
    statusHttp: number;
  },
): Promise<void> {
  // `onConflictDoNothing` porque duas chamadas simultâneas com a mesma chave
  // são exatamente o caso que a idempotência existe para tratar: uma grava, a
  // outra encontra a linha pronta.
  await tx
    .insert(idempotencia)
    .values({
      anfitriaoId,
      chave: dados.chave,
      rota: dados.rota,
      hashRequisicao: dados.hashRequisicao,
      resposta: dados.resposta as object,
      statusHttp: dados.statusHttp,
    })
    .onConflictDoNothing();
}

// ---------------------------------------------------------------------------
// Editar a propriedade
// ---------------------------------------------------------------------------

export type PropriedadeParaEditar = {
  /** Percentual do sinal em pontos-base: 30% = 3000. */
  sinalPontosBase?: number;
  /** Quanto tempo a pré-reserva segura as noites, em horas. */
  horasParaPagarSinal?: number;
  checkinPadrao?: string;
  checkoutPadrao?: string;
  emailContato?: string | null;
  whatsappContato?: string | null;
  /** A chave Pix que recebe o sinal e o saldo. */
  chavePix?: string | null;
  /** Para onde mandar quem saiu, no agradecimento pós-estadia. */
  linkAvaliacao?: string | null;
  endereco?: string | null;
};

/**
 * Muda as condições da casa.
 *
 * São os números que aparecem em três lugares ao mesmo tempo — no site, no
 * orçamento de uma reserva nova e na resposta da RIIA. Mudar aqui muda nos
 * três, porque os três leem daqui; é justamente o que faz não existir uma
 * segunda tabela de condições para manter.
 *
 * Reserva já fechada NÃO muda: o orçamento dela é cópia congelada. O sinal
 * novo vale para a próxima.
 */
export async function atualizarPropriedade(
  tx: Tx,
  anfitriaoId: string,
  dados: PropriedadeParaEditar,
  autor: Autor,
): Promise<void> {
  const antes = await buscarPropriedade(tx);

  await tx
    .update(propriedade)
    .set({ ...dados, atualizadoEm: new Date() })
    .where(eq(propriedade.id, antes.id));

  await auditar(tx, {
    anfitriaoId,
    entidade: "propriedade",
    entidadeId: antes.id,
    acao: "editou",
    valorAntes: {
      sinalPontosBase: antes.sinalPontosBase,
      checkinPadrao: antes.checkinPadrao,
      checkoutPadrao: antes.checkoutPadrao,
      emailContato: antes.emailContato,
      whatsappContato: antes.whatsappContato,
      // A chave Pix fica na auditoria porque trocá-la muda PARA ONDE o
      // dinheiro vai. É a mudança mais consequente desta tela.
      chavePix: antes.chavePix,
    },
    valorDepois: dados,
    autor,
  });
}
