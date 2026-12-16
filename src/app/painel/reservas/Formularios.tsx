"use client";

import { useActionState } from "react";

import { type EstadoDoPedido, mover } from "./acoes";

function Recado({ estado }: { estado: EstadoDoPedido }) {
  if (!estado) return null;
  if (estado.erro) {
    return (
      <p
        role="alert"
        className="mt-3 rounded-lg border border-vinho/30 bg-vinho/5 px-4 py-3 text-sm text-vinho"
      >
        {estado.erro}
      </p>
    );
  }
  return (
    <p
      role="status"
      className="mt-3 rounded-lg border border-mata/30 bg-mata/5 px-4 py-3 text-sm text-mata"
    >
      {estado.aviso}
    </p>
  );
}

/** Um botão que move o pedido, sem formulário aberto. */
export function Mover({
  id,
  status,
  texto,
  destaque,
}: {
  id: string;
  status: string;
  texto: string;
  destaque?: boolean;
}) {
  const [estado, agir, pendente] = useActionState<EstadoDoPedido, FormData>(
    mover,
    null,
  );

  return (
    <>
      <form action={agir} className="contents">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="status" value={status} />
        <button
          type="submit"
          disabled={pendente}
          className={`rounded-full px-5 py-2 text-sm font-medium transition-colors disabled:opacity-50 ${
            destaque
              ? "bg-vinho text-creme hover:bg-vinho-escuro"
              : "border border-borda hover:border-vinho/40"
          }`}
        >
          {pendente ? "Salvando…" : texto}
        </button>
      </form>
      <Recado estado={estado} />
    </>
  );
}

/**
 * Descartar, com motivo e a decisão de avisar quem pediu.
 *
 * Dentro de um `<details>` porque descartar não é o caminho normal da tela, e
 * um botão vermelho sempre à vista convida ao clique errado.
 */
export function Descartar({
  id,
  canais,
}: {
  id: string;
  /** Por onde o aviso sairia: vazio quando o pedido não trouxe contato. */
  canais: string[];
}) {
  const [estado, agir, pendente] = useActionState<EstadoDoPedido, FormData>(
    mover,
    null,
  );

  return (
    <details className="mt-3 w-full">
      <summary className="cursor-pointer text-sm text-tinta-suave hover:text-vinho">
        Descartar este pedido
      </summary>

      <form action={agir} className="mt-3 space-y-3">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="status" value="descartada" />

        <div>
          <label
            htmlFor={`motivo-${id}`}
            className="block text-xs tracking-wide text-tinta-suave uppercase"
          >
            Motivo
          </label>
          <input
            id={`motivo-${id}`}
            name="motivo"
            maxLength={300}
            placeholder="datas ocupadas, não respondeu, era teste…"
            className="mt-1 w-full rounded-lg border border-borda bg-creme px-3 py-2 text-sm"
          />
          <p className="mt-1 text-xs text-tinta-suave">
            Nota interna. Fica na auditoria e NÃO é enviada a quem pediu.
          </p>
        </div>

        {canais.length > 0 ? (
          <label className="flex cursor-pointer items-start gap-2 text-sm">
            <input type="checkbox" name="avisar" className="mt-0.5" />
            <span>
              Avisar quem pediu, por{" "}
              <strong className="font-medium">{canais.join(" e ")}</strong>
              <span className="block text-xs text-tinta-suave">
                uma mensagem curta dizendo que não vai dar, e convidando a
                tentar outras datas
              </span>
            </span>
          </label>
        ) : (
          <p className="text-xs leading-relaxed text-tinta-suave">
            Este pedido não trouxe telefone nem e-mail, então não há como
            avisar quem pediu pelo sistema.
          </p>
        )}

        <button
          type="submit"
          disabled={pendente}
          className="rounded-full border border-vinho px-5 py-2 text-sm font-medium text-vinho transition-colors hover:bg-vinho/5 disabled:opacity-50"
        >
          {pendente ? "Descartando…" : "Descartar"}
        </button>
      </form>

      <Recado estado={estado} />
    </details>
  );
}
