"use client";

import { useActionState } from "react";

import { ROTULO_PECA, type PecaDeEnxoval } from "@/modules/enxoval/cliente";

import {
  type EstadoDoEnxoval,
  contar,
  corrigirCamas,
  novoQuarto,
} from "./acoes";

const CAMPO =
  "mt-1 w-full rounded-lg border border-borda bg-creme px-3 py-2 text-sm";
const ROTULO = "block text-xs tracking-wide text-tinta-suave uppercase";
const BOTAO =
  "rounded-full border border-vinho px-5 py-2.5 text-sm font-medium text-vinho transition-colors hover:bg-vinho/5 disabled:opacity-50";

function Recado({ estado }: { estado: EstadoDoEnxoval }) {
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

/** Corrige as camas de um quarto — e com elas, o kit. */
export function Camas({
  id,
  nome,
  camasCasal,
  camasSolteiro,
  banheiros,
}: {
  id: string;
  nome: string;
  camasCasal: number;
  camasSolteiro: number;
  banheiros: number;
}) {
  const [estado, agir, pendente] = useActionState<EstadoDoEnxoval, FormData>(
    corrigirCamas,
    null,
  );

  return (
    <>
      <Recado estado={estado} />
      <details className="mt-3">
        <summary className="cursor-pointer text-sm text-tinta-suave hover:text-vinho">
          Corrigir as camas
        </summary>
        <form action={agir} className="mt-3 grid gap-3 sm:grid-cols-8">
          <input type="hidden" name="id" value={id} />
          <div className="sm:col-span-3">
            <label className={ROTULO}>Nome</label>
            <input name="nome" defaultValue={nome} minLength={2} className={CAMPO} />
          </div>
          <div className="sm:col-span-2">
            <label className={ROTULO}>Camas de casal</label>
            <input
              name="camasCasal"
              type="number"
              min={0}
              max={99}
              defaultValue={camasCasal}
              className={CAMPO}
            />
          </div>
          <div className="sm:col-span-2">
            <label className={ROTULO}>De solteiro</label>
            <input
              name="camasSolteiro"
              type="number"
              min={0}
              max={99}
              defaultValue={camasSolteiro}
              className={CAMPO}
            />
          </div>
          <div>
            <label className={ROTULO}>Banheiros</label>
            <input
              name="banheiros"
              type="number"
              min={0}
              max={99}
              defaultValue={banheiros}
              className={CAMPO}
            />
          </div>
          <div className="sm:col-span-8">
            <button type="submit" disabled={pendente} className={BOTAO}>
              {pendente ? "Salvando…" : "Salvar as camas"}
            </button>
            <p className="mt-2 max-w-prose text-xs leading-relaxed text-tinta-suave">
              O kit de enxoval sai daqui. Não há tela para editar o kit, de
              propósito: ele é calculado das camas, e um segundo cadastro
              envelheceria calado.
            </p>
          </div>
        </form>
      </details>
    </>
  );
}

/** Cadastra um quarto novo na casa. */
export function NovoQuarto({ unidadeId }: { unidadeId: string }) {
  const [estado, agir, pendente] = useActionState<EstadoDoEnxoval, FormData>(
    novoQuarto,
    null,
  );

  return (
    <>
      <Recado estado={estado} />
      <details className="mt-4">
        <summary className="cursor-pointer text-sm text-tinta-suave hover:text-vinho">
          Cadastrar outro quarto
        </summary>
        <form action={agir} className="mt-3 grid gap-3 sm:grid-cols-8">
          <input type="hidden" name="unidadeId" value={unidadeId} />
          <div className="sm:col-span-3">
            <label htmlFor="nome-novo" className={ROTULO}>
              Nome
            </label>
            <input
              id="nome-novo"
              name="nome"
              required
              minLength={2}
              placeholder="Suíte 04"
              className={CAMPO}
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="casal-novo" className={ROTULO}>
              Camas de casal
            </label>
            <input
              id="casal-novo"
              name="camasCasal"
              type="number"
              min={0}
              max={99}
              defaultValue={1}
              className={CAMPO}
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="solteiro-novo" className={ROTULO}>
              De solteiro
            </label>
            <input
              id="solteiro-novo"
              name="camasSolteiro"
              type="number"
              min={0}
              max={99}
              defaultValue={0}
              className={CAMPO}
            />
          </div>
          <div>
            <label htmlFor="banheiros-novo" className={ROTULO}>
              Banheiros
            </label>
            <input
              id="banheiros-novo"
              name="banheiros"
              type="number"
              min={0}
              max={99}
              defaultValue={1}
              className={CAMPO}
            />
          </div>
          <div className="sm:col-span-8">
            <button type="submit" disabled={pendente} className={BOTAO}>
              {pendente ? "Cadastrando…" : "Cadastrar quarto"}
            </button>
          </div>
        </form>
      </details>
    </>
  );
}

/** Registra a contagem de uma peça. Substitui o número, não soma. */
export function Contagem({
  peca,
  quantidade,
  onde,
}: {
  peca: PecaDeEnxoval;
  quantidade: number;
  onde: string | null;
}) {
  const [estado, agir, pendente] = useActionState<EstadoDoEnxoval, FormData>(
    contar,
    null,
  );

  return (
    <>
      <form action={agir} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="peca" value={peca} />
        <div className="w-24">
          <label htmlFor={`q-${peca}`} className="sr-only">
            Quantas {ROTULO_PECA[peca].toLowerCase()}
          </label>
          <input
            id={`q-${peca}`}
            name="quantidade"
            type="number"
            min={0}
            max={99}
            defaultValue={quantidade}
            className="w-full rounded-lg border border-borda bg-creme px-3 py-2 text-sm tabular-nums"
          />
        </div>
        <div className="w-40">
          <label htmlFor={`onde-${peca}`} className="sr-only">
            Onde fica guardado
          </label>
          <input
            id={`onde-${peca}`}
            name="onde"
            defaultValue={onde ?? ""}
            maxLength={120}
            placeholder="onde fica"
            className="w-full rounded-lg border border-borda bg-creme px-3 py-2 text-sm"
          />
        </div>
        <button
          type="submit"
          disabled={pendente}
          className="rounded-full border border-borda px-4 py-2 text-sm transition-colors hover:border-vinho/40 disabled:opacity-50"
        >
          {pendente ? "…" : "Contar"}
        </button>
      </form>
      {estado?.erro && (
        <p role="alert" className="mt-1 text-xs text-vinho">
          {estado.erro}
        </p>
      )}
    </>
  );
}
