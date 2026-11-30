import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { withTenant } from "@/db/tenant";
import { env } from "@/env";
import { formatarNoite, hojeNaPropriedade, somarDias } from "@/lib/data";
import { exigirSessao } from "@/lib/sessao";
import { podeNoModulo } from "@/modules/autenticacao";
import { trabalhoDoDia } from "@/modules/limpeza";

import { SemAcesso } from "../_componentes/SemAcesso";
import { Tarefa } from "./Tarefa";

export const metadata: Metadata = {
  title: "Limpeza",
  robots: { index: false, follow: false },
};

/** Quantos dias à frente a tela mostra. */
const DIAS = 4;

async function Conteudo() {
  const sessao = await exigirSessao();
  if (!podeNoModulo(sessao, "limpeza", "ver")) {
    return <SemAcesso modulo="limpeza" />;
  }

  /*
    Sem mês nem dia na URL, o padrão é HOJE — e "hoje" é leitura do relógio,
    que o prerender não pode fazer.

    É a mesma razão do calendário e da cotação do site. Aqui o `connection()`
    vem antes de `hojeNaPropriedade`, que é quem lê o relógio.
  */
  await connection();

  const hoje = hojeNaPropriedade(env.TZ_PROPRIEDADE);
  const podeEditar = podeNoModulo(sessao, "limpeza", "editar");

  const dias = await withTenant(sessao.anfitriaoId, async (tx) => {
    const resultado = [];
    for (let i = 0; i < DIAS; i += 1) {
      const dia = somarDias(hoje, i);
      resultado.push({ dia, tarefas: await trabalhoDoDia(tx, dia) });
    }
    return resultado;
  });

  const temTrabalho = dias.some((d) => d.tarefas.length > 0);

  return (
    <>
      {!temTrabalho && (
        <p className="mt-10 rounded-xl border border-borda bg-creme-fundo px-5 py-4 text-tinta-suave">
          Nada marcado para os próximos dias. Quando houver saída ou chegada, a
          tarefa aparece aqui sozinha.
        </p>
      )}

      {dias.map(({ dia, tarefas }) => {
        if (tarefas.length === 0) return null;
        const pendentes = tarefas.filter((t) => t.concluidaEm === null).length;

        return (
          <section key={dia} className="mt-10">
            <h2 className="font-display text-2xl">
              {dia === hoje ? "Hoje" : formatarNoite(dia)}
              {pendentes > 0 && (
                <span className="ml-3 rounded-full bg-vinho px-3 py-1 align-middle text-sm font-normal text-creme">
                  {pendentes}
                </span>
              )}
            </h2>
            {dia === hoje && (
              <p className="mt-1 text-sm text-tinta-suave">
                {formatarNoite(dia)}
              </p>
            )}

            <ul className="mt-4 space-y-3">
              {tarefas.map((t) => (
                <Tarefa
                  key={`${t.unidadeId}-${t.tipo}`}
                  unidadeId={t.unidadeId}
                  unidade={t.unidade}
                  data={t.data}
                  tipo={t.tipo}
                  pessoas={t.pessoas}
                  concluidaEm={t.concluidaEm ? t.concluidaEm.toISOString() : null}
                  concluidaPor={t.concluidaPor}
                  observacao={t.observacao}
                  podeEditar={podeEditar}
                />
              ))}
            </ul>
          </section>
        );
      })}

      {!podeEditar && temTrabalho && (
        <p className="mt-8 text-sm text-tinta-suave">
          Seu perfil acompanha a limpeza, mas não registra. Quem entra na casa é
          quem diz que ela está pronta.
        </p>
      )}
    </>
  );
}

function Carregando() {
  return (
    <div className="mt-10 space-y-3" aria-hidden>
      {Array.from({ length: 3 }).map((_, i) => (
        <div key={i} className="h-24 animate-pulse rounded-xl bg-creme-fundo" />
      ))}
    </div>
  );
}

export default function Limpeza() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <h1 className="font-display text-4xl">Limpeza</h1>
      <p className="mt-3 max-w-2xl leading-relaxed text-tinta-suave">
        O trabalho do dia, montado a partir das reservas. Saída pede limpeza
        completa e troca de enxoval; chegada pede a casa pronta antes do
        horário de entrada.
      </p>

      <Suspense fallback={<Carregando />}>
        <Conteudo />
      </Suspense>
    </main>
  );
}
