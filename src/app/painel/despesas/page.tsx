import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { withTenant } from "@/db/tenant";
import { env } from "@/env";
import { formatarNoite, hojeNaPropriedade } from "@/lib/data";
import { formatarReais } from "@/lib/dinheiro";
import { exigirSessao } from "@/lib/sessao";
import { podeNoModulo } from "@/modules/autenticacao";
import {
  ROTULO_CATEGORIA,
  listarDespesas,
  totaisPorCategoria,
} from "@/modules/despesas";

import { SemAcesso } from "../_componentes/SemAcesso";
import { Corrigir, NovaDespesa } from "./Formularios";

export const metadata: Metadata = {
  title: "Despesas",
  robots: { index: false, follow: false },
};

/** O primeiro dia do mês de uma data. */
function inicioDoMes(dia: string): string {
  return `${dia.slice(0, 7)}-01`;
}

/** O último dia do mês de uma data, sem passar por `Date` com fuso. */
function fimDoMes(dia: string): string {
  const [ano, mes] = dia.split("-").map(Number);
  const ultimo = new Date(Date.UTC(ano!, mes!, 0)).getUTCDate();
  return `${dia.slice(0, 7)}-${String(ultimo).padStart(2, "0")}`;
}

async function Conteudo({
  searchParams,
}: {
  searchParams: PageProps<"/painel/despesas">["searchParams"];
}) {
  const sessao = await exigirSessao();
  if (!podeNoModulo(sessao, "despesas", "ver")) {
    return <SemAcesso modulo="despesas" />;
  }

  // "O mês corrente" é leitura do relógio, que o prerender não pode fazer.
  await connection();

  const q = await searchParams;
  const hoje = hojeNaPropriedade(env.TZ_PROPRIEDADE);
  const pedido = Array.isArray(q.mes) ? q.mes[0] : q.mes;
  const base = /^\d{4}-\d{2}$/.test(pedido ?? "") ? `${pedido}-01` : hoje;

  const de = inicioDoMes(base);
  const ate = fimDoMes(base);

  const { despesas, totais } = await withTenant(
    sessao.anfitriaoId,
    async (tx) => ({
      despesas: await listarDespesas(tx, { de, ate }),
      totais: await totaisPorCategoria(tx, de, ate),
    }),
  );

  const podeLancar = podeNoModulo(sessao, "despesas", "lancar");
  const podeEditar = podeNoModulo(sessao, "despesas", "editar");

  return (
    <>
      <form className="mt-8 flex flex-wrap items-end gap-3">
        <div>
          <label
            htmlFor="mes"
            className="block text-xs tracking-wide text-tinta-suave uppercase"
          >
            Mês
          </label>
          <input
            id="mes"
            name="mes"
            type="month"
            defaultValue={de.slice(0, 7)}
            className="mt-1 rounded-lg border border-borda bg-creme px-3 py-2 text-sm"
          />
        </div>
        <button
          type="submit"
          className="rounded-full border border-borda px-5 py-2.5 text-sm font-medium transition-colors hover:border-vinho/40"
        >
          Ver
        </button>
      </form>

      <section className="mt-10">
        <h2 className="font-display text-2xl">
          {totais.totalCentavos === 0
            ? "Nada lançado neste mês"
            : formatarReais(totais.totalCentavos)}
        </h2>
        {totais.totalCentavos !== 0 && (
          <p className="mt-1 text-sm text-tinta-suave">
            {despesas.length}{" "}
            {despesas.length === 1 ? "lançamento" : "lançamentos"} entre{" "}
            {formatarNoite(de)} e {formatarNoite(ate)}
          </p>
        )}

        {totais.porCategoria.length > 0 && (
          <ul className="mt-5 divide-y divide-borda rounded-xl border border-borda px-5">
            {totais.porCategoria.map((c) => (
              <li
                key={c.categoria}
                className="flex items-baseline justify-between gap-4 py-2.5 text-sm"
              >
                <span>
                  {ROTULO_CATEGORIA[c.categoria]}
                  <span className="ml-2 text-xs text-tinta-suave">
                    {c.lancamentos}{" "}
                    {c.lancamentos === 1 ? "lançamento" : "lançamentos"}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums">
                  {formatarReais(c.totalCentavos)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {podeLancar && (
        <section className="mt-12">
          <h2 className="font-display text-2xl">Lançar</h2>
          <div className="mt-5">
            <NovaDespesa hoje={hoje} />
          </div>
        </section>
      )}

      <section className="mt-12">
        <h2 className="font-display text-2xl">Lançamentos</h2>

        {despesas.length === 0 ? (
          <p className="mt-4 rounded-xl border border-borda bg-creme-fundo px-5 py-4 text-tinta-suave">
            Nenhuma despesa neste mês.
          </p>
        ) : (
          <ul className="mt-5 space-y-3">
            {despesas.map((d) => (
              <li
                key={d.id}
                className="rounded-xl border border-borda bg-creme-fundo px-5 py-4"
              >
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="font-medium">{d.descricao}</span>
                  <span className="rounded-full bg-vinho/10 px-3 py-0.5 text-xs text-vinho">
                    {ROTULO_CATEGORIA[d.categoria]}
                  </span>
                  <span
                    className={`ml-auto shrink-0 tabular-nums ${
                      d.valorCentavos < 0 ? "text-mata" : ""
                    }`}
                  >
                    {d.valorCentavos < 0 && "− "}
                    {formatarReais(Math.abs(d.valorCentavos))}
                  </span>
                </div>
                <p className="mt-1 text-sm text-tinta-suave">
                  {formatarNoite(d.data)}
                  {d.fornecedor && ` · ${d.fornecedor}`}
                  {d.lancadaPor && ` · lançado por ${d.lancadaPor}`}
                  {d.valorCentavos < 0 && " · devolução"}
                </p>
                {d.observacao && (
                  <p className="mt-2 text-sm leading-relaxed">{d.observacao}</p>
                )}

                {podeEditar && (
                  <Corrigir
                    id={d.id}
                    descricao={d.descricao}
                    categoria={d.categoria}
                    devolucao={d.valorCentavos < 0}
                    valor={(Math.abs(d.valorCentavos) / 100)
                      .toFixed(2)
                      .replace(".", ",")}
                  />
                )}
              </li>
            ))}
          </ul>
        )}

        {podeLancar && !podeEditar && (
          <p className="mt-6 max-w-prose text-sm leading-relaxed text-tinta-suave">
            Seu perfil lança despesas, mas não corrige nem apaga as que já
            foram lançadas. Se errou alguma, peça ao gerente ou ao financeiro —
            a correção fica registrada com o valor anterior.
          </p>
        )}
      </section>
    </>
  );
}

function Carregando() {
  return (
    <div className="mt-10 space-y-4" aria-hidden>
      {Array.from({ length: 3 }).map((_, i) => (
        <div key={i} className="h-24 animate-pulse rounded-xl bg-creme-fundo" />
      ))}
    </div>
  );
}

export default function Despesas(props: PageProps<"/painel/despesas">) {
  return (
    <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <h1 className="font-display text-4xl">Despesas</h1>
      <p className="mt-3 max-w-2xl leading-relaxed text-tinta-suave">
        O que a casa gastou, por mês e por categoria. Devolução de fornecedor
        entra com sinal negativo e abate o custo, em vez de somar.
      </p>

      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={props.searchParams} />
      </Suspense>
    </main>
  );
}
