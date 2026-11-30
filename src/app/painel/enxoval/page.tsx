import type { Metadata } from "next";
import { Suspense } from "react";

import { withTenant } from "@/db/tenant";
import { exigirSessao } from "@/lib/sessao";
import { listarUnidadesAtivas } from "@/modules/anfitriao";
import { podeNoModulo } from "@/modules/autenticacao";
import {
  ROTULO_PECA,
  cobertura,
  comoCamas,
  contar,
  estoqueCompleto,
  kitDoQuarto,
  kitEmTexto,
  quartosDaUnidade,
} from "@/modules/enxoval";

import { SemAcesso } from "../_componentes/SemAcesso";
import { Camas, Contagem, NovoQuarto } from "./Formularios";

export const metadata: Metadata = {
  title: "Enxoval",
  robots: { index: false, follow: false },
};

async function Conteudo() {
  const sessao = await exigirSessao();
  if (!podeNoModulo(sessao, "enxoval", "ver")) {
    return <SemAcesso modulo="enxoval" />;
  }
  const podeEditar = podeNoModulo(sessao, "enxoval", "editar");

  const dados = await withTenant(sessao.anfitriaoId, async (tx) => {
    const unidades = await listarUnidadesAtivas(tx);
    const unidade = unidades[0];
    if (!unidade) return null;

    const quartos = await quartosDaUnidade(tx, unidade.id);
    // A lotação da casa é a soma das camas: é o pior caso, e é para o pior
    // caso que o armário tem de estar dimensionado.
    const lotacao = quartos.reduce(
      (n, q) => n + q.camasCasal * 2 + q.camasSolteiro,
      0,
    );

    return {
      unidade,
      quartos,
      lotacao,
      estoque: await estoqueCompleto(tx, sessao.anfitriaoId),
      conta: await cobertura(tx, sessao.anfitriaoId, unidade.id, lotacao),
    };
  });

  if (!dados) {
    return (
      <p className="mt-10 rounded-xl border border-borda bg-creme-fundo px-5 py-4 text-tinta-suave">
        Nenhuma unidade cadastrada ainda.
      </p>
    );
  }

  const { unidade, quartos, lotacao, estoque, conta } = dados;
  const camas = quartos.reduce((n, q) => n + q.camasCasal + q.camasSolteiro, 0);

  return (
    <>
      {/* A manchete é a COBERTURA, e não o tamanho do estoque: o que decide
          uma compra é quantas viradas o armário aguenta antes de depender da
          máquina de lavar. */}
      <section className="mt-10">
        <h2 className="font-display text-2xl">
          {quartos.length === 0
            ? "Nenhum quarto cadastrado"
            : conta.trocas === 0
              ? "O armário não fecha uma troca completa"
              : conta.trocas === 1
                ? "O armário cobre 1 troca completa"
                : `O armário cobre ${conta.trocas} trocas completas`}
        </h2>

        {quartos.length > 0 && (
          <p className="mt-2 max-w-prose leading-relaxed text-tinta-suave">
            {conta.trocas === 0 ? (
              <>
                Faltam peças para montar a casa inteira uma vez.{" "}
                {conta.gargalo && (
                  <>
                    O que falta primeiro é{" "}
                    <strong className="font-medium text-tinta">
                      {contar(conta.gargalo.peca, conta.gargalo.falta)}
                    </strong>
                    .
                  </>
                )}
              </>
            ) : (
              <>
                Numa saída e chegada no mesmo dia, o jogo que saiu da cama está
                sujo:{" "}
                {conta.trocas === 1
                  ? "com uma troca só, a casa depende de a lavagem ficar pronta no intervalo."
                  : "há folga para a virada sem esperar a máquina."}
                {conta.gargalo && (
                  <>
                    {" "}
                    Para a próxima troca inteira faltam{" "}
                    <strong className="font-medium text-tinta">
                      {contar(conta.gargalo.peca, conta.gargalo.falta)}
                    </strong>
                    .
                  </>
                )}
              </>
            )}
          </p>
        )}
      </section>

      <section className="mt-12">
        <h2 className="font-display text-2xl">Quartos</h2>
        <p className="mt-1 text-sm text-tinta-suave">
          {unidade.nome} · {quartos.length}{" "}
          {quartos.length === 1 ? "quarto" : "quartos"} · {camas}{" "}
          {camas === 1 ? "cama" : "camas"} · {lotacao} pessoas
        </p>

        {quartos.length === 0 ? (
          <p className="mt-4 rounded-xl border border-borda bg-creme-fundo px-5 py-4 text-tinta-suave">
            Nenhum quarto cadastrado. Sem as camas de cada quarto o sistema não
            sabe o que a governança deve levar na troca.
          </p>
        ) : (
          <ul className="mt-5 space-y-3">
            {quartos.map((q) => (
              <li
                key={q.id}
                className="rounded-xl border border-borda bg-creme-fundo px-5 py-4"
              >
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="font-medium">{q.nome}</span>
                  <span className="text-sm text-tinta-suave">
                    {q.camasCasal > 0 &&
                      `${q.camasCasal} ${q.camasCasal === 1 ? "cama de casal" : "camas de casal"}`}
                    {q.camasCasal > 0 && q.camasSolteiro > 0 && " · "}
                    {q.camasSolteiro > 0 &&
                      `${q.camasSolteiro} ${q.camasSolteiro === 1 ? "cama de solteiro" : "camas de solteiro"}`}
                  </span>
                  <span className="ml-auto shrink-0 text-sm text-tinta-suave">
                    {q.camasCasal * 2 + q.camasSolteiro} pessoas
                  </span>
                </div>
                <p className="mt-2 text-sm leading-relaxed">
                  {kitEmTexto(kitDoQuarto(comoCamas([q])[0]!))}
                </p>
                {podeEditar && (
                  <Camas
                    id={q.id}
                    nome={q.nome}
                    camasCasal={q.camasCasal}
                    camasSolteiro={q.camasSolteiro}
                    banheiros={q.banheiros}
                  />
                )}
              </li>
            ))}
          </ul>
        )}

        {podeEditar && <NovoQuarto unidadeId={unidade.id} />}
      </section>

      <section className="mt-12">
        <h2 className="font-display text-2xl">No armário</h2>
        <p className="mt-1 max-w-prose text-sm leading-relaxed text-tinta-suave">
          Contagem, não movimentação: abra o armário, conte e escreva quantas
          são. O número anterior fica na auditoria — é ele que mostra a peça
          que está sumindo.
        </p>

        <ul className="mt-5 divide-y divide-borda rounded-xl border border-borda px-5">
          {estoque.map((e) => {
            const precisa =
              conta.porTroca.find((p) => p.peca === e.peca)?.quantidade ?? 0;
            return (
              <li
                key={e.peca}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 text-sm"
              >
                <span>
                  {ROTULO_PECA[e.peca]}
                  {precisa > 0 && (
                    <span className="ml-2 text-xs text-tinta-suave">
                      {precisa} por troca
                    </span>
                  )}
                  {precisa === 0 && (
                    <span className="ml-2 text-xs text-tinta-suave">
                      não entra na troca desta casa
                    </span>
                  )}
                </span>
                {podeEditar ? (
                  <Contagem
                    peca={e.peca}
                    quantidade={e.quantidade}
                    onde={e.onde}
                  />
                ) : (
                  <span className="tabular-nums">
                    {e.quantidade}
                    {e.onde && (
                      <span className="ml-2 text-xs text-tinta-suave">
                        {e.onde}
                      </span>
                    )}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {conta.porTroca.length > 0 && (
        <section className="mt-12">
          <h2 className="font-display text-2xl">Uma troca completa</h2>
          <p className="mt-1 text-sm text-tinta-suave">
            Com a casa cheia ({lotacao} pessoas). É a lista de compras.
          </p>
          <ul className="mt-5 divide-y divide-borda rounded-xl border border-borda px-5">
            {conta.porTroca.map((p) => (
              <li
                key={p.peca}
                className="flex items-baseline justify-between gap-4 py-2.5 text-sm"
              >
                <span>{ROTULO_PECA[p.peca]}</span>
                <span className="shrink-0 tabular-nums">{p.quantidade}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!podeEditar && (
        <p className="mt-8 text-sm text-tinta-suave">
          Seu perfil acompanha o enxoval, mas não altera o cadastro nem a
          contagem.
        </p>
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

export default function Enxoval() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <h1 className="font-display text-4xl">Enxoval</h1>
      <p className="mt-3 max-w-2xl leading-relaxed text-tinta-suave">
        O que vai para cada cama, e quanto a casa tem no armário. O kit é
        calculado das camas de cada quarto — mude uma cama e o kit muda com
        ela.
      </p>

      <Suspense fallback={<Carregando />}>
        <Conteudo />
      </Suspense>
    </main>
  );
}
