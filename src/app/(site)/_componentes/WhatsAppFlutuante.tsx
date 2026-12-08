import { contatoDaCasa, linkDoWhatsApp } from "@/lib/contato-da-casa";

import { Flutuante } from "./Flutuante";

/**
 * O WhatsApp da casa à mão em qualquer página.
 *
 * O botão do rodapé só é visto por quem rola até o fim, e o do cabeçalho leva
 * à cotação, não à conversa. Quem está na galeria com uma dúvida solta — cabe
 * mais gente? dá para levar cachorro? — não tinha onde perguntar sem procurar.
 *
 * Divide-se em dois por necessidade, não por gosto: o número vem do cadastro e
 * isso é leitura de banco, que só o servidor faz; decidir em que página não
 * aparecer depende do caminho atual, que só o cliente sabe. Então este busca e
 * `Flutuante` decide.
 *
 * Sem número cadastrado, cai na página de contato — a mesma regra do
 * `BotaoWhatsApp`, para a casa poder publicar o site antes de o número
 * existir.
 */
export async function WhatsAppFlutuante() {
  const { whatsapp } = await contatoDaCasa();
  const href =
    linkDoWhatsApp(
      whatsapp,
      "Olá! Vi o site da Villa Peri e gostaria de mais informações.",
    ) ?? "/contato";

  return <Flutuante href={href} externo={href.startsWith("http")} />;
}
