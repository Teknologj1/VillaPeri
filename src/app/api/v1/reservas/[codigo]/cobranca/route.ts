import { formatarNoite } from "@/lib/data";
import { formatarReais } from "@/lib/dinheiro";
import { mesmoTelefone } from "@/lib/telefone";
import { buscarPropriedade } from "@/modules/anfitriao";
import { CASA } from "@/modules/conteudo";
import { buscarReservaPorCodigo, cobrar } from "@/modules/reservas";

import { pedidoDeCobranca } from "../../../_esquemas";
import { ErroDeFerramenta, rota } from "../../../_nucleo";

/**
 * `obter_cobranca` — o Pix copia-e-cola de uma reserva.
 *
 * Só ao titular, identificado pelo telefone da conversa, pelo mesmo motivo de
 * `consultar_reserva`: o código da reserva circula por grupo de família e por
 * captura de tela, e sozinho ele não pode gerar cobrança no nome de ninguém.
 *
 * NÃO é a `gerar_cobranca` do nível 3. Esta devolve um Pix ESTÁTICO: não
 * confirma pagamento, não dispara nada, não fecha reserva. Quem vê o dinheiro
 * cair é a casa, e é o lançamento dela que confirma — e isso está dito na
 * resposta, para a secretária não prometer o que o sistema não faz.
 */
export const GET = rota({
  ferramenta: "obter_cobranca",
  entrada: pedidoDeCobranca,
  deQuery: true,
  async executar(d, ctx) {
    const ficha = await buscarReservaPorCodigo(ctx.tx, d.codigo);

    // Mesma resposta para código inexistente e para código de outra pessoa:
    // distinguir confirmaria a quem testa códigos que aquele existe.
    const naoEncontrada = new ErroDeFerramenta(
      404,
      "reserva_nao_encontrada",
      "Não encontrei nenhuma reserva com esse código para este telefone.",
    );
    if (!ficha) throw naoEncontrada;
    if (!mesmoTelefone(ficha.hospede.telefone, d.telefone)) throw naoEncontrada;

    const propriedade = await buscarPropriedade(ctx.tx);
    if (!propriedade.chavePix) {
      throw new ErroDeFerramenta(
        409,
        "sem_chave_pix",
        "A casa ainda não cadastrou a chave Pix, então não há como gerar o código. Passe para a recepção.",
      );
    }

    const cobranca = cobrar(
      {
        codigo: ficha.reserva.codigo,
        entrada: ficha.reserva.entrada,
        totalCentavos: ficha.reserva.totalCentavos,
        sinalCentavos: ficha.reserva.sinalCentavos,
        pagoCentavos: ficha.pagoCentavos,
        recebedor: {
          chavePix: propriedade.chavePix,
          nome: propriedade.nome,
          cidade: CASA.cidade,
        },
      },
      d.parte,
    );

    if (cobranca.valorCentavos <= 0) {
      throw new ErroDeFerramenta(
        409,
        "nada_a_cobrar",
        "Esta reserva já está quitada.",
      );
    }

    return {
      codigo: ficha.reserva.codigo,
      parte: cobranca.parte,
      valorCentavos: cobranca.valorCentavos,
      valorTexto: formatarReais(cobranca.valorCentavos),
      pix: cobranca.codigoPix,
      vence: cobranca.vence,
      venceTexto: cobranca.vence ? formatarNoite(cobranca.vence) : null,
      // Dito na resposta, e não só na persona: é a frase que impede a
      // secretária de anunciar um pagamento que ninguém conferiu.
      aviso:
        "Este Pix não confirma sozinho. Diga que a casa confirma assim que o pagamento cair, e nunca que já foi confirmado.",
    };
  },
});
