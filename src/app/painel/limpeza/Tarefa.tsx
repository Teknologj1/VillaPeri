"use client";

import { useActionState } from "react";

import { type EstadoDaLimpeza, marcarLimpeza } from "./acoes";

const ROTULO: Record<string, { titulo: string; o_que: string }> = {
  saida: {
    titulo: "Saída",
    o_que: "Limpeza completa e troca de todo o enxoval.",
  },
  chegada: {
    titulo: "Chegada",
    o_que: "Conferir que a casa está pronta antes do horário de entrada.",
  },
  periodica: {
    titulo: "Manutenção",
    o_que: "Casa vazia: manutenção da limpeza.",
  },
  avulsa: { titulo: "Avulsa", o_que: "Tarefa acrescentada à mão." },
};

export function Tarefa({
  unidadeId,
  unidade,
  data,
  tipo,
  pessoas,
  kit,
  concluidaEm,
  concluidaPor,
  observacao,
  podeEditar,
}: {
  unidadeId: string;
  unidade: string;
  data: string;
  tipo: string;
  pessoas: number | null;
  /**
   * O que levar, já em texto, calculado no servidor a partir das camas de
   * cada quarto. Chega pronto porque a composição dos dois módulos é da
   * PÁGINA: `limpeza` não importa `enxoval`, para os dois seguirem
   * independentes.
   */
  kit: { destino: string; texto: string }[] | null;
  concluidaEm: string | null;
  concluidaPor: string | null;
  observacao: string | null;
  podeEditar: boolean;
}) {
  const [estado, agir, pendente] = useActionState<EstadoDaLimpeza, FormData>(
    marcarLimpeza,
    null,
  );

  const r = ROTULO[tipo] ?? { titulo: tipo, o_que: "" };
  const feita = concluidaEm !== null;

  return (
    <li
      className={`rounded-xl border px-5 py-4 ${
        feita ? "border-mata/30 bg-mata/5" : "border-borda bg-creme-fundo"
      }`}
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-medium">{unidade}</span>
        <span
          className={`rounded-full px-3 py-0.5 text-sm ${
            feita ? "bg-mata/10 text-mata" : "bg-vinho/10 text-vinho"
          }`}
        >
          {r.titulo}
        </span>
        {pessoas !== null && (
          // A contagem de pessoas é o que dimensiona o enxoval. É também tudo
          // o que esta tela sabe sobre quem esteve na casa — nome, telefone e
          // valores não chegam aqui.
          <span className="text-sm text-tinta-suave">
            {pessoas} {pessoas === 1 ? "pessoa" : "pessoas"}
          </span>
        )}
        {feita && (
          <span className="ml-auto text-sm text-mata">
            feito
            {concluidaPor ? ` por ${concluidaPor}` : ""}
          </span>
        )}
      </div>

      {r.o_que && (
        <p className="mt-1.5 text-sm leading-relaxed text-tinta-suave">
          {r.o_que}
        </p>
      )}

      {kit && kit.length > 0 && (
        <ul className="mt-3 space-y-1.5 rounded-lg border border-borda bg-creme px-4 py-3">
          {kit.map((k) => (
            <li key={k.destino} className="text-sm leading-relaxed">
              <span className="font-medium">{k.destino}</span>
              <span className="text-tinta-suave"> · {k.texto}</span>
            </li>
          ))}
        </ul>
      )}

      {observacao && (
        <p className="mt-3 rounded-lg border border-dourado/40 bg-dourado/10 px-4 py-2.5 text-sm leading-relaxed">
          {observacao}
        </p>
      )}

      {estado?.erro && (
        <p role="alert" className="mt-3 text-sm text-vinho">
          {estado.erro}
        </p>
      )}

      {podeEditar && (
        <form action={agir} className="mt-3 flex flex-wrap items-end gap-3">
          <input type="hidden" name="unidadeId" value={unidadeId} />
          <input type="hidden" name="data" value={data} />
          <input type="hidden" name="tipo" value={tipo} />
          <input type="hidden" name="concluida" value={feita ? "nao" : "sim"} />

          {!feita && (
            <div className="min-w-55 flex-1">
              <label
                htmlFor={`obs-${unidadeId}-${tipo}`}
                className="block text-xs tracking-wide text-tinta-suave uppercase"
              >
                Alguma coisa para avisar?
              </label>
              <input
                id={`obs-${unidadeId}-${tipo}`}
                name="observacao"
                maxLength={500}
                placeholder="item faltando, algo quebrado…"
                defaultValue={observacao ?? ""}
                className="mt-1 w-full rounded-lg border border-borda bg-creme px-3 py-2 text-sm"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={pendente}
            className={`rounded-full px-5 py-2.5 text-sm font-medium transition-colors disabled:opacity-50 ${
              feita
                ? "border border-borda hover:border-vinho/40"
                : "bg-vinho text-creme hover:bg-vinho-escuro"
            }`}
          >
            {pendente ? "Salvando…" : feita ? "Reabrir" : "Marcar como feito"}
          </button>
        </form>
      )}
    </li>
  );
}
