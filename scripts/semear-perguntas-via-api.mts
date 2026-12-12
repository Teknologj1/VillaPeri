/**
 * Semeia em produção as perguntas frequentes da base de conhecimento.
 *
 * Existe porque `npm run db:seed` abre conexão Postgres, e deste ambiente só
 * se chega ao banco pela Management API. O texto NÃO é digitado aqui: vem de
 * `PERGUNTAS_FREQUENTES`, a mesma fonte do seed, para que produção e local não
 * divirjam numa vírgula.
 *
 * `on conflict do nothing` sobre o índice único (anfitriao, idioma, título)
 * torna o script repetível: rodar duas vezes não duplica nada.
 *
 *   # mostrar o SQL e não executar
 *   NODE_USE_ENV_PROXY=1 SUPABASE_PROJECT_REF=<ref> npx tsx scripts/semear-perguntas-via-api.mts --ensaio
 *
 *   # aplicar
 *   NODE_USE_ENV_PROXY=1 SUPABASE_PROJECT_REF=<ref> npx tsx scripts/semear-perguntas-via-api.mts
 */
import { PERGUNTAS_FREQUENTES } from "../src/modules/conteudo";

import { executorSupabase } from "./_executor-sql";

const ensaio = process.argv.includes("--ensaio");
const ex = executorSupabase(process.env.SUPABASE_PROJECT_REF!);

function texto(v: string) {
  return `'${v.replace(/'/g, "''")}'`;
}

const [anfitriao] = (await ex.consultar(
  `select id from anfitriao order by criado_em limit 1`,
)) as { id: string }[];
if (!anfitriao) throw new Error("Nenhum anfitrião em produção.");

const linhas = PERGUNTAS_FREQUENTES.map(
  (p) =>
    `(${texto(anfitriao.id)}, ${texto(p.tema)}, ${texto(p.titulo)}, ` +
    `${texto(p.texto)}, ${texto(JSON.stringify(p.termos))}::jsonb)`,
);

const sql =
  `set role villaperi_owner;\n` +
  `insert into base_conhecimento (anfitriao_id, tema, titulo, texto, termos)\n` +
  `values\n  ${linhas.join(",\n  ")}\n` +
  `on conflict (anfitriao_id, idioma, titulo) do nothing;`;

console.log(`${PERGUNTAS_FREQUENTES.length} itens para ${anfitriao.id}\n`);
console.log(sql);

if (ensaio) {
  console.log("\n--ensaio: nada executado.");
} else {
  await ex.rodar(sql);
  const depois = (await ex.consultar(
    `select count(*)::int as itens from base_conhecimento`,
  )) as { itens: number }[];
  console.log(`\nbase agora com ${depois[0]?.itens} itens.`);
}

await ex.fechar();
