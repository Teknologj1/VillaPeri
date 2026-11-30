import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";

import { sessaoAtual } from "@/lib/sessao";
import { podeNoModulo } from "@/modules/autenticacao";
import { CASA } from "@/modules/conteudo";

import { Navegacao } from "./_componentes/Navegacao";
import { GRUPOS } from "./_componentes/links";

/**
 * O menu, montado com o que ESTE perfil alcança.
 *
 * Lê a sessão, e por isso é dinâmico — daí o `Suspense` em volta: o cabeçalho
 * e a marca continuam saindo no prerender, e só a lista de links espera.
 *
 * Filtrar aqui não substitui o portão de cada tela: as telas continuam
 * verificando por conta própria, e é lá que a regra vale. O menu só deixa de
 * oferecer o que a pessoa não pode abrir.
 */
async function MenuDoPerfil() {
  const sessao = await sessaoAtual();
  if (!sessao) return null;

  const grupos = GRUPOS.map((g) => ({
    ...g,
    links: g.links.filter(
      (l) => l.modulo === null || podeNoModulo(sessao, l.modulo, "ver"),
    ),
  })).filter((g) => g.links.length > 0);

  return <Navegacao grupos={grupos} />;
}

export default function LayoutDoPainel({ children }: LayoutProps<"/painel">) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-borda bg-creme-fundo">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3 sm:px-6">
          <Link href="/painel" className="flex shrink-0 items-center gap-2">
            <Image
              src="/marca/villa-peri-selo.png"
              alt=""
              width={32}
              height={32}
              className="h-8 w-8"
            />
            <span className="font-display text-lg text-vinho">{CASA.nome}</span>
          </Link>
          <Suspense fallback={null}>
            <MenuDoPerfil />
          </Suspense>
        </div>
      </header>
      <div className="flex-1">{children}</div>
    </div>
  );
}
