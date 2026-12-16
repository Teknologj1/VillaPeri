import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,

  /**
   * Endereços que mudaram de lugar.
   *
   * Aqui, e não numa página que chama `permanentRedirect`: a documentação
   * desta versão reserva `redirects()` justamente para "mudança de estrutura
   * de URL conhecida de antemão", e uma página que só redireciona faz o Next
   * reclamar na pré-renderização — ela não consegue renderizar o segmento,
   * porque a única coisa que ela faz é lançar.
   *
   * Permanente porque a decisão é permanente: a tela de pedidos virou parte da
   * de reservas e as duas não se separam de novo. Redireciona em vez de dar
   * 404 porque a recepção tem o endereço salvo no celular e no grupo do
   * WhatsApp, e tela de erro no lugar de tela que funcionava por meses é o
   * jeito mais rápido de fazer alguém desistir do sistema.
   */
  async redirects() {
    return [
      { source: "/painel/pedidos", destination: "/painel/reservas", permanent: true },
    ];
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
