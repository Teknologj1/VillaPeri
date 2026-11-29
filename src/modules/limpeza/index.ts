/**
 * Superfície pública do módulo Limpeza.
 *
 * A rotina de quem entra na casa todo dia. O que sai daqui NUNCA tem nome de
 * hóspede, telefone, valor nem código de reserva — a matriz de perfis diz
 * que a Governança "nunca vê valores nem contatos; vê apenas 'Quarto 3:
 * saída hoje, troca completa de enxoval'".
 *
 * Garantir isso na TELA seria frágil: tela esquece. Garantir no TIPO é o que
 * faz a regra valer para a próxima pessoa que mexer aqui.
 */
export {
  type TarefaDeLimpeza,
  type TipoDeLimpeza,
  observacoesRecentes,
  proximosDias,
  registrarLimpeza,
  trabalhoDoDia,
} from "./service";
