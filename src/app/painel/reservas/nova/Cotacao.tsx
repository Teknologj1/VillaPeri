import { withTenant } from "@/db/tenant";
import { type Noite, formatarPeriodo, noitesDaEstadia } from "@/lib/data";
import { exigirSessao } from "@/lib/sessao";
import {
  buscarPropriedade,
  listarTipos,
  listarUnidadesAtivas,
} from "@/modules/anfitriao";
import { podeNoModulo } from "@/modules/autenticacao";
import { consultarDisponibilidade } from "@/modules/calendario";
import { buscarSolicitacao } from "@/modules/reservas";
import { SemTarifaError, orcarEstadia } from "@/modules/tarifas";

import {
  AvisoDeDisponibilidade,
  NoiteANoite,
  TotalDoOrcamento,
} from "../../_componentes/Orcamento";
import { SemAcesso } from "../../_componentes/SemAcesso";
import { Confirmar } from "./Confirmar";

export type Pedido = {
  entrada: string;
  saida: string;
  adultos: number;
  criancas: number;
  /** Desconto manual em percentual, como a recepção digita: 10 é 10%. */
  desconto: number;
  solicitacaoId?: string;
};

function Aviso({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-8 rounded-xl border border-vinho/30 bg-vinho/5 px-5 py-4 leading-relaxed text-vinho">
      {children}
    </p>
  );
}

/**
 * A cotação e, logo abaixo, a confirmação.
 *
 * O preço que a recepção vê aqui é o MESMO que a reserva grava, porque vem do
 * mesmo motor — e é essa igualdade que o portão da Fase 1A cobra. A reserva
 * recalcula na hora de gravar em vez de receber o número da tela: um valor
 * vindo do formulário seria um valor que o cliente pode editar.
 */
export async function Cotacao({ pedido }: { pedido: Pedido }) {
  const sessao = await exigirSessao();
  if (!podeNoModulo(sessao, "reservas", "lancar")) {
    return <SemAcesso modulo="criação de reservas" />;
  }

  let noites: Noite[];
  try {
    noites = noitesDaEstadia(pedido.entrada, pedido.saida);
  } catch {
    return <Aviso>A saída precisa ser depois da entrada.</Aviso>;
  }

  return withTenant(sessao.anfitriaoId, async (tx) => {
    const propriedade = await buscarPropriedade(tx);
    const tipo = (await listarTipos(tx))[0];
    if (!tipo) return <Aviso>Nenhum tipo de acomodação cadastrado.</Aviso>;

    const [disponibilidade, unidades, solicitacao] = await Promise.all([
      consultarDisponibilidade(tx, {
        entrada: pedido.entrada,
        saida: pedido.saida,
        adultos: pedido.adultos,
        criancas: pedido.criancas,
        tipoId: tipo.id,
        // O painel já leu cabeçalhos em `exigirSessao()`.
      }, new Date()),
      listarUnidadesAtivas(tx),
      pedido.solicitacaoId
        ? buscarSolicitacao(tx, pedido.solicitacaoId)
        : Promise.resolve(null),
    ]);

    const oferta = disponibilidade.ofertas[0];
    /*
      O painel escolhe pela lista SEM CONFLITO, e não pela de regras.

      `unidadesLivres` zera a cada regra barrada — mínimo de diárias, folga de
      limpeza, antecedência —, e é assim que tem de ser para a RIIA e para o
      site. Mas aqui zerar a lista desabilitava o botão, e a recepção ficava
      impedida de fazer justamente o que a casa decidiu que ela pode: fechar
      duas noites num feriado de mínimo três, combinado com o proprietário.

      O comentário abaixo prometia isso desde sempre; o código não cumpria.
    */
    const livres = new Set(oferta?.unidadesSemConflito ?? []);
    const limiteDeDesconto = sessao.perfil.descontoMaximoPontosBase / 100;

    let orcamento;
    try {
      orcamento = await orcarEstadia(tx, {
        noites,
        adultos: pedido.adultos,
        criancas: pedido.criancas,
        tipo: {
          id: tipo.id,
          modoPreco: tipo.modoPreco,
          ocupacaoBase: tipo.ocupacaoBase,
        },
        propriedadeId: propriedade.id,
        sinalPontosBase: propriedade.sinalPontosBase,
        /*
          Pontos-base, não percentual: 10% é 1000. O motor trabalha em inteiros
          para o mesmo motivo que o dinheiro — 0,1 em ponto flutuante não é
          0,1, e um centavo de diferença entre a tela e o que gravou vira
          discussão no balcão.
        */
        descontoManualPontosBase: Math.round(pedido.desconto * 100),
      });
    } catch (erro) {
      if (erro instanceof SemTarifaError) {
        return (
          <Aviso>
            Não há diária cadastrada para: {erro.noites.join(", ")}. Cadastre a
            tarifa antes de criar a reserva.
          </Aviso>
        );
      }
      throw erro;
    }

    return (
      <div className="mt-10">
        <AvisoDeDisponibilidade
          disponivel={oferta?.disponivel ?? false}
          unidadesLivres={oferta?.unidadesLivres.length ?? 0}
          motivos={oferta?.motivos ?? []}
        />

        <h2 className="mt-10 font-display text-2xl">
          {formatarPeriodo(pedido.entrada, pedido.saida)}
        </h2>
        <NoiteANoite orcamento={orcamento} />

        <TotalDoOrcamento
          orcamento={orcamento}
          ocupacaoBase={tipo.ocupacaoBase}
          sinalPontosBase={propriedade.sinalPontosBase}
        />

        {/*
          O aviso do limite vem junto do total, e não junto do campo.

          Com o desconto já aplicado na tabela, a pergunta que a recepção faz
          olhando para o número é "posso dar esse?" — e é aqui que ela olha. E
          o aviso só aparece quando há desconto: um texto sobre aprovação
          embaixo de um campo zerado é ruído em toda reserva sem desconto.
        */}
        {pedido.desconto > 0 && (
          <p
            className={`mt-4 rounded-xl px-5 py-4 text-sm leading-relaxed ${
              pedido.desconto > limiteDeDesconto
                ? "border border-dourado bg-dourado/15"
                : "border border-borda bg-creme-fundo text-tinta-suave"
            }`}
          >
            {pedido.desconto > limiteDeDesconto
              ? limiteDeDesconto > 0
                ? `Desconto de ${pedido.desconto}% acima dos ${limiteDeDesconto}% ` +
                  `que o seu perfil concede sozinho. A reserva nasce aguardando ` +
                  `aprovação — e segura a data do mesmo jeito.`
                : `Seu perfil não concede desconto sozinho, então a reserva ` +
                  `nasce aguardando aprovação — e segura a data do mesmo jeito.`
              : `Desconto de ${pedido.desconto}%, dentro dos ${limiteDeDesconto}% ` +
                `que o seu perfil concede sozinho.`}
          </p>
        )}

        <h2 className="mt-12 font-display text-2xl">Quem está reservando</h2>

        {/*
          O formulário aparece mesmo sem oferta. A recepção fecha reserva em
          caso que o motor recusa — um hóspede conhecido abaixo do mínimo, uma
          exceção combinada com o proprietário —, e a única coisa que o sistema
          não deixa passar de jeito nenhum é a noite já ocupada, que a chave
          única recusa no banco.
        */}
        {!oferta?.disponivel && (
          <p className="mt-4 rounded-xl border border-dourado bg-dourado/15 px-5 py-4 text-sm leading-relaxed">
            {livres.size > 0 ? (
              <>
                As regras recusam estas datas pelo motivo acima, mas isto aqui é
                aviso, não tranca: <strong>dá para criar assim mesmo</strong>. A
                RIIA e o pedido pelo site continuam obedecendo à regra — a
                exceção é de quem atende.
              </>
            ) : (
              <>
                Estas noites já estão ocupadas, e disso não há exceção: o banco
                recusa a mesma unidade na mesma noite. Ofereça outras datas.
              </>
            )}
          </p>
        )}

        <Confirmar
          ctx={{
            tipoId: tipo.id,
            entrada: pedido.entrada,
            saida: pedido.saida,
            adultos: pedido.adultos,
            criancas: pedido.criancas,
            unidades: unidades.map((u) => ({
              id: u.id,
              nome: u.nome,
              livre: livres.has(u.id),
            })),
            limiteDeDesconto,
            desconto: pedido.desconto,
            horasGuardadas: propriedade.horasParaPagarSinal,
            solicitacaoId: pedido.solicitacaoId,
            prefill: solicitacao
              ? {
                  nome: solicitacao.nome,
                  telefone: solicitacao.telefone ?? undefined,
                  email: solicitacao.email ?? undefined,
                  observacoes: solicitacao.observacao ?? undefined,
                }
              : undefined,
          }}
        />
      </div>
    );
  });
}
