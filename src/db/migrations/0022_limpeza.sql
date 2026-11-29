-- A rotina da governança: o registro do que foi limpo.
--
-- A LISTA de trabalho não mora aqui. Ela é derivada do calendário na leitura:
-- quem sai hoje gera limpeza de saída, quem chega exige a casa pronta.
-- Materializar criaria uma segunda verdade, que diverge no dia em que uma
-- reserva for remarcada depois de a tarefa ter sido gerada — e aí a
-- governança limpa a casa errada.
--
-- Esta tabela guarda só o que o calendário não sabe: o que foi concluído, por
-- quem, e o que a governança anotou.

CREATE TYPE "public"."tipo_de_limpeza" AS ENUM('saida', 'chegada', 'periodica', 'avulsa');--> statement-breakpoint
CREATE TABLE "limpeza_registro" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"anfitriao_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"data" date NOT NULL,
	"tipo" "tipo_de_limpeza" NOT NULL,
	"concluida_em" timestamp with time zone,
	"concluida_por" text,
	"observacao" text
);
--> statement-breakpoint
ALTER TABLE "limpeza_registro" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "limpeza_registro" ADD CONSTRAINT "limpeza_registro_anfitriao_id_anfitriao_id_fk" FOREIGN KEY ("anfitriao_id") REFERENCES "public"."anfitriao"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "limpeza_registro" ADD CONSTRAINT "limpeza_registro_unidade_id_unidade_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidade"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "limpeza_registro_unico" ON "limpeza_registro" USING btree ("unidade_id","data","tipo");--> statement-breakpoint
CREATE INDEX "limpeza_registro_dia" ON "limpeza_registro" USING btree ("anfitriao_id","data");--> statement-breakpoint
CREATE POLICY "limpeza_registro_isolamento" ON "limpeza_registro" AS PERMISSIVE FOR ALL TO "villaperi_app" USING (anfitriao_id = nullif(current_setting('app.anfitriao_id', true), '')::uuid) WITH CHECK (anfitriao_id = nullif(current_setting('app.anfitriao_id', true), '')::uuid);
--> statement-breakpoint

-- FORCE, e não só ENABLE: o drizzle-kit emite apenas o ENABLE, que aplica as
-- políticas a todo mundo EXCETO o dono da tabela. É a convenção do projeto
-- desde a migração 0001, e sem ela esta tabela seria a única sem a segunda
-- camada.
ALTER TABLE "limpeza_registro" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- E o acesso do papel da aplicação, para o caso de o banco de destino não ter
-- ALTER DEFAULT PRIVILEGES configurado.
GRANT SELECT, INSERT, UPDATE, DELETE ON "limpeza_registro" TO "villaperi_app";
