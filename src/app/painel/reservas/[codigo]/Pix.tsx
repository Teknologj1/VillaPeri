"use client";

import { useState } from "react";

/**
 * O código Pix com um botão de copiar.
 *
 * Componente de cliente só por causa do botão: o código em si é gerado no
 * servidor. Mostra o código inteiro, e não só o botão, porque quem atende às
 * vezes precisa lê-lo em voz alta ou colar num lugar que não aceita o
 * clique.
 */
export function CodigoPix({
  codigo,
  rotulo,
}: {
  codigo: string;
  rotulo: string;
}) {
  const [copiado, setCopiado] = useState(false);

  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-3">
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
          className="rounded-full bg-vinho px-5 py-2 text-sm font-medium text-creme transition-colors hover:bg-vinho-escuro"
        >
          {copiado ? "Copiado!" : `Copiar o Pix ${rotulo}`}
        </button>
        {copiado && (
          <span role="status" className="text-sm text-mata">
            Agora é só colar na conversa com o hóspede.
          </span>
        )}
      </div>
      <p className="mt-2 font-mono text-xs break-all text-tinta-suave">
        {codigo}
      </p>
    </div>
  );
}
