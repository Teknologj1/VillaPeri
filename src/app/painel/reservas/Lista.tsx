import { connection } from "next/server";
import Link from "next/link";

import { withTenant } from "@/db/tenant";
import { formatarNoite, formatarInstante, hojeNaPropriedade } from "@/lib/data";
import { formatarReais } from "@/lib/dinheiro";
import { exigirSessao } from "@/lib/sessao";
import { formatarTelefone } from "@/lib/telefone";
import { buscarPropriedade } from "@/modules/anfitriao";
import { podeNoModulo } from "@/modules/autenticacao";
import { notificacoesDe } from "@/modules/notificacoes";
import {
  COR_ETAPA,
  type Etapa,
  type ItemDoFluxo,
  ROTULO_ETAPA,
  TODAS_AS_ETAPAS,
  listarFluxo,
  oQueFalta,
  separarObservacao,
  vencida,
} from "@/modules/reservas";

import { EtiquetaFnrh } from "../_componentes/Etiqueta";
import { SemAcesso } from "../_componentes/SemAcesso";
import { Descartar, Mover } from "./Formularios";

export type Filtros = {
  etapas?: Etapa[];
  de?: string;
  ate?: string;
  busca?: string;
};

const ROTULO_ORIGEM: Record<string, string> = {
  site: "site",
  riia: "RIIA",
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  indicacao: "indicação",
  balcao: "balcão",
  airbnb: "Airbnb",
  marketplace: "marketplace",
};

/**
 * A cor da linha do "falta", pelo dono do próximo passo.
 *
 * Mesma lógica das etapas: vinho é o que espera a casa, e é o que a recepção
 * tem de achar sem ler a lista inteira. O resto fica discreto de propósito —
 * destacar tudo é não destacar nada.
 */
const COR_FALTA: Record<string, string> = {
  casa: "text-vinho",
  hospede: "text-tinta-suave",
  sistema: "text-tinta-suave",
  ninguem: "text-tinta-suave",
};

export async function Lista({ filtros }: { filtros: Filtros }) {
  const sessao = await exigirSessao();
  if (!podeNoModulo(sessao, "reservas", "ver")) {
    return <SemAcesso modulo="reservas" />;
  }

  /*
    O "agora" da tela, lido uma vez só.

    Uma vez porque a lista inteira tem de julgar o prazo pelo mesmo instante:
    chamar `new Date()` por cartão deixaria duas pré-reservas de mesmo
    vencimento em lados diferentes da fronteira, por causa dos milissegundos
    entre um e outro. E `connection()` antes, porque em Cache Components ler o
    relógio sem isso faz a página inteira sair do cache de outro jeito.
  */
  await connection();
  const agora = new Date();

  const { itens, temChavePix, fuso, avisos } = await withTenant(
    sessao.anfitriaoId,
    async (tx) => {
      const lista = await listarFluxo(tx, filtros);
      const casa = await buscarPropriedade(tx);

      /*
        O estado do aviso de cada pedido.

        Existe porque a falha era INVISÍVEL: o descarte dizia "pedido
        descartado", a mensagem ficava parada na fila, e não havia nada na tela
        que dissesse isso. Quem descartou foi embora achando que o hóspede
        tinha sido avisado.

        Só para os pedidos: reserva tem ficha própria, e lá o estado dos envios
        aparece inteiro.
      */
      const porPedido = new Map<
        string,
        Awaited<ReturnType<typeof notificacoesDe>>
      >();
      for (const i of lista) {
        if (i.tipo !== "pedido") continue;
        const ns = await notificacoesDe(tx, "solicitacao", i.id);
        if (ns.length > 0) porPedido.set(i.id, ns);
      }

      return {
        itens: lista,
        temChavePix: Boolean(casa.chavePix),
        fuso: casa.fuso,
        avisos: porPedido,
      };
    },
  );

  if (itens.length === 0) {
    return (
      <p className="mt-8 rounded-xl border border-borda bg-creme-fundo px-5 py-4 text-tinta-suave">
        Nada com esses filtros.
      </p>
    );
  }

  const podeCriar = podeNoModulo(sessao, "reservas", "lancar");
  const podeMover = podeNoModulo(sessao, "reservas", "editar");

  const hoje = hojeNaPropriedade(fuso, agora);

  return (
    <>
      <p className="mt-8 text-sm text-tinta-suave">
        {itens.length} {itens.length === 1 ? "atendimento" : "atendimentos"}
      </p>

      {/* Uma lista de cartões, não uma tabela: a recepção abre isso no
          celular, e tabela de oito colunas em tela de 360px vira rolagem
          horizontal que esconde justamente o nome do hóspede. */}
      <ul className="mt-4 space-y-3">
        {itens.map((i) => (
          <li key={`${i.tipo}-${i.id}`}>
            <Cartao
              item={i}
              agora={agora}
              hoje={hoje}
              temChavePix={temChavePix}
              fuso={fuso}
              avisos={avisos.get(i.id) ?? []}
              podeCriar={podeCriar}
              podeMover={podeMover}
            />
          </li>
        ))}
      </ul>

      {!podeMover && (
        <p className="mt-4 max-w-prose text-sm leading-relaxed text-tinta-suave">
          Seu perfil acompanha os atendimentos, mas não os responde nem os
          descarta.
        </p>
      )}
    </>
  );
}

function Cartao({
  item: i,
  agora,
  hoje,
  temChavePix,
  fuso,
  avisos,
  podeCriar,
  podeMover,
}: {
  item: ItemDoFluxo;
  agora: Date;
  hoje: string;
  temChavePix: boolean;
  fuso: string;
  avisos: Awaited<ReturnType<typeof notificacoesDe>>;
  podeCriar: boolean;
  podeMover: boolean;
}) {
  const prazoVencido =
    i.tipo === "reserva" &&
    vencida({ status: i.statusReserva!, expiraEm: i.expiraEm }, agora);

  const falta = oQueFalta({
    etapa: i.etapa,
    fnrhStatus: i.fnrhStatus,
    pagoCentavos: i.pagoCentavos,
    totalCentavos: i.totalCentavos ?? 0,
    temChavePix,
    vencida: prazoVencido,
    estadiaPassou: i.saida <= hoje,
  });
  const restante = (i.totalCentavos ?? 0) - i.pagoCentavos;

  const cabeca = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="font-medium">{i.nome}</span>
      <span
        className={`inline-block shrink-0 rounded-full px-3 py-1 text-xs font-medium whitespace-nowrap ${COR_ETAPA[i.etapa]}`}
      >
        {ROTULO_ETAPA[i.etapa]}
      </span>
      {i.fnrhStatus && <EtiquetaFnrh status={i.fnrhStatus} />}
      <span className="text-xs text-tinta-suave">
        por {ROTULO_ORIGEM[i.origem] ?? i.origem}
      </span>
      <span className="ml-auto font-mono text-xs text-tinta-suave">
        {i.codigo}
      </span>
    </div>
  );

  const corpo = (
    <div className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm text-tinta-suave">
      <span>
        {formatarNoite(i.entrada, false)} a {formatarNoite(i.saida)}
      </span>
      <span>
        {i.adultos + i.criancas}{" "}
        {i.adultos + i.criancas === 1 ? "pessoa" : "pessoas"}
      </span>
      {i.totalCentavos !== null && (
        <span>
          {i.tipo === "pedido" ? "cotado em " : ""}
          {formatarReais(i.totalCentavos)}
        </span>
      )}
      {i.tipo === "reserva" &&
        (restante > 0 ? (
          <span className="text-vinho">falta {formatarReais(restante)}</span>
        ) : (
          <span className="text-mata">pago</span>
        ))}
    </div>
  );

  /*
    A linha que substitui saber de cabeça.

    Era isto que vivia na cabeça de quem atende: olhar o status, lembrar o que
    ele implica e decidir de quem é a vez. Agora está escrito no cartão, com o
    dono na frente — porque "o que falta" sem dono vira lista de culpa difusa,
    e quem está no balcão precisa achar o que é DELA.
  */
  const linhaDoFalta = falta.deQuem !== "ninguem" && (
    <p className={`mt-2 text-sm ${COR_FALTA[falta.deQuem]}`}>
      <span className="font-medium">
        {falta.deQuem === "casa"
          ? "Falta"
          : falta.deQuem === "hospede"
            ? "Com o hóspede"
            : "Sozinho"}
      </span>{" "}
      · {falta.frase}
      {/* O prazo só se anuncia enquanto ainda é prazo. Vencido, quem conta a
          história é a frase do "falta", que já diz o que fazer. */}
      {i.expiraEm && !prazoVencido && i.etapa === "aguardando_sinal" && (
        <span className="text-tinta-suave">
          {" "}
          · segura até {formatarInstante(i.expiraEm, fuso)}
        </span>
      )}
    </p>
  );

  // A reserva tem ficha; o cartão inteiro vira o link para ela.
  if (i.tipo === "reserva") {
    return (
      <Link
        href={`/painel/reservas/${i.codigo}`}
        className="block rounded-xl border border-borda bg-creme-fundo px-5 py-4 transition-colors hover:border-vinho/40"
      >
        {cabeca}
        {corpo}
        {linhaDoFalta}
      </Link>
    );
  }

  // O pedido não tem ficha, e tem botões dentro: cartão sem link, senão cada
  // botão viraria um clique dentro de um link, que o navegador resolve como
  // navegação.
  const { doHospede, dasNotas } = separarObservacao(i.observacao);
  const parametros = new URLSearchParams({
    entrada: i.entrada,
    saida: i.saida,
    adultos: String(i.adultos),
    criancas: String(i.criancas),
    solicitacao: i.id,
  });
  const aoHospede = avisos.filter((x) => x.paraQuem === "hospede");
  const presas = aoHospede.filter((x) => x.status !== "enviada");
  const erro = presas.find((x) => x.ultimoErro)?.ultimoErro;

  return (
    <div className="rounded-xl border border-borda bg-creme-fundo px-5 py-4">
      {cabeca}
      {corpo}
      {linhaDoFalta}

      {/* Duas vozes, separadas: entre aspas só o que o hóspede escreveu. A
          nota da recepção dentro das aspas dele punha na boca de quem pediu o
          que a casa anotou. */}
      {doHospede && <p className="mt-3 leading-relaxed">“{doHospede}”</p>}
      {dasNotas.map((nota, n) => (
        <p key={n} className="mt-2 text-sm leading-relaxed text-tinta-suave">
          <span className="tracking-wide uppercase">Nota da casa</span> · {nota}
        </p>
      ))}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        {i.telefone && (
          <a
            href={`https://wa.me/${i.telefone.replace(/\D/g, "")}`}
            className="rounded-full border border-borda px-5 py-2 text-sm font-medium transition-colors hover:border-vinho/40"
          >
            WhatsApp {formatarTelefone(i.telefone)}
          </a>
        )}
        {podeCriar && i.statusPedido !== "descartada" && (
          <Link
            href={`/painel/reservas/nova?${parametros}`}
            className="rounded-full bg-vinho px-5 py-2 text-sm font-medium text-creme transition-colors hover:bg-vinho-escuro"
          >
            Criar reserva
          </Link>
        )}
        {podeMover && i.statusPedido === "nova" && (
          <Mover id={i.id} status="respondida" texto="Já respondi" />
        )}
        {podeMover && i.statusPedido === "descartada" && (
          <Mover id={i.id} status="nova" texto="Reabrir" destaque />
        )}
      </div>

      {aoHospede.length > 0 && (
        <p
          className={`mt-3 rounded-lg px-4 py-2.5 text-sm leading-relaxed ${
            presas.length === 0
              ? "bg-mata/5 text-mata"
              : "border border-dourado/40 bg-dourado/10"
          }`}
        >
          {presas.length === 0
            ? `Aviso entregue a quem pediu, por ${aoHospede
                .map((x) => (x.canal === "email" ? "e-mail" : "WhatsApp"))
                .join(" e ")}.`
            : `Aviso AINDA NA FILA (${presas
                .map((x) => (x.canal === "email" ? "e-mail" : "WhatsApp"))
                .join(" e ")}). Quem pediu não recebeu.`}
          {erro && (
            <span className="mt-1 block text-xs text-tinta-suave">{erro}</span>
          )}
        </p>
      )}

      {podeMover &&
        (i.statusPedido === "nova" || i.statusPedido === "respondida") && (
          <Descartar
            id={i.id}
            canais={[
              ...(i.telefone ? ["WhatsApp"] : []),
              ...(i.email ? ["e-mail"] : []),
            ]}
          />
        )}
    </div>
  );
}

/**
 * O formulário de filtro. Por GET: o resultado fica na URL, funciona sem
 * JavaScript e a equipe consegue mandar um link de "as confirmadas de
 * dezembro" no grupo.
 */
export function Filtro({ filtros }: { filtros: Filtros }) {
  const CAMPO =
    "mt-2 w-full rounded-lg border border-borda bg-creme px-4 py-2.5";

  /*
    Fechado quando ninguém filtrou, aberto quando alguém filtrou.

    No celular o formulário aberto ocupa uns dois terços da tela, e a recepção
    abre esta página para ver a LISTA — rolar meio metro de filtro antes do
    primeiro cartão, dez vezes por dia, é o tipo de atrito que faz a pessoa
    parar de usar a tela. Aberto quando há filtro porque aí a pergunta mudou:
    quem filtrou quer ver, e ajustar, o que filtrou.
  */
  const ativos = [
    filtros.busca?.trim(),
    filtros.de,
    filtros.ate,
    filtros.etapas?.length ? `${filtros.etapas.length}` : null,
  ].filter(Boolean).length;

  return (
    <details open={ativos > 0} className="mt-8 rounded-xl border border-borda">
      <summary className="cursor-pointer list-none px-5 py-3 text-sm font-medium marker:content-none">
        <span className="text-vinho underline underline-offset-4">
          {ativos > 0 ? "Filtro" : "Filtrar"}
        </span>
        {ativos > 0 && (
          <span className="ml-2 text-tinta-suave">
            · {ativos} {ativos === 1 ? "critério" : "critérios"}
          </span>
        )}
      </summary>
      <form className="grid gap-4 px-5 pb-5 sm:grid-cols-4">
      <div className="sm:col-span-2">
        <label htmlFor="busca" className="block text-sm font-medium">
          Nome ou código
        </label>
        <input
          id="busca"
          name="busca"
          defaultValue={filtros.busca}
          placeholder="Maria, ou R-4K7P"
          className={CAMPO}
        />
      </div>
      <div>
        <label htmlFor="de" className="block text-sm font-medium">
          A partir de
        </label>
        <input
          id="de"
          name="de"
          type="date"
          defaultValue={filtros.de}
          className={CAMPO}
        />
      </div>
      <div>
        <label htmlFor="ate" className="block text-sm font-medium">
          Até
        </label>
        <input
          id="ate"
          name="ate"
          type="date"
          defaultValue={filtros.ate}
          className={CAMPO}
        />
      </div>

      <fieldset className="sm:col-span-4">
        <legend className="text-sm font-medium">Etapa</legend>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
          {TODAS_AS_ETAPAS.map((e) => (
            <label key={e} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="etapa"
                value={e}
                defaultChecked={filtros.etapas?.includes(e)}
                className="size-4 accent-vinho"
              />
              <span
                className={`inline-block shrink-0 rounded-full px-3 py-1 text-xs font-medium whitespace-nowrap ${COR_ETAPA[e]}`}
              >
                {ROTULO_ETAPA[e]}
              </span>
            </label>
          ))}
        </div>
        <p className="mt-2 text-xs text-tinta-suave">
          Nenhuma marcada mostra o que está em andamento. Marque
          “Encerrada” para ver também o que já fechou.
        </p>
      </fieldset>

      <div className="sm:col-span-4 flex flex-wrap gap-3">
        <button
          type="submit"
          className="rounded-full bg-vinho px-7 py-3 font-medium text-creme transition-colors hover:bg-vinho-escuro"
        >
          Filtrar
        </button>
        <Link
          href="/painel/reservas"
          className="rounded-full border border-borda px-7 py-3 font-medium transition-colors hover:border-vinho/40"
        >
          Limpar
        </Link>
      </div>
      </form>
    </details>
  );
}
