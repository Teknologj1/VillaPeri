import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * As funções de serviço que ENFILEIRAM notificação.
 *
 * Derivada à mão porque a lista é curta e muda devagar; o teste abaixo
 * confere que ela não ficou para trás, varrendo os módulos atrás de
 * `enfileirar(` e comparando com esta lista.
 */
const ENFILEIRAM = [
  "criarSolicitacao",
  /*
    Passou a enfileirar quando a pré-reserva ganhou a mensagem de primeiro
    contato, com o Pix do sinal dentro. É ação, não varredura: nasce de alguém
    pedindo pelo site, da RIIA ou do balcão, e os três caminhos drenam logo
    depois.

    Este teste a pegou no mesmo minuto em que `avisarPreReserva` ficou pronta
    — que é o serviço que ele presta: nenhuma função nova enfileira sem que
    alguém decida, por escrito, quem a drena.
  */
  "criarReserva",
  "mudarStatus",
  "mudarStatusDoPedido",
  "enviarLinkDaFnrh",
  /*
    Esta só é chamada pela varredura diária, que drena logo depois de gerar,
    na mesma passada. Por isso não aparece na lista de ações obrigadas a
    chamar `entregarEmSeguida` — a rota do cron está fora dessa varredura.

    Está aqui mesmo assim porque a outra conferência, a de completude, tem de
    saber que ela enfileira: uma função nova que enfileire e escape das duas
    listas é exatamente o buraco que este arquivo existe para fechar. E foi
    assim que este teste me pegou ao escrevê-la.
  */
  "avisarSaldosAVencer",
  /*
    As outras cinco varreduras diárias, pelo mesmo motivo: nascem dentro da
    rota do cron, que drena na mesma passada. A rota está fora da varredura
    deste teste, de propósito.

    E este teste as pegou assim que foram escritas — não como erro, mas
    exigindo a decisão explícita de que são cron e não ação. Era para isso
    que ele existia.
  */
  "avisarPreReservasAVencer",
  "lembrarChegadas",
  "avisarChegadasDeHoje",
  "lembrarSaidas",
  "agradecerEstadias",
  // Esta, sim, é chamada por uma ação do painel — e a ação drena logo depois.
  "enviarCobrancaAoHospede",
  /*
    As privadas. Não aparecem em ação nenhuma — ninguém as importa de fora —,
    então a primeira conferência nunca casa com elas; estão aqui só para a
    segunda, a de completude. Cada uma só é alcançada por uma pública que já
    está na lista: `avisarPreReserva` por `criarReserva`, as outras duas por
    `mudarStatus`.

    Entraram quando `pedirComoPreReserva` foi declarada logo acima de
    `avisarPreReserva` e o teste acusou a função errada. A heurística olhava
    só `export function`, então a chamada de uma privada era atribuída ao
    último export anterior a ela — e por sorte da ordem esse export era
    justamente quem a chamava. Mudou a ordem, apareceu o nome errado. Uma
    privada nova entre dois exports passaria batida pelo mesmo motivo, e era
    para fechar exatamente esse buraco que este arquivo existe.
  */
  "avisarPreReserva",
  "avisarConfirmacao",
  "avisarCancelamento",
];

const RAIZ_APP = join(process.cwd(), "src/app");
const RAIZ_MODULOS = join(process.cwd(), "src/modules");

function arquivos(dir: string, filtro: (n: string) => boolean): string[] {
  const achados: string[] = [];
  for (const nome of readdirSync(dir)) {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) achados.push(...arquivos(caminho, filtro));
    else if (filtro(nome)) achados.push(caminho);
  }
  return achados;
}

describe("quem enfileira, entrega", () => {
  /*
    O defeito que este teste existe para não deixar repetir: a ação de
    descartar um pedido enfileirava a mensagem para quem pediu e NÃO chamava
    `entregarEmSeguida`. Os outros três caminhos chamavam. A mensagem ficou
    parada com `tentativas: 0`, e a varredura diária — a rede de segurança —
    estava desarmada em produção por falta de CRON_SECRET.

    Nada no typecheck, no lint ou nos testes de unidade pegaria isso: é uma
    chamada ausente, não uma chamada errada.
  */
  /*
    `acoes*.ts`, não `acoes.ts` exato. A tela de pedidos foi fundida na de
    reservas e o arquivo de ações virou `acoes-pedido.ts` por um instante —
    tempo suficiente para a contagem de testes cair de 362 para 360 sem
    nenhuma falha. Um arquivo que sai da vista desta guarda é exatamente o
    defeito que ela existe para pegar, e ela o deixou sair calada.
  */
  const acoes = arquivos(
    RAIZ_APP,
    (n) => /^acoes.*\.ts$/.test(n) || n === "route.ts",
  ).filter((c) => !c.includes("/api/cron/"));

  const queEnfileiram = acoes.filter((caminho) => {
    const fonte = readFileSync(caminho, "utf8");
    return ENFILEIRAM.some((fn) => new RegExp(`\\b${fn}\\b`).test(fonte));
  });

  it("há ações que enfileiram, senão o teste não está olhando nada", () => {
    expect(queEnfileiram.length).toBeGreaterThan(0);
  });

  it.each(queEnfileiram.map((c) => c.replace(process.cwd() + "/", "")))(
    "%s chama entregarEmSeguida",
    (relativo) => {
      const fonte = readFileSync(join(process.cwd(), relativo), "utf8");
      /*
        A CHAMADA, não a menção. Na primeira versão isto procurava só o nome,
        e um `import` sozinho já bastava para passar — descobri ao mutar o
        arquivo e ver o teste seguir verde com a chamada removida. Um teste
        que passa sem o comportamento é pior que nenhum.
      */
      expect(fonte).toMatch(/entregarEmSeguida\s*\(/);
    },
  );

  it("a lista de quem enfileira está completa", () => {
    /*
      Se alguém acrescentar `enfileirar(` numa função nova e não puser o nome
      em ENFILEIRAM, o teste acima deixaria de cobrir o caminho novo — e
      passaria em verde, que é o pior jeito de falhar.
    */
    const naoCobertas: string[] = [];
    for (const caminho of arquivos(RAIZ_MODULOS, (n) => n.endsWith(".ts"))) {
      if (caminho.includes("/notificacoes/") || caminho.includes(".test.")) continue;
      const fonte = readFileSync(caminho, "utf8");
      if (!/\benfileirar\(/.test(fonte)) continue;

      // A função que contém cada chamada: a última declarada antes dela,
      // exportada ou não. Só as exportadas seria pior que não olhar: daria
      // o nome de uma função que não enfileira, e verde em cima disso.
      let atual = "";
      for (const linha of fonte.split("\n")) {
        const m = /^(?:export )?(?:async )?function (\w+)/.exec(linha);
        if (m) atual = m[1]!;
        if (/\benfileirar\(/.test(linha) && atual && !ENFILEIRAM.includes(atual)) {
          naoCobertas.push(`${caminho.replace(process.cwd() + "/", "")} → ${atual}`);
        }
      }
    }
    expect(naoCobertas).toEqual([]);
  });
});

// ---------------------------------------------------------------------------

/**
 * As varreduras diárias existem só se alguém as chamar.
 *
 * Esta guarda nasceu de uma mutação que sobreviveu: tirei `lembrarSaidas` da
 * rota do cron e os 786 testes seguiram verdes. É o pior defeito possível
 * numa função deste tipo — ela continua correta, testada e inteira, e nunca
 * roda. O hóspede não recebe nada, e nenhum teste reclama.
 *
 * O arquivo todo está fora da varredura de `entregarEmSeguida` ali em cima,
 * de propósito: o cron drena na mesma passada. Esta conferência é o outro
 * lado daquela decisão — quem não precisa de `entregarEmSeguida` porque é
 * varredura tem, em troca, de aparecer na rota que varre.
 */
describe("o cron chama todas as varreduras", () => {
  const CRON = join(process.cwd(), "src/app/api/cron/notificacoes/route.ts");

  /**
   * Chamada por uma AÇÃO do painel ("mandar o Pix de novo"), e não pelo
   * relógio. Mora neste arquivo por morar perto do que reusa, não por ser
   * varredura.
   */
  const NAO_E_VARREDURA = ["enviarCobrancaAoHospede"];

  const fonte = readFileSync(
    join(process.cwd(), "src/modules/reservas/lembretes.ts"),
    "utf8",
  );
  const varreduras = [...fonte.matchAll(/^export async function (\w+)/gm)]
    .map((m) => m[1]!)
    .filter((nome) => !NAO_E_VARREDURA.includes(nome));

  it("há varreduras, senão o teste não está olhando nada", () => {
    expect(varreduras.length).toBeGreaterThan(0);
  });

  it.each(varreduras)("a rota do cron chama %s", (nome) => {
    // A CHAMADA, não o import: um `import` sozinho passaria, e foi assim que
    // o teste irmão lá em cima deixou um defeito escapar uma vez.
    expect(readFileSync(CRON, "utf8")).toMatch(new RegExp(`\\b${nome}\\s*\\(`));
  });
});
