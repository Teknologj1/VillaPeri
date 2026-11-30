import { NextResponse, connection } from "next/server";

import { withTenant } from "@/db/tenant";
import { env } from "@/env";
import {
  fimDoMes,
  formatarNoite,
  hojeNaPropriedade,
  inicioDoMes,
} from "@/lib/data";
import { formatarReais } from "@/lib/dinheiro";
import { Folha, nomeDeArquivo } from "@/lib/pdf";
import { sessaoAtual } from "@/lib/sessao";
import { buscarPropriedade } from "@/modules/anfitriao";
import { podeNoModulo } from "@/modules/autenticacao";
import { ROTULO_CATEGORIA } from "@/modules/despesas";
import { fechamentoDoMes } from "@/modules/relatorios";

const MES = [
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

const ROTULO_METODO: Record<string, string> = {
  pix: "Pix",
  cartao: "Cartão",
  dinheiro: "Dinheiro",
  transferencia: "Transferência",
  boleto: "Boleto",
  outro: "Outro",
};

const ROTULO_CANAL: Record<string, string> = {
  site: "Site",
  riia: "RIIA (WhatsApp)",
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  indicacao: "Indicação",
  balcao: "Balcão",
  airbnb: "Airbnb",
  marketplace: "Marketplace",
};

/**
 * O fechamento do mês em PDF.
 *
 * Em PDF e não em página para imprimir porque o uso real é mandar ao contador
 * ou guardar junto com os extratos — um arquivo com data no nome, que não
 * depende de alguém lembrar de apertar "imprimir" nem de ter acesso ao
 * sistema.
 */
export async function GET(requisicao: Request) {
  await connection();

  const sessao = await sessaoAtual();
  if (!sessao) {
    return NextResponse.json({ erro: "não autenticado" }, { status: 401 });
  }
  if (!podeNoModulo(sessao, "relatorios", "ver")) {
    return NextResponse.json({ erro: "sem permissão" }, { status: 403 });
  }

  const pedido = new URL(requisicao.url).searchParams.get("mes");
  const hoje = hojeNaPropriedade(env.TZ_PROPRIEDADE);
  const base = /^\d{4}-\d{2}$/.test(pedido ?? "") ? `${pedido}-01` : hoje;
  const de = inicioDoMes(base);
  const ate = fimDoMes(base);

  const { f, propriedade } = await withTenant(
    sessao.anfitriaoId,
    async (tx) => ({
      f: await fechamentoDoMes(tx, de, ate),
      propriedade: await buscarPropriedade(tx),
    }),
  );

  const nomeDoMes = `${MES[Number(de.slice(5, 7)) - 1]} de ${de.slice(0, 4)}`;
  const folha = await Folha.criar(
    `${propriedade.nome} — ${nomeDoMes}`,
    `Fechamento de ${formatarNoite(de)} a ${formatarNoite(ate)}`,
  );

  folha.secao("Caixa");
  // Bruto e devolvido só aparecem quando houve devolução: sem ela, as duas
  // linhas repetiriam o mesmo número e o leitor procuraria a diferença.
  if (f.caixa.devolvidoCentavos > 0) {
    folha.parDeColunas("Entrou", formatarReais(f.caixa.entrouCentavos));
    folha.parDeColunas(
      "Devolvido",
      `− ${formatarReais(f.caixa.devolvidoCentavos)}`,
    );
  }
  folha.parDeColunas(
    "Entrou na conta",
    formatarReais(f.caixa.liquidoCentavos),
    "destaque",
  );
  for (const m of f.caixa.porMetodo) {
    folha.parDeColunas(
      ROTULO_METODO[m.metodo] ?? m.metodo,
      formatarReais(m.totalCentavos),
      "suave",
    );
  }

  folha.espaco(6);
  folha.secao("Despesas");
  if (f.despesas.porCategoria.length === 0) {
    folha.texto("Nenhuma despesa lançada neste mês.", "suave");
  } else {
    for (const c of f.despesas.porCategoria) {
      folha.parDeColunas(
        ROTULO_CATEGORIA[c.categoria],
        formatarReais(c.totalCentavos),
      );
    }
    folha.parDeColunas(
      "Total",
      formatarReais(f.despesas.totalCentavos),
      "destaque",
    );
  }

  folha.espaco(6);
  folha.risco();
  folha.parDeColunas(
    "Sobrou no mês",
    formatarReais(f.resultadoCentavos),
    "destaque",
  );

  folha.espaco(10);
  folha.secao("A casa no mês");
  folha.parDeColunas(
    "Ocupação",
    f.ocupacao.taxa === null
      ? "—"
      : `${Math.round(f.ocupacao.taxa * 100)}%`,
    "destaque",
  );
  folha.texto(
    f.ocupacao.noitesForaDeVenda > 0
      ? `${f.ocupacao.noitesVendidas} de ${f.ocupacao.noitesAVenda} noites à venda · ` +
          `${f.ocupacao.noitesForaDeVenda} fechadas por bloqueio`
      : `${f.ocupacao.noitesVendidas} de ${f.ocupacao.noitesAVenda} noites`,
    "suave",
  );
  folha.parDeColunas(
    "Diária média",
    f.hospedagem.diariaMediaCentavos === null
      ? "—"
      : formatarReais(f.hospedagem.diariaMediaCentavos),
  );
  folha.parDeColunas(
    "Receita das noites dormidas",
    formatarReais(f.hospedagem.receitaCentavos),
  );

  if (f.canais.length > 0) {
    folha.espaco(6);
    folha.secao("De onde vieram");
    for (const c of f.canais) {
      folha.parDeColunas(
        ROTULO_CANAL[c.canal] ?? c.canal,
        formatarReais(c.receitaCentavos),
      );
    }
  }

  folha.espaco(10);
  folha.texto(
    "O caixa conta o dinheiro no dia em que entrou; a receita das noites " +
      "conta cada noite no mês em que foi dormida. Os dois números não " +
      "batem, e não é erro: um sinal pago em outubro para uma estadia de " +
      "dezembro aparece no caixa de outubro e na receita de dezembro.",
    "suave",
  );

  const bytes = await folha.bytes();
  const nome = nomeDeArquivo(`fechamento ${propriedade.nome} ${de.slice(0, 7)}`);

  return new NextResponse(bytes as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${nome}.pdf"`,
      // Nunca em cache: um lançamento corrigido muda o fechamento, e um PDF
      // velho mandaria ao contador um número que já não é o do sistema.
      "Cache-Control": "no-store",
    },
  });
}
