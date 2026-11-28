import { CASA, REGRAS_DA_CASA } from "./casa";

/**
 * O contrato de uso do espaço, aceito pelo hóspede na própria tela da reserva.
 *
 * É termo PADRÃO, não contrato negociado: a casa é locada inteira, por
 * temporada, com as mesmas condições para todo mundo. O que varia de uma
 * estadia para outra — datas, pessoas, valores — não está aqui; está na
 * reserva, e entra no PDF no momento em que ele é gerado.
 *
 * ## Por que versionado, e por que com hash
 *
 * O que vale juridicamente não é "o hóspede aceitou os termos": é **qual
 * texto** ele aceitou. Guardar só a data do aceite deixa a casa sem resposta
 * no dia em que o texto mudar e alguém perguntar o que foi combinado.
 *
 * Duas coisas são gravadas no aceite: a `VERSAO`, que é legível e serve para
 * conversar, e o `hashDosTermos()`, que é o que prende o texto exato. Mudar
 * uma vírgula muda o hash. Com o hash e o histórico do repositório, dá para
 * recuperar o texto literal de qualquer aceite — sem guardar uma cópia do
 * contrato por reserva.
 *
 * **Mudou o texto? Mude a VERSAO no mesmo commit.** O teste em
 * `termos.test.ts` falha se o hash mudar sem a versão mudar, exatamente para
 * esse esquecimento não passar.
 */
export const VERSAO_DOS_TERMOS = "2026-11-28";

export type ClausulaDosTermos = {
  titulo: string;
  paragrafos: string[];
};

/**
 * As cláusulas. Linguagem simples de propósito: um contrato que o hóspede não
 * entende não protege ninguém — só transfere o risco para quem leu menos.
 */
export const TERMOS_DE_USO: ClausulaDosTermos[] = [
  {
    titulo: "O que está sendo contratado",
    paragrafos: [
      `A ${CASA.nome} é locada por temporada, inteira e exclusiva para uma única reserva. ` +
        "Não há compartilhamento do espaço com outros hóspedes nem com os proprietários.",
      "A locação é para fim residencial temporário, de lazer. Não autoriza uso comercial, " +
        "evento, filmagem, ensaio fotográfico profissional ou sublocação, nem a qualquer título gratuito.",
    ],
  },
  {
    titulo: "Quem pode estar na casa",
    paragrafos: [
      "Podem permanecer na casa apenas as pessoas declaradas na reserva, dentro da " +
        "capacidade contratada. Visitante não declarado não é permitido.",
      "O titular da reserva responde pelo grupo inteiro, inclusive por menores de idade, " +
        "e é quem a casa procura para qualquer assunto da estadia.",
    ],
  },
  {
    titulo: "Entrada e saída",
    paragrafos: [
      "Os horários de entrada e de saída são os informados na reserva. Fora deles, a " +
        "entrada antecipada e a saída estendida dependem de combinação prévia e de a casa " +
        "estar livre.",
      "A ficha de registro de hóspedes é exigida por lei de todo meio de hospedagem no " +
        "Brasil e precisa estar preenchida antes da entrada.",
    ],
  },
  {
    titulo: "Pagamento",
    paragrafos: [
      "O sinal confirma a reserva e segura as datas. O saldo é pago conforme combinado na " +
        "reserva, e a casa emite recibo de cada pagamento recebido.",
      "Os valores da reserva são os do dia em que ela foi fechada. Mudança posterior na " +
        "tabela de preços da casa não altera o que já foi contratado.",
    ],
  },
  {
    titulo: "Cancelamento e saída antecipada",
    paragrafos: [
      "O cancelamento segue a política informada na reserva, contada a partir da data de " +
        "entrada. Dentro do prazo, a devolução é a prevista nessa política.",
      "Saída antes da data contratada não gera devolução: as datas ficaram reservadas e " +
        "indisponíveis para outros hóspedes. Se a casa conseguir realocar as noites " +
        "liberadas, avalia a devolução proporcional por liberalidade.",
    ],
  },
  {
    titulo: "Cuidado com o espaço",
    paragrafos: [
      "A casa é entregue limpa, em ordem e com os itens em funcionamento. O hóspede se " +
        "compromete a devolvê-la nas mesmas condições, ressalvado o desgaste natural do uso.",
      "Dano ao imóvel, aos móveis ou aos equipamentos, e também a falta de itens, são de " +
        "responsabilidade do titular da reserva, pelo custo de reparo ou reposição.",
      "A casa não se responsabiliza por objeto pessoal esquecido, perdido ou danificado.",
    ],
  },
  {
    titulo: "Regras da casa",
    paragrafos: [
      "Fazem parte deste contrato as regras abaixo, e o descumprimento pode encerrar a " +
        "estadia sem devolução:",
      ...REGRAS_DA_CASA.map((r) => `• ${r}`),
    ],
  },
  {
    titulo: "Dados pessoais",
    paragrafos: [
      "Os dados informados são usados para a hospedagem, para a ficha de registro exigida " +
        "por lei e para o contato sobre a estadia. Não são vendidos nem cedidos para " +
        "finalidade de marketing de terceiros.",
      "O hóspede pode pedir acesso, correção ou exclusão dos seus dados, no limite do que " +
        "a casa é obrigada a guardar por lei.",
    ],
  },
  {
    titulo: "Aceite",
    paragrafos: [
      "O aceite deste contrato é feito pelo hóspede na página da própria reserva, por link " +
        "individual enviado pela casa. Ficam registrados a data, a hora e a versão do texto " +
        "aceito.",
      `Foro: comarca de ${CASA.cidade}.`,
    ],
  },
];
