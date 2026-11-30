import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { withTenant } from "@/db/tenant";
import { formatarNoite } from "@/lib/data";
import { formatarReais } from "@/lib/dinheiro";
import { exigirSessao } from "@/lib/sessao";
import { formatarTelefone } from "@/lib/telefone";
import { podeNoModulo } from "@/modules/autenticacao";
import { notificacoesDe } from "@/modules/notificacoes";
import {
  ROTULO_STATUS_SOLICITACAO,
  type StatusSolicitacao,
  listarSolicitacoes,
  separarObservacao,
} from "@/modules/reservas";

import { SemAcesso } from "../_componentes/SemAcesso";
import { Descartar, Mover } from "./Formularios";

export const metadata: Metadata = {
  title: "Pedidos do site",
  robots: { index: false, follow: false },
};

const ROTULO_ORIGEM: Record<string, string> = {
  site: "site",
  riia: "RIIA",
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  indicacao: "indicação",
  balcao: "balcão",
};

/** A cor do selo de status, pelo que ele pede de quem olha. */
const COR_STATUS: Record<StatusSolicitacao, string> = {
  nova: "bg-vinho/10 text-vinho",
  respondida: "bg-dourado/25",
  convertida: "bg-mata/10 text-mata",
  descartada: "bg-tinta-suave/10 text-tinta-suave",
};

async function Conteudo({
  searchParams,
}: {
  searchParams: PageProps<"/painel/pedidos">["searchParams"];
}) {
  const sessao = await exigirSessao();
  if (!podeNoModulo(sessao, "reservas", "ver")) {
    return <SemAcesso modulo="reservas" />;
  }

  const q = await searchParams;
  const verTodos = (Array.isArray(q.ver) ? q.ver[0] : q.ver) === "todos";

  const { pedidos, avisos } = await withTenant(sessao.anfitriaoId, async (tx) => {
    const lista = await listarSolicitacoes(tx, !verTodos);
    /*
      O estado do aviso que saiu (ou não saiu) de cada pedido.

      Existe porque a falha era INVISÍVEL: o descarte dizia "pedido
      descartado", a mensagem ficava parada na fila, e não havia nada na tela
      que dissesse isso. Quem descartou foi embora achando que o hóspede
      tinha sido avisado.
    */
    const porPedido = new Map<string, Awaited<ReturnType<typeof notificacoesDe>>>();
    for (const p of lista) {
      const ns = await notificacoesDe(tx, "solicitacao", p.id);
      if (ns.length > 0) porPedido.set(p.id, ns);
    }
    return { pedidos: lista, avisos: porPedido };
  });

  const podeCriar = podeNoModulo(sessao, "reservas", "lancar");
  const podeMover = podeNoModulo(sessao, "reservas", "editar");

  /* Um pedido descartado não pode simplesmente sumir: sem este alternador,
     descartar seria apagar, e não haveria como conferir o que foi recusado
     nem desfazer um engano. */
  const alternador = (
    <p className="mt-6 text-sm">
      <Link
        href={verTodos ? "/painel/pedidos" : "/painel/pedidos?ver=todos"}
        className="text-tinta-suave underline underline-offset-4 hover:text-vinho"
      >
        {verTodos
          ? "Ver só os que esperam resposta"
          : "Ver também os já fechados"}
      </Link>
    </p>
  );

  if (pedidos.length === 0) {
    return (
      <>
        <p className="mt-8 rounded-xl border border-borda bg-creme-fundo px-5 py-4 text-tinta-suave">
          {verTodos ? "Nenhum pedido até agora." : "Nenhum pedido esperando resposta."}
        </p>
        {alternador}
      </>
    );
  }

  return (
    <>
    <ul className="mt-8 space-y-4">
      {pedidos.map((p) => {
        const parametros = new URLSearchParams({
          entrada: p.entrada,
          saida: p.saida,
          adultos: String(p.adultos),
          criancas: String(p.criancas),
          solicitacao: p.id,
        });

        return (
          <li
            key={p.id}
            className="rounded-xl border border-borda bg-creme-fundo px-5 py-4"
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <span className="font-medium">{p.nome}</span>
              <span
                className={`rounded-full px-3 py-1 text-xs ${COR_STATUS[p.status as StatusSolicitacao]}`}
              >
                {ROTULO_STATUS_SOLICITACAO[p.status as StatusSolicitacao]}
              </span>
              <span className="text-xs text-tinta-suave">
                por {ROTULO_ORIGEM[p.origem] ?? p.origem}
              </span>
              <span className="ml-auto font-mono text-xs text-tinta-suave">
                {p.codigo}
              </span>
            </div>

            <div className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm text-tinta-suave">
              <span>
                {formatarNoite(p.entrada, false)} a {formatarNoite(p.saida)}
              </span>
              <span>
                {p.adultos + p.criancas}{" "}
                {p.adultos + p.criancas === 1 ? "pessoa" : "pessoas"}
              </span>
              {p.totalCotadoCentavos !== null && (
                <span>cotado em {formatarReais(p.totalCotadoCentavos)}</span>
              )}
            </div>

            {/* Duas vozes, separadas: entre aspas só o que o hóspede
                escreveu. A nota da recepção dentro das aspas dele punha na
                boca de quem pediu o que a casa anotou. */}
            {(() => {
              const { doHospede, dasNotas } = separarObservacao(p.observacao);
              return (
                <>
                  {doHospede && (
                    <p className="mt-3 leading-relaxed">“{doHospede}”</p>
                  )}
                  {dasNotas.map((nota, i) => (
                    <p
                      key={i}
                      className="mt-2 text-sm leading-relaxed text-tinta-suave"
                    >
                      <span className="tracking-wide uppercase">
                        Nota da casa
                      </span>{" "}
                      · {nota}
                    </p>
                  ))}
                </>
              );
            })()}

            <div className="mt-4 flex flex-wrap items-center gap-3">
              {p.telefone && (
                <a
                  href={`https://wa.me/${p.telefone.replace(/\D/g, "")}`}
                  className="rounded-full border border-borda px-5 py-2 text-sm font-medium transition-colors hover:border-vinho/40"
                >
                  WhatsApp {formatarTelefone(p.telefone)}
                </a>
              )}
              {podeCriar && p.status !== "descartada" && (
                <Link
                  href={`/painel/reservas/nova?${parametros}`}
                  className="rounded-full bg-vinho px-5 py-2 text-sm font-medium text-creme transition-colors hover:bg-vinho-escuro"
                >
                  Criar reserva
                </Link>
              )}

              {podeMover && p.status === "nova" && (
                <Mover id={p.id} status="respondida" texto="Já respondi" />
              )}
              {podeMover && p.status === "descartada" && (
                <Mover id={p.id} status="nova" texto="Reabrir" destaque />
              )}
            </div>

            {(() => {
              const ns = (avisos.get(p.id) ?? []).filter(
                (x) => x.paraQuem === "hospede",
              );
              if (ns.length === 0) return null;

              const enviadas = ns.filter((x) => x.status === "enviada");
              const presas = ns.filter((x) => x.status !== "enviada");
              const erro = presas.find((x) => x.ultimoErro)?.ultimoErro;

              return (
                <p
                  className={`mt-3 rounded-lg px-4 py-2.5 text-sm leading-relaxed ${
                    presas.length === 0
                      ? "bg-mata/5 text-mata"
                      : "border border-dourado/40 bg-dourado/10"
                  }`}
                >
                  {presas.length === 0
                    ? `Aviso entregue a quem pediu, por ${enviadas
                        .map((x) => (x.canal === "email" ? "e-mail" : "WhatsApp"))
                        .join(" e ")}.`
                    : `Aviso AINDA NA FILA (${presas
                        .map((x) => (x.canal === "email" ? "e-mail" : "WhatsApp"))
                        .join(" e ")}). Quem pediu não recebeu.`}
                  {erro && (
                    <span className="mt-1 block text-xs text-tinta-suave">
                      {erro}
                    </span>
                  )}
                </p>
              );
            })()}

            {podeMover &&
              (p.status === "nova" || p.status === "respondida") && (
                <Descartar
                  id={p.id}
                  canais={[
                    ...(p.telefone ? ["WhatsApp"] : []),
                    ...(p.email ? ["e-mail"] : []),
                  ]}
                />
              )}
          </li>
        );
      })}
    </ul>
    {alternador}
    {!podeMover && (
      <p className="mt-4 max-w-prose text-sm leading-relaxed text-tinta-suave">
        Seu perfil acompanha os pedidos, mas não os responde nem os descarta.
      </p>
    )}
    </>
  );
}

function Carregando() {
  return (
    <div className="mt-8 space-y-4" aria-hidden>
      {Array.from({ length: 3 }).map((_, i) => (
        <div key={i} className="h-36 animate-pulse rounded-xl bg-creme-fundo" />
      ))}
    </div>
  );
}

export default function Pedidos(props: PageProps<"/painel/pedidos">) {
  return (
    <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <h1 className="font-display text-4xl">Pedidos do site</h1>
      <p className="mt-3 max-w-2xl leading-relaxed text-tinta-suave">
        Um pedido NÃO segura as noites — foi decisão da especificação, para que
        um formulário aberto não trave o calendário. Confira a data e crie a
        reserva, que aí sim segura.
      </p>

      <Suspense fallback={<Carregando />}>
        <Conteudo searchParams={props.searchParams} />
      </Suspense>
    </main>
  );
}
