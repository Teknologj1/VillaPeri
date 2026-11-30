import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { withTenant } from "@/db/tenant";
import { env } from "@/env";
import {
  fimDoMes,
  formatarNoite,
  hojeNaPropriedade,
  inicioDoMes,
} from "@/lib/data";
import { formatarReais } from "@/lib/dinheiro";
import { exigirSessao } from "@/lib/sessao";
import { podeNoModulo } from "@/modules/autenticacao";
import { ROTULO_CATEGORIA, listarDespesas } from "@/modules/despesas";
import { fechamentoDoMes } from "@/modules/relatorios";

import { SemAcesso } from "../_componentes/SemAcesso";

export const metadata: Metadata = {
  title: "Relatórios",
  robots: { index: false, follow: false },
};

const ROTULO_CANAL: Record<string, string> = {
  site: "Site",
  riia: "RIIA (WhatsApp)",
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  indicacao: "Indicação",
  balcao: "Balcão",
  airbnb: "Airbnb",
  marketplace: "Marketplace",
};

const ROTULO_TIPO: Record<string, string> = {
  sinal: "Sinal",
  saldo: "Saldo",
  extra: "Extras",
  reembolso: "Reembolso",
};

const ROTULO_METODO: Record<string, string> = {
  pix: "Pix",
  cartao: "Cartão",
  dinheiro: "Dinheiro",
  transferencia: "Transferência",
  boleto: "Boleto",
  outro: "Outro",
};

function Linha({
  rotulo,
  valor,
  nota,
  forte,
}: {
  rotulo: string;
  valor: string;
  nota?: string;
  forte?: boolean;
}) {
  return (
    <li className="flex items-baseline justify-between gap-4 py-2.5 text-sm">
      <span>
        {rotulo}
        {nota && <span className="ml-2 text-xs text-tinta-suave">{nota}</span>}
      </span>
      <span className={`shrink-0 tabular-nums ${forte ? "font-medium" : ""}`}>
        {valor}
      </span>
    </li>
  );
}

async function Conteudo({
  searchParams,
}: {
  searchParams: PageProps<"/painel/relatorios">["searchParams"];
}) {
  const sessao = await exigirSessao();
  if (!podeNoModulo(sessao, "relatorios", "ver")) {
    return <SemAcesso modulo="relatórios" />;
  }

  // "O mês corrente" é leitura do relógio, que o prerender não pode fazer.
  await connection();

  const q = await searchParams;
  const hoje = hojeNaPropriedade(env.TZ_PROPRIEDADE);
  const pedido = Array.isArray(q.mes) ? q.mes[0] : q.mes;
  const base = /^\d{4}-\d{2}$/.test(pedido ?? "") ? `${pedido}-01` : hoje;
  const de = inicioDoMes(base);
  const ate = fimDoMes(base);

  const { f, despesas } = await withTenant(sessao.anfitriaoId, async (tx) => ({
    f: await fechamentoDoMes(tx, de, ate),
    despesas: await listarDespesas(tx, { de, ate }),
  }));

  const taxa =
    f.ocupacao.taxa === null
      ? "—"
      : `${Math.round(f.ocupacao.taxa * 100)}%`;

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
        <a
          href={`/painel/relatorios/fechamento?mes=${de.slice(0, 7)}`}
          className="rounded-full border border-borda px-5 py-2.5 text-sm font-medium transition-colors hover:border-vinho/40"
        >
          Baixar em PDF
        </a>
      </form>

      {/* A manchete é o CAIXA: o que entrou na conta no mês, que é o número
          que bate com o extrato. */}
      <section className="mt-10">
        <h2 className="font-display text-2xl">
          {f.caixa.liquidoCentavos === 0 && f.caixa.entrouCentavos === 0
            ? "Nada entrou neste mês"
            : formatarReais(f.caixa.liquidoCentavos)}
        </h2>
        <p className="mt-1 text-sm text-tinta-suave">
          entrou na conta entre {formatarNoite(de)} e {formatarNoite(ate)}
          {f.caixa.devolvidoCentavos > 0 && (
            <>
              {" "}
              · já descontados {formatarReais(f.caixa.devolvidoCentavos)}{" "}
              devolvidos
            </>
          )}
        </p>

        {f.caixa.porTipo.length > 0 && (
          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            <ul className="divide-y divide-borda rounded-xl border border-borda px-5">
              {f.caixa.porTipo.map((t) => (
                <Linha
                  key={t.tipo}
                  rotulo={ROTULO_TIPO[t.tipo] ?? t.tipo}
                  nota={`${t.lancamentos} ${t.lancamentos === 1 ? "lançamento" : "lançamentos"}`}
                  valor={formatarReais(t.totalCentavos)}
                />
              ))}
            </ul>
            <ul className="divide-y divide-borda rounded-xl border border-borda px-5">
              {f.caixa.porMetodo.map((m) => (
                <Linha
                  key={m.metodo}
                  rotulo={ROTULO_METODO[m.metodo] ?? m.metodo}
                  valor={formatarReais(m.totalCentavos)}
                />
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className="mt-12">
        <h2 className="font-display text-2xl">Resultado</h2>
        <ul className="mt-5 divide-y divide-borda rounded-xl border border-borda px-5">
          <Linha
            rotulo="Entrou no caixa"
            valor={formatarReais(f.caixa.liquidoCentavos)}
          />
          <Linha
            rotulo="Despesas"
            nota={`${f.despesas.porCategoria.length} ${f.despesas.porCategoria.length === 1 ? "categoria" : "categorias"}`}
            valor={`− ${formatarReais(f.despesas.totalCentavos)}`}
          />
          <Linha
            rotulo="Sobrou"
            valor={formatarReais(f.resultadoCentavos)}
            forte
          />
        </ul>

        {f.despesas.porCategoria.length > 0 && (
          <ul className="mt-4 divide-y divide-borda rounded-xl border border-borda px-5">
            {f.despesas.porCategoria.map((c) => (
              <Linha
                key={c.categoria}
                rotulo={ROTULO_CATEGORIA[c.categoria]}
                nota={`${c.lancamentos} ${c.lancamentos === 1 ? "lançamento" : "lançamentos"}`}
                valor={formatarReais(c.totalCentavos)}
              />
            ))}
          </ul>
        )}
      </section>

      <section className="mt-12">
        <h2 className="font-display text-2xl">A casa no mês</h2>
        <ul className="mt-5 divide-y divide-borda rounded-xl border border-borda px-5">
          <Linha
            rotulo="Ocupação"
            nota={
              f.ocupacao.noitesForaDeVenda > 0
                ? `${f.ocupacao.noitesVendidas} de ${f.ocupacao.noitesAVenda} noites à venda · ${f.ocupacao.noitesForaDeVenda} fechadas`
                : `${f.ocupacao.noitesVendidas} de ${f.ocupacao.noitesAVenda} noites`
            }
            valor={taxa}
            forte
          />
          <Linha
            rotulo="Diária média"
            valor={
              f.hospedagem.diariaMediaCentavos === null
                ? "—"
                : formatarReais(f.hospedagem.diariaMediaCentavos)
            }
          />
          <Linha
            rotulo="Receita das noites dormidas"
            nota="pela data da estadia"
            valor={formatarReais(f.hospedagem.receitaCentavos)}
          />
          <Linha
            rotulo="Reservas que renderam noite"
            valor={String(f.hospedagem.reservas)}
          />
        </ul>

        {/* A primeira pergunta de quem olha os dois números juntos. */}
        <p className="mt-4 max-w-prose text-sm leading-relaxed text-tinta-suave">
          O caixa e a receita das noites não batem, e não é erro: o caixa conta
          o dinheiro no dia em que entrou, e a receita das noites conta cada
          noite no mês em que foi dormida. Um sinal de réveillon pago em
          outubro aparece no caixa de outubro e na receita de dezembro.
        </p>
      </section>

      {f.canais.length > 0 && (
        <section className="mt-12">
          <h2 className="font-display text-2xl">De onde vieram</h2>
          <ul className="mt-5 divide-y divide-borda rounded-xl border border-borda px-5">
            {f.canais.map((c) => (
              <Linha
                key={c.canal}
                rotulo={ROTULO_CANAL[c.canal] ?? c.canal}
                nota={`${c.reservas} ${c.reservas === 1 ? "reserva" : "reservas"} · ${c.noites} ${c.noites === 1 ? "noite" : "noites"}`}
                valor={formatarReais(c.receitaCentavos)}
              />
            ))}
          </ul>
        </section>
      )}

      {despesas.length > 0 && (
        <section className="mt-12">
          <h2 className="font-display text-2xl">Despesas do mês</h2>
          <ul className="mt-5 divide-y divide-borda rounded-xl border border-borda px-5">
            {despesas.map((d) => (
              <Linha
                key={d.id}
                rotulo={d.descricao}
                nota={`${formatarNoite(d.data)} · ${ROTULO_CATEGORIA[d.categoria]}`}
                valor={
                  d.valorCentavos < 0
                    ? `− ${formatarReais(Math.abs(d.valorCentavos))}`
                    : formatarReais(d.valorCentavos)
                }
              />
            ))}
          </ul>
        </section>
      )}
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

export default function Relatorios(props: PageProps<"/painel/relatorios">) {
  return (
    <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <h1 className="font-display text-4xl">Relatórios</h1>
      <p className="mt-3 max-w-2xl leading-relaxed text-tinta-suave">
        O fechamento de um mês: quanto entrou, quanto saiu, o que sobrou, e
        como a casa se saiu. Os números são sempre os de agora — corrigir um
        lançamento de um mês passado muda o relatório daquele mês na hora.
      </p>

      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={props.searchParams} />
      </Suspense>
    </main>
  );
}
