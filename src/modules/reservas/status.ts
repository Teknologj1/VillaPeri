export type StatusReserva =
  | "pre_reserva"
  | "aguardando_aprovacao"
  | "confirmada"
  | "hospedado"
  | "concluida"
  | "cancelada"
  | "no_show";

/**
 * Para onde cada status pode ir.
 *
 * A tabela é explícita em vez de espalhada em `if`s porque é regra de
 * negócio, não detalhe: o que pode virar o quê define o que a recepção
 * consegue fazer. Um caminho que falta aqui é um caminho que não existe no
 * sistema — e isso tem de ser uma decisão, não um esquecimento.
 */
const TRANSICOES: Record<StatusReserva, StatusReserva[]> = {
  // Segura as noites por um prazo. Vira reserva com o sinal, ou cai.
  pre_reserva: ["aguardando_aprovacao", "confirmada", "cancelada"],

  // Desconto acima do limite da recepção: Gerente ou Proprietário decide.
  aguardando_aprovacao: ["confirmada", "cancelada"],

  // Noites reservadas. Pode virar estadia, cair, ou o hóspede não aparecer.
  confirmada: ["hospedado", "cancelada", "no_show"],

  // Com o hóspede na casa, o único caminho é o check-out. Cancelar uma
  // estadia em curso não é cancelamento: é saída antecipada, que mexe nas
  // datas e segue outro fluxo.
  hospedado: ["concluida"],

  // Finais.
  concluida: [],
  cancelada: [],
  no_show: [],
};

/**
 * Todos os status, derivados da própria tabela de transições.
 *
 * Derivado, e não uma segunda lista escrita à mão: acrescentar um status e
 * esquecer de atualizar a lista paralela é o jeito de uma tela passar a
 * esconder reservas sem ninguém notar.
 */
export const TODOS_OS_STATUS = Object.keys(TRANSICOES) as StatusReserva[];

/** Status que seguram noites no calendário. */
const SEGURAM_NOITES: StatusReserva[] = [
  "pre_reserva",
  "aguardando_aprovacao",
  "confirmada",
  "hospedado",
  "concluida",
];

/**
 * Os status que contam como ocupação DE VERDADE.
 *
 * Não confundir com os que seguram noites: `pre_reserva` e
 * `aguardando_aprovacao` seguram o calendário — é para isso que existem —, mas
 * podem expirar ou ser recusadas. Contá-las num relatório inflaria a ocupação
 * e a receita com estadias que talvez nunca aconteçam, e o número ficaria bom
 * justamente nos meses em que entra muita pré-reserva que não fecha.
 *
 * `concluida` conta: a estadia aconteceu. `cancelada` e `no_show` não contam e
 * nem seguram noites.
 */
export const STATUS_QUE_OCUPARAM: StatusReserva[] = [
  "confirmada",
  "hospedado",
  "concluida",
];

export function podeIrPara(de: StatusReserva, para: StatusReserva): boolean {
  return TRANSICOES[de].includes(para);
}

export function destinosDe(de: StatusReserva): StatusReserva[] {
  return [...TRANSICOES[de]];
}

export function ehFinal(status: StatusReserva): boolean {
  return TRANSICOES[status].length === 0;
}

/**
 * Se o status mantém as noites ocupadas.
 *
 * `concluida` mantém: a estadia aconteceu, e o calendário tem de continuar
 * mostrando que a casa esteve ocupada — senão o histórico mente e o relatório
 * de ocupação sai errado.
 */
export function seguraNoites(status: StatusReserva): boolean {
  return SEGURAM_NOITES.includes(status);
}

export class TransicaoInvalidaError extends Error {
  readonly de: StatusReserva;
  readonly para: StatusReserva;

  constructor(de: StatusReserva, para: StatusReserva) {
    const possiveis = destinosDe(de);
    super(
      possiveis.length === 0
        ? `A reserva está "${de}", que é um estado final: não há para onde ir.`
        : `Não é possível ir de "${de}" para "${para}". Caminhos possíveis: ${possiveis.join(", ")}.`,
    );
    this.name = "TransicaoInvalidaError";
    this.de = de;
    this.para = para;
  }
}

export function exigirTransicao(de: StatusReserva, para: StatusReserva): void {
  if (!podeIrPara(de, para)) throw new TransicaoInvalidaError(de, para);
}

/**
 * Se a pré-reserva já passou do prazo.
 *
 * Pura e com o instante recebido de fora, porque a regra é "tratado como
 * vencido NA LEITURA": quem lê decide quando é agora, e o teste decide sem
 * mexer no relógio. A tarefa agendada só faz a limpeza — nenhuma regra de
 * correção depende de ela ter rodado no minuto certo.
 */
export function vencida(
  reserva: { status: StatusReserva; expiraEm: Date | null },
  agora: Date,
): boolean {
  if (reserva.expiraEm === null) return false;
  if (reserva.status !== "pre_reserva" && reserva.status !== "aguardando_aprovacao") {
    return false;
  }
  return reserva.expiraEm.getTime() < agora.getTime();
}

// ---------------------------------------------------------------------------
// Como cada status se chama na tela
// ---------------------------------------------------------------------------

/**
 * O nome que a equipe lê. Fica junto da máquina, e não na página, porque o
 * PDF da portaria, a lista e a ficha mostram os mesmos status — e um deles
 * escrito diferente dos outros faz a recepção achar que são coisas diferentes.
 */
export const ROTULO_STATUS: Record<StatusReserva, string> = {
  pre_reserva: "Pré-reserva",
  aguardando_aprovacao: "Aguardando aprovação",
  confirmada: "Confirmada",
  hospedado: "Hospedado",
  concluida: "Concluída",
  cancelada: "Cancelada",
  no_show: "Não compareceu",
};

/** O verbo do botão que leva a cada status. */
export const ACAO_PARA: Record<StatusReserva, string> = {
  pre_reserva: "Voltar para pré-reserva",
  aguardando_aprovacao: "Enviar para aprovação",
  confirmada: "Confirmar",
  hospedado: "Fazer check-in",
  concluida: "Fazer check-out",
  cancelada: "Cancelar",
  no_show: "Marcar não comparecimento",
};

// ---------------------------------------------------------------------------
// Cancelamento
// ---------------------------------------------------------------------------

export type FaixaCancelamento = {
  diasAntes: number;
  percentualPontosBase: number;
};

/**
 * Quanto se devolve ao cancelar, pela política e pela antecedência.
 *
 * Vale a faixa mais exigente que a antecedência alcança: com faixas de 30 e 7
 * dias, cancelar com 40 dias cai na de 30. Sem alcançar nenhuma, devolve
 * zero. A devolução incide sobre o que já foi PAGO, não sobre o total — quem
 * só pagou o sinal não recebe de volta mais do que deu.
 */
export function devolucaoAoCancelar(
  faixas: FaixaCancelamento[],
  diasDeAntecedencia: number,
  pagoCentavos: number,
): { percentualPontosBase: number; devolverCentavos: number } {
  const aplicaveis = faixas
    .filter((f) => diasDeAntecedencia >= f.diasAntes)
    .sort((a, b) => b.diasAntes - a.diasAntes);

  const faixa = aplicaveis[0];
  const percentualPontosBase = faixa?.percentualPontosBase ?? 0;

  // Arredonda meio para cima, como todo dinheiro do sistema.
  const devolverCentavos = Math.round(
    (pagoCentavos * percentualPontosBase) / 10_000,
  );

  return { percentualPontosBase, devolverCentavos };
}

// ---------------------------------------------------------------------------
// Solicitação (o pedido que chega pelo site ou pela RIIA)
// ---------------------------------------------------------------------------

export type StatusSolicitacao =
  | "nova"
  | "respondida"
  | "convertida"
  | "descartada";

/**
 * Para onde cada pedido pode ir.
 *
 * Esta tabela não existia, e a falta dela era um buraco: o enum tinha quatro
 * estados e o painel alcançava UM — `convertida`, escrito de dentro de
 * `criarReserva`. Não havia como marcar um pedido como respondido nem como
 * descartá-lo, então um pedido que não virasse reserva ficava aberto para
 * sempre. Foi assim que o VP-WXJN passou quatro dias na lista.
 *
 * `convertida` continua sem entrada aqui a partir de `nova`: virar reserva é
 * CONSEQUÊNCIA de criar a reserva, com as noites ocupadas na mesma transação,
 * e não um botão que muda um rótulo. Um atalho aqui deixaria o pedido marcado
 * como convertido sem reserva nenhuma do outro lado.
 */
const TRANSICOES_SOLICITACAO: Record<StatusSolicitacao, StatusSolicitacao[]> = {
  nova: ["respondida", "descartada"],

  // Já se falou com quem pediu; falta fechar ou desistir.
  respondida: ["descartada"],

  // Reabrir existe porque errar o descarte é fácil, e um pedido descartado
  // por engano não pode virar um hóspede perdido sem recurso.
  descartada: ["nova"],

  // Final: existe uma reserva do outro lado.
  convertida: [],
};

export const TODOS_OS_STATUS_SOLICITACAO = Object.keys(
  TRANSICOES_SOLICITACAO,
) as StatusSolicitacao[];

/** Os pedidos que ainda pedem alguma coisa de alguém. */
export const SOLICITACOES_ABERTAS: StatusSolicitacao[] = [
  "nova",
  "respondida",
];

export function destinosDeSolicitacao(
  de: StatusSolicitacao,
): StatusSolicitacao[] {
  return [...TRANSICOES_SOLICITACAO[de]];
}

export function podeIrParaSolicitacao(
  de: StatusSolicitacao,
  para: StatusSolicitacao,
): boolean {
  return TRANSICOES_SOLICITACAO[de].includes(para);
}

/** Igual à da reserva: explica o caminho em vez de só recusar. */
export function exigirTransicaoDeSolicitacao(
  de: StatusSolicitacao,
  para: StatusSolicitacao,
): void {
  if (podeIrParaSolicitacao(de, para)) return;
  const possiveis = destinosDeSolicitacao(de);
  throw new Error(
    possiveis.length === 0
      ? `O pedido está "${de}", que é um estado final: não há para onde ir.`
      : `Não é possível ir de "${de}" para "${para}". ` +
        `Caminhos possíveis: ${possiveis.join(", ")}.`,
  );
}

/**
 * A observação de um pedido guarda DUAS vozes.
 *
 * O que o hóspede escreveu no site, e as notas que a casa foi acrescentando
 * ao fechar ou reabrir. Elas convivem no mesmo campo — sobrescrever apagaria
 * a única coisa que ele disse por conta própria —, mas na tela precisam ser
 * distinguíveis: mostrar a nota interna dentro das aspas da fala dele é pôr
 * na boca do hóspede o que a recepção escreveu. Foi o que aconteceu, e só
 * apareceu quando olhei a tela.
 *
 * A marca é o que separa as duas, e mora aqui para quem escreve e quem lê
 * usarem a mesma.
 */
export function notaDaCasa(status: StatusSolicitacao, motivo: string): string {
  return `[${ROTULO_STATUS_SOLICITACAO[status].toLowerCase()}] ${motivo}`;
}

export function separarObservacao(texto: string | null): {
  doHospede: string | null;
  dasNotas: string[];
} {
  if (!texto) return { doHospede: null, dasNotas: [] };

  const marcas = TODOS_OS_STATUS_SOLICITACAO.map(
    (s) => `[${ROTULO_STATUS_SOLICITACAO[s].toLowerCase()}] `,
  );
  const doHospede: string[] = [];
  const dasNotas: string[] = [];

  for (const linha of texto.split("\n")) {
    const marca = marcas.find((m) => linha.startsWith(m));
    if (marca) dasNotas.push(linha.slice(marca.length));
    else doHospede.push(linha);
  }

  const dele = doHospede.join("\n").trim();
  return { doHospede: dele.length > 0 ? dele : null, dasNotas };
}

export const ROTULO_STATUS_SOLICITACAO: Record<StatusSolicitacao, string> = {
  nova: "Novo",
  respondida: "Respondido",
  convertida: "Virou reserva",
  descartada: "Descartado",
};
