"use client";

import { useEffect, useId, useRef, useState } from "react";

import {
  type Noite,
  diferencaEmDias,
  formatarNoiteCurta,
  inicioDoMes,
} from "@/lib/data";
import {
  type Periodo,
  aoClicar,
  dentro,
  gradeDoMes,
  somarMeses,
} from "@/lib/periodo";

const DIAS = ["D", "S", "T", "Q", "Q", "S", "S"];
const NOME_DO_MES = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];

/** "sex, 18 dez 2026" — com o ano, que no gatilho não pode faltar. */
function comAno(noite: Noite): string {
  return `${formatarNoiteCurta(noite)} ${noite.slice(0, 4)}`;
}

function nomeDoMes(mes: Noite): string {
  const [ano, m] = mes.split("-");
  return `${NOME_DO_MES[Number(m) - 1]} de ${ano}`;
}

const CAMPO_NATIVO =
  "mt-2 w-full rounded-lg border border-borda bg-creme px-4 py-2.5";

type Props = {
  /** Valores iniciais, AAAA-MM-DD. */
  entrada?: string;
  saida?: string;
  /** Primeira noite escolhível. Vazio = qualquer uma, inclusive passada. */
  aPartirDe?: string;
  /** Hoje, na data da casa — vem do servidor, não do relógio do visitante. */
  hoje?: string;
  /** Se o formulário não pode ser enviado sem as duas datas. */
  obrigatorio?: boolean;
  rotulo?: string;
  className?: string;
};

/**
 * Um calendário, um gesto, dois campos preenchidos.
 *
 * Os dois `input type="date"` nativos pediam quatro ações para marcar uma
 * estadia: abrir, escolher, confirmar — duas vezes. E não mostravam o que
 * quem marca viagem quer ver: quantas noites dá, e que o período é contínuo.
 *
 * Escreve nos MESMOS campos `entrada` e `saida` de antes, agora em `hidden`.
 * É o que mantém o resto intacto: os formulários continuam GET, a cotação
 * continua na URL, e nenhuma rota, ação ou validação precisou mudar de forma.
 *
 * Sem JavaScript o `<noscript>` devolve os dois campos nativos. O seletor
 * melhora o uso; não é condição para a casa receber um pedido.
 */
export function SeletorDePeriodo({
  entrada,
  saida,
  aPartirDe,
  hoje,
  obrigatorio = false,
  rotulo = "Datas",
  className = "",
}: Props) {
  const [periodo, setPeriodo] = useState<Periodo>({
    de: (entrada as Noite) ?? null,
    ate: (saida as Noite) ?? null,
  });
  const [previa, setPrevia] = useState<Noite | null>(null);
  const [aberto, setAberto] = useState(false);
  const [mes, setMes] = useState<Noite>(() =>
    inicioDoMes(
      (entrada as Noite) ??
        (hoje as Noite) ??
        (new Date().toISOString().slice(0, 10) as Noite),
    ),
  );
  const caixa = useRef<HTMLDivElement>(null);
  const id = useId();

  // Fecha ao clicar fora e no Esc. Sem isto o painel fica por cima do resto
  // do formulário e a pessoa acha que travou.
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => {
      if (caixa.current && !caixa.current.contains(e.target as Node)) {
        setAberto(false);
      }
    };
    const tecla = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAberto(false);
    };
    document.addEventListener("mousedown", fora);
    document.addEventListener("keydown", tecla);
    return () => {
      document.removeEventListener("mousedown", fora);
      document.removeEventListener("keydown", tecla);
    };
  }, [aberto]);

  const completo = Boolean(periodo.de && periodo.ate);
  const noites = completo ? diferencaEmDias(periodo.de!, periodo.ate!) : 0;

  // O fim do traço enquanto o mouse passeia: a estadia toma forma antes do
  // segundo clique.
  const ate =
    periodo.ate ?? (periodo.de && previa && previa > periodo.de ? previa : null);

  function escolher(dia: Noite) {
    const novo = aoClicar(periodo, dia);
    setPeriodo(novo);
    setPrevia(null);
    // Fecha quando a estadia está completa: o gesto acabou, e manter aberto
    // obriga a um clique a mais para voltar ao formulário.
    if (novo.de && novo.ate) setAberto(false);
  }

  return (
    <div className={className}>
      <label
        id={`${id}-rot`}
        htmlFor={`${id}-abre`}
        className="block text-sm font-medium"
      >
        {rotulo}
      </label>

      <div className="relative mt-2" ref={caixa}>
        <input type="hidden" name="entrada" value={periodo.de ?? ""} />
        <input type="hidden" name="saida" value={periodo.ate ?? ""} />

        {/* Um campo sem nome, só para o navegador barrar o envio sem as duas
            datas — é o `required` que os campos nativos tinham. Fora da tela
            mas focável, porque validação de campo escondido o Chrome recusa.
            Sem `name`, não entra na URL. */}
        {obrigatorio && !completo && (
          <input
            required
            aria-hidden="true"
            tabIndex={-1}
            value=""
            onChange={() => setAberto(true)}
            onInvalid={(e) => {
              // A mensagem padrão do navegador é "preencha este campo", e
              // aqui não há campo visível para preencher. Esta diz o que
              // fazer, e o calendário abre junto, já na ação certa.
              e.currentTarget.setCustomValidity(
                "Escolha as datas da estadia.",
              );
              setAberto(true);
            }}
            className="absolute h-px w-px opacity-0"
          />
        )}

        <button
          type="button"
          id={`${id}-abre`}
          onClick={() => setAberto((a) => !a)}
          aria-expanded={aberto}
          aria-controls={id}
          // `button` é rotulável, então o <label for> acima vira o nome
          // acessível e apaga o valor: quem usa leitor de tela ouviria
          // "Datas" e não as datas. Nomeando pelos dois, ouve os dois.
          aria-labelledby={`${id}-rot ${id}-abre`}
          className="w-full rounded-lg border border-borda bg-creme px-4 py-2.5 text-left transition-colors hover:border-vinho/40"
        >
          {periodo.de ? (
            <span className="flex flex-wrap items-baseline gap-x-2">
              <span>{comAno(periodo.de)}</span>
              <span className="text-tinta-suave">→</span>
              <span className={periodo.ate ? "" : "text-tinta-suave"}>
                {periodo.ate ? comAno(periodo.ate) : "escolha a saída"}
              </span>
              {noites > 0 && (
                <span className="text-sm text-tinta-suave">
                  · {noites} {noites === 1 ? "noite" : "noites"}
                </span>
              )}
            </span>
          ) : (
            <span className="text-tinta-suave">Escolha as datas</span>
          )}
        </button>

        {aberto && (
          <div
            id={id}
            className="absolute top-full left-0 z-30 mt-2 w-[min(40rem,calc(100vw-2rem))] rounded-xl border border-borda bg-creme p-4 shadow-xl shadow-tinta/10"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setMes(somarMeses(mes, -1))}
                aria-label="Mês anterior"
                className="rounded-full px-3 py-1 text-lg hover:bg-creme-fundo"
              >
                ←
              </button>
              <p className="text-sm text-tinta-suave">
                {periodo.de && !periodo.ate
                  ? "Agora escolha a saída"
                  : "Clique na entrada e depois na saída"}
              </p>
              <button
                type="button"
                onClick={() => setMes(somarMeses(mes, 1))}
                aria-label="Próximo mês"
                className="rounded-full px-3 py-1 text-lg hover:bg-creme-fundo"
              >
                →
              </button>
            </div>

            {/* Dois meses lado a lado onde cabe: a estadia que atravessa o mês
                — réveillon, feriado emendado — é justamente a que mais se
                marca, e num mês só ela obriga a navegar no meio do gesto. */}
            <div
              className="grid gap-5 sm:grid-cols-2"
              onMouseLeave={() => setPrevia(null)}
            >
              {[mes, somarMeses(mes, 1)].map((m, i) => (
                <div key={m} className={i === 1 ? "hidden sm:block" : undefined}>
                  <p className="mb-2 text-center font-medium">{nomeDoMes(m)}</p>
                  <table className="w-full border-separate border-spacing-y-0.5">
                    <thead>
                      <tr>
                        {DIAS.map((d, j) => (
                          <th
                            key={j}
                            scope="col"
                            className="pb-1 text-xs font-normal text-tinta-suave"
                          >
                            {d}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {gradeDoMes(m).map((semana, s) => (
                        <tr key={s}>
                          {semana.map((dia, c) => {
                            if (!dia) return <td key={c} />;

                            const cedoDemais = aPartirDe ? dia < aPartirDe : false;
                            const ponta = dia === periodo.de || dia === periodo.ate;
                            const noMeio = dentro(dia, periodo.de, ate);

                            return (
                              <td key={c} className="p-0 text-center">
                                <button
                                  type="button"
                                  disabled={cedoDemais}
                                  onClick={() => escolher(dia)}
                                  onMouseEnter={() => setPrevia(dia)}
                                  aria-label={formatarNoiteCurta(dia)}
                                  aria-pressed={ponta}
                                  className={[
                                    "h-9 w-full rounded-md text-sm transition-colors",
                                    cedoDemais
                                      ? "cursor-not-allowed text-tinta-suave/40"
                                      : "hover:bg-vinho/10",
                                    ponta
                                      ? "bg-vinho font-medium text-creme hover:bg-vinho"
                                      : noMeio
                                        ? "bg-vinho/15"
                                        : "",
                                    // Hoje ganha contorno, e não cor: cor aqui
                                    // disputaria com a da seleção.
                                    dia === hoje && !ponta
                                      ? "ring-1 ring-dourado ring-inset"
                                      : "",
                                  ].join(" ")}
                                >
                                  {Number(dia.slice(8))}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>

            {periodo.de && (
              <button
                type="button"
                onClick={() => {
                  setPeriodo({ de: null, ate: null });
                  setPrevia(null);
                }}
                className="mt-3 text-sm text-vinho hover:underline"
              >
                Limpar
              </button>
            )}
          </div>
        )}
      </div>

      <noscript>
        {/* Sem JavaScript, os campos de antes. Pedir data é o mínimo para a
            casa receber um pedido, e isso não pode depender de script. */}
        <div className="grid gap-2 sm:grid-cols-2">
          <input
            type="date"
            name="entrada"
            defaultValue={entrada}
            aria-label="Entrada"
            className={CAMPO_NATIVO}
          />
          <input
            type="date"
            name="saida"
            defaultValue={saida}
            aria-label="Saída"
            className={CAMPO_NATIVO}
          />
        </div>
      </noscript>
    </div>
  );
}
