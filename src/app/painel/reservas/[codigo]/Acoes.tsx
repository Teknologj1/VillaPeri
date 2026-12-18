"use client";

import { useActionState, useState } from "react";

import { SeletorDePeriodo } from "@/app/_componentes/SeletorDePeriodo";
import { formatarReais, pontosBaseDePercentual } from "@/lib/dinheiro";
import { ACAO_PARA, type StatusReserva } from "@/modules/reservas/cliente";
import { type Orcamento, reaplicarDescontoManual } from "@/modules/tarifas/cliente";

import {
  type EstadoDaAcao,
  acaoDaFnrh,
  ajustarValores,
  lancarPagamento,
  apagarReservaDeEngano,
  mudarStatusDaReserva,
  registrarSaidaAntecipada,
  remarcarReserva,
} from "./acoes";

const BOTAO =
  "rounded-full px-5 py-2.5 text-sm font-medium transition-colors disabled:opacity-50";
const CAMPO = "mt-2 w-full rounded-lg border border-borda bg-creme px-4 py-2.5";

/** O cancelamento é o único destino que destrói trabalho e pede confirmação. */
const DESTRUTIVOS: StatusReserva[] = ["cancelada", "no_show"];

export function BotoesDeStatus({
  codigo,
  destinos,
}: {
  codigo: string;
  destinos: StatusReserva[];
}) {
  const [estado, agir, pendente] = useActionState<EstadoDaAcao, FormData>(
    mudarStatusDaReserva,
    null,
  );

  if (destinos.length === 0) {
    return (
      <p className="mt-4 text-sm text-tinta-suave">
        Esta reserva está num estado final: não há mais para onde ir.
      </p>
    );
  }

  return (
    <div className="mt-4">
      {estado?.erro && (
        <p
          role="alert"
          className="mb-4 rounded-lg border border-vinho/30 bg-vinho/5 px-4 py-3 text-sm text-vinho"
        >
          {estado.erro}
        </p>
      )}
      {estado?.aviso && (
        <p
          role="status"
          className="mb-4 rounded-lg border border-dourado bg-dourado/15 px-4 py-3 text-sm text-tinta"
        >
          {estado.aviso}
        </p>
      )}

      <div className="flex flex-wrap gap-3">
        {destinos
          .filter((d) => !DESTRUTIVOS.includes(d))
          .map((d) => (
            <form key={d} action={agir}>
              <input type="hidden" name="codigo" value={codigo} />
              <input type="hidden" name="para" value={d} />
              <button
                type="submit"
                disabled={pendente}
                className={`${BOTAO} bg-vinho text-creme hover:bg-vinho-escuro`}
              >
                {ACAO_PARA[d]}
              </button>
            </form>
          ))}
      </div>

      {destinos.some((d) => DESTRUTIVOS.includes(d)) && (
        <details className="mt-6 rounded-xl border border-borda bg-creme-fundo px-5 py-4">
          <summary className="cursor-pointer text-sm font-medium">
            Cancelar ou marcar não comparecimento
          </summary>
          <p className="mt-3 text-sm leading-relaxed text-tinta-suave">
            Libera as noites no calendário e, no cancelamento, calcula a
            devolução pela política. Fica atrás deste clique de propósito: é a
            ação que desfaz trabalho, e não deve dividir espaço com o botão de
            check-in.
          </p>

          {destinos
            .filter((d) => DESTRUTIVOS.includes(d))
            .map((d) => (
              <form key={d} action={agir} className="mt-4">
                <input type="hidden" name="codigo" value={codigo} />
                <input type="hidden" name="para" value={d} />
                {d === "cancelada" && (
                  <div className="mb-3">
                    <label
                      htmlFor="motivo"
                      className="block text-sm font-medium"
                    >
                      Motivo
                    </label>
                    <input
                      id="motivo"
                      name="motivo"
                      required
                      maxLength={500}
                      placeholder="Desistência, força maior, data remarcada…"
                      className={CAMPO}
                    />
                  </div>
                )}
                <button
                  type="submit"
                  disabled={pendente}
                  className={`${BOTAO} border border-vinho text-vinho hover:bg-vinho/5`}
                >
                  {ACAO_PARA[d]}
                </button>
              </form>
            ))}
        </details>
      )}
    </div>
  );
}

export function FormularioDePagamento({
  codigo,
  hoje,
  sugestaoCentavos,
  tipoSugerido,
  confirmaAoReceber,
}: {
  codigo: string;
  hoje: string;
  sugestaoCentavos: number;
  tipoSugerido: "sinal" | "saldo";
  /** Se lançar o sinal aqui confirmaria a reserva — só em pré-reserva. */
  confirmaAoReceber: boolean;
}) {
  const [estado, agir, pendente] = useActionState<EstadoDaAcao, FormData>(
    lancarPagamento,
    null,
  );

  // O que falta receber, já escrito do jeito que o campo aceita: o lançamento
  // mais comum é exatamente este, e deixar a recepção redigitar o número é
  // convidar o erro de digitação.
  const sugestao =
    sugestaoCentavos > 0
      ? (sugestaoCentavos / 100).toFixed(2).replace(".", ",")
      : "";

  return (
    <form action={agir} className="mt-4 grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="codigo" value={codigo} />

      {estado?.erro && (
        <p
          role="alert"
          className="sm:col-span-2 rounded-lg border border-vinho/30 bg-vinho/5 px-4 py-3 text-sm text-vinho"
        >
          {estado.erro}
        </p>
      )}

      <div>
        <label htmlFor="valor" className="block text-sm font-medium">
          Valor
        </label>
        <input
          id="valor"
          name="valor"
          required
          inputMode="decimal"
          defaultValue={sugestao}
          placeholder="1.234,56"
          className={CAMPO}
        />
      </div>

      <div>
        <label htmlFor="data" className="block text-sm font-medium">
          Data
        </label>
        <input
          id="data"
          name="data"
          type="date"
          required
          defaultValue={hoje}
          className={CAMPO}
        />
      </div>

      <div>
        <label htmlFor="tipo" className="block text-sm font-medium">
          Tipo
        </label>
        <select id="tipo" name="tipo" className={CAMPO} defaultValue={tipoSugerido}>
          <option value="sinal">Sinal</option>
          <option value="saldo">Saldo</option>
          <option value="extra">Extra</option>
          <option value="reembolso">Reembolso</option>
        </select>
      </div>

      <div>
        <label htmlFor="metodo" className="block text-sm font-medium">
          Como entrou
        </label>
        <select id="metodo" name="metodo" className={CAMPO} defaultValue="pix">
          <option value="pix">Pix</option>
          <option value="cartao">Cartão</option>
          <option value="dinheiro">Dinheiro</option>
          <option value="transferencia">Transferência</option>
          <option value="outro">Outro</option>
        </select>
      </div>

      <div className="sm:col-span-2">
        <label htmlFor="observacao" className="block text-sm font-medium">
          Observação
          <span className="ml-1 font-normal text-tinta-suave">(opcional)</span>
        </label>
        <input
          id="observacao"
          name="observacao"
          maxLength={300}
          className={CAMPO}
        />
      </div>

      {/*
        O sinal confirma a reserva sozinho, e esta caixa é a saída.

        Aparece só quando há o que confirmar: numa reserva já confirmada ela
        não decide nada, e caixa que não decide nada é caixa que alguém marca
        por engano.
      */}
      {confirmaAoReceber && (
        <div className="sm:col-span-2">
          <label className="flex items-start gap-3 text-sm leading-relaxed">
            <input
              type="checkbox"
              name="naoConfirmar"
              value="1"
              className="mt-0.5 size-4 shrink-0 accent-vinho"
            />
            <span>
              <span className="font-medium">Não confirmar ainda.</span>{" "}
              <span className="text-tinta-suave">
                Marque se o dinheiro entrou mas a data ainda precisa ser
                conferida. Sem isto, lançar o sinal confirma a reserva e manda
                a confirmação e a ficha de registro ao hóspede.
              </span>
            </span>
          </label>
        </div>
      )}

      <div className="sm:col-span-2">
        <button
          type="submit"
          disabled={pendente}
          className={`${BOTAO} bg-vinho text-creme hover:bg-vinho-escuro`}
        >
          {pendente ? "Lançando…" : "Lançar pagamento"}
        </button>
        <p className="mt-2 text-xs text-tinta-suave">
          O reembolso é gravado como valor negativo, para a soma dos
          lançamentos ser a receita real da reserva.
        </p>
      </div>
    </form>
  );
}

export function AcoesDaFnrh({
  codigo,
  status,
}: {
  codigo: string;
  status: string;
}) {
  const [estado, agir, pendente] = useActionState<EstadoDaAcao, FormData>(
    acaoDaFnrh,
    null,
  );

  return (
    <div className="mt-4">
      {estado?.erro && (
        <p
          role="alert"
          className="mb-4 rounded-lg border border-vinho/30 bg-vinho/5 px-4 py-3 text-sm text-vinho"
        >
          {estado.erro}
        </p>
      )}
      {estado?.aviso && (
        <p
          role="status"
          className="mb-4 rounded-lg border border-mata/30 bg-mata/5 px-4 py-3 text-sm break-words text-mata"
        >
          {estado.aviso}
        </p>
      )}

      <div className="flex flex-wrap gap-3">
        <form action={agir}>
          <input type="hidden" name="codigo" value={codigo} />
          <input type="hidden" name="acao" value="enviar" />
          <button
            type="submit"
            disabled={pendente}
            className={`${BOTAO} ${
              status === "nao_enviada"
                ? "bg-vinho text-creme hover:bg-vinho-escuro"
                : "border border-borda hover:border-vinho/40"
            }`}
          >
            {status === "nao_enviada" ? "Enviar o link" : "Reenviar o link"}
          </button>
        </form>

        {status === "preenchida" && (
          <form action={agir}>
            <input type="hidden" name="codigo" value={codigo} />
            <input type="hidden" name="acao" value="conferir" />
            <button
              type="submit"
              disabled={pendente}
              className={`${BOTAO} bg-vinho text-creme hover:bg-vinho-escuro`}
            >
              Marcar como conferida
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

/**
 * Remarcar, trocar de unidade, estender e sair antes.
 *
 * Tudo atrás de um clique, como o cancelamento: são ações que mexem num
 * acordo já fechado, e não devem dividir espaço com o botão de check-in.
 */
export function Variacoes({
  codigo,
  entrada,
  saida,
  unidadeId,
  unidades,
  hospedado,
  podeDevolver,
}: {
  codigo: string;
  entrada: string;
  saida: string;
  unidadeId: string;
  unidades: { id: string; nome: string }[];
  hospedado: boolean;
  podeDevolver: boolean;
}) {
  const [remarcacao, remarcar, remarcando] = useActionState<
    EstadoDaAcao,
    FormData
  >(remarcarReserva, null);
  const [saidaCedo, registrarSaida, registrando] = useActionState<
    EstadoDaAcao,
    FormData
  >(registrarSaidaAntecipada, null);

  return (
    <details className="mt-4 rounded-xl border border-borda bg-creme-fundo px-5 py-4">
      <summary className="cursor-pointer text-sm font-medium">
        Remarcar, trocar de unidade ou registrar saída antecipada
      </summary>

      <form action={remarcar} className="mt-5">
        <input type="hidden" name="codigo" value={codigo} />
        <h3 className="font-display text-lg">Remarcar ou trocar de unidade</h3>
        <p className="mt-1 text-sm leading-relaxed text-tinta-suave">
          Mudar as datas recalcula pelo preço de hoje e mostra a diferença a
          cobrar ou creditar. Trocar de unidade dentro do mesmo tipo mantém o
          preço. Se alguma das novas noites estiver ocupada, nada muda.
        </p>

        {remarcacao?.erro && (
          <p
            role="alert"
            className="mt-4 rounded-lg border border-vinho/30 bg-vinho/5 px-4 py-3 text-sm text-vinho"
          >
            {remarcacao.erro}
          </p>
        )}
        {remarcacao?.aviso && (
          <p
            role="status"
            className="mt-4 rounded-lg border border-mata/30 bg-mata/5 px-4 py-3 text-sm text-mata"
          >
            {remarcacao.aviso}
          </p>
        )}

        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          {/* Remarcar é mover o período inteiro: um calendário mostra as
              novas noites juntas, o que dois campos soltos não mostravam. */}
          <SeletorDePeriodo
            entrada={entrada}
            saida={saida}
            rotulo="Novas datas"
            obrigatorio
            className="sm:col-span-2"
          />
          <div>
            <label htmlFor="nova-unidade" className="block text-sm font-medium">
              Unidade
            </label>
            <select
              id="nova-unidade"
              name="unidadeId"
              defaultValue={unidadeId}
              className={CAMPO}
            >
              {unidades.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.nome}
                </option>
              ))}
            </select>
          </div>
        </div>

        <button
          type="submit"
          disabled={remarcando}
          className={`${BOTAO} mt-4 border border-vinho text-vinho hover:bg-vinho/5`}
        >
          {remarcando ? "Remarcando…" : "Remarcar"}
        </button>
      </form>

      {hospedado && (
        <form action={registrarSaida} className="mt-10 border-t border-borda pt-6">
          <input type="hidden" name="codigo" value={codigo} />
          <h3 className="font-display text-lg">Saída antecipada</h3>
          <p className="mt-1 max-w-prose text-sm leading-relaxed text-tinta-suave">
            {podeDevolver
              ? "Libera as noites não usadas e calcula a devolução pela política."
              : "Libera as noites não usadas no calendário — a casa volta a vender. " +
                "Pela política da casa, a estadia é cobrada por inteiro: a devolução " +
                "depende de cancelar com antecedência, e quem já está hospedado avisou " +
                "com zero dias."}
          </p>

          {saidaCedo?.erro && (
            <p
              role="alert"
              className="mt-4 rounded-lg border border-vinho/30 bg-vinho/5 px-4 py-3 text-sm text-vinho"
            >
              {saidaCedo.erro}
            </p>
          )}
          {saidaCedo?.aviso && (
            <p
              role="status"
              className="mt-4 rounded-lg border border-mata/30 bg-mata/5 px-4 py-3 text-sm text-mata"
            >
              {saidaCedo.aviso}
            </p>
          )}

          <div className="mt-4 max-w-xs">
            <label htmlFor="nova-saida-cedo" className="block text-sm font-medium">
              Foi embora em
            </label>
            <input
              id="nova-saida-cedo"
              name="novaSaida"
              type="date"
              required
              max={saida}
              className={CAMPO}
            />
          </div>

          <button
            type="submit"
            disabled={registrando}
            className={`${BOTAO} mt-4 border border-vinho text-vinho hover:bg-vinho/5`}
          >
            {registrando ? "Registrando…" : "Registrar saída antecipada"}
          </button>
        </form>
      )}
    </details>
  );
}

/**
 * Apagar uma reserva lançada por engano.
 *
 * Separado dos botões de status de propósito. Cancelar é fato do negócio: a
 * reserva fica no histórico contando o que houve, e a política calcula a
 * devolução. Apagar é para o que nunca foi reserva — teste, clique errado,
 * duplicata — e não deixa rastro além da auditoria.
 *
 * Fica aqui porque `concluida` e `cancelada` não têm transição de saída: uma
 * reserva levada até o fim do fluxo ficava presa segurando noites, e o painel
 * não oferecia nada que a tirasse de lá.
 */
export function ApagarReserva({
  codigo,
  status,
  pagamentos,
  pagoCentavos,
}: {
  codigo: string;
  status: StatusReserva;
  /** Quantos pagamentos a reserva tem: a caixa só aparece se houver. */
  pagamentos: number;
  pagoCentavos: number;
}) {
  const [estado, agir, pendente] = useActionState<EstadoDaAcao, FormData>(
    apagarReservaDeEngano,
    null,
  );

  return (
    <details className="mt-8 rounded-xl border border-borda bg-creme-fundo px-5 py-4">
      <summary className="cursor-pointer text-sm font-medium">
        Apagar esta reserva
      </summary>

      <p className="mt-3 max-w-prose text-sm leading-relaxed text-tinta-suave">
        Para reserva de <strong>teste</strong> ou lançada{" "}
        <strong>por engano</strong>. Some do calendário, das reservas e dos
        relatórios; a decisão de apagar fica na auditoria, com o motivo.
        {status === "concluida" || status === "cancelada"
          ? " Esta reserva está num estado final, então é o único jeito de liberar as noites dela."
          : " Se a reserva foi de verdade e não vai acontecer, cancele em vez de apagar: o cancelamento calcula a devolução e mantém o histórico."}
      </p>

      {estado?.erro && (
        <p
          role="alert"
          className="mt-4 rounded-lg border border-vinho/30 bg-vinho/5 px-4 py-3 text-sm text-vinho"
        >
          {estado.erro}
        </p>
      )}

      <form action={agir} className="mt-4">
        <input type="hidden" name="codigo" value={codigo} />
        <div>
          <label htmlFor="motivo-apagar" className="block text-sm font-medium">
            Por que está apagando?
          </label>
          <input
            id="motivo-apagar"
            name="motivo"
            required
            minLength={3}
            maxLength={500}
            placeholder="reserva de teste, duplicata, lancei no hóspede errado…"
            className={CAMPO}
          />
        </div>
        {pagamentos > 0 && (
          /*
            O custo à vista ANTES do clique. Dinheiro que entrou sai do caixa
            junto com a reserva, e o fechamento do mês muda — quem apaga tem
            de ver isso escrito, não descobrir no relatório.
          */
          <label className="mt-4 flex cursor-pointer items-start gap-2 text-sm">
            <input type="checkbox" name="pagamentos" required className="mt-0.5" />
            <span>
              Apagar também{" "}
              <strong className="font-medium">
                {pagamentos}{" "}
                {pagamentos === 1 ? "pagamento" : "pagamentos"} de{" "}
                {(pagoCentavos / 100).toLocaleString("pt-BR", {
                  style: "currency",
                  currency: "BRL",
                })}
              </strong>
              <span className="block text-xs text-tinta-suave">
                esse valor sai do caixa e o fechamento do mês muda. A auditoria
                guarda o quanto era.
              </span>
            </span>
          </label>
        )}

        <button
          type="submit"
          disabled={pendente}
          className={`${BOTAO} mt-4 border border-vinho text-vinho hover:bg-vinho/5`}
        >
          {pendente ? "Apagando…" : "Apagar a reserva"}
        </button>
      </form>
    </details>
  );
}

/**
 * O desconto, depois que a reserva já nasceu.
 *
 * Fica visível só enquanto o ajuste é possível — pré-reserva ou aguardando
 * aprovação, e nada pago. Quem monta decide isso e, quando não dá, escreve a
 * razão em vez de mostrar um campo que recusa.
 */
/**
 * Uma linha da comparação. Rótulo à esquerda, hoje no meio, depois à direita.
 *
 * `tabular-nums` não é enfeite: sem ele os algarismos têm larguras diferentes
 * e as duas colunas de dinheiro param de alinhar na vírgula, que é justamente
 * onde o olho compara.
 */
function LinhaDaPrevia({
  rotulo,
  agora,
  depois,
  forte,
}: {
  rotulo: string;
  agora: number;
  depois: number;
  forte?: boolean;
}) {
  const mudou = agora !== depois;
  return (
    <tr className="border-t border-borda">
      <th scope="row" className="py-2 pr-3 text-left font-normal">
        {rotulo}
      </th>
      <td className="py-2 pr-3 text-right tabular-nums text-tinta-suave">
        {formatarReais(agora)}
      </td>
      <td
        className={`py-2 text-right tabular-nums ${
          mudou ? "font-medium text-vinho" : "text-tinta-suave"
        } ${forte ? "text-base" : ""}`}
      >
        {formatarReais(depois)}
      </td>
    </tr>
  );
}

export function AjustarValores({
  codigo,
  descontoPontosBase,
  orcamento,
  totalCentavos,
  sinalCentavos,
  sinalPontosBase,
}: {
  codigo: string;
  /** O desconto que já está na reserva. 1000 = 10%. */
  descontoPontosBase: number;
  /** A cópia congelada do preço, de onde a prévia recalcula. */
  orcamento: Orcamento;
  /** O total gravado na reserva — o que a coluna "agora" mostra. */
  totalCentavos: number;
  /** O sinal gravado na reserva. */
  sinalCentavos: number;
  /** O sinal da casa, em pontos-base: o total mudou, o sinal muda junto. */
  sinalPontosBase: number;
}) {
  const [estado, agir, pendente] = useActionState<EstadoDaAcao, FormData>(
    ajustarValores,
    null,
  );

  /*
    O campo é controlado porque a prévia depende dele a cada tecla.

    Guardo TEXTO, não número: enquanto a pessoa apaga para digitar outro
    valor o campo fica vazio, e um `number` no estado viraria 0 — a prévia
    saltaria para "100% do total" no meio da digitação e assustaria quem está
    só trocando 8 por 12.
  */
  const [texto, setTexto] = useState(String(descontoPontosBase / 100));
  /*
    `type="number"` já entrega ponto decimal ou string vazia — o navegador não
    deixa a vírgula chegar aqui. É o mesmo campo dos outros percentuais do
    painel (sinal, desconto do lançamento, política), e quem digita 8,5 por
    hábito vê o campo não aceitar a vírgula: funciona com 8.5 ou com as
    setinhas de meio em meio. Trocar só este para texto deixaria o painel
    inconsistente; mudar todos é outra conversa.
  */
  const digitado = Number(texto);
  const valido =
    texto.trim() !== "" &&
    Number.isFinite(digitado) &&
    digitado >= 0 &&
    digitado <= 100;

  /*
    A MESMA função que o servidor chama, rodando aqui no navegador.

    O motor é puro, então a conta da tela e a conta do banco são uma só. Se um
    dia alguém mudar a ordem dos passos do cálculo, as duas mudam juntas — e o
    teste de equivalência em `motor.test.ts` é quem segura isso.
  */
  const pontosBase = valido
    ? pontosBaseDePercentual(digitado)
    : descontoPontosBase;
  const depois = reaplicarDescontoManual(orcamento, pontosBase, sinalPontosBase);
  const mudou = pontosBase !== descontoPontosBase;

  /*
    A coluna "agora" vem do que está GRAVADO, não de um recálculo.

    Recalcular os dois lados pareceria mais simétrico e seria pior: se o
    percentual do sinal da casa mudou depois que esta reserva nasceu, o
    recálculo mostraria um sinal "atual" que ninguém nunca cobrou, diferente
    do que a própria ficha exibe duas linhas acima. A coluna da esquerda é
    para conferir, então tem de ser o número do banco.
  */
  const antes = {
    descontoManualCentavos: orcamento.descontoManualCentavos,
    totalCentavos,
    sinalCentavos,
    saldoCentavos: totalCentavos - sinalCentavos,
  };
  const diferenca = depois.totalCentavos - antes.totalCentavos;

  return (
    <form action={agir} className="mt-4">
      <input type="hidden" name="codigo" value={codigo} />

      {estado?.erro && (
        <p
          role="alert"
          className="mb-4 rounded-lg border border-vinho/30 bg-vinho/5 px-4 py-3 text-sm text-vinho"
        >
          {estado.erro}
        </p>
      )}
      {estado?.aviso && (
        <p
          role="status"
          className="mb-4 rounded-lg border border-mata/30 bg-mata/5 px-4 py-3 text-sm break-words text-mata"
        >
          {estado.aviso}
        </p>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-32 grow sm:grow-0">
          <label htmlFor="descontoPercentual" className="block text-sm font-medium">
            Desconto (%)
          </label>
          <input
            id="descontoPercentual"
            name="descontoPercentual"
            type="number"
            min={0}
            max={100}
            step={0.5}
            inputMode="decimal"
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            aria-describedby="previa-do-desconto"
            className={CAMPO}
          />
        </div>

        <button
          type="submit"
          disabled={pendente || !valido || !mudou}
          className={`${BOTAO} bg-vinho text-creme hover:bg-vinho-escuro`}
        >
          {pendente ? "Ajustando…" : "Ajustar o valor"}
        </button>
      </div>

      {/*
        A prévia, antes de gravar.

        O número aparece enquanto se digita e NADA acontece no banco até o
        clique. É a diferença entre experimentar um desconto e torcer para que
        ele tenha dado certo: dar 8%, ver R$ 2.264,12 na tela e só então
        decidir se manda ao hóspede.
      */}
      <div
        id="previa-do-desconto"
        aria-live="polite"
        className="mt-4 overflow-x-auto rounded-xl border border-borda bg-creme-fundo px-4 py-1"
      >
        <table className="w-full min-w-[19rem] text-sm">
          <caption className="sr-only">
            Comparação entre os valores atuais da reserva e os valores com o
            desconto digitado
          </caption>
          <thead>
            <tr className="text-xs uppercase tracking-wide text-tinta-suave">
              <td />
              <th scope="col" className="py-2 pr-3 text-right font-medium">
                Agora
              </th>
              <th scope="col" className="py-2 text-right font-medium">
                {mudou && valido
                  ? `Com ${String(digitado).replace(".", ",")}%`
                  : "Com o desconto"}
              </th>
            </tr>
          </thead>
          <tbody>
            <LinhaDaPrevia
              rotulo="Desconto concedido"
              agora={antes.descontoManualCentavos}
              depois={depois.descontoManualCentavos}
            />
            <LinhaDaPrevia
              rotulo="Total da reserva"
              agora={antes.totalCentavos}
              depois={depois.totalCentavos}
              forte
            />
            <LinhaDaPrevia
              rotulo={`Sinal (${sinalPontosBase / 100}%)`}
              agora={antes.sinalCentavos}
              depois={depois.sinalCentavos}
            />
            <LinhaDaPrevia
              rotulo="Saldo para a chegada"
              agora={antes.saldoCentavos}
              depois={depois.saldoCentavos}
            />
          </tbody>
          {/*
            A diferença, escrita por extenso, porque é a pergunta real.

            A tabela já tem os dois totais, mas subtrair de cabeça R$ 1.384,65
            de R$ 1.498,68 no balcão, com o hóspede esperando, é pedir erro. E
            o sinal da conta importa: baixar o desconto de 15% para 8% faz o
            hóspede pagar MAIS, e a tabela sozinha não diz isso em voz alta.
          */}
          {mudou && valido && (
            <tfoot>
              <tr className="border-t-2 border-borda">
                <th
                  scope="row"
                  colSpan={2}
                  className="py-2 pr-3 text-left font-normal"
                >
                  {diferenca < 0
                    ? "O hóspede paga a menos"
                    : "O hóspede paga a mais"}
                </th>
                <td
                  className={`py-2 text-right font-medium tabular-nums ${
                    diferenca < 0 ? "text-mata" : "text-vinho"
                  }`}
                >
                  {formatarReais(Math.abs(diferenca))}
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {/*
        O texto diz as DUAS coisas que podem acontecer, e não só a comum.

        Prometer "o hóspede recebe o Pix novo na hora" seria mentir para quem
        tem limite de desconto: nesse caso a reserva vai esperar aprovação e
        nada sai, de propósito — pedir o Pix de um preço que o Gerente ainda
        pode recusar é pior do que não pedir nada.
      */}
      <p className="mt-3 max-w-prose text-sm text-tinta-suave">
        {!valido
          ? "Digite um percentual de 0 a 100."
          : !mudou
            ? "É o desconto que a reserva já tem. Mude o percentual para ajustar."
            : "Nada foi gravado ainda. Ao clicar em ajustar, o valor novo vai para o banco e, se couber no seu limite, o hóspede recebe na hora o Pix corrigido — o antigo continua na mão dele com o valor velho. Acima do limite, a reserva fica aguardando aprovação e o hóspede não é avisado até lá."}
      </p>
      <p className="mt-2 max-w-prose text-sm text-tinta-suave">
        O desconto incide sobre as diárias, antes dos extras e das taxas.
      </p>
    </form>
  );
}
