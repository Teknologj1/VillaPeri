/**
 * O estado de produção num olhar: fila de notificações, chamadas da RIIA,
 * conversas, base de conhecimento e reservas.
 *
 * Existe porque conferir fase contra memória não vale nada — e porque a
 * pergunta "a DisparaAI mudou o comportamento?" se responde com estas
 * consultas, não com o que eles disseram. É só leitura.
 *
 *   NODE_USE_ENV_PROXY=1 SUPABASE_PROJECT_REF=<ref> npx tsx scripts/estado-fase.mts
 */
import { executorSupabase } from "./_executor-sql";

const ref = process.env.SUPABASE_PROJECT_REF!;
const ex = executorSupabase(ref);

async function mostrar(titulo: string, sql: string) {
  console.log(`\n=== ${titulo} ===`);
  try {
    const r = await ex.consultar(sql);
    console.log(JSON.stringify(r, null, 2).slice(0, 2500));
  } catch (e) {
    console.log("erro:", (e as Error).message.slice(0, 300));
  }
}

await mostrar(
  "fila de notificações",
  `select status, canal, count(*)::int as n, max(criado_em) as ultima,
          max(enviada_em) as ultimo_envio
     from notificacao group by status, canal order by n desc`,
);

await mostrar(
  "chamadas da RIIA por ferramenta (últimos 10 dias)",
  `select ferramenta, status_http, count(*)::int as n,
          count(conversa_id)::int as com_conversa, max(criado_em) as ultima
     from acao_riia group by ferramenta, status_http order by ultima desc`,
);

await mostrar(
  "conversas com id externo",
  `select count(*)::int as total,
          count(id_externo)::int as com_id_externo,
          count(telefone)::int as com_telefone
     from conversa`,
);

await mostrar(
  "base de conhecimento",
  `select count(*)::int as itens, count(*) filter (where publicado)::int as publicados from base_conhecimento`,
);

await mostrar(
  "reservas por status",
  `select status, count(*)::int as n from reserva group by status order by n desc`,
);

await ex.fechar();
