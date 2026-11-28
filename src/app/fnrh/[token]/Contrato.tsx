"use client";

import { useActionState } from "react";

import type { ClausulaDosTermos } from "@/modules/conteudo/cliente";

import { aceitarContrato, type EstadoDoAceite } from "./acoes";

/** O aceite como a tela precisa dele. Mesma forma que o serviço devolve. */
type AceiteNaTela = {
  versao: string;
  aceitoEm: Date;
  desatualizado: boolean;
};

/**
 * O contrato de uso do espaço, com o aceite.
 *
 * As cláusulas ficam ABERTAS, não atrás de um "li e aceito os termos" com link
 * para outra página. Um aceite de contrato que ninguém leu é aceite frágil — e
 * o texto é curto o suficiente para caber aqui.
 */
export function Contrato({
  token,
  clausulas,
  versao,
  aceite,
}: {
  token: string;
  clausulas: ClausulaDosTermos[];
  versao: string;
  aceite: AceiteNaTela | null;
}) {
  const [estado, agir, pendente] = useActionState<EstadoDoAceite, FormData>(
    aceitarContrato,
    null,
  );

  // O aceite que acabou de acontecer vale sobre o que a página carregou: a
  // revalidação chega depois, e deixar a caixa de aceite na tela depois de o
  // hóspede ter clicado parece que o clique não funcionou.
  const aceitoEm =
    estado && "aceitoEm" in estado
      ? new Date(estado.aceitoEm)
      : (aceite?.aceitoEm ?? null);

  const precisaDeNovoAceite = aceite?.desatualizado === true;

  return (
    <section className="mt-12">
      <h2 className="font-display text-2xl">Contrato de uso do espaço</h2>
      <p className="mt-2 max-w-prose text-sm leading-relaxed text-tinta-suave">
        Termos padrão da casa, iguais para toda reserva. Versão {versao}.
      </p>

      <div className="mt-5 space-y-5 rounded-2xl border border-borda bg-creme-fundo px-6 py-6">
        {clausulas.map((c) => (
          <div key={c.titulo}>
            <h3 className="font-medium">{c.titulo}</h3>
            {c.paragrafos.map((t) => (
              <p
                key={t}
                className="mt-1.5 max-w-prose text-sm leading-relaxed text-tinta-suave"
              >
                {t}
              </p>
            ))}
          </div>
        ))}
      </div>

      {aceitoEm && !precisaDeNovoAceite ? (
        <div className="mt-5 rounded-xl border border-mata/30 bg-mata/5 px-5 py-4 leading-relaxed text-mata">
          <p className="font-medium">Contrato aceito.</p>
          <p className="mt-1 text-sm">
            {aceitoEm.toLocaleString("pt-BR", {
              timeZone: "America/Sao_Paulo",
              dateStyle: "short",
              timeStyle: "short",
            })}
            {" · versão "}
            {aceite?.versao ?? versao}
          </p>
          <a
            href={`/fnrh/${token}/contrato`}
            className="mt-3 inline-block text-sm underline"
          >
            Baixar o contrato em PDF
          </a>
        </div>
      ) : (
        <form action={agir} className="mt-5">
          <input type="hidden" name="token" value={token} />

          {precisaDeNovoAceite && (
            <p
              role="status"
              className="mb-4 rounded-xl border border-dourado/40 bg-dourado/10 px-5 py-4 text-sm leading-relaxed"
            >
              Os termos mudaram desde o seu aceite anterior. Leia o texto acima
              e aceite de novo — o aceite antigo continua registrado.
            </p>
          )}

          {estado && "erro" in estado && (
            <p
              role="alert"
              className="mb-4 rounded-lg border border-vinho/30 bg-vinho/5 px-4 py-3 text-sm text-vinho"
            >
              {estado.erro}
            </p>
          )}

          <label className="flex max-w-prose cursor-pointer items-start gap-3 text-sm leading-relaxed">
            <input
              type="checkbox"
              name="concordo"
              className="mt-0.5 h-4 w-4 shrink-0"
            />
            <span>
              Li e aceito o contrato de uso do espaço, e respondo pelo grupo
              inteiro durante a estadia.
            </span>
          </label>

          <button
            type="submit"
            disabled={pendente}
            className="mt-4 rounded-full bg-vinho px-7 py-3 font-medium text-creme transition-colors hover:bg-vinho-escuro disabled:opacity-50"
          >
            {pendente ? "Registrando…" : "Aceitar o contrato"}
          </button>

          <p className="mt-3 max-w-prose text-xs leading-relaxed text-tinta-suave">
            Ficam registrados a data, a hora e a versão do texto aceito.
          </p>
        </form>
      )}
    </section>
  );
}
