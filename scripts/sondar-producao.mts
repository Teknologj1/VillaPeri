/**
 * Confere, de fora, se produção está de pé — e se o banco responde.
 *
 * ## Por que de fora, e por que conteúdo em vez de status
 *
 * Duas vezes um deploy quebrou sem que nada avisasse, e das duas o status
 * HTTP mentiu:
 *
 *  - A cotação do site respondeu 200, mandou o shell e NUNCA FECHOU a
 *    conexão, por falta de `connection()` antes de ler o relógio.
 *  - A Fase 2A foi publicada com a migração 0027 pendente. O código pedia
 *    `propriedade.link_avaliacao`, a coluna não existia, e toda chamada a
 *    `buscarPropriedade` estourava. A home e a `/a-casa` seguiram em 200,
 *    porque o conteúdo delas não vem do banco. Ficou quatro dias assim.
 *
 * Nos dois casos um `curl -o /dev/null -w %{http_code}` teria dito 200. Por
 * isso esta sonda não pergunta "respondeu?": pergunta **"respondeu o quê?"**,
 * e exige ver no corpo a frase que só existe quando a consulta ao banco
 * chegou até o fim.
 *
 * A cotação é a canária certa: ela atravessa o sistema todo numa requisição
 * pública, sem chave de API — lê a propriedade, lista os tipos, consulta
 * disponibilidade e orça a estadia.
 *
 * ## O que conta como passar
 *
 * A cotação tem duas respostas legítimas, e as duas provam que o banco
 * respondeu: o orçamento, ou a recusa explicando por quê. O que NÃO passa é
 * silêncio — nenhuma das duas no corpo —, que é exactamente o que o deploy
 * quebrado produzia.
 *
 * Duas frases são reprovação na hora, porque significam que a consulta foi e
 * voltou errada: "Não foi possível consultar agora" (não achou anfitrião) e
 * "Nenhuma acomodação cadastrada".
 *
 * ## Uso
 *
 *   npm run prod:sondar
 *   SONDA_BASE=https://villa-peri-ensaio.vercel.app npm run prod:sondar
 *
 * Sai com 1 em qualquer falha, para servir de portão em CI.
 */

const base = (process.env.SONDA_BASE ?? "https://villa-peri.vercel.app").replace(
  /\/$/,
  "",
);

/** Daqui a uns meses: no futuro sempre, e longe de feriado da virada. */
function datasDeTeste() {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 100);
  const entrada = d.toISOString().slice(0, 10);
  d.setUTCDate(d.getUTCDate() + 3);
  return { entrada, saida: d.toISOString().slice(0, 10) };
}

type Resultado = { nome: string; ok: boolean; detalhe: string };
const resultados: Resultado[] = [];

async function pegar(caminho: string) {
  const r = await fetch(`${base}${caminho}`, { redirect: "manual" });
  return { status: r.status, corpo: await r.text() };
}

/** Status esperado, e opcionalmente frases que o corpo precisa conter. */
async function conferir(
  nome: string,
  caminho: string,
  esperado: number,
  exige: string[] = [],
) {
  try {
    const { status, corpo } = await pegar(caminho);
    if (status !== esperado) {
      resultados.push({
        nome,
        ok: false,
        detalhe: `esperava HTTP ${esperado}, veio ${status}`,
      });
      return;
    }
    const faltando = exige.filter((f) => !corpo.includes(f));
    resultados.push({
      nome,
      ok: faltando.length === 0,
      detalhe:
        faltando.length === 0
          ? `HTTP ${status}, ${(corpo.length / 1024).toFixed(0)} KB`
          : `HTTP ${status} mas sem: ${faltando.map((f) => `"${f}"`).join(", ")}`,
    });
  } catch (e) {
    resultados.push({ nome, ok: false, detalhe: (e as Error).message.slice(0, 120) });
  }
}

const { entrada, saida } = datasDeTeste();
console.log(`Sondando ${base}  (cotação de ${entrada} a ${saida})\n`);

// A vitrine: não depende do banco, então falha aqui é deploy ou build.
await conferir("home", "/", 200, ["Villa Peri"]);
await conferir("a casa", "/a-casa", 200, ["Villa Peri"]);
await conferir("políticas", "/politicas", 200, ["Villa Peri"]);

// O formulário em branco: prova que a página renderiza sem ler o banco.
await conferir("reservar (sem datas)", "/reservar", 200, ["Consultar datas"]);

// O painel tranca quem não entrou. 307 prova que o middleware está vivo.
await conferir("painel tranca", "/painel", 307);

// A especificação que a RIIA lê para descobrir as ferramentas.
await conferir("openapi", "/api/v1/openapi.json", 200, ["buscar_disponibilidade"]);

// A canária: a única rota pública que atravessa o banco de ponta a ponta.
{
  const caminho = `/reservar?entrada=${entrada}&saida=${saida}&adultos=2&criancas=0`;
  try {
    const { status, corpo } = await pegar(caminho);
    const orcou = corpo.includes("Sinal de") && corpo.includes("noites");
    const recusou = corpo.includes("Não temos estas datas disponíveis");
    const consultaFalhou =
      corpo.includes("Não foi possível consultar agora") ||
      corpo.includes("Nenhuma acomodação cadastrada");

    const ok = status === 200 && !consultaFalhou && (orcou || recusou);
    resultados.push({
      nome: "cotação (lê o banco)",
      ok,
      detalhe: consultaFalhou
        ? "a consulta ao banco voltou vazia — anfitrião ou acomodação não vieram"
        : orcou
          ? "orçou a estadia"
          : recusou
            ? "recusou as datas, explicando — o banco respondeu"
            : `HTTP ${status} sem orçamento nem recusa: a renderização não chegou ao fim`,
    });
  } catch (e) {
    resultados.push({
      nome: "cotação (lê o banco)",
      ok: false,
      detalhe: (e as Error).message.slice(0, 120),
    });
  }
}

const largura = Math.max(...resultados.map((r) => r.nome.length));
for (const r of resultados) {
  console.log(`  ${r.ok ? "✓" : "✗"} ${r.nome.padEnd(largura)}  ${r.detalhe}`);
}

const falhas = resultados.filter((r) => !r.ok);
console.log(
  `\n${resultados.length - falhas.length}/${resultados.length} passaram.`,
);
if (falhas.length > 0) {
  console.error(`\nProdução não está sã: ${falhas.map((f) => f.nome).join(", ")}`);
  process.exit(1);
}
