"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { withTenant } from "@/db/tenant";
import { env } from "@/env";
import { comoNoite, hojeNaPropriedade } from "@/lib/data";
import { entregarEmSeguida } from "@/lib/entregar";
import {
  centavosDeTexto,
  formatarReais,
  pontosBaseDePercentual,
} from "@/lib/dinheiro";
import { exigirSessao } from "@/lib/sessao";
import { descontoDentroDoLimite, podeNoModulo } from "@/modules/autenticacao";
import { NoiteIndisponivelError } from "@/modules/calendario";
import {
  AlteracaoInvalidaError,
  type ResultadoDoAjusteDeDesconto,
  ajustarDesconto,
  apagarReserva,
  buscarReservaPorCodigo,
  conferirFnrh,
  enviarCobrancaAoHospede,
  enviarLinkDaFnrh,
  mudarStatus,
  registrarPagamento,
  remarcar,
  saidaAntecipada,
  TODOS_OS_STATUS,
  TransicaoInvalidaError,
} from "@/modules/reservas";

export type EstadoDaAcao = { erro?: string; aviso?: string } | null;

const esquemaStatus = z.object({
  codigo: z.string().trim().min(3).max(20),
  para: z.enum(TODOS_OS_STATUS as [string, ...string[]]),
  motivo: z.string().trim().max(500).optional(),
});

/**
 * Move a reserva de status.
 *
 * A permissão é conferida AQUI, no servidor, e não só pelos botões que a tela
 * mostra: uma action é um endpoint, e quem souber o nome dela pode chamá-la
 * sem passar pela página. Esconder o botão é conforto; isto é a trava.
 */
export async function mudarStatusDaReserva(
  _estado: EstadoDaAcao,
  dados: FormData,
): Promise<EstadoDaAcao> {
  const sessao = await exigirSessao();

  const analise = esquemaStatus.safeParse(Object.fromEntries(dados));
  if (!analise.success) return { erro: "Pedido inválido." };
  const { codigo, para, motivo } = analise.data;

  // Check-in e check-out são operação de recepção (`lancar`); cancelar e
  // reverter mexem em reserva já fechada, e são de quem tem `editar`.
  const exige = para === "hospedado" || para === "concluida" ? "lancar" : "editar";
  if (!podeNoModulo(sessao, "reservas", exige)) {
    return {
      erro: `Seu perfil não pode fazer isso (precisa de "${exige}" em reservas).`,
    };
  }

  if (para === "cancelada" && !motivo) {
    return { erro: "Diga o motivo do cancelamento." };
  }

  const hoje = hojeNaPropriedade(env.TZ_PROPRIEDADE);

  try {
    const resultado = await withTenant(sessao.anfitriaoId, async (tx) => {
      const ficha = await buscarReservaPorCodigo(tx, codigo);
      if (!ficha) return null;

      return mudarStatus(tx, sessao.anfitriaoId, ficha.reserva.id, para as never, {
        autor: { tipo: "usuario", id: sessao.usuarioId },
        motivo,
        hojeNaCasa: hoje,
      });
    });

    if (!resultado) return { erro: "Reserva não encontrada." };

    // A confirmação avisa o hóspede por e-mail e WhatsApp. Sai agora, não na
    // próxima passada do cron.
    if (para === "confirmada") entregarEmSeguida(sessao.anfitriaoId);

    revalidatePath(`/painel/reservas/${codigo}`);
    revalidatePath("/painel/reservas");
    revalidatePath("/painel/hoje");

    // A devolução é CALCULADA e avisada, não lançada sozinha: o dinheiro só
    // sai quando alguém manda, e inventar um reembolso na tabela antes de a
    // transferência existir faria o financeiro mentir.
    if (resultado.devolucaoCentavos && resultado.devolucaoCentavos > 0) {
      return {
        aviso: `Cancelada. Pela política, devolver ${formatarReais(
          resultado.devolucaoCentavos,
        )} — lance o reembolso quando a transferência sair.`,
      };
    }
    return null;
  } catch (erro) {
    // A máquina de status já explica o que é possível a partir de onde a
    // reserva está; repassar isso é mais útil que "erro inesperado".
    if (erro instanceof TransicaoInvalidaError) return { erro: erro.message };
    throw erro;
  }
}

const esquemaPagamento = z.object({
  codigo: z.string().trim().min(3).max(20),
  tipo: z.enum(["sinal", "saldo", "extra", "reembolso"]),
  metodo: z.enum(["pix", "cartao", "dinheiro", "transferencia", "outro"]),
  /** Em reais, como a pessoa digita: "1.234,56" ou "1234.56". */
  valor: z.string().trim().min(1, "Informe o valor."),
  data: z.string(),
  observacao: z.string().trim().max(300).optional(),
  /**
   * "Não confirmar ainda". Caixa não marcada não é enviada: chega indefinida,
   * não "off" — a mesma convenção das outras telas.
   */
  naoConfirmar: z.string().optional(),
});

export async function lancarPagamento(
  _estado: EstadoDaAcao,
  dados: FormData,
): Promise<EstadoDaAcao> {
  const sessao = await exigirSessao();

  if (!podeNoModulo(sessao, "reservas", "lancar")) {
    return { erro: "Seu perfil não pode lançar pagamentos." };
  }

  const analise = esquemaPagamento.safeParse(Object.fromEntries(dados));
  if (!analise.success) {
    return { erro: analise.error.issues[0]?.message ?? "Confira os dados." };
  }
  const d = analise.data;

  const centavos = centavosDeTexto(d.valor);
  if (centavos === null || centavos === 0) {
    return { erro: "Valor inválido. Escreva como 1.234,56." };
  }

  let data: string;
  try {
    data = comoNoite(d.data);
  } catch {
    return { erro: "Data inválida." };
  }

  // O reembolso é o único que entra negativo, e entra sempre: é o que faz a
  // soma dos lançamentos ser a receita real da reserva.
  const valorCentavos =
    d.tipo === "reembolso" ? -Math.abs(centavos) : Math.abs(centavos);

  const ok = await withTenant(sessao.anfitriaoId, async (tx) => {
    const ficha = await buscarReservaPorCodigo(tx, d.codigo);
    if (!ficha) return false;

    await registrarPagamento(tx, sessao.anfitriaoId, {
      reservaId: ficha.reserva.id,
      tipo: d.tipo,
      metodo: d.metodo,
      valorCentavos,
      data,
      observacao: d.observacao || null,
      /*
        Por padrão o sinal confirma a reserva, e esta caixa é a saída.

        Ela existe porque o caso que mantinha dinheiro e confirmação separados
        continua existindo: o Pix cai antes de a recepção checar a data. O que
        mudou foi o padrão — de "nunca confirma" para "confirma, a não ser que
        você diga que não".
      */
      confirmarAoReceber: !d.naoConfirmar,
      autor: { tipo: "usuario", id: sessao.usuarioId },
    });
    return true;
  });

  if (!ok) return { erro: "Reserva não encontrada." };

  revalidatePath(`/painel/reservas/${d.codigo}`);
  revalidatePath("/painel/reservas");
  return null;
}

// ---------------------------------------------------------------------------
// Ficha de registro de hóspedes
// ---------------------------------------------------------------------------

const esquemaFnrh = z.object({
  codigo: z.string().trim().min(3).max(20),
  acao: z.enum(["enviar", "conferir"]),
});

/**
 * Manda o link da ficha ao hóspede, ou marca a ficha como conferida.
 *
 * Duas ações numa action só porque são o mesmo botão em momentos diferentes
 * do mesmo fluxo — e a tela decide qual mostrar pelo estado da ficha.
 */
export async function acaoDaFnrh(
  _estado: EstadoDaAcao,
  dados: FormData,
): Promise<EstadoDaAcao> {
  const sessao = await exigirSessao();

  const analise = esquemaFnrh.safeParse(Object.fromEntries(dados));
  if (!analise.success) return { erro: "Pedido inválido." };
  const { codigo, acao } = analise.data;

  if (!podeNoModulo(sessao, "reservas", "lancar")) {
    return { erro: "Seu perfil não pode mexer na ficha de registro." };
  }

  try {
    const resultado = await withTenant(sessao.anfitriaoId, async (tx) => {
      const ficha = await buscarReservaPorCodigo(tx, codigo);
      if (!ficha) return null;

      const autor = { tipo: "usuario" as const, id: sessao.usuarioId };

      if (acao === "conferir") {
        await conferirFnrh(tx, sessao.anfitriaoId, ficha.reserva.id, autor);
        return { aviso: "Ficha conferida." };
      }

      const { url } = await enviarLinkDaFnrh(
        tx,
        sessao.anfitriaoId,
        ficha.reserva.id,
        autor,
      );
      // O link vai na resposta para a recepção poder mandar à mão quando
      // quiser — e, enquanto não houver provedor configurado, é o único jeito
      // de ele chegar ao hóspede. A fila guarda a mensagem; ela não some.
      return { aviso: `Link enfileirado para envio: ${url}` };
    });

    if (!resultado) return { erro: "Reserva não encontrada." };

    // O link da ficha vai ao hóspede agora: a recepção clicou justamente
    // para que ele chegue.
    if (acao === "enviar") entregarEmSeguida(sessao.anfitriaoId);

    revalidatePath(`/painel/reservas/${codigo}`);
    revalidatePath("/painel/reservas");
    revalidatePath("/painel/hoje");
    return resultado;
  } catch (erro) {
    // `conferirFnrh` recusa conferir o que não foi preenchido, com a razão
    // escrita. Repassar é mais útil que "erro inesperado".
    if (erro instanceof Error && erro.message.startsWith("Só se confere")) {
      return { erro: erro.message };
    }
    throw erro;
  }
}

// ---------------------------------------------------------------------------
// Variações: remarcar, trocar de unidade, estender, sair antes
// ---------------------------------------------------------------------------

const esquemaRemarcacao = z.object({
  codigo: z.string().trim().min(3).max(20),
  entrada: z.string().optional(),
  saida: z.string().optional(),
  unidadeId: z.union([z.uuid(), z.literal("")]).optional(),
});

/**
 * Remarca datas e/ou troca de unidade.
 *
 * Exige `editar` em reservas: mexe em reserva já fechada, com efeito no
 * calendário e no que o hóspede deve. Check-in e check-out são operação de
 * recepção; isto é decisão de quem pode alterar um acordo.
 */
export async function remarcarReserva(
  _estado: EstadoDaAcao,
  dados: FormData,
): Promise<EstadoDaAcao> {
  const sessao = await exigirSessao();
  if (!podeNoModulo(sessao, "reservas", "editar")) {
    return { erro: "Seu perfil não remarca reservas." };
  }

  const analise = esquemaRemarcacao.safeParse(Object.fromEntries(dados));
  if (!analise.success) return { erro: "Pedido inválido." };
  const d = analise.data;

  let entrada: string | undefined;
  let saida: string | undefined;
  try {
    entrada = d.entrada ? comoNoite(d.entrada) : undefined;
    saida = d.saida ? comoNoite(d.saida) : undefined;
  } catch {
    return { erro: "Datas inválidas." };
  }

  try {
    const resultado = await withTenant(sessao.anfitriaoId, async (tx) => {
      const ficha = await buscarReservaPorCodigo(tx, d.codigo);
      if (!ficha) return null;

      return remarcar(tx, sessao.anfitriaoId, ficha.reserva.id, {
        entrada,
        saida,
        unidadeId: d.unidadeId || undefined,
        autor: { tipo: "usuario", id: sessao.usuarioId },
      });
    });

    if (!resultado) return { erro: "Reserva não encontrada." };

    revalidatePath(`/painel/reservas/${d.codigo}`);
    revalidatePath("/painel/reservas");
    revalidatePath("/painel/hoje");

    const dif = resultado.diferencaCentavos;
    return {
      aviso: !resultado.recalculou
        ? "Unidade trocada. O preço não muda dentro do mesmo tipo."
        : dif > 0
          ? `Remarcada. O hóspede passa a dever mais ${formatarReais(dif)}.`
          : dif < 0
            ? `Remarcada. Há ${formatarReais(-dif)} de crédito a devolver.`
            : "Remarcada. O total não mudou.",
    };
  } catch (erro) {
    if (erro instanceof AlteracaoInvalidaError) return { erro: erro.message };
    if (erro instanceof NoiteIndisponivelError) {
      return {
        erro:
          (erro.noite
            ? `A noite de ${erro.noite} já está ocupada. `
            : "Alguma das novas noites já está ocupada. ") +
          "Nada foi alterado: a reserva continua com as datas que tinha.",
      };
    }
    throw erro;
  }
}

const esquemaSaida = z.object({
  codigo: z.string().trim().min(3).max(20),
  novaSaida: z.string(),
});

/**
 * O hóspede vai embora antes.
 *
 * Libera as noites não usadas no calendário — a casa volta a vender — e
 * aplica a política configurada, que na Villa Peri cobra a estadia inteira.
 */
export async function registrarSaidaAntecipada(
  _estado: EstadoDaAcao,
  dados: FormData,
): Promise<EstadoDaAcao> {
  const sessao = await exigirSessao();
  if (!podeNoModulo(sessao, "reservas", "editar")) {
    return { erro: "Seu perfil não registra saída antecipada." };
  }

  const analise = esquemaSaida.safeParse(Object.fromEntries(dados));
  if (!analise.success) return { erro: "Pedido inválido." };

  let novaSaida: string;
  try {
    novaSaida = comoNoite(analise.data.novaSaida);
  } catch {
    return { erro: "Data inválida." };
  }

  try {
    const resultado = await withTenant(sessao.anfitriaoId, async (tx) => {
      const ficha = await buscarReservaPorCodigo(tx, analise.data.codigo);
      if (!ficha) return null;

      return saidaAntecipada(
        tx,
        sessao.anfitriaoId,
        ficha.reserva.id,
        novaSaida,
        { tipo: "usuario", id: sessao.usuarioId },
      );
    });

    if (!resultado) return { erro: "Reserva não encontrada." };

    revalidatePath(`/painel/reservas/${analise.data.codigo}`);
    revalidatePath("/painel/reservas");
    revalidatePath("/painel/hoje");

    const n = resultado.noitesLiberadas;
    return {
      aviso:
        `${n} ${n === 1 ? "noite liberada" : "noites liberadas"} no calendário. ` +
        (resultado.devolucaoCentavos > 0
          ? `Pela política, devolver ${formatarReais(resultado.devolucaoCentavos)} — ` +
            "lance o reembolso quando a transferência sair."
          : "Pela política da casa, a estadia é cobrada por inteiro: nada a devolver."),
    };
  } catch (erro) {
    if (erro instanceof AlteracaoInvalidaError) return { erro: erro.message };
    throw erro;
  }
}

const esquemaApagar = z.object({
  codigo: z.string().trim().min(3),
  motivo: z.string().trim().min(3, "Diga por que está apagando."),
  /** Caixa não marcada não é enviada: chega indefinida, não "off". */
  pagamentos: z.string().optional(),
});

/**
 * Apaga uma reserva lançada por engano, liberando o calendário.
 *
 * Não é o cancelamento. Cancelar é fato do negócio e fica no histórico;
 * apagar é para o que nunca foi reserva — teste, clique errado, duplicata —,
 * e existe porque `concluida` e `cancelada` são estados finais: uma reserva
 * de teste levada até o fim do fluxo ficava presa segurando noites, sem nada
 * no painel que a tirasse de lá.
 *
 * Exige `usuarios: editar`, e não `reservas: editar`.
 *
 * O modelo de permissão é módulo + nível, e não tem como dizer "só o
 * Proprietário". `usuarios: editar` é o que mais perto chega de "administra o
 * sistema" — hoje, pela matriz, só o Proprietário tem. Se um dia o Gerente
 * precisar apagar reserva, isso vira cadastro, e não mudança de código. Está
 * escrito aqui porque a escolha não é óbvia lendo a linha.
 */
export async function apagarReservaDeEngano(
  _estado: EstadoDaAcao,
  dados: FormData,
): Promise<EstadoDaAcao> {
  const sessao = await exigirSessao();

  if (!podeNoModulo(sessao, "usuarios", "editar")) {
    return {
      erro:
        "Apagar uma reserva é ação do proprietário. Seu perfil pode cancelar, " +
        "que libera o calendário e mantém a reserva no histórico.",
    };
  }

  const analise = esquemaApagar.safeParse(Object.fromEntries(dados));
  if (!analise.success) {
    return { erro: analise.error.issues[0]?.message ?? "Pedido inválido." };
  }
  const { codigo, motivo, pagamentos } = analise.data;

  let resultado: Awaited<ReturnType<typeof apagarReserva>>;
  try {
    const achado = await withTenant(sessao.anfitriaoId, async (tx) => {
      const ficha = await buscarReservaPorCodigo(tx, codigo);
      if (!ficha) return null;
      return apagarReserva(
        tx,
        sessao.anfitriaoId,
        ficha.reserva.id,
        motivo,
        { tipo: "usuario", id: sessao.usuarioId },
        { apagarPagamentos: typeof pagamentos === "string" && pagamentos.length > 0 },
      );
    });
    if (!achado) return { erro: "Reserva não encontrada." };
    resultado = achado;
  } catch (erro) {
    if (erro instanceof Error) return { erro: erro.message };
    throw erro;
  }

  revalidatePath("/painel/reservas");
  revalidatePath("/painel/calendario");
  revalidatePath("/painel/hoje");
  revalidatePath("/painel");

  /*
    Vai para a LISTA, e não de volta para a ficha: a reserva não existe mais,
    e a ficha responderia 404 com cara de erro logo depois de uma ação que
    deu certo.
  */
  const query = new URLSearchParams({
    apagada: resultado.codigo,
    noites: String(resultado.noitesLiberadas),
  });
  if (resultado.pagamentosApagados > 0) {
    query.set("centavos", String(resultado.centavosApagados));
  }
  redirect(`/painel/reservas?${query}`);
}

const esquemaCobranca = z.object({
  codigo: z.string().trim().min(3),
  parte: z.enum(["total", "sinal", "saldo"]),
});

/**
 * Manda o Pix ao hóspede, pelos canais que ele tem no cadastro.
 *
 * Antes a tela só copiava o código, e quem atendia colava à mão onde
 * estivesse conversando. Agora sai como a ficha de registro sai — mesma
 * fila, mesmos canais, mesma auditoria.
 *
 * Exige `lancar`, igual ao envio da ficha: é operação de quem está no balcão
 * fechando a reserva, não alteração de reserva fechada.
 */
export async function enviarPixAoHospede(
  _estado: EstadoDaAcao,
  dados: FormData,
): Promise<EstadoDaAcao> {
  const sessao = await exigirSessao();

  if (!podeNoModulo(sessao, "reservas", "lancar")) {
    return { erro: "Seu perfil não envia cobrança ao hóspede." };
  }

  const analise = esquemaCobranca.safeParse(Object.fromEntries(dados));
  if (!analise.success) return { erro: "Pedido inválido." };
  const { codigo, parte } = analise.data;

  let resultado: Awaited<ReturnType<typeof enviarCobrancaAoHospede>>;
  try {
    const achado = await withTenant(sessao.anfitriaoId, async (tx) => {
      const ficha = await buscarReservaPorCodigo(tx, codigo);
      if (!ficha) return null;
      return enviarCobrancaAoHospede(
        tx,
        sessao.anfitriaoId,
        ficha.reserva.id,
        parte,
        { tipo: "usuario", id: sessao.usuarioId },
      );
    });
    if (!achado) return { erro: "Reserva não encontrada." };
    resultado = achado;
  } catch (erro) {
    if (erro instanceof Error) return { erro: erro.message };
    throw erro;
  }

  entregarEmSeguida(sessao.anfitriaoId);
  revalidatePath(`/painel/reservas/${codigo}`);

  return {
    aviso: `Pix de ${formatarReais(resultado.valorCentavos)} enviado por ${resultado.canais.join(" e ")}.`,
  };
}

const esquemaAjuste = z.object({
  codigo: z.string().trim().min(3).max(20),
  /** Em pontos-base: 10% = 1000. O formulário manda o percentual. */
  descontoPercentual: z.coerce.number().min(0).max(100).default(0),
});

/**
 * Dá desconto numa reserva que já existe.
 *
 * Exige `lancar`, o mesmo nível de quem lança reserva com desconto no balcão.
 * O que limita aqui não é o nível e sim o percentual: a matriz de perfis diz
 * "desconto até o limite do perfil", e acima dele a reserva vai esperar
 * aprovação em vez de ser recusada.
 *
 * Duas transações, de propósito. `enviarCobrancaAoHospede` LANÇA exceção em
 * três casos legítimos — hóspede sem e-mail e sem telefone, casa sem chave
 * Pix, nada a cobrar —, e na mesma transação qualquer um deles desfaria o
 * desconto: o proprietário perderia o ajuste porque ninguém cadastrou uma
 * chave. Em Postgres não dá para capturar o erro e seguir na mesma transação,
 * que já abortou. Então ajusta numa, cobra na outra, e o aviso conta o que
 * aconteceu em cada uma.
 */
export async function ajustarValores(
  _estado: EstadoDaAcao,
  dados: FormData,
): Promise<EstadoDaAcao> {
  const sessao = await exigirSessao();

  if (!podeNoModulo(sessao, "reservas", "lancar")) {
    return { erro: "Seu perfil não ajusta valores de reserva." };
  }

  const analise = esquemaAjuste.safeParse(Object.fromEntries(dados));
  if (!analise.success) {
    return { erro: analise.error.issues[0]?.message ?? "Confira o desconto." };
  }
  const { codigo, descontoPercentual } = analise.data;

  const descontoPontosBase = pontosBaseDePercentual(descontoPercentual);
  const irParaAprovacao = !descontoDentroDoLimite(sessao, descontoPontosBase);
  const autor = { tipo: "usuario" as const, id: sessao.usuarioId };

  let ajuste: ResultadoDoAjusteDeDesconto;
  let reservaId: string;
  try {
    const achado = await withTenant(sessao.anfitriaoId, async (tx) => {
      const ficha = await buscarReservaPorCodigo(tx, codigo);
      if (!ficha) return null;
      return {
        id: ficha.reserva.id,
        ajuste: await ajustarDesconto(tx, sessao.anfitriaoId, ficha.reserva.id, {
          descontoPontosBase,
          irParaAprovacao,
          autor,
        }),
      };
    });
    if (!achado) return { erro: "Reserva não encontrada." };
    ajuste = achado.ajuste;
    reservaId = achado.id;
  } catch (erro) {
    if (erro instanceof AlteracaoInvalidaError) return { erro: erro.message };
    throw erro;
  }

  const deParaPor =
    `De ${formatarReais(ajuste.totalAnteriorCentavos)} ` +
    `por ${formatarReais(ajuste.totalCentavos)}.`;
  const esperaAprovacao = ajuste.foiParaAprovacao
    ? " A reserva ficou aguardando aprovação: o desconto passa do seu limite."
    : "";

  /*
    O Pix antigo está na mão do hóspede com o valor velho. Mandar o novo não é
    cortesia: sem ele, a pessoa paga o que não é mais devido.

    Mas não se o preço ainda depende de aprovação — e quem decide isso é o
    serviço, que devolve `parteACobrar` nulo nesse caso.
  */
  const parte = ajuste.parteACobrar;
  let cobranca: string;
  if (!parte) {
    cobranca =
      " O hóspede ainda NÃO foi avisado: o Pix sai quando o desconto for aprovado.";
  } else {
    try {
      const r = await withTenant(sessao.anfitriaoId, (tx) =>
        enviarCobrancaAoHospede(tx, sessao.anfitriaoId, reservaId, parte, autor),
      );
      cobranca = ` Pix de ${formatarReais(r.valorCentavos)} enviado por ${r.canais.join(" e ")}.`;
    } catch (erro) {
      // O ajuste está gravado; só a mensagem não saiu. Dizer as duas coisas, e
      // não só a falha: quem lê precisa saber que o valor MUDOU e que o hóspede
      // ainda está com o Pix antigo.
      const porque = erro instanceof Error ? erro.message : "falha ao enviar.";
      cobranca = ` O Pix NÃO saiu, e o hóspede está com o valor antigo: ${porque}`;
    }
  }

  entregarEmSeguida(sessao.anfitriaoId);
  revalidatePath(`/painel/reservas/${codigo}`);

  return { aviso: deParaPor + esperaAprovacao + cobranca };
}
