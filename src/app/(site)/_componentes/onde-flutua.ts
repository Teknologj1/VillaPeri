/**
 * Em que páginas o botão flutuante do WhatsApp NÃO aparece.
 *
 * Fora do componente porque é a única parte com regra de verdade — o resto é
 * desenho, conferido no navegador. Aqui dá para testar sem montar DOM.
 *
 * O motivo é concreto: `/reservar` tem o botão de enviar o pedido em largura
 * cheia no celular. O flutuante é `fixed` e fica por cima, então o toque na
 * borda direita do botão abriria o WhatsApp em vez de enviar — o visitante
 * perderia o formulário preenchido sem entender por quê.
 *
 * Só esta. O resto do site não tem ação no canto inferior direito.
 */
const PAGINAS_SEM_FLUTUANTE = ["/reservar"];

export function escondeFlutuante(caminho: string): boolean {
  /*
    Comparação exata, e não `startsWith`: `/reservar/enviado` é a página de
    "pedido recebido", que não tem formulário nenhum e é justamente onde a
    pessoa pode querer falar com a casa para apressar a resposta.
  */
  return PAGINAS_SEM_FLUTUANTE.includes(caminho);
}
