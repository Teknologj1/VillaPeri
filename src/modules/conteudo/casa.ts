/**
 * O conteúdo da casa, como o site o exibe.
 *
 * Hoje é estático, e de propósito: assim o site compila e publica sem depender
 * de banco. Os mesmos dados já estão no seed (`src/db/seed.ts`), e quando o
 * banco estiver provisionado na Vercel este arquivo passa a ler do módulo
 * Anfitrião — as formas aqui foram desenhadas para bater com as colunas de
 * `tipo_acomodacao` e `propriedade`, de modo que a troca seja num arquivo só.
 */

export const CASA = {
  nome: "Villa Peri",
  chamada: "Casa inteira em Pirenópolis, para você e os seus",
  subtitulo:
    "Três suítes, piscina aquecida e quintal arborizado a seis minutos do Centro Histórico. Locada inteira e exclusiva para uma única reserva.",

  cidade: "Pirenópolis",
  uf: "GO",
  bairro: "Jardim Santa Bárbara",

  capacidade: 11,
  quartos: 3,
  // 7 desde 30/11/2026, quando o proprietário confirmou a cama de solteiro do
  // mezanino. Esta constante ficou para trás quando SUITES foi corrigida.
  camas: 7,
  banheiros: 3,

  checkin: "14h",
  checkout: "12h",

  descricao: [
    "Casa de temporada no Jardim Santa Bárbara, vizinha a uma reserva ambiental e a seis minutos de carro do Centro Histórico de Pirenópolis.",
    "Locada inteira e exclusiva para uma única reserva.",
    "Fácil acesso às atrações históricas e gastronômicas da cidade e da região, assim como às cachoeiras, aos parques de ecoturismo e ao turismo de aventura.",
    "Três suítes com entrada independente, cozinha completa, piscina com aquecimento solar, área de churrasco com fogão caipira, varandas com redes, portão automático e garagem privativa.",
    "A Villa é bem arborizada, o que deixa o ambiente mais fresco. Recebemos com frequência a visita de animais silvestres, principalmente micos — pedimos que não sejam alimentados.",
  ],
} as const;

/**
 * Tarifas e condições, como informadas pelo proprietário.
 *
 * Dinheiro em centavos, pela mesma razão do resto do sistema. Este objeto é a
 * fonte única: o seed do banco (`src/db/seed.ts`) importa daqui, para o site e
 * o motor de preços não poderem divergir.
 *
 * O site publica só a diária MÍNIMA ("a partir de"). O total de um grupo
 * grande depende de `ocupacaoBase`, que ainda não foi confirmada, e preço
 * errado em página pública vira discussão no check-in.
 */
export const PRECOS = {
  diariaSemanaCentavos: 54_300,
  diariaFimDeSemanaCentavos: 75_000,
  diariaFeriadoCentavos: 137_500,
  /** Réveillon e Carnaval, os dois picos do ano. */
  diariaEspecialCentavos: 150_000,

  pessoaAdicionalCentavos: 11_000,
  /** Quantas pessoas a diária já cobre, confirmado pelo proprietário. */
  ocupacaoBase: 4,

  /**
   * Faixa que paga meia. Abaixo de `idadeMinimaCrianca` é cortesia: não paga
   * e não conta como pessoa adicional. Confirmado pelo proprietário.
   */
  idadeMinimaCrianca: 5,
  idadeMaximaCrianca: 9,

  sinalPercentual: 30,
  minimoNoites: 2,
  minimoNoitesFeriado: 3,
  /** Prazo para cancelar com devolução integral. */
  diasParaCancelar: 7,

  aceitaPets: false,
} as const;

export type Suite = {
  nome: string;
  /**
   * Como a equipe chama a suíte na rotina. O site usa o `nome`; a lista do dia
   * da governança usa os dois, porque quem entra na casa diz "a suíte do
   * mezanino" e não "Suíte 03".
   */
  apelido?: string;
  capacidade: number;
  descricao: string;
  destaques: string[];
  /** Usado pelo seed para calcular o total de camas e o kit de enxoval. */
  camasCasal: number;
  camasSolteiro: number;
};

export const SUITES: Suite[] = [
  {
    nome: "Suíte 01",
    capacidade: 3,
    descricao:
      "Quarto térreo com cama de casal e cama de solteiro, banheiro privativo e entrada independente. Pode ser usada conjugada com a Suíte 02.",
    destaques: ["Cama de casal", "Cama de solteiro", "Banheiro privativo", "Frigobar", "Ventilador de teto"],
    camasCasal: 1,
    camasSolteiro: 1,
  },
  {
    nome: "Suíte 02",
    capacidade: 3,
    descricao:
      "Quarto térreo com cama de casal e cama de solteiro, banheiro privativo e entrada independente. Pode ser usada conjugada com a Suíte 01.",
    destaques: ["Cama de casal", "Cama de solteiro", "Banheiro privativo", "Ar-condicionado", "TV", "Ventilador de teto"],
    camasCasal: 1,
    camasSolteiro: 1,
  },
  {
    nome: "Suíte 03",
    apelido: "Mezanino",
    capacidade: 5,
    descricao:
      "Chalé de dois andares com duas camas de casal e uma cama de solteiro no mezanino, banheiro privativo, pé-direito alto e escada de madeira.",
    destaques: ["Duas camas de casal", "Cama de solteiro no mezanino", "Dois andares", "Banheiro privativo", "TV", "Frigobar", "Ventilador de teto"],
    camasCasal: 2,
    camasSolteiro: 1,
  },
];

export type GrupoComodidades = { titulo: string; itens: string[] };

export const COMODIDADES: GrupoComodidades[] = [
  {
    titulo: "Lazer",
    itens: [
      "Piscina privativa com aquecimento solar",
      "Quintal privado totalmente cercado",
      "Churrasqueira com pia e bancada",
      "Fogão caipira a lenha",
      "Área de jantar ao ar livre",
      "Varandas com redes",
      "Espreguiçadeiras e guarda-sol",
    ],
  },
  {
    titulo: "Cozinha",
    itens: [
      "Cozinha completa equipada",
      "Geladeira e frigobar",
      "Cooktop e forno elétrico",
      "Airfryer, grill e sanduicheira",
      "Cafeteira com coador",
      "Liquidificador e espremedor de laranja",
      "Panela elétrica de arroz e chaleira elétrica",
      "Pratos, talheres e taças de vinho",
      "Cooler térmico para uso dos hóspedes",
      "Mesa de jantar",
    ],
  },
  {
    titulo: "Conforto",
    itens: [
      "Wi-Fi e conexão Ethernet",
      "TV de 32 polegadas",
      "Ar-condicionado split",
      "Ventilador de teto",
      "Lareira interna",
      "Água quente e chuveiro externo",
      "Roupas de cama e banho fornecidas",
      "Máquina de lavar",
      "Ferro de passar e varal",
    ],
  },
  {
    titulo: "Chegada e segurança",
    itens: [
      "Garagem para 4 carros, sombreada",
      "Estacionamento gratuito na rua",
      "Portão automático e casa murada",
      "Entrada independente para cada suíte",
      "Extintor de incêndio",
      "Guarda-volumes para chegada cedo ou saída tarde",
      "O anfitrião recebe você",
    ],
  },
];

export const REGRAS_DA_CASA: string[] = [
  "Não é permitido festa ou churrasco com pessoas além das contratadas na hospedagem.",
  "Não é permitido barulho depois das 22 horas.",
  "Durante o dia, pedimos bom senso com o volume: evite música alta.",
  "Som automotivo é proibido.",
  "Recebemos a visita de animais silvestres, principalmente micos. Pedimos que não sejam alimentados.",
];

/**
 * As perguntas que chegavam e a Peri não sabia responder.
 *
 * Moram aqui, e não soltas no seed, porque são FATOS da casa como qualquer
 * outro — e porque metade delas é uma negativa. Negativa não documentada é a
 * pior espécie de lacuna: a assistente não encontra nada, deduz que talvez
 * tenha, e o hóspede descobre na chegada.
 *
 * Quatro vieram do proprietário como "não", e um "não" claro vale mais que
 * um silêncio: quem precisa de berço prefere saber antes de reservar.
 */
export const PERGUNTAS_FREQUENTES: {
  tema: "pergunta_frequente" | "politica";
  titulo: string;
  texto: string;
  termos: string[];
}[] = [
  {
    tema: "pergunta_frequente",
    titulo: "Café da manhã",
    texto:
      "A casa não oferece café da manhã. A cozinha é completa e tem cafeteira " +
      "com coador, geladeira, cooktop e forno, então dá para preparar o seu — " +
      "e o Centro Histórico, a seis minutos de carro, tem onde tomar.",
    termos: ["cafe da manha", "cafe", "desjejum", "refeicao", "comida", "incluso"],
  },
  {
    tema: "pergunta_frequente",
    titulo: "Berço e cama extra",
    texto:
      "A casa não tem berço nem cama extra. As camas são as das suítes, e a " +
      "capacidade de cada uma está na descrição dela.",
    termos: ["berco", "bebe", "crianca pequena", "cama extra", "colchao", "cama de solteiro"],
  },
  {
    tema: "pergunta_frequente",
    titulo: "Toalhas",
    texto:
      "Toalhas de banho são fornecidas nos quartos. Não há toalha de piscina — " +
      "quem for usar a piscina deve levar a sua.",
    termos: ["toalha", "toalha de piscina", "piscina", "banho", "levar"],
  },
  {
    tema: "pergunta_frequente",
    titulo: "Lava-louças",
    texto:
      "A casa não tem lava-louças. A cozinha é completa no resto: geladeira e " +
      "frigobar, cooktop e forno elétrico, airfryer, pratos, talheres e taças.",
    termos: ["lava loucas", "lavalouca", "maquina de lavar louca", "louca", "cozinha"],
  },
  {
    tema: "pergunta_frequente",
    titulo: "Sinal de celular e internet",
    texto:
      "Pega sinal de celular na casa. Também há Wi-Fi e conexão Ethernet para " +
      "quem precisa trabalhar.",
    termos: ["sinal", "celular", "telefone", "operadora", "internet", "wifi", "rede"],
  },
  {
    tema: "pergunta_frequente",
    titulo: "Acessibilidade",
    texto:
      "Sim, a casa recebe hóspede cadeirante. A exceção é a Suíte 03, o " +
      "Mezanino: é um chalé de dois andares, e a cama de solteiro do mezanino " +
      "fica no alto de uma escada de madeira. Se precisar de algum detalhe do " +
      "acesso, fale com a recepção antes de reservar.",
    // "acessivel" entra à mão porque não alcança "acessibilidade" por
    // prefixo — e é a palavra que a pessoa escreve.
    termos: ["acessivel", "acessibilidade", "cadeirante", "cadeira de rodas", "deficiencia", "rampa", "escada", "mobilidade"],
  },
  {
    tema: "politica",
    titulo: "Horário de silêncio",
    texto:
      "O silêncio vale a partir das 22 horas, na casa e na piscina. Durante o " +
      "dia pedimos bom senso com o volume, e som automotivo é proibido a " +
      "qualquer hora.",
    termos: ["silencio", "barulho", "horario", "piscina", "musica", "som", "festa", "22h"],
  },
];

/**
 * O que a cidade oferece. Conteúdo próprio, e não copiado de guia turístico:
 * é a base do SEO local e o que a RIIA responde quando perguntam "o que dá
 * para fazer por aí?".
 */
export const PIRENOPOLIS = [
  {
    titulo: "Centro Histórico",
    texto:
      "A seis minutos de carro. Igreja Matriz do Rosário, ruas de pedra, ateliês de prata e a gastronomia da Rua do Rosário.",
  },
  {
    titulo: "Cachoeiras",
    texto:
      "Os Dragões, Santa Maria, Bonsucesso e Abade estão entre as mais procuradas. A maioria fica a menos de 30 minutos da casa.",
  },
  {
    titulo: "Turismo de aventura",
    texto:
      "Tirolesa, rapel, arvorismo e trilhas nos parques de ecoturismo da região, vários deles no caminho das cachoeiras.",
  },
  {
    titulo: "Festa do Divino e Cavalhadas",
    texto:
      "A festa mais tradicional da cidade, em Pentecostes, com as Cavalhadas e os mascarados. É o período de maior procura do ano — vale reservar com antecedência.",
  },
  {
    titulo: "Como chegar",
    texto:
      "Cerca de 150 km de Goiânia e 190 km de Brasília, pela GO-338 e BR-070. A casa fica no Jardim Santa Bárbara, com garagem para quatro carros.",
  },
];

/*
  O número do WhatsApp NÃO mora mais aqui.

  Ele vinha de `NEXT_PUBLIC_WHATSAPP`, que o Next fixa no momento do build,
  enquanto as notificações para o anfitrião já liam `propriedade.whatsapp_contato`
  — o campo que o proprietário edita no painel. Duas fontes para o mesmo fato:
  ele trocou o número no painel, o banco mudou, e o site seguiu publicando o
  antigo até alguém reconstruir o site, sem nada na tela que denunciasse.

  Agora é só o cadastro, lido por `src/lib/contato-da-casa.ts`. A variável de
  ambiente continua servindo ao seed, como valor inicial de uma instalação
  nova, e a nada mais.
*/
