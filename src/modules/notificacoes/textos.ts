import { formatarReais } from "@/lib/dinheiro";
import { type Noite, formatarInstante } from "@/lib/data";

/**
 * Os textos das mensagens, num lugar só.
 *
 * Em texto puro de propósito: serve igual para e-mail e para WhatsApp, e o
 * WhatsApp não renderiza HTML. Ganha-se também poder ler a mensagem inteira
 * aqui, sem montar a página, na hora de ajustar o tom.
 */

function porExtenso(noite: Noite): string {
  const [ano, mes, dia] = noite.split("-");
  return `${dia}/${mes}/${ano}`;
}

export type DadosDaSolicitacao = {
  codigo: string;
  nome: string;
  entrada: Noite;
  saida: Noite;
  noites: number;
  adultos: number;
  criancas: number;
  totalCotadoCentavos: number | null;
  telefone: string | null;
  email: string | null;
  observacao: string | null;
  nomeDaCasa: string;
};

function pessoas(d: DadosDaSolicitacao): string {
  const partes = [`${d.adultos} ${d.adultos === 1 ? "adulto" : "adultos"}`];
  if (d.criancas > 0) {
    partes.push(`${d.criancas} ${d.criancas === 1 ? "criança" : "crianças"}`);
  }
  return partes.join(" e ");
}

function periodo(d: DadosDaSolicitacao): string {
  return `${porExtenso(d.entrada)} a ${porExtenso(d.saida)} (${d.noites} ${
    d.noites === 1 ? "noite" : "noites"
  })`;
}

/**
 * Para o hóspede: confirma que o pedido chegou, sem prometer a data.
 *
 * O texto evita dizer "reserva" porque a solicitação NÃO segura as noites —
 * dizer que está reservado e depois a data não estar livre é pior que não
 * mandar mensagem nenhuma.
 */
export function solicitacaoParaHospede(d: DadosDaSolicitacao) {
  const valor = d.totalCotadoCentavos
    ? `\nValor consultado no site: ${formatarReais(d.totalCotadoCentavos)}`
    : "";

  return {
    assunto: `Recebemos seu pedido · ${d.nomeDaCasa} · ${d.codigo}`,
    corpo: `Olá, ${d.nome}!

Recebemos seu pedido de reserva na ${d.nomeDaCasa}.

Código: ${d.codigo}
Datas: ${periodo(d)}
Pessoas: ${pessoas(d)}${valor}

Vamos conferir a disponibilidade e retornar em seguida com a confirmação e as
instruções de pagamento. Este pedido ainda não garante as datas — elas só
ficam reservadas depois da nossa confirmação e do sinal.

Qualquer dúvida, é só responder esta mensagem.

${d.nomeDaCasa}`,
  };
}

/**
 * Para o hóspede: o pedido não vai seguir.
 *
 * Sai só quando quem descarta pede — a recusa é conversa, e o painel traz o
 * WhatsApp ao lado do botão justamente para isso. Mas quem recebeu o aviso de
 * que o pedido chegou merece saber que ele não vai adiante, em vez de ficar
 * esperando uma resposta que não vem.
 *
 * O MOTIVO interno não entra no texto. Ele é nota da casa — "não respondeu",
 * "achei que era teste" —, escrito para a equipe e não para quem vai ler.
 * Mandar isso ao hóspede seria mostrar o que não era para ele ver.
 */
export function solicitacaoDescartadaParaHospede(d: DadosDaSolicitacao) {
  return {
    assunto: `Sobre seu pedido · ${d.nomeDaCasa} · ${d.codigo}`,
    corpo: `Olá, ${d.nome}!

Infelizmente não vamos conseguir atender o seu pedido para ${periodo(d)}.

Código: ${d.codigo}

Se quiser tentar outras datas, é só responder esta mensagem — teremos prazer
em procurar um período que funcione.

Obrigado pelo interesse na ${d.nomeDaCasa}.

${d.nomeDaCasa}`,
  };
}

/** Para o anfitrião: o que precisa para decidir, sem abrir o sistema. */
export function solicitacaoParaAnfitriao(d: DadosDaSolicitacao) {
  const contato = [d.telefone, d.email].filter(Boolean).join(" · ") || "não informado";
  const valor = d.totalCotadoCentavos
    ? `\nCotado no site: ${formatarReais(d.totalCotadoCentavos)}`
    : "";
  const obs = d.observacao ? `\nObservação: ${d.observacao}` : "";

  return {
    assunto: `Novo pedido de reserva · ${d.codigo} · ${porExtenso(d.entrada)}`,
    corpo: `Novo pedido de reserva.

Código: ${d.codigo}
Hóspede: ${d.nome}
Contato: ${contato}
Datas: ${periodo(d)}
Pessoas: ${pessoas(d)}${valor}${obs}

O pedido NÃO segura as noites. Confira a disponibilidade no painel e converta
em pré-reserva para segurar as datas.`,
  };
}

// ---------------------------------------------------------------------------
// Pré-reserva criada — o primeiro contato
// ---------------------------------------------------------------------------

export type DadosDaPreReservaCriada = {
  codigo: string;
  nomeHospede: string;
  entrada: Noite;
  saida: Noite;
  noites: number;
  totalCentavos: number;
  sinalCentavos: number;
  checkin: string;
  checkout: string;
  /** Até quando as noites ficam guardadas. */
  expiraEm: Date;
  /** Nulo quando a casa não cadastrou chave Pix. */
  codigoPix: string | null;
  nomeDaCasa: string;
  fusoHorario: string;
};

/**
 * Para o hóspede: as noites estão guardadas, e aqui está como confirmar.
 *
 * É a primeira mensagem do fluxo e carrega DUAS coisas que antes saíam
 * separadas — os dados da reserva e o Pix do sinal. Separadas, o hóspede
 * recebia "sua pré-reserva está criada" e ficava esperando um segundo
 * WhatsApp para poder agir; juntas, ele resolve na hora em que lê.
 *
 * Diz o prazo com data E hora, ao contrário do lembrete de vencimento, que diz
 * "faltam 4 horas". Aqui o prazo acabou de começar e a pessoa está decidindo
 * quando pagar: ela precisa do ponto no calendário. Lá ela precisa de urgência.
 *
 * Sem chave Pix cadastrada o bloco do pagamento vira um convite a responder.
 * Mandar a mensagem sem explicar como pagar seria pior do que mandar nada.
 */
export function preReservaParaHospede(d: DadosDaPreReservaCriada) {
  const pix = d.codigoPix
    ? `Para confirmar, o Pix do sinal:\n\n${d.codigoPix}`
    : "Responda esta mensagem que te passamos os dados para o pagamento.";

  return {
    assunto: `Suas datas estão guardadas · ${d.nomeDaCasa} · ${d.codigo}`,
    corpo: `Olá, ${d.nomeHospede}!

Guardei estas noites para você na ${d.nomeDaCasa}.

Código: ${d.codigo}
Entrada: ${porExtenso(d.entrada)}, a partir das ${d.checkin}
Saída: ${porExtenso(d.saida)}, até as ${d.checkout}
${d.noites} ${d.noites === 1 ? "noite" : "noites"}
Total: ${formatarReais(d.totalCentavos)}
Sinal para confirmar: ${formatarReais(d.sinalCentavos)}

As noites ficam guardadas até ${formatarInstante(d.expiraEm, d.fusoHorario)}.

${pix}

Assim que o pagamento entrar, confirmo a reserva e mando a ficha de registro
de hóspedes, que é obrigatória e se preenche pelo celular.

Qualquer dúvida, é só responder esta mensagem.

${d.nomeDaCasa}`,
  };
}

/**
 * Para a casa: entrou uma pré-reserva, e as noites já saíram do calendário.
 *
 * O que a recepção precisa saber daqui é uma coisa só: que existe um prazo
 * correndo e que, se ninguém pagar, as noites voltam sozinhas. Sem isso
 * alguém vai olhar o calendário, ver a data ocupada e recusar outro hóspede
 * por causa de uma reserva que nunca foi confirmada.
 */
export function preReservaParaAnfitriao(d: DadosDaPreReservaCriada) {
  return {
    assunto: `Pré-reserva · ${d.codigo} · ${porExtenso(d.entrada)}`,
    corpo: `Entrou uma pré-reserva.

Código: ${d.codigo}
Hóspede: ${d.nomeHospede}
Datas: ${porExtenso(d.entrada)} a ${porExtenso(d.saida)} (${d.noites} ${
      d.noites === 1 ? "noite" : "noites"
    })
Total: ${formatarReais(d.totalCentavos)}
Sinal: ${formatarReais(d.sinalCentavos)}

As noites já estão presas no calendário até ${formatarInstante(d.expiraEm, d.fusoHorario)}.
${
  d.codigoPix
    ? "O Pix do sinal já foi enviado ao hóspede."
    : "ATENÇÃO: a casa não tem chave Pix cadastrada, então a mensagem foi sem o\ncódigo de pagamento. Cadastre em Tarifas → condições da casa."
}
Quando o pagamento entrar, lance na ficha da reserva: a confirmação sai
sozinha, com a ficha de registro.`,
  };
}

export type DadosDaReserva = {
  codigo: string;
  nomeHospede: string;
  entrada: Noite;
  saida: Noite;
  noites: number;
  totalCentavos: number;
  sinalCentavos: number;
  checkin: string;
  checkout: string;
  nomeDaCasa: string;
};

export function reservaConfirmadaParaHospede(d: DadosDaReserva) {
  const saldo = d.totalCentavos - d.sinalCentavos;
  return {
    assunto: `Reserva confirmada · ${d.nomeDaCasa} · ${d.codigo}`,
    corpo: `Olá, ${d.nomeHospede}!

Sua reserva na ${d.nomeDaCasa} está confirmada.

Código: ${d.codigo}
Entrada: ${porExtenso(d.entrada)} a partir das ${d.checkin}
Saída: ${porExtenso(d.saida)} até as ${d.checkout}
Total: ${formatarReais(d.totalCentavos)}
Sinal pago: ${formatarReais(d.sinalCentavos)}
Saldo no check-in: ${formatarReais(saldo)}

Em seguida chega o link da ficha de registro de hóspedes, que é obrigatória e
pode ser preenchida pelo celular. O endereço e as instruções de chegada
enviamos na véspera.

Até logo!
${d.nomeDaCasa}`,
  };
}

export function reservaConfirmadaParaAnfitriao(d: DadosDaReserva) {
  return {
    assunto: `Reserva confirmada · ${d.codigo} · ${porExtenso(d.entrada)}`,
    corpo: `Reserva confirmada.

Código: ${d.codigo}
Hóspede: ${d.nomeHospede}
Datas: ${porExtenso(d.entrada)} a ${porExtenso(d.saida)} (${d.noites} ${
      d.noites === 1 ? "noite" : "noites"
    })
Total: ${formatarReais(d.totalCentavos)}
Sinal: ${formatarReais(d.sinalCentavos)}

As noites já estão marcadas no calendário.`,
  };
}

// ---------------------------------------------------------------------------
// Ficha de registro de hóspedes
// ---------------------------------------------------------------------------

export type DadosDaFnrh = {
  nomeHospede: string;
  nomeDaCasa: string;
  entrada: Noite;
  token: string;
};

/**
 * O link da ficha, para o hóspede preencher pelo celular.
 *
 * O endereço é montado a partir de `NEXT_PUBLIC_URL_SITE`. Sem ela, o link
 * sai relativo e não funciona em lugar nenhum — então a função devolve o
 * endereço junto, e quem chama mostra o mesmo texto na tela para a recepção
 * poder copiar e mandar à mão enquanto a variável não existir.
 *
 * A mensagem diz POR QUE a ficha é obrigatória. "Preencha este formulário"
 * sem motivo, vindo por WhatsApp e com um link, é exatamente o formato de um
 * golpe — e o hóspede desconfiar é a reação certa dele.
 */
export function linkDaFnrh(d: DadosDaFnrh) {
  const base = process.env.NEXT_PUBLIC_URL_SITE ?? "";
  const url = `${base.replace(/\/$/, "")}/fnrh/${d.token}`;

  return {
    url,
    assunto: `Ficha de registro · ${d.nomeDaCasa}`,
    corpo: `Olá, ${d.nomeHospede}!

Antes da sua chegada em ${porExtenso(d.entrada)}, precisamos da ficha de
registro de hóspedes. Ela é exigida por lei de todo meio de hospedagem no
Brasil e, desde abril de 2026, é feita em formato digital.

Leva dois minutos e dá para preencher pelo celular:
${url}

Pedimos documento, data de nascimento e cidade de origem — do titular e de
quem vem junto. Nada além disso.

Qualquer dúvida, é só responder esta mensagem.
${d.nomeDaCasa}`,
  };
}

export type DadosDoSaldo = {
  codigo: string;
  nome: string;
  entrada: Noite;
  saldoCentavos: number;
  vence: Noite;
  /** O Pix copia-e-cola, ou nulo se a casa não cadastrou chave. */
  codigoPix: string | null;
  nomeDaCasa: string;
};

/**
 * Para o hóspede: o saldo está perto de vencer.
 *
 * Sai alguns dias antes, e não na véspera, porque o aviso serve para a pessoa
 * ter tempo de pagar — avisar no dia do vencimento é cobrar, não lembrar.
 *
 * O texto evita tom de cobrança. Quem já pagou o sinal demonstrou intenção;
 * tratá-lo como inadimplente a três dias da viagem é o jeito mais rápido de
 * azedar uma hospedagem que ainda nem começou.
 *
 * Quando não há chave Pix cadastrada, o aviso sai mesmo assim, só sem o
 * código: lembrar sem o meio de pagar ainda é melhor do que não lembrar, e a
 * pessoa responde a mensagem perguntando como pagar.
 */
export function saldoAVencerParaHospede(d: DadosDoSaldo) {
  const pix = d.codigoPix
    ? `\n\nPix copia e cola:\n\n${d.codigoPix}\n`
    : "\n\nResponda esta mensagem que te passamos os dados para o pagamento.\n";

  return {
    assunto: `Saldo da sua reserva · ${d.nomeDaCasa} · ${d.codigo}`,
    corpo: `Olá, ${d.nome}!

Sua estadia na ${d.nomeDaCasa} começa em ${porExtenso(d.entrada)} — estamos
preparando tudo por aqui.

Falta o saldo de ${formatarReais(d.saldoCentavos)}, com vencimento em
${porExtenso(d.vence)}, a véspera da sua chegada.
${pix}
Assim que o pagamento cair, confirmamos por aqui. Qualquer dúvida, é só
responder esta mensagem.

Código da reserva: ${d.codigo}

${d.nomeDaCasa}`,
  };
}

export type DadosDaCobrancaEnviada = {
  codigo: string;
  nome: string;
  entrada: Noite;
  parte: "total" | "sinal" | "saldo";
  valorCentavos: number;
  /** Quando é sinal, o que sobra e quando vence. */
  restanteCentavos: number;
  vence: Noite | null;
  codigoPix: string;
  nomeDaCasa: string;
};

/**
 * Para o hóspede: o Pix que a recepção acabou de mandar.
 *
 * Diferente do lembrete automático: este sai quando alguém da casa clica, no
 * meio de uma conversa, e por isso vai direto ao ponto — a pessoa está
 * esperando esta mensagem agora.
 *
 * Quando é só o sinal, o texto diz o que ainda vai faltar e até quando. Ficar
 * sabendo do saldo na véspera da viagem é a reclamação que este parágrafo
 * evita.
 */
export function cobrancaParaHospede(d: DadosDaCobrancaEnviada) {
  const oQue =
    d.parte === "sinal"
      ? "o sinal que confirma sua reserva"
      : d.parte === "saldo"
        ? "o saldo da sua reserva"
        : "o valor da sua reserva";

  const resto =
    d.parte === "sinal" && d.restanteCentavos > 0 && d.vence
      ? `\nDepois dele restam ${formatarReais(d.restanteCentavos)}, até ${porExtenso(d.vence)} — a véspera da sua chegada.\n`
      : "";

  return {
    assunto: `Pagamento da sua reserva · ${d.nomeDaCasa} · ${d.codigo}`,
    corpo: `Olá, ${d.nome}!

Segue ${oQue} na ${d.nomeDaCasa}: ${formatarReais(d.valorCentavos)}.

Pix copia e cola:

${d.codigoPix}
${resto}
Assim que o pagamento cair, confirmamos por aqui.

Reserva ${d.codigo} · entrada em ${porExtenso(d.entrada)}

${d.nomeDaCasa}`,
  };
}

// ---------------------------------------------------------------------------
// Fase 2 — as mensagens que o sistema manda sozinho
// ---------------------------------------------------------------------------

export type DadosDaPreReserva = {
  codigo: string;
  nome: string;
  entrada: Noite;
  saida: Noite;
  noites: number;
  sinalCentavos: number;
  /** Quanto tempo ainda resta, já arredondado para horas. */
  horasRestantes: number;
  codigoPix: string | null;
  nomeDaCasa: string;
};

/**
 * Para o hóspede: a pré-reserva está perto de cair.
 *
 * É o aviso que mais devolve dinheiro de todos, e o mais fácil de errar o
 * tom. A pessoa já disse que quer; o que falta é um pagamento que ela
 * provavelmente esqueceu. Tratar isso como ultimato queima a reserva que o
 * aviso existe para salvar.
 *
 * Diz as horas que faltam, e não a hora exata do vencimento: "faltam 4 horas"
 * é a informação que leva à ação, enquanto "vence às 03:14" obriga a pessoa a
 * fazer a conta e soa a letra miúda.
 *
 * E diz o que acontece depois — as datas voltam para o site — porque a
 * consequência real é o que faz alguém parar e pagar. Sem ela o aviso é só
 * uma cobrança a mais.
 */
export function preReservaAVencerParaHospede(d: DadosDaPreReserva) {
  const pix = d.codigoPix
    ? `\nPix copia e cola, no valor do sinal:\n\n${d.codigoPix}\n`
    : "\nResponda esta mensagem que te passamos os dados para o pagamento.\n";

  const tempo =
    d.horasRestantes <= 1
      ? "menos de uma hora"
      : `${d.horasRestantes} horas`;

  return {
    assunto: `Suas datas estão guardadas por mais ${tempo} · ${d.nomeDaCasa} · ${d.codigo}`,
    corpo: `Olá, ${d.nome}!

Estamos segurando ${porExtenso(d.entrada)} a ${porExtenso(d.saida)} (${d.noites} ${
      d.noites === 1 ? "noite" : "noites"
    }) na ${d.nomeDaCasa} para você, e esse prazo acaba em ${tempo}.

O sinal de ${formatarReais(d.sinalCentavos)} confirma a reserva.
${pix}
Se o prazo passar, as datas voltam a ficar disponíveis para outras pessoas —
e aí não dá mais para garantir. Se precisar de mais tempo ou quiser mudar
alguma coisa, é só responder esta mensagem.

Código da reserva: ${d.codigo}

${d.nomeDaCasa}`,
  };
}

export type DadosDaChegada = {
  codigo: string;
  nome: string;
  entrada: Noite;
  saida: Noite;
  checkin: string;
  checkout: string;
  endereco: string | null;
  saldoCentavos: number;
  /**
   * Normalmente "amanha". Vira "hoje" quando a varredura não rodou na
   * véspera — o aviso sai atrasado, e dizer "amanhã" no dia da chegada
   * seria pior do que não mandar.
   */
  quando: "amanha" | "hoje";
  nomeDaCasa: string;
};

/**
 * Para o hóspede: você chega amanhã.
 *
 * Sai na véspera porque é quando a pessoa está arrumando mala e conferindo
 * caminho. Mandar três dias antes é informação que se perde; mandar no dia
 * é tarde para quem já está na estrada.
 *
 * Traz endereço e horário juntos de propósito: são as duas coisas que o
 * hóspede procura no histórico da conversa na hora de sair de casa, e tê-las
 * numa mensagem só evita a pergunta que chega no WhatsApp da casa.
 *
 * O saldo, quando existe, aparece como lembrete curto e sem Pix. Cobrar na
 * véspera da viagem, por mensagem automática, é o jeito de começar a estadia
 * com a pessoa irritada — quem precisa correr atrás disso é a recepção, com
 * nome e voz.
 */
export function lembreteDeChegadaParaHospede(d: DadosDaChegada) {
  const onde = d.endereco ? `\nEndereço: ${d.endereco}\n` : "";
  const saldo =
    d.saldoCentavos > 0
      ? `\nAinda consta um saldo de ${formatarReais(d.saldoCentavos)}. Se já pagou, pode ignorar — e se preferir, acertamos na chegada.\n`
      : "";

  const dia = d.quando === "hoje" ? "Hoje" : "Amanhã";

  return {
    assunto: `${dia} é o seu check-in · ${d.nomeDaCasa} · ${d.codigo}`,
    corpo: `Olá, ${d.nome}!

${dia}, ${porExtenso(d.entrada)}, você chega na ${d.nomeDaCasa}. Está tudo
pronto para receber você.

Check-in a partir das ${d.checkin}.
Check-out em ${porExtenso(d.saida)}, até as ${d.checkout}.
${onde}${saldo}
Se for chegar fora do horário, ou atrasar na estrada, avise por aqui que a
gente se organiza.

Boa viagem!

Código da reserva: ${d.codigo}

${d.nomeDaCasa}`,
  };
}

export type DadosDaChegadaDeHoje = {
  codigo: string;
  nome: string;
  unidade: string;
  pessoas: number;
  checkin: string;
  saldoCentavos: number;
  nomeDaCasa: string;
};

/**
 * Para a casa: hoje chega este hóspede.
 *
 * Vai para o anfitrião, e não para o hóspede — ele já recebeu o lembrete na
 * véspera, e uma segunda mensagem no mesmo assunto poucas horas depois lê
 * como sistema mal ajustado.
 *
 * Existe porque o painel só ajuda quem o abre. Quem cuida da casa muitas
 * vezes não é quem usa o sistema, e a chegada de hoje é a informação que não
 * pode depender de alguém lembrar de olhar.
 *
 * É uma mensagem por chegada, e não um resumo do dia, porque a fila guarda
 * cada aviso preso a UMA reserva: é essa amarra que impede o mesmo aviso de
 * sair duas vezes. Um resumo não teria a que se prender, e a garantia iria
 * junto.
 *
 * Diz o saldo quando há, porque é a única pendência que a recepção ainda
 * consegue resolver — depois que o hóspede entra, cobrar fica constrangedor.
 */
export function chegadaDeHojeParaAnfitriao(d: DadosDaChegadaDeHoje) {
  const saldo =
    d.saldoCentavos > 0
      ? `\nSaldo em aberto: ${formatarReais(d.saldoCentavos)}. Dá para resolver na chegada.`
      : "\nJá está pago.";

  return {
    assunto: `Chega hoje: ${d.nome} · ${d.nomeDaCasa}`,
    corpo: `Hoje chega ${d.nome}, a partir das ${d.checkin}.

${d.unidade} · ${d.pessoas} ${d.pessoas === 1 ? "pessoa" : "pessoas"}
${saldo}

Reserva ${d.codigo}`,
  };
}

export type DadosDaSaida = {
  codigo: string;
  nome: string;
  saida: Noite;
  checkout: string;
  saldoCentavos: number;
  nomeDaCasa: string;
};

/**
 * Para o hóspede: hoje é o seu check-out, até tal hora.
 *
 * O horário já foi dito na véspera da chegada, junto com o endereço — e é
 * exatamente por isso que esta existe. Aquela mensagem chegou dias antes,
 * misturada a tudo o que se lê antes de viajar, e ninguém rola a conversa
 * para trás na manhã da saída. A informação não é nova; o momento é.
 *
 * Sai na MANHÃ da saída, e não na véspera. Avisar com trinta horas é informar
 * cedo demais para ser usado e tarde demais para ser esquecido: a pessoa lê,
 * guarda, e na hora de arrumar a mala continua sem saber. Às seis da manhã do
 * próprio dia o aviso cai junto com o café.
 *
 * Não oferece saída mais tarde. Oferecer por mensagem automática criaria
 * expectativa que a casa nem sempre pode cumprir — a unidade pode ter entrada
 * no mesmo dia, e negar depois de ter oferecido é pior do que não oferecer.
 * Quem precisa de mais tempo pergunta, e aí a casa decide olhando a agenda.
 *
 * O saldo, quando existe, vai sem Pix e sem cobrança. É a última hora em que
 * dá para acertar presencialmente, e lembrar disso é favor; mandar código de
 * pagamento para quem está de mala na mão é constrangimento.
 */
export function lembreteDeSaidaParaHospede(d: DadosDaSaida) {
  const saldo =
    d.saldoCentavos > 0
      ? `\nAinda consta um saldo de ${formatarReais(d.saldoCentavos)}. Se já pagou, pode ignorar — e se não, dá para acertar antes de sair.\n`
      : "";

  return {
    assunto: `Hoje é o seu check-out, até as ${d.checkout} · ${d.nomeDaCasa}`,
    corpo: `Olá, ${d.nome}!

Hoje, ${porExtenso(d.saida)}, é o seu último dia na ${d.nomeDaCasa}.

O check-out é até as ${d.checkout}.
${saldo}
Qualquer coisa de última hora, é só chamar por aqui.

Foi muito bom receber você.

Código da reserva: ${d.codigo}

${d.nomeDaCasa}`,
  };
}

export type DadosDoAgradecimento = {
  codigo: string;
  nome: string;
  entrada: Noite;
  saida: Noite;
  linkDeAvaliacao: string | null;
  nomeDaCasa: string;
};

/**
 * Para o hóspede: obrigado, e conte como foi.
 *
 * Sai depois do check-out, não no dia: quem acabou de sair está dirigindo ou
 * desfazendo mala. Um dia de distância é o bastante para a estadia estar
 * fresca e a pessoa ter chão para responder.
 *
 * Pede avaliação sem condicionar o agradecimento a ela. Agradecer e só então
 * pedir é o que separa uma mensagem de uma cobrança de review — e quem se
 * sente cobrado ou não responde, ou responde pior.
 *
 * Sem link de avaliação cadastrado, a mensagem sai mesmo assim, como convite
 * a responder a conversa. O retorno do hóspede vale por si, e não só quando
 * vira estrela em plataforma.
 */
export function agradecimentoParaHospede(d: DadosDoAgradecimento) {
  const avaliacao = d.linkDeAvaliacao
    ? `\nSe sobrar um minuto, contar como foi ajuda muito quem está decidindo:\n${d.linkDeAvaliacao}\n`
    : "\nSe quiser contar como foi, é só responder esta mensagem. A gente lê tudo.\n";

  return {
    assunto: `Obrigado pela visita · ${d.nomeDaCasa}`,
    corpo: `Olá, ${d.nome}!

Obrigado por ter ficado com a gente.
${porExtenso(d.entrada)} a ${porExtenso(d.saida)} — foi um prazer receber você
na ${d.nomeDaCasa}.
${avaliacao}
E quando quiser voltar, fale direto por aqui.

${d.nomeDaCasa}`,
  };
}

export type DadosDoCancelamento = {
  codigo: string;
  nome: string;
  entrada: Noite;
  saida: Noite;
  /** Zero quando nada foi pago, ou quando a política não devolve nada. */
  devolucaoCentavos: number;
  /** Quanto o hóspede já tinha pago, para a conta fechar na cabeça dele. */
  pagoCentavos: number;
  nomeDaCasa: string;
};

/**
 * Para o hóspede: a reserva foi cancelada.
 *
 * Confirmação, não despedida. Cancelamento sem confirmação escrita é a
 * origem do "mas eu cancelei" três meses depois, e quem fica sem prova é
 * sempre o hóspede.
 *
 * O dinheiro é dito explicitamente, nos três casos: devolve tudo, devolve
 * parte, não devolve nada. Omitir quando não há devolução é o que parece
 * esconder — e a pessoa descobre do mesmo jeito, só que achando que foi
 * enganada.
 */
export function reservaCanceladaParaHospede(d: DadosDoCancelamento) {
  const dinheiro =
    d.pagoCentavos <= 0
      ? "Não havia pagamento registrado nesta reserva, então não há nada a devolver."
      : d.devolucaoCentavos <= 0
        ? `Dos ${formatarReais(d.pagoCentavos)} já pagos, a política de cancelamento desta reserva não prevê devolução. Se quiser conversar sobre isso, responda esta mensagem.`
        : d.devolucaoCentavos >= d.pagoCentavos
          ? `Os ${formatarReais(d.pagoCentavos)} pagos serão devolvidos integralmente.`
          : `Dos ${formatarReais(d.pagoCentavos)} pagos, ${formatarReais(d.devolucaoCentavos)} serão devolvidos, conforme a política de cancelamento desta reserva.`;

  return {
    assunto: `Reserva cancelada · ${d.nomeDaCasa} · ${d.codigo}`,
    corpo: `Olá, ${d.nome}!

Sua reserva na ${d.nomeDaCasa} foi cancelada, e as datas já foram
liberadas: ${porExtenso(d.entrada)} a ${porExtenso(d.saida)}.

${dinheiro}

Esperamos receber você em outra oportunidade.

Código da reserva: ${d.codigo}

${d.nomeDaCasa}`,
  };
}

/** Para a casa: uma reserva caiu, com o que isso libera no calendário. */
export function reservaCanceladaParaAnfitriao(d: DadosDoCancelamento) {
  return {
    assunto: `Cancelamento · ${d.codigo} · ${d.nomeDaCasa}`,
    corpo: `A reserva ${d.codigo}, de ${d.nome}, foi cancelada.
Período liberado: ${porExtenso(d.entrada)} a ${porExtenso(d.saida)}.

Pago: ${formatarReais(d.pagoCentavos)}
A devolver: ${formatarReais(d.devolucaoCentavos)}

As noites voltaram para o calendário.`,
  };
}
