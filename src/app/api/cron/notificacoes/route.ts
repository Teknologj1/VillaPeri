import { NextResponse, type NextRequest } from "next/server";

import { withTenant } from "@/db/tenant";
import { env } from "@/env";
import { anfitrioesAtivos } from "@/lib/anfitriao-publico";
import { hojeNaPropriedade } from "@/lib/data";
import { drenarFila } from "@/modules/notificacoes";
import {
  agradecerEstadias,
  avisarChegadasDeHoje,
  avisarPreReservasAVencer,
  avisarSaldosAVencer,
  lembrarChegadas,
  lembrarSaidas,
} from "@/modules/reservas";

/**
 * A varredura diária da fila de notificações.
 *
 * NÃO é o caminho normal. A mensagem sai logo depois do fato que a origina
 * (`entregarEmSeguida`, em `src/lib/entregar.ts`), porque quem acabou de
 * reservar não pode esperar um horário para receber a confirmação.
 *
 * Esta rota é a rede embaixo: recolhe o que falhou — provedor fora do ar,
 * variável de ambiente que faltava, invocação que morreu no meio. Uma vez
 * por dia basta para isso, e é o que o plano Hobby da Vercel permite: cron
 * mais frequente que diário exige o plano Pro, e o build falha ao tentar.
 *
 * Protegida por segredo porque é rota pública que faz trabalho e gasta cota
 * de provedor. A Vercel manda `Authorization: Bearer <CRON_SECRET>` sozinha
 * quando a variável existe.
 */
export async function GET(request: NextRequest) {
  const segredo = process.env.CRON_SECRET;
  if (!segredo) {
    return NextResponse.json(
      { erro: "CRON_SECRET não configurada; a rota fica fechada." },
      { status: 503 },
    );
  }

  if (request.headers.get("authorization") !== `Bearer ${segredo}`) {
    return NextResponse.json({ erro: "não autorizado" }, { status: 401 });
  }

  // Sem sessão aqui, logo sem contexto de anfitrião: ler a tabela direto
  // devolveria zero linhas e a fila nunca sairia. A lista vem pela mesma
  // porta estreita que o site público usa.
  const contas = await anfitrioesAtivos();

  /*
    Gerar ANTES de drenar, na mesma passada.

    Os lembretes de saldo nascem aqui e saem no mesmo minuto. Gerar depois de
    drenar os deixaria parados até a varredura do dia seguinte — um dia a
    menos de antecedência num aviso cujo valor inteiro é a antecedência.
  */
  const hoje = hojeNaPropriedade(env.TZ_PROPRIEDADE);
  const agora = new Date();

  const porConta = [];
  for (const conta of contas) {
    /*
      As seis varreduras numa transação só, por anfitrião.

      Juntas e não uma a uma porque todas leem a mesma reserva pelos mesmos
      índices: abrir seis transações multiplicaria o custo de contexto do
      RLS sem comprar isolamento nenhum — nenhuma depende do resultado da
      outra, e se a passada falhar no meio, o dia seguinte refaz tudo.
    */
    const varreduras = await withTenant(conta.id, async (tx) => ({
      saldos: await avisarSaldosAVencer(tx, conta.id, hoje),
      preReservas: await avisarPreReservasAVencer(tx, conta.id, agora),
      chegadas: await lembrarChegadas(tx, conta.id, hoje),
      chegadasDeHoje: await avisarChegadasDeHoje(tx, conta.id, hoje),
      saidas: await lembrarSaidas(tx, conta.id, hoje),
      agradecimentos: await agradecerEstadias(tx, conta.id, hoje),
    }));

    const r = await drenarFila(conta.id);
    porConta.push({
      anfitriao: conta.nome,
      saldosAvisados: varreduras.saldos.avisados.length,
      preReservasAvisadas: varreduras.preReservas.avisados.length,
      chegadasLembradas: varreduras.chegadas.avisados.length,
      chegadasDeHoje: varreduras.chegadasDeHoje.avisadas.length,
      saidasLembradas: varreduras.saidas.avisados.length,
      agradecimentos: varreduras.agradecimentos.avisados.length,

      /*
        O buraco do cron diário, medido em vez de escondido.

        Uma pré-reserva mais curta que um dia, criada logo depois desta
        varredura, vence antes da próxima, e o aviso que a salvaria não sai.
        Com o prazo da casa em 72 horas não acontece — mas o prazo é editável
        em Tarifas e pode voltar a ser curto.
        Cada código aqui é uma reserva que caiu em silêncio — é este número
        que diz se vale pagar por um agendador de hora em hora.
      */
      preReservasQueVenceramSemAviso: varreduras.preReservas.venceramSemAviso,

      // Quem não tem e-mail nem telefone fica nomeado na resposta: a recepção
      // precisa saber que este hóspede não recebeu aviso nenhum.
      semContato: [
        ...varreduras.saldos.semContato,
        ...varreduras.preReservas.semContato,
        ...varreduras.chegadas.semContato,
        ...varreduras.agradecimentos.semContato,
      ],
      ...r,
    });
  }

  return NextResponse.json({ contas: porConta });
}
