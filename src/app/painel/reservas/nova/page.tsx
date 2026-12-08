import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { SeletorDePeriodo } from "@/app/_componentes/SeletorDePeriodo";
import { env } from "@/env";
import { comoNoite, hojeNaPropriedade } from "@/lib/data";

import { Cotacao, type Pedido } from "./Cotacao";

export const metadata: Metadata = {
  title: "Nova reserva",
  robots: { index: false, follow: false },
};

const CAMPO = "mt-2 w-full rounded-lg border border-borda bg-creme px-4 py-2.5";

function um(valor: string | string[] | undefined): string | undefined {
  const v = Array.isArray(valor) ? valor[0] : valor;
  return v && v.length > 0 ? v : undefined;
}

function noite(valor: string | string[] | undefined): string | undefined {
  const v = um(valor);
  if (!v) return undefined;
  try {
    return comoNoite(v);
  } catch {
    return undefined;
  }
}

function inteiro(valor: string | string[] | undefined, padrao: number): number {
  const n = Number(um(valor));
  return Number.isInteger(n) && n >= 0 ? n : padrao;
}

/**
 * O desconto aceita meio por cento, então não passa por `inteiro`.
 *
 * Fora de 0–100 vira 0 em vez de recusar a cotação: um dedo escorregado no
 * número não deve apagar as datas que a recepção acabou de digitar.
 */
function percentual(valor: string | string[] | undefined): number {
  const n = Number(um(valor));
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : 0;
}

/**
 * Formulário e cotação juntos, como no simulador.
 *
 * O formulário lê `searchParams` para manter as datas depois de cotar, e ler
 * a requisição é o que impede a pré-renderização — então ele entra aqui
 * dentro do Suspense junto com o resultado, em vez de ficar no shell.
 */
async function Conteudo({
  searchParams,
}: {
  searchParams: PageProps<"/painel/reservas/nova">["searchParams"];
}) {
  // Ler o relógio numa página pré-renderizável exige `connection()` antes:
  // sem isto "hoje" congelaria no dia do deploy, e o calendário abriria no mês
  // errado meses depois. O Suspense que já envolve este componente é a outra
  // metade da regra.
  await connection();

  const q = await searchParams;

  const entrada = noite(q.entrada);
  const saida = noite(q.saida);
  const adultos = inteiro(q.adultos, 2);
  const criancas = inteiro(q.criancas, 0);
  const desconto = percentual(q.desconto);
  const solicitacaoId = um(q.solicitacao);
  const hoje = hojeNaPropriedade(env.TZ_PROPRIEDADE);

  const pedido: Pedido | null =
    entrada && saida
      ? { entrada, saida, adultos, criancas, desconto, solicitacaoId }
      : null;

  return (
    <>
      {/* Por GET: a cotação fica na URL, dá para recarregar e mandar o link
          para um colega conferir antes de fechar. */}
      <form className="mt-8 grid gap-4 sm:grid-cols-5">
        {solicitacaoId && (
          <input type="hidden" name="solicitacao" value={solicitacaoId} />
        )}
        {/* Ocupa a largura dos dois campos que substituiu: o seletor abre um
            calendário e preenche `entrada` e `saida` de uma vez. Aqui não há
            `aPartirDe` — a recepção lança reserva de hóspede que já chegou. */}
        <SeletorDePeriodo
          entrada={entrada}
          saida={saida}
          hoje={hoje}
          obrigatorio
          className="sm:col-span-2"
        />
        <div>
          <label htmlFor="adultos" className="block text-sm font-medium">
            Adultos
          </label>
          <input
            id="adultos"
            name="adultos"
            type="number"
            min={1}
            max={30}
            defaultValue={adultos}
            className={CAMPO}
          />
        </div>
        <div>
          <label htmlFor="criancas" className="block text-sm font-medium">
            Crianças
            <span className="ml-1 font-normal text-tinta-suave">(5 a 9)</span>
          </label>
          <input
            id="criancas"
            name="criancas"
            type="number"
            min={0}
            max={30}
            defaultValue={criancas}
            className={CAMPO}
          />
        </div>
        {/*
          O desconto cota JUNTO, e não lá embaixo com o cadastro do hóspede.

          Ele estava no formulário de confirmar, depois da tabela de valores.
          Quem atende por telefone precisa dizer quanto fica COM o desconto
          antes de criar a reserva, e dali não dava: o número só aparecia
          depois de gravar. Aqui ele entra na conta antes, e a tabela abaixo
          mostra a linha.
        */}
        <div>
          <label htmlFor="desconto" className="block text-sm font-medium">
            Desconto (%)
          </label>
          <input
            id="desconto"
            name="desconto"
            type="number"
            min={0}
            max={100}
            step="0.5"
            defaultValue={desconto}
            className={CAMPO}
          />
        </div>
        <div className="sm:col-span-5">
          <button
            type="submit"
            className="rounded-full border border-borda px-7 py-3 font-medium transition-colors hover:border-vinho/40"
          >
            Cotar
          </button>
        </div>
      </form>

      {pedido ? (
        <Cotacao pedido={pedido} />
      ) : (
        <p className="mt-10 rounded-xl border border-borda bg-creme-fundo px-5 py-4 text-tinta-suave">
          Informe as datas e o número de pessoas para ver o preço e criar a
          reserva.
        </p>
      )}
    </>
  );
}

function Carregando() {
  return (
    <div className="mt-8 space-y-4" aria-hidden>
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="h-24 animate-pulse rounded-xl bg-creme-fundo" />
      ))}
    </div>
  );
}

export default function NovaReserva(props: PageProps<"/painel/reservas/nova">) {
  return (
    <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <h1 className="font-display text-4xl">Nova reserva</h1>
      <p className="mt-3 max-w-2xl text-tinta-suave">
        Cota com o mesmo motor do site e do simulador — se os três
        discordassem, o erro apareceria aqui.
      </p>

      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={props.searchParams} />
      </Suspense>
    </main>
  );
}
