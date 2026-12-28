/**
 * Confere a base de conhecimento GRAVADA contra o cadastro da casa.
 *
 * Existe por um defeito de 28/12/2026. A casa passou de 6 para 7 camas em
 * 30/11; a constante foi corrigida, `obter_acomodacoes` passou a devolver 7,
 * e nós escrevemos à DisparaAI que do nosso lado estava tudo indo — que se
 * ainda saísse "6 camas", seria prompt deles.
 *
 * O item "A casa é locada inteira" seguiu dizendo 6 camas no banco por 28
 * dias, e a RIIA o recebeu inteiro em toda chamada a `consultar_base_local`.
 * Afirmamos uma coisa sobre nós sem ter olhado o lugar onde ela era falsa.
 *
 * O texto do seed sempre esteve certo: ele interpola `CASA.camas`. O que
 * ficou para trás foi a linha gravada — o seed usa `onConflictDoNothing`
 * para não pisar no que o proprietário edita pelo painel, e por isso
 * correção de constante nenhuma alcança linha que já existe. Nenhum teste do
 * código veria isto, porque não está no código.
 *
 * ## Uso
 *
 *   NODE_USE_ENV_PROXY=1 SUPABASE_PROJECT_REF=<ref> npm run prod:base
 *   DATABASE_URL_SUPERUSER=<url> npm run prod:base
 *
 * Sai com 1 quando acha contradição, para servir de portão.
 */
import { contradicoesNoTexto } from "../src/modules/riia/conferencia";
import { escolherExecutor } from "./_executor-sql";

const exec = await escolherExecutor();
console.log(`Conferindo a base contra o cadastro · ${exec.descricao}\n`);

type Item = { titulo: string; texto: string; tema: string };
const itens = await exec.consultar<Item>(`
  select tema, titulo, texto from base_conhecimento
  where publicado = true order by tema, ordem, titulo
`);

let erradas = 0;
for (const item of itens) {
  for (const c of contradicoesNoTexto(item.texto)) {
    erradas += 1;
    console.error(
      `✗ "${item.titulo}" (${item.tema})\n` +
        `  diz "${c.trecho}", mas o cadastro tem ${c.noCadastro} ${c.sobre}`,
    );
  }
}

await exec.fechar();

if (erradas > 0) {
  console.error(
    `\n${erradas} contradição(ões) em ${itens.length} itens publicados.\n` +
      "A RIIA recebe estes textos inteiros e responde por eles. Corrija em\n" +
      "Painel → RIIA, ou pelo banco.",
  );
  process.exit(1);
}

console.log(`✓ Os ${itens.length} itens publicados batem com o cadastro.`);
