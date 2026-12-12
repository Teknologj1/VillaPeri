/**
 * O banco está com todas as migrações que este código exige?
 *
 * ## Por que existe
 *
 * A Fase 2A foi publicada com a migração 0027 pendente. O esquema do código
 * declarava `propriedade.link_avaliacao`, a coluna não existia no banco, e
 * `tx.select().from(propriedade)` — que o Drizzle expande para a lista de
 * colunas — estourava em toda chamada. Produção ficou quatro dias servindo
 * erro na cotação, no painel e nas ferramentas da RIIA.
 *
 * Nada avisou. A build passou, porque `ALTER TABLE` não é conferido contra
 * banco nenhum em tempo de build. O CI passou, porque o CI migra o seu
 * Postgres descartável antes de testar — ele nunca vive a divergência.
 *
 * Esta é a pergunta que ninguém fez: **o banco de lá tem o que o código de
 * cá pede?**
 *
 * ## A ordem certa
 *
 * Para migração que só ACRESCENTA (coluna nova, tabela nova), a ordem é
 * aplicar no banco primeiro e publicar o código depois. O código antigo
 * ignora coluna que não conhece, então o banco adiantado não machuca ninguém.
 * É por isso que uma migração pendente reprova aqui: ela devia ter ido antes.
 *
 * Para migração que REMOVE ou RENOMEIA, a ordem é a inversa — o código novo
 * primeiro, a migração depois, senão o código que ainda está no ar procura o
 * que já não existe. Uma migração assim se marca com um comentário na
 * primeira linha do `.sql`:
 *
 *     -- depois-do-deploy
 *
 * e esta conferência a deixa passar, dizendo que a deixou.
 *
 * ## Uso
 *
 *   NODE_USE_ENV_PROXY=1 SUPABASE_PROJECT_REF=<ref> npm run prod:migracoes
 *   DATABASE_URL_SUPERUSER=postgres://... npm run prod:migracoes
 *
 * Sai com 1 quando falta migração sem a marca, para servir de portão.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { config } from "dotenv";

config({ path: [".env.local", ".env"], quiet: true });

const { escolherExecutor } = await import("./_executor-sql");

const PASTA = join(import.meta.dirname, "..", "src", "db", "migrations");

type Entrada = { when: number; tag: string };

const journal = JSON.parse(
  readFileSync(join(PASTA, "meta", "_journal.json"), "utf8"),
) as { entries: Entrada[] };

/** `-- depois-do-deploy` na primeira linha dispensa a migração do portão. */
function depoisDoDeploy(tag: string): boolean {
  const sql = readFileSync(join(PASTA, `${tag}.sql`), "utf8");
  return /^\s*--\s*depois-do-deploy\b/m.test(sql.split("\n", 3).join("\n"));
}

const ex = await escolherExecutor();
console.log(`Conferindo contra ${ex.descricao}\n`);

// A MESMA regra do migrador: o que tem `when` maior que a marca mais recente
// está pendente. Critério diferente aqui e lá fariam os dois discordarem.
const aplicadas = await ex.consultar<{ created_at: string | null }>(
  `select created_at from drizzle.__drizzle_migrations order by created_at desc limit 1`,
);
await ex.fechar();

const marca =
  aplicadas[0]?.created_at == null ? null : Number(aplicadas[0].created_at);

const pendentes = journal.entries.filter((e) => marca === null || marca < e.when);
const bloqueiam = pendentes.filter((e) => !depoisDoDeploy(e.tag));
const liberadas = pendentes.filter((e) => depoisDoDeploy(e.tag));

console.log(
  `${journal.entries.length} migrações no repositório, ` +
    `${pendentes.length} ainda não aplicadas` +
    (marca === null ? " (banco vazio)" : ""),
);

for (const e of liberadas) {
  console.log(`  ~ ${e.tag} — marcada "depois-do-deploy", liberada`);
}
for (const e of bloqueiam) {
  console.log(`  ✗ ${e.tag}`);
}

if (bloqueiam.length === 0) {
  console.log("\n✓ O banco tem tudo o que este código exige.");
  process.exit(0);
}

console.error(
  `\n${bloqueiam.length} migração(ões) faltando no banco. Publicar este código\n` +
    `assim derruba toda consulta que toque as colunas novas.\n\n` +
    `  Aplique antes de publicar:\n` +
    `    NODE_USE_ENV_PROXY=1 SUPABASE_PROJECT_REF=<ref> npm run db:migrate:api\n\n` +
    `  Se esta migração REMOVE algo e precisa ir depois do deploy, ponha\n` +
    `  "-- depois-do-deploy" na primeira linha do .sql e diga por quê.`,
);
process.exit(1);
