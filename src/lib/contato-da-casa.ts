import { cacheLife, cacheTag } from "next/cache";

import { withTenant } from "@/db/tenant";
import { buscarPropriedade } from "@/modules/anfitriao";

import { anfitriaoDaCasa } from "./anfitriao-publico";

/** A etiqueta que o painel invalida ao salvar as condições da casa. */
export const ETIQUETA_CONTATO = "contato-da-casa";

export type ContatoDaCasa = {
  /** Só dígitos, com país e DDD: 5562999999999. Nulo quando não cadastrado. */
  whatsapp: string | null;
  email: string | null;
  /**
   * O prazo do sinal, em horas, como o painel cadastrou.
   *
   * Vem junto porque a página de pedido enviado precisa dizer por quanto
   * tempo as noites ficam guardadas, e um número escrito à mão no texto
   * mente no dia em que o proprietário mudar o prazo. Quando não dá para
   * ler o banco, vale o mesmo padrão da coluna: 72.
   */
  horasParaPagarSinal: number;
};

/**
 * O WhatsApp e o e-mail que o site publica.
 *
 * Vêm do CADASTRO, e não de variável de ambiente. Antes o site lia
 * `NEXT_PUBLIC_WHATSAPP`, que o Next fixa no momento do build, enquanto o
 * sistema — as notificações para o anfitrião — já lia o banco. Duas fontes
 * para o mesmo fato: o proprietário trocou o número no painel, o banco
 * mudou, e o site seguiu publicando o antigo até alguém reconstruir o site.
 * Ninguém tinha como saber disso olhando a tela.
 *
 * `use cache` com `cacheLife("max")` para o site seguir pré-renderizado — a
 * leitura não torna a página dinâmica — e `cacheTag` para a troca valer na
 * hora: quem salva as condições da casa invalida esta etiqueta, e a próxima
 * visita já vê o número novo, sem build nem espera.
 */
export async function contatoDaCasa(): Promise<ContatoDaCasa> {
  "use cache";
  cacheLife("max");
  cacheTag(ETIQUETA_CONTATO);

  /*
    Cede em vez de derrubar.

    Estas páginas são pré-renderizadas, então a leitura acontece no build. Sem
    este `catch`, o banco fora do ar durante um build derruba o deploy inteiro
    por causa de um número de telefone — foi o que aconteceu aqui, com o
    Postgres local parado. O site tem de publicar mesmo sem o número: os
    botões caem na página de contato, que é o desvio que já existia para a
    casa publicar antes de ter WhatsApp.
  */
  try {
    const anfitriaoId = await anfitriaoDaCasa();
    if (!anfitriaoId)
      return { whatsapp: null, email: null, horasParaPagarSinal: 72 };

    return await withTenant(anfitriaoId, async (tx) => {
      const propriedade = await buscarPropriedade(tx);
      return {
        whatsapp: propriedade.whatsappContato?.replace(/\D/g, "") || null,
        email: propriedade.emailContato || null,
        horasParaPagarSinal: propriedade.horasParaPagarSinal,
      };
    });
  } catch (erro) {
    console.error("[contato] não foi possível ler o contato da casa:", erro);
    return { whatsapp: null, email: null, horasParaPagarSinal: 72 };
  }
}

/** O link do WhatsApp com a mensagem pronta, ou nulo sem número cadastrado. */
export function linkDoWhatsApp(
  numero: string | null,
  mensagem: string,
): string | null {
  if (!numero) return null;
  return `https://wa.me/${numero}?text=${encodeURIComponent(mensagem)}`;
}
