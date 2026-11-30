import { parseArgs } from "node:util";

import { config } from "dotenv";

config({ path: [".env.local", ".env"], quiet: true });

/**
 * Cria a chave de API da RIIA num banco sem TCP.
 *
 * `npm run chave` é o caminho normal, e `/painel/riia` é o de todo dia. Este
 * existe pela mesma razão dos outros `-via-api`: daqui não sai conexão de
 * banco, e a chave precisa existir antes de a integração ser entregue ao
 * parceiro.
 *
 * O segredo é sorteado AQUI e some depois de impresso — o banco guarda só o
 * `sha256`. Não há "mostrar de novo": quem perder cria outra e revoga a
 * anterior. Segredo recuperável é segredo que vaza junto com o banco.
 *
 * Os escopos vêm do NÍVEL, e não de uma lista escrita à mão, para a chave de
 * produção nascer com exatamente o que o nível permite. Nível 1 consulta;
 * nível 2 também cria pré-reserva.
 *
 * ## Uso
 *
 *   NODE_USE_ENV_PROXY=1 SUPABASE_PROJECT_REF=<ref> \
 *     npx tsx scripts/chave-via-api.ts --nome "DisparaAI" --nivel 2
 */

/** Aspas simples dobradas, para o valor entrar como texto no SQL. */
function texto(valor: string): string {
  return `'${valor.replace(/'/g, "''")}'`;
}

async function principal() {
  const { values } = parseArgs({
    options: {
      nome: { type: "string" },
      nivel: { type: "string", default: "1" },
      limite: { type: "string", default: "60" },
      revogar: { type: "string" },
    },
  });

  if (!values.nome && !values.revogar) {
    console.error(
      'Uso: --nome "DisparaAI" [--nivel 2] [--limite 60]\n' +
        '     --revogar "<nome da chave>"',
    );
    process.exit(1);
  }
  const nivel = Number(values.nivel);
  if (nivel !== 1 && nivel !== 2 && nivel !== 3) {
    console.error("O nível é 1, 2 ou 3.");
    process.exit(1);
  }

  const ref = process.env.SUPABASE_PROJECT_REF;
  if (!ref) {
    console.error("Defina SUPABASE_PROJECT_REF.");
    process.exit(1);
  }

  if (values.revogar) {
    const { executorSupabase } = await import("./_executor-sql");
    const ex = executorSupabase(ref);
    const revogadas = await ex.consultar<{ nome: string; prefixo: string }>(`
      set role villaperi_owner;
      update chave_api set revogada_em = now(), atualizado_em = now()
       where nome = ${texto(values.revogar)} and revogada_em is null
       returning nome, prefixo;
    `);
    if (revogadas.length === 0) {
      console.error(`Nenhuma chave ativa chamada "${values.revogar}".`);
      process.exit(1);
    }
    for (const c of revogadas) {
      console.log(`Revogada: ${c.nome} (vp_${c.prefixo}_…).`);
    }
    console.log("A próxima chamada com ela já é recusada.");
    return;
  }

  const nome = values.nome;
  if (!nome) {
    console.error('Falta --nome para criar a chave.');
    process.exit(1);
  }

  // O MESMO gerador e o MESMO hash do serviço, importados dele: uma segunda
  // implementação do formato produziria uma chave que o sistema não
  // reconhece, e o erro só apareceria na primeira chamada do parceiro.
  const { randomBytes } = await import("node:crypto");
  const { ferramentasDoNivel, hashDaChave } = await import("@/modules/riia");

  const prefixo = randomBytes(4).toString("hex");
  const segredo = randomBytes(32).toString("base64url");
  const escopos = ferramentasDoNivel(nivel as 1 | 2 | 3);

  const { executorSupabase } = await import("./_executor-sql");
  const ex = executorSupabase(ref);

  const [alvo] = await ex.consultar<{ anfitriao_id: string; ja_existe: boolean }>(`
    select
      (select id from anfitriao order by criado_em limit 1) as anfitriao_id,
      exists(select 1 from chave_api where nome = ${texto(nome)}
             and revogada_em is null) as ja_existe
  `);
  if (!alvo?.anfitriao_id) throw new Error("Não há anfitrião. Rode a semente.");
  if (alvo.ja_existe) {
    throw new Error(
      `Já existe chave ativa chamada "${nome}". Revogue-a antes, ou ` +
        "use outro nome — duas chaves com o mesmo nome tornam impossível " +
        "saber qual revogar no dia em que uma vazar.",
    );
  }

  // `escopos` é jsonb, não array de enum — conferi o tipo no banco em vez de
  // supor pelo nome. Um ARRAY[...]::ferramenta_riia[] é recusado.
  const escoposSql = `${texto(JSON.stringify(escopos))}::jsonb`;

  await ex.rodar(`
    set role villaperi_owner;
    insert into chave_api
      (anfitriao_id, nome, prefixo, hash, escopos, nivel_autonomia, limite_por_minuto)
    values (
      ${texto(alvo.anfitriao_id)}, ${texto(nome.trim())},
      ${texto(prefixo)}, ${texto(hashDaChave(segredo))},
      ${escoposSql}, ${nivel}, ${Number(values.limite)}
    );
  `);

  const [conferencia] = await ex.consultar<{
    nome: string;
    nivel_autonomia: number;
    quantos_escopos: number;
  }>(`
    select nome, nivel_autonomia, jsonb_array_length(escopos) as quantos_escopos
    from chave_api where prefixo = ${texto(prefixo)}
  `);
  if (!conferencia) throw new Error("A chave não ficou gravada.");

  console.log(`
Chave criada e conferida.

  nome      ${conferencia.nome}
  nível     ${conferencia.nivel_autonomia}
  escopos   ${conferencia.quantos_escopos} ferramentas
  limite    ${values.limite} chamadas por minuto

  chave     vp_${prefixo}_${segredo}

Ela NÃO é recuperável: o banco guarda só o hash. Entregue por canal seguro, e
se perder, crie outra e revogue esta em /painel/riia.
`);
}

principal().catch((erro) => {
  console.error(erro instanceof Error ? erro.message : erro);
  process.exit(1);
});
