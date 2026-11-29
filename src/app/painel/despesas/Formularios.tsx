"use client";

import { useActionState } from "react";

import { CATEGORIAS, ROTULO_CATEGORIA } from "@/modules/despesas/cliente";

import {
  type EstadoDaDespesa,
  apagar,
  corrigir,
  lancar,
} from "./acoes";

const CAMPO = "mt-1 w-full rounded-lg border border-borda bg-creme px-3 py-2 text-sm";
const ROTULO = "block text-xs tracking-wide text-tinta-suave uppercase";

function Recado({ estado }: { estado: EstadoDaDespesa }) {
  if (!estado) return null;
  if (estado.erro) {
    return (
      <p
        role="alert"
        className="mb-4 rounded-lg border border-vinho/30 bg-vinho/5 px-4 py-3 text-sm text-vinho"
      >
        {estado.erro}
      </p>
    );
  }
  return (
    <p
      role="status"
      className="mb-4 rounded-lg border border-mata/30 bg-mata/5 px-4 py-3 text-sm text-mata"
    >
      {estado.aviso}
    </p>
  );
}

export function NovaDespesa({ hoje }: { hoje: string }) {
  const [estado, agir, pendente] = useActionState<EstadoDaDespesa, FormData>(
    lancar,
    null,
  );

  return (
    <>
      <Recado estado={estado} />
      <form action={agir} className="grid gap-4 sm:grid-cols-6">
        <div className="sm:col-span-2">
          <label htmlFor="data" className={ROTULO}>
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

        <div className="sm:col-span-2">
          <label htmlFor="categoria" className={ROTULO}>
            Categoria
          </label>
          <select id="categoria" name="categoria" className={CAMPO}>
            {CATEGORIAS.map((c) => (
              <option key={c} value={c}>
                {ROTULO_CATEGORIA[c]}
              </option>
            ))}
          </select>
        </div>

        <div className="sm:col-span-2">
          <label htmlFor="valor" className={ROTULO}>
            Valor
          </label>
          <input
            id="valor"
            name="valor"
            required
            inputMode="decimal"
            placeholder="1.234,56"
            className={CAMPO}
          />
        </div>

        <div className="sm:col-span-3">
          <label htmlFor="descricao" className={ROTULO}>
            Descrição
          </label>
          <input
            id="descricao"
            name="descricao"
            required
            minLength={3}
            maxLength={200}
            placeholder="conta de luz de novembro"
            className={CAMPO}
          />
        </div>

        <div className="sm:col-span-2">
          <label htmlFor="fornecedor" className={ROTULO}>
            Fornecedor
          </label>
          <input
            id="fornecedor"
            name="fornecedor"
            maxLength={120}
            className={CAMPO}
          />
        </div>

        <div>
          <label htmlFor="forma" className={ROTULO}>
            Forma
          </label>
          <select id="forma" name="forma" className={CAMPO}>
            <option value="pix">Pix</option>
            <option value="cartao">Cartão</option>
            <option value="dinheiro">Dinheiro</option>
            <option value="transferencia">Transferência</option>
            <option value="boleto">Boleto</option>
            <option value="outro">Outro</option>
          </select>
        </div>

        <div className="sm:col-span-6">
          <label className="flex cursor-pointer items-start gap-2 text-sm">
            <input type="checkbox" name="devolucao" className="mt-0.5" />
            <span>
              Isto é uma <strong className="font-medium">devolução</strong> do
              fornecedor
              <span className="block text-xs text-tinta-suave">
                entra com sinal negativo e abate o custo do mês, em vez de
                somar
              </span>
            </span>
          </label>
        </div>

        <div className="sm:col-span-6">
          <button
            type="submit"
            disabled={pendente}
            className="rounded-full bg-vinho px-7 py-3 font-medium text-creme transition-colors hover:bg-vinho-escuro disabled:opacity-50"
          >
            {pendente ? "Lançando…" : "Lançar despesa"}
          </button>
        </div>
      </form>
    </>
  );
}

export function Corrigir({
  id,
  descricao,
  valor,
  categoria,
  devolucao,
}: {
  id: string;
  descricao: string;
  valor: string;
  categoria: string;
  /** O lançamento é uma devolução — a caixa abre marcada. */
  devolucao: boolean;
}) {
  const [estado, agir, pendente] = useActionState<EstadoDaDespesa, FormData>(
    corrigir,
    null,
  );
  const [estadoApagar, agirApagar, apagando] = useActionState<
    EstadoDaDespesa,
    FormData
  >(apagar, null);

  return (
    <>
      <Recado estado={estado ?? estadoApagar} />
      <details className="mt-2">
        <summary className="cursor-pointer text-sm text-tinta-suave hover:text-vinho">
          Corrigir
        </summary>

        <form action={agir} className="mt-3 grid gap-3 sm:grid-cols-6">
          <input type="hidden" name="id" value={id} />
          <div className="sm:col-span-3">
            <label className={ROTULO}>Descrição</label>
            <input
              name="descricao"
              defaultValue={descricao}
              minLength={3}
              className={CAMPO}
            />
          </div>
          <div className="sm:col-span-2">
            <label className={ROTULO}>Categoria</label>
            <select name="categoria" defaultValue={categoria} className={CAMPO}>
              {CATEGORIAS.map((c) => (
                <option key={c} value={c}>
                  {ROTULO_CATEGORIA[c]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={ROTULO}>Valor</label>
            <input name="valor" defaultValue={valor} className={CAMPO} />
          </div>

          {/* O valor acima está em módulo, porque é assim que se digita. Sem
              esta caixa a correção gravaria sempre positivo, e quem entrasse
              numa devolução só para arrumar a descrição a transformaria em
              despesa — R$ 59,90 de abatimento virando R$ 59,90 de cobrança. */}
          <div className="sm:col-span-6">
            <label className="flex cursor-pointer items-start gap-2 text-sm">
              <input
                type="checkbox"
                name="devolucao"
                defaultChecked={devolucao}
                className="mt-0.5"
              />
              <span>
                Isto é uma <strong className="font-medium">devolução</strong> do
                fornecedor
                <span className="block text-xs text-tinta-suave">
                  desmarque se o lançamento foi feito como devolução por engano
                </span>
              </span>
            </label>
          </div>

          <div className="sm:col-span-6">
            <button
              type="submit"
              disabled={pendente}
              className="rounded-full border border-vinho px-5 py-2.5 text-sm font-medium text-vinho transition-colors hover:bg-vinho/5 disabled:opacity-50"
            >
              {pendente ? "Salvando…" : "Salvar correção"}
            </button>
          </div>
        </form>

        <form action={agirApagar} className="mt-4 border-t border-borda pt-3">
          <input type="hidden" name="id" value={id} />
          <p className="mb-2 max-w-prose text-sm leading-relaxed text-tinta-suave">
            Lançada por engano? Apagar tira a linha do relatório. O valor fica
            na auditoria, com quem apagou.
          </p>
          <button
            type="submit"
            disabled={apagando}
            className="text-sm text-vinho hover:underline disabled:opacity-50"
          >
            {apagando ? "Apagando…" : "Apagar este lançamento"}
          </button>
        </form>
      </details>
    </>
  );
}
