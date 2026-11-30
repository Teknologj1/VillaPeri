"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId, useState } from "react";

import type { GrupoDeLinks } from "./links";

/**
 * O menu do painel.
 *
 * Três decisões, cada uma consertando um problema observado na tela antiga:
 *
 * 1. Os links chegam JÁ FILTRADOS pelo servidor, que leu a sessão. O menu
 *    antigo mostrava os catorze destinos a todo perfil, e a Governança
 *    clicava em "Relatórios" para receber "Sem acesso".
 * 2. No celular, tudo vive num painel agrupado atrás de um botão, em vez de
 *    uma fila que rola na horizontal — a recepção usa isto em pé, com uma
 *    mão, e procurar um item escondido à direita exige as duas.
 * 3. O item da página atual fica marcado. Sem isso nada dizia onde se está.
 */
export function Navegacao({ grupos }: { grupos: GrupoDeLinks[] }) {
  const caminho = usePathname();
  const idDoPainel = useId();

  /*
    O estado guarda EM QUE PÁGINA o painel foi aberto, e não um booleano.

    Assim ele fecha sozinho ao navegar — `abertoEm` deixa de bater com o
    caminho novo —, sem um efeito que chame `setState` quando a rota muda.
    Esse efeito renderizaria o painel aberto por cima do destino recém-aberto
    antes de fechá-lo, e o lint acusa a prática com razão.
  */
  const [abertoEm, setAbertoEm] = useState<string | null>(null);
  const aberto = abertoEm === caminho;

  const links = grupos.flatMap((g) => g.links);

  /*
    "/painel" casa só com ele mesmo; os demais casam com as subpáginas, para
    a ficha de uma reserva (`/painel/reservas/R-1234`) manter "Reservas"
    marcado. Sem a exceção, "Início" ficaria aceso em todas as telas.
  */
  const ehAtual = (href: string) =>
    href === "/painel" ? caminho === href : caminho.startsWith(href);

  const classe = (href: string) =>
    ehAtual(href)
      ? "text-vinho underline decoration-vinho/40 underline-offset-8"
      : "hover:text-vinho";

  return (
    <>
      {/* Telas largas: tudo à vista, quebrando em linha quando precisar. */}
      <nav
        aria-label="Painel"
        className="hidden flex-wrap gap-x-4 gap-y-1 text-sm text-tinta-suave sm:flex"
      >
        {links.map((l) => (
          <Link
            key={l.href}
            href={l.href}
            aria-current={ehAtual(l.href) ? "page" : undefined}
            className={classe(l.href)}
          >
            {l.texto}
          </Link>
        ))}
      </nav>

      {/* Celular: um botão e um painel agrupado. */}
      <div className="ml-auto sm:hidden">
        <button
          type="button"
          onClick={() => setAbertoEm(aberto ? null : caminho)}
          aria-expanded={aberto}
          aria-controls={idDoPainel}
          className="rounded-full border border-borda px-4 py-1.5 text-sm text-tinta-suave transition-colors hover:border-vinho/40"
        >
          {aberto ? "Fechar" : "Menu"}
        </button>
      </div>

      {aberto && (
        <div
          id={idDoPainel}
          className="mt-3 w-full border-t border-borda pt-4 sm:hidden"
        >
          {grupos.map((g) => (
            <section key={g.titulo} className="mb-5 last:mb-0">
              <h2 className="text-xs tracking-wide text-tinta-suave uppercase">
                {g.titulo}
              </h2>
              <ul className="mt-2 space-y-0.5">
                {g.links.map((l) => (
                  <li key={l.href}>
                    <Link
                      href={l.href}
                      aria-current={ehAtual(l.href) ? "page" : undefined}
                      // Alvo alto: dedo em pé, numa mão só.
                      className={`block rounded-lg px-3 py-2.5 ${
                        ehAtual(l.href)
                          ? "bg-vinho/10 font-medium text-vinho"
                          : "hover:bg-creme"
                      }`}
                    >
                      {l.texto}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
