"use client";

import { useActionState, useState } from "react";

import { type EstadoDaAcao, enviarPixAoHospede } from "./acoes";

/**
 * O Pix de uma parte da reserva: manda ao hóspede, ou copia.
 *
 * MANDAR é o botão principal, como no envio da ficha de registro: sai pelos
 * canais que o hóspede tem no cadastro, entra na fila e fica na auditoria.
 * Antes isto só copiava, e quem atendia colava à mão onde estivesse
 * conversando — o que funciona até a pessoa estar com as duas mãos ocupadas.
 *
 * COPIAR continua ali, menor, porque o canal do cadastro nem sempre é o canal
 * da conversa: às vezes o hóspede está falando pelo Instagram, ou pelo
 * telefone de outra pessoa.
 */
export function CodigoPix({
  codigo,
  codigoReserva,
  parte,
  rotulo,
}: {
  codigo: string;
  codigoReserva: string;
  parte: "total" | "sinal" | "saldo";
  rotulo: string;
}) {
  const [estado, agir, pendente] = useActionState<EstadoDaAcao, FormData>(
    enviarPixAoHospede,
    null,
  );
  const [copiado, setCopiado] = useState(false);

  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-3">
        <form action={agir}>
          <input type="hidden" name="codigo" value={codigoReserva} />
          <input type="hidden" name="parte" value={parte} />
          <button
            type="submit"
            disabled={pendente}
            className="rounded-full bg-vinho px-5 py-2 text-sm font-medium text-creme transition-colors hover:bg-vinho-escuro disabled:opacity-50"
          >
            {pendente ? "Enviando…" : `Enviar o Pix ${rotulo}`}
          </button>
        </form>

        <button
          type="button"
          onClick={() => {
            navigator.clipboard.writeText(codigo).then(
              () => setCopiado(true),
              // Sem área de transferência (navegador antigo, página sem
              // HTTPS), o código continua à vista para selecionar à mão.
              () => setCopiado(false),
            );
          }}
          className="rounded-full border border-borda px-4 py-2 text-sm transition-colors hover:border-vinho/40"
        >
          {copiado ? "Copiado!" : "Copiar"}
        </button>
      </div>

      {estado?.erro && (
        <p
          role="alert"
          className="mt-3 rounded-lg border border-vinho/30 bg-vinho/5 px-4 py-2.5 text-sm text-vinho"
        >
          {estado.erro}
        </p>
      )}
      {estado?.aviso && (
        <p
          role="status"
          className="mt-3 rounded-lg border border-mata/30 bg-mata/5 px-4 py-2.5 text-sm text-mata"
        >
          {estado.aviso}
        </p>
      )}

      <p className="mt-2 font-mono text-xs break-all text-tinta-suave">
        {codigo}
      </p>
    </div>
  );
}
