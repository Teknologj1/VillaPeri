CREATE TYPE "public"."peca_de_enxoval" AS ENUM('lencol_casal', 'lencol_solteiro', 'fronha', 'cobre_leito_casal', 'cobre_leito_solteiro', 'toalha_banho', 'toalha_rosto', 'toalha_piso');--> statement-breakpoint
CREATE TABLE "enxoval_estoque" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"anfitriao_id" uuid NOT NULL,
	"peca" "peca_de_enxoval" NOT NULL,
	"quantidade" integer DEFAULT 0 NOT NULL,
	"onde" text,
	"observacao" text
);
--> statement-breakpoint
ALTER TABLE "enxoval_estoque" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "quarto" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"anfitriao_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"nome" text NOT NULL,
	"camas_casal" integer DEFAULT 0 NOT NULL,
	"camas_solteiro" integer DEFAULT 0 NOT NULL,
	"banheiros" integer DEFAULT 1 NOT NULL,
	"ordem" integer DEFAULT 0 NOT NULL,
	"observacao" text
);
--> statement-breakpoint
ALTER TABLE "quarto" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "enxoval_estoque" ADD CONSTRAINT "enxoval_estoque_anfitriao_id_anfitriao_id_fk" FOREIGN KEY ("anfitriao_id") REFERENCES "public"."anfitriao"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quarto" ADD CONSTRAINT "quarto_anfitriao_id_anfitriao_id_fk" FOREIGN KEY ("anfitriao_id") REFERENCES "public"."anfitriao"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quarto" ADD CONSTRAINT "quarto_unidade_id_unidade_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidade"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "enxoval_estoque_unico" ON "enxoval_estoque" USING btree ("anfitriao_id","peca");--> statement-breakpoint
CREATE UNIQUE INDEX "quarto_nome_unico" ON "quarto" USING btree ("unidade_id","nome");--> statement-breakpoint
CREATE POLICY "enxoval_estoque_isolamento" ON "enxoval_estoque" AS PERMISSIVE FOR ALL TO "villaperi_app" USING (anfitriao_id = nullif(current_setting('app.anfitriao_id', true), '')::uuid) WITH CHECK (anfitriao_id = nullif(current_setting('app.anfitriao_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "quarto_isolamento" ON "quarto" AS PERMISSIVE FOR ALL TO "villaperi_app" USING (anfitriao_id = nullif(current_setting('app.anfitriao_id', true), '')::uuid) WITH CHECK (anfitriao_id = nullif(current_setting('app.anfitriao_id', true), '')::uuid);
--> statement-breakpoint

-- FORCE, e não só ENABLE: o drizzle-kit emite apenas o ENABLE, que não vale
-- para o dono da tabela. Convenção do projeto desde a migração 0001.
ALTER TABLE "quarto" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "enxoval_estoque" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON "quarto" TO "villaperi_app";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "enxoval_estoque" TO "villaperi_app";