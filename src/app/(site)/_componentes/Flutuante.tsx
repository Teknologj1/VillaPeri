"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { escondeFlutuante } from "./onde-flutua";

/**
 * Quanto rolar antes de aparecer, em telas de altura cheia.
 *
 * Não é enfeite. Na primeira dobra do celular os botões da capa ocupam a
 * largura inteira, e o flutuante caía exatamente em cima do "Ver as fotos" —
 * vi na captura, não deduzi. Esperar a capa passar resolve a sobreposição e,
 * de quebra, deixa a capa com um caminho principal só: consultar datas, que é
 * o que leva o pedido ao sistema com data e valor.
 */
const DEPOIS_DE = 0.85;

export function Flutuante({ href, externo }: { href: string; externo: boolean }) {
  const caminho = usePathname();
  const [visivel, setVisivel] = useState(false);
  const escondido = escondeFlutuante(caminho);

  useEffect(() => {
    if (escondido) return;

    let agendado = false;
    const conferir = () => {
      agendado = false;
      setVisivel(window.scrollY > window.innerHeight * DEPOIS_DE);
    };
    // Um quadro por vez: o evento de rolagem dispara dezenas de vezes por
    // segundo, e recalcular em todas trava a rolagem em aparelho modesto.
    const aoRolar = () => {
      if (agendado) return;
      agendado = true;
      requestAnimationFrame(conferir);
    };

    conferir(); // quem chega por link com âncora já entra rolado
    window.addEventListener("scroll", aoRolar, { passive: true });
    return () => window.removeEventListener("scroll", aoRolar);
  }, [escondido]);

  if (escondido) return null;

  return (
    <Link
      href={href}
      aria-label="Falar com a Villa Peri no WhatsApp"
      /*
        Continua no fluxo quando escondido, só que sem alcance do toque e sem
        leitura: `aria-hidden` com `pointer-events-none` em vez de desmontar,
        para a aparição ter transição em vez de pular na tela.

        z-40 e não z-50: o cabeçalho é grudado no topo com z-50, e o flutuante
        passando por cima dele ao rolar ficaria solto no meio da tela.

        `bottom-[max(...)]` respeita a faixa do gesto no iPhone. Sem isso o
        botão encosta na barra de início e metade dos toques vira "voltar à
        tela inicial".
      */
      aria-hidden={!visivel}
      tabIndex={visivel ? undefined : -1}
      className={`fixed right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 inline-flex items-center gap-2.5 rounded-full bg-mata px-4 py-4 text-creme shadow-lg shadow-tinta/25 transition-all duration-200 hover:bg-tinta sm:right-6 sm:bottom-6 sm:px-5 ${
        visivel
          ? "translate-y-0 opacity-100"
          : "pointer-events-none translate-y-3 opacity-0"
      }`}
      {...(externo ? { target: "_blank", rel: "noopener noreferrer" } : {})}
    >
      {/*
        O glifo do WhatsApp, e não uma bolha de conversa genérica: é o que se
        reconhece sem ler. Decorativo, porque o `aria-label` do link já diz o
        que é — anunciar duas vezes atrapalha quem usa leitor de tela.
      */}
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        fill="currentColor"
        className="size-6 shrink-0"
      >
        <path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38a9.87 9.87 0 0 0 4.79 1.22c5.46 0 9.91-4.45 9.91-9.91S17.5 2 12.04 2Zm0 18.15c-1.48 0-2.93-.4-4.2-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.26 8.26 0 0 1-1.26-4.38c0-4.54 3.7-8.24 8.25-8.24 4.54 0 8.24 3.7 8.24 8.24 0 4.55-3.7 8.25-8.24 8.25Zm4.52-6.17c-.25-.12-1.47-.72-1.69-.81-.23-.08-.4-.12-.56.13-.17.25-.64.81-.79.98-.14.16-.29.18-.54.06-.25-.13-.93-.35-1.77-1.1-.65-.58-1.09-1.3-1.22-1.55-.12-.25-.01-.38.11-.5.11-.11.25-.29.37-.43.13-.15.17-.25.25-.42.08-.17.04-.31-.02-.43-.06-.13-.56-1.35-.77-1.84-.2-.48-.41-.42-.56-.42h-.48c-.17 0-.43.06-.66.31-.23.25-.87.85-.87 2.07 0 1.22.89 2.4 1.01 2.57.13.16 1.75 2.67 4.23 3.74.59.26 1.05.41 1.41.52.6.19 1.14.17 1.57.1.48-.07 1.47-.6 1.68-1.18.21-.58.21-1.08.14-1.18-.06-.11-.23-.17-.48-.29Z" />
      </svg>
      {/*
        No celular fica só o ícone: o texto numa tela de 360px ocuparia um
        terço da largura por cima do conteúdo. Da largura de tablet para cima
        há espaço, e a palavra converte mais que o símbolo sozinho.
      */}
      <span className="hidden text-base font-medium sm:inline">WhatsApp</span>
    </Link>
  );
}
