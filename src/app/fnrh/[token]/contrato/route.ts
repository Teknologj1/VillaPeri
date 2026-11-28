import { NextResponse } from "next/server";
import { connection } from "next/server";

import { withTenant } from "@/db/tenant";
import { anfitriaoPorTokenFnrh } from "@/lib/anfitriao-publico";
import { formatarPeriodo } from "@/lib/data";
import { formatarReais } from "@/lib/dinheiro";
import { Folha, nomeDeArquivo } from "@/lib/pdf";
import { buscarPropriedade } from "@/modules/anfitriao";
import { TERMOS_DE_USO, hashCurto } from "@/modules/conteudo";
import { fichaPorToken } from "@/modules/reservas";

/**
 * O contrato assinado, em PDF, para o hóspede guardar.
 *
 * "Assinado" aqui é o aceite eletrônico registrado: data, hora, versão e o
 * hash do texto exato que ele leu. Não é assinatura digital com certificado —
 * a casa não emite nem exige um —, e o PDF diz isso com essas palavras, para
 * ninguém achar que tem na mão algo que não tem.
 *
 * Só sai depois do aceite. Antes dele, o documento não existe: um contrato em
 * PDF sem aceite registrado é papel com dois nomes, e induziria o hóspede a
 * pensar que já aceitou.
 */
export async function GET(
  _requisicao: Request,
  ctx: RouteContext<"/fnrh/[token]/contrato">,
) {
  // Mesma razão da página: a validade do link é comparada com o relógio, e
  // ler o relógio numa rota pré-renderizada exige `connection()` antes.
  await connection();

  const { token } = await ctx.params;
  const anfitriaoId = await anfitriaoPorTokenFnrh(token);
  if (!anfitriaoId) {
    return NextResponse.json({ erro: "link inválido" }, { status: 404 });
  }

  const dados = await withTenant(anfitriaoId, async (tx) => {
    const ficha = await fichaPorToken(tx, token);
    if (!ficha) return null;
    return { ficha, propriedade: await buscarPropriedade(tx) };
  });

  if (!dados) {
    return NextResponse.json({ erro: "link inválido" }, { status: 404 });
  }

  const { ficha, propriedade } = dados;
  if (!ficha.termos) {
    return NextResponse.json(
      { erro: "o contrato ainda não foi aceito" },
      { status: 409 },
    );
  }

  const e = ficha.estadia;
  const folha = await Folha.criar(
    "Contrato de uso do espaço",
    `${propriedade.nome} · reserva ${ficha.codigo} · versão ${ficha.termos.versao}`,
  );

  folha.secao("As partes");
  folha.texto(propriedade.nome, "destaque");
  if (propriedade.endereco) {
    folha.texto(
      [propriedade.endereco, propriedade.cidade, propriedade.uf]
        .filter(Boolean)
        .join(" · "),
      "suave",
    );
  }
  folha.espaco(6);
  folha.texto(ficha.titular.nome, "destaque");
  if (ficha.titular.documento) {
    folha.texto(`Documento ${ficha.titular.documento}`, "suave");
  }

  folha.secao("A estadia");
  folha.texto(formatarPeriodo(ficha.entrada, ficha.saida));
  folha.texto(
    `${e.acomodacao} · entrada das ${e.checkin}, saída até às ${e.checkout}`,
    "suave",
  );
  folha.texto(
    `${ficha.adultos} ${ficha.adultos === 1 ? "adulto" : "adultos"}` +
      (ficha.criancas > 0
        ? ` e ${ficha.criancas} ${ficha.criancas === 1 ? "criança" : "crianças"}`
        : ""),
    "suave",
  );

  folha.secao("Valores");
  folha.texto(`Total ${formatarReais(e.totalCentavos)}`, "destaque");
  folha.texto(
    `Sinal combinado ${formatarReais(e.sinalCentavos)} · ` +
      `já pago ${formatarReais(e.pagoCentavos)} · ` +
      `a pagar ${formatarReais(e.saldoCentavos)}`,
    "suave",
  );
  folha.texto(
    "Valores do dia em que a reserva foi fechada. Mudança posterior na tabela " +
      "de preços da casa não altera o contratado.",
    "suave",
  );

  for (const clausula of TERMOS_DE_USO) {
    folha.secao(clausula.titulo);
    for (const p of clausula.paragrafos) folha.texto(p);
  }

  folha.secao("Registro do aceite");
  folha.texto(
    `Aceito eletronicamente por ${ficha.titular.nome} em ` +
      ficha.termos.aceitoEm.toLocaleString("pt-BR", {
        timeZone: propriedade.fuso,
        dateStyle: "short",
        timeStyle: "short",
      }),
    "destaque",
  );
  folha.texto(
    `Versão do texto: ${ficha.termos.versao} · ` +
      `verificação: ${hashCurto(ficha.termos.hash)}`,
    "suave",
  );
  folha.texto(
    "O aceite foi registrado na página individual desta reserva, acessada por " +
      "link enviado pela casa ao hóspede. Ficaram guardados a data, a hora e a " +
      "versão do texto. Este documento registra esse aceite eletrônico; não há " +
      "assinatura com certificado digital.",
    "suave",
  );
  folha.texto(
    `A verificação acima são os primeiros caracteres da impressão digital do ` +
      `texto aceito: um contrato com outro conteúdo produz outra verificação.`,
    "suave",
  );

  const bytes = await folha.bytes();
  return new NextResponse(bytes as unknown as BodyInit, {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `inline; filename="${nomeDeArquivo(
        `contrato ${propriedade.nome} ${ficha.codigo}`,
      )}.pdf"`,
      // Nunca em cache compartilhado: o PDF tem nome, documento e valores de
      // um hóspede.
      "cache-control": "private, no-store",
    },
  });
}
