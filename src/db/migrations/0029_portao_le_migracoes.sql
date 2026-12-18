-- O portão do build precisa ler o que já foi aplicado.
--
-- `conferir-migracoes` faz UMA pergunta: qual a migração mais recente neste
-- banco? A resposta mora em `drizzle.__drizzle_migrations`, que até agora só
-- o dono enxergava. Rodando dentro do build da Vercel não há dono nenhum à
-- mão — há a mesma `DATABASE_URL` que a aplicação usa, e era isso ou guardar
-- uma credencial de superusuário no ambiente de build, que é pior.
--
-- O que se abre aqui é leitura de metadado de migração: carimbo de tempo e
-- hash. Nenhum dado de hóspede, nenhuma escrita.
GRANT USAGE ON SCHEMA "drizzle" TO "villaperi_app";--> statement-breakpoint
GRANT SELECT ON "drizzle"."__drizzle_migrations" TO "villaperi_app";
