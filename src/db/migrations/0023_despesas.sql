-- O que a casa gastou.
--
-- `valor_centavos` NEGATIVO é devolução do fornecedor, mesma convenção de
-- `pagamento` ("reembolso entra como valor negativo, para a soma ser a
-- receita"). Aqui a soma é a despesa, e uma devolução lançada positiva
-- inflaria o custo do mês em vez de abatê-lo.
--
-- `reserva_id` é opcional de propósito: conta de luz é da casa, não de um
-- hóspede. Quando preenchida, é o que permite responder "quanto custou
-- aquela estadia?".
--
-- Categoria é enum e não tabela, ao contrário dos perfis: perfil novo é
-- cadastro do dia a dia, categoria nova muda o que o fechamento mensal
-- compara com os meses anteriores. O custo é uma migração, e vale.

CREATE TYPE "public"."categoria_despesa" AS ENUM('limpeza', 'enxoval', 'manutencao', 'consumo', 'suprimentos', 'pessoal', 'impostos', 'marketing', 'comissao', 'outros');--> statement-breakpoint
CREATE TYPE "public"."forma_de_pagamento" AS ENUM('pix', 'cartao', 'dinheiro', 'transferencia', 'boleto', 'outro');--> statement-breakpoint
CREATE TABLE "despesa" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"anfitriao_id" uuid NOT NULL,
	"data" date NOT NULL,
	"categoria" "categoria_despesa" NOT NULL,
	"descricao" text NOT NULL,
	"valor_centavos" integer NOT NULL,
	"forma" "forma_de_pagamento" DEFAULT 'pix' NOT NULL,
	"fornecedor" text,
	"comprovante" text,
	"observacao" text,
	"reserva_id" uuid,
	"unidade_id" uuid,
	"lancada_por" text
);
--> statement-breakpoint
ALTER TABLE "despesa" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "despesa" ADD CONSTRAINT "despesa_anfitriao_id_anfitriao_id_fk" FOREIGN KEY ("anfitriao_id") REFERENCES "public"."anfitriao"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "despesa" ADD CONSTRAINT "despesa_reserva_id_reserva_id_fk" FOREIGN KEY ("reserva_id") REFERENCES "public"."reserva"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "despesa" ADD CONSTRAINT "despesa_unidade_id_unidade_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidade"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "despesa_periodo" ON "despesa" USING btree ("anfitriao_id","data");--> statement-breakpoint
CREATE INDEX "despesa_categoria" ON "despesa" USING btree ("anfitriao_id","categoria","data");--> statement-breakpoint
CREATE INDEX "despesa_reserva" ON "despesa" USING btree ("reserva_id");--> statement-breakpoint
CREATE POLICY "despesa_isolamento" ON "despesa" AS PERMISSIVE FOR ALL TO "villaperi_app" USING (anfitriao_id = nullif(current_setting('app.anfitriao_id', true), '')::uuid) WITH CHECK (anfitriao_id = nullif(current_setting('app.anfitriao_id', true), '')::uuid);
--> statement-breakpoint

-- FORCE, e não só ENABLE: o drizzle-kit emite apenas o ENABLE, que não vale
-- para o dono da tabela. Convenção do projeto desde a migração 0001.
ALTER TABLE "despesa" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON "despesa" TO "villaperi_app";
