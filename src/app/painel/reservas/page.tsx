import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { comoNoite } from "@/lib/data";
import { TODAS_AS_ETAPAS, type Etapa } from "@/modules/reservas";

import { Filtro, Lista, type Filtros } from "./Lista";

export const metadata: Metadata = {
  title: "Reservas",
  robots: { index: false, follow: false },
};

/** Uma data só é aceita se for uma data de verdade; o resto é descartado. */
function noite(valor: string | string[] | undefined): string | undefined {
  const v = Array.isArray(valor) ? valor[0] : valor;
  if (!v) return undefined;
  try {
    return comoNoite(v);
  } catch {
    return undefined;
  }
}

/**
 * Só etapas que existem entram no filtro.
 *
 * Vem da URL, logo de fora: sem esta peneira, `?etapa=qualquer_coisa` chegaria
 * à conversão para status e sairia como lista vazia — tela em branco sem dizer
 * por quê. Filtrar aqui é o hábito que mantém verdade a frase "o que vem de
 * fora é validado".
 */
function etapasValidas(valor: string | string[] | undefined): Etapa[] {
  const lista = Array.isArray(valor) ? valor : valor ? [valor] : [];
  return lista.filter((e): e is Etapa => (TODAS_AS_ETAPAS as string[]).includes(e));
}

async function Conteudo({
  searchParams,
}: {
  searchParams: PageProps<"/painel/reservas">["searchParams"];
}) {
  const q = await searchParams;
  const filtros: Filtros = {
    etapas: etapasValidas(q.etapa),
    de: noite(q.de),
    ate: noite(q.ate),
    busca: Array.isArray(q.busca) ? q.busca[0] : q.busca,
  };

  /*
    A reserva apagada não tem mais ficha, então a ação manda para cá. Sem este
    aviso a pessoa cairia numa lista silenciosa e não saberia se funcionou —
    e o que ela quer saber é justamente se o calendário foi liberado.
  */
  const apagada = Array.isArray(q.apagada) ? q.apagada[0] : q.apagada;
  const noitesLiberadas = Number(
    Array.isArray(q.noites) ? q.noites[0] : (q.noites ?? 0),
  );

  return (
    <>
      {apagada && (
        <p
          role="status"
          className="mt-6 rounded-xl border border-mata/30 bg-mata/5 px-5 py-4 text-sm leading-relaxed text-mata"
        >
          Reserva <strong className="font-medium">{apagada}</strong> apagada.
          {Number.isFinite(noitesLiberadas) && noitesLiberadas > 0
            ? ` ${noitesLiberadas} ${noitesLiberadas === 1 ? "noite liberada" : "noites liberadas"} no calendário.`
            : " O calendário não tinha noites presas por ela."}{" "}
          A decisão ficou na auditoria.
        </p>
      )}
      <Filtro filtros={filtros} />
      <Lista filtros={filtros} />
    </>
  );
}

function Carregando() {
  return (
    <div className="mt-8 space-y-3" aria-hidden>
      {Array.from({ length: 5 }).map((_, i) => (
        <div key={i} className="h-24 animate-pulse rounded-xl bg-creme-fundo" />
      ))}
    </div>
  );
}

export default function Reservas(props: PageProps<"/painel/reservas">) {
  return (
    <main className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-4xl">Reservas</h1>
        <div className="flex flex-wrap gap-3">
          <Link
            href="/painel/hoje"
            className="rounded-full border border-borda px-5 py-2.5 text-sm font-medium transition-colors hover:border-vinho/40"
          >
            Hoje na casa
          </Link>
          <Link
            href="/painel/reservas/nova"
            className="rounded-full bg-vinho px-5 py-2.5 text-sm font-medium text-creme transition-colors hover:bg-vinho-escuro"
          >
            Nova reserva
          </Link>
        </div>
      </div>

      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={props.searchParams} />
      </Suspense>
    </main>
  );
}
