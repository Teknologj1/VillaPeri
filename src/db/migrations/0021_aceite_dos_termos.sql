-- O aceite do contrato de uso do espaço, na reserva.
--
-- Quatro colunas de evidência e não uma booleana, porque o que vale
-- juridicamente não é "aceitou": é QUAL texto, QUANDO e DE ONDE.
--
--   termos_versao     legível, para conversar ("a versão de 28/11/2026")
--   termos_hash       prende o texto EXATO; vírgula mudada, hash mudado
--   termos_aceito_em  o instante, em UTC
--   termos_ip         de onde veio
--   termos_agente     com o quê
--
-- O hash é o que permite um aceite apontar para o texto sem guardar uma cópia
-- do contrato por reserva: com ele e o histórico do repositório, recupera-se o
-- literal de qualquer aceite.
--
-- IP e navegador são evidência de circunstância, guardados só para o dia em
-- que um aceite for contestado. Não saem em resposta nenhuma ao hóspede nem à
-- RIIA.
--
-- Nota sobre esta migração: o drizzle-kit gerou junto três instruções que já
-- estavam nas migrações 0019 e 0020 — o snapshot dele estava atrasado em
-- relação àquelas duas, que foram escritas à mão. Aplicadas de novo, cada uma
-- falharia por coluna duplicada, e a migração inteira morreria num banco que
-- já tem as anteriores. Foram removidas daqui; se o drizzle-kit insistir numa
-- próxima geração, é o snapshot que precisa ser atualizado, não o banco.

ALTER TABLE "reserva" ADD COLUMN "termos_versao" text;--> statement-breakpoint
ALTER TABLE "reserva" ADD COLUMN "termos_hash" text;--> statement-breakpoint
ALTER TABLE "reserva" ADD COLUMN "termos_aceito_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reserva" ADD COLUMN "termos_ip" text;--> statement-breakpoint
ALTER TABLE "reserva" ADD COLUMN "termos_agente" text;
