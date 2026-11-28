import { formatarNoiteCurta, formatarPeriodo } from "@/lib/data";
import { formatarReais } from "@/lib/dinheiro";
import type { EstadiaDoHospede } from "@/modules/reservas";

const DIAS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

/** O dia da semana da noite, sem passar por `Date` e sem fuso no caminho. */
function diaDaSemanaDaNoite(noite: string): string {
  const [a, m, d] = noite.split("-").map(Number);
  const indice = new Date(Date.UTC(a!, m! - 1, d!)).getUTCDay();
  return DIAS[indice] ?? "";
}

function Linha({
  rotulo,
  valor,
  forte = false,
  nota,
}: {
  rotulo: string;
  valor: string;
  forte?: boolean;
  nota?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className={forte ? "font-medium" : "text-tinta-suave"}>
        {rotulo}
        {nota && (
          <span className="block text-xs text-tinta-suave">{nota}</span>
        )}
      </dt>
      <dd
        className={`shrink-0 tabular-nums ${forte ? "text-lg font-medium" : ""}`}
      >
        {valor}
      </dd>
    </div>
  );
}

/**
 * A reserva como o hóspede a vê.
 *
 * Existe para ele não precisar procurar a conversa do WhatsApp para saber
 * quanto falta pagar e a que horas pode chegar. Tudo aqui ele já tem: foi
 * cotado, aceitou e pagou o sinal.
 *
 * Os valores vêm da cópia congelada do dia do fechamento, não de um
 * recálculo: se a casa mudar a tabela de preços amanhã, esta tela continua
 * mostrando o que foi contratado. É a mesma garantia que o painel dá à
 * recepção, e é o que permite esta página ser a referência numa discussão.
 */
export function Estadia({
  estadia,
  entrada,
  saida,
  codigo,
  adultos,
  criancas,
}: {
  estadia: EstadiaDoHospede;
  entrada: string;
  saida: string;
  codigo: string;
  adultos: number;
  criancas: number;
}) {
  const pessoas =
    criancas > 0
      ? `${adultos} ${adultos === 1 ? "adulto" : "adultos"} e ${criancas} ${
          criancas === 1 ? "criança" : "crianças"
        }`
      : `${adultos} ${adultos === 1 ? "adulto" : "adultos"}`;

  const quitada = estadia.saldoCentavos === 0;

  return (
    <>
      <section className="mt-10">
        <h2 className="font-display text-2xl">Sua reserva</h2>

        <dl className="mt-4 grid gap-x-10 gap-y-4 rounded-2xl border border-borda bg-creme-fundo px-6 py-6 sm:grid-cols-2">
          <div>
            <dt className="text-sm text-tinta-suave">Período</dt>
            <dd className="mt-1">{formatarPeriodo(entrada, saida)}</dd>
            <dd className="mt-0.5 text-sm text-tinta-suave">
              {estadia.noites.length}{" "}
              {estadia.noites.length === 1 ? "noite" : "noites"}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-tinta-suave">Horários</dt>
            <dd className="mt-1">
              entrada a partir das {estadia.checkin}
            </dd>
            <dd className="mt-0.5 text-sm text-tinta-suave">
              saída até às {estadia.checkout}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-tinta-suave">Acomodação</dt>
            <dd className="mt-1">{estadia.acomodacao}</dd>
            <dd className="mt-0.5 text-sm text-tinta-suave">{pessoas}</dd>
          </div>
          <div>
            <dt className="text-sm text-tinta-suave">Código</dt>
            <dd className="mt-1 font-mono">{codigo}</dd>
            <dd className="mt-0.5 text-sm text-tinta-suave">
              cite este código ao falar com a casa
            </dd>
          </div>
        </dl>
      </section>

      <section className="mt-12">
        <h2 className="font-display text-2xl">Valores</h2>
        <p className="mt-2 max-w-prose text-sm leading-relaxed text-tinta-suave">
          São os valores do dia em que a reserva foi fechada. Mudança na tabela
          de preços da casa não altera o que já foi contratado.
        </p>

        <div className="mt-4 rounded-2xl border border-borda px-6 py-4">
          <dl className="divide-y divide-borda">
            <Linha
              rotulo={`Diárias (${estadia.noites.length})`}
              valor={formatarReais(estadia.subtotalNoitesCentavos)}
            />
            {estadia.adicionalOcupacaoCentavos > 0 && (
              <Linha
                rotulo="Pessoas além da ocupação base"
                valor={formatarReais(estadia.adicionalOcupacaoCentavos)}
              />
            )}
            {estadia.extras.map((e) => (
              <Linha
                key={e.nome}
                rotulo={e.nome}
                valor={formatarReais(e.valorCentavos)}
              />
            ))}
            {estadia.descontoCentavos > 0 && (
              <Linha
                rotulo="Desconto"
                valor={`− ${formatarReais(estadia.descontoCentavos)}`}
              />
            )}
            <Linha
              rotulo="Total"
              valor={formatarReais(estadia.totalCentavos)}
              forte
            />
            <Linha
              rotulo="Já pago"
              valor={formatarReais(estadia.pagoCentavos)}
              nota={
                estadia.sinalCentavos > 0
                  ? `sinal combinado: ${formatarReais(estadia.sinalCentavos)}`
                  : undefined
              }
            />
            <Linha
              rotulo={quitada ? "Nada a pagar" : "A pagar"}
              valor={formatarReais(estadia.saldoCentavos)}
              forte
              nota={quitada ? undefined : "na chegada, com a recepção"}
            />
          </dl>
        </div>

        {/* Noite a noite num `details`: quem quer conferir abre, e quem só
            quer o total não precisa rolar uma tabela de dez linhas. */}
        <details className="mt-4">
          <summary className="cursor-pointer text-sm text-tinta-suave hover:text-vinho">
            Ver o valor de cada noite
          </summary>
          <ul className="mt-3 divide-y divide-borda rounded-xl border border-borda px-5">
            {estadia.noites.map((n) => (
              <li
                key={n.noite}
                className="flex items-baseline justify-between gap-4 py-2 text-sm"
              >
                <span>
                  {formatarNoiteCurta(n.noite)}{" "}
                  <span className="text-tinta-suave">
                    {diaDaSemanaDaNoite(n.noite)}
                  </span>
                  {n.feriado && (
                    <span className="ml-2 rounded-full bg-dourado/25 px-2 py-0.5 text-xs">
                      {n.feriado}
                    </span>
                  )}
                  {!n.feriado && n.ehFimDeSemana && (
                    <span className="ml-2 text-xs text-tinta-suave">
                      fim de semana
                    </span>
                  )}
                </span>
                <span className="shrink-0 tabular-nums">
                  {formatarReais(n.precoCentavos)}
                </span>
              </li>
            ))}
          </ul>
        </details>
      </section>
    </>
  );
}
