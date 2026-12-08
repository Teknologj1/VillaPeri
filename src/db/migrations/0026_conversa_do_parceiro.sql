ALTER TABLE "conversa" ALTER COLUMN "telefone" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "conversa" ADD COLUMN "id_externo" text;--> statement-breakpoint
CREATE UNIQUE INDEX "conversa_id_externo_unico" ON "conversa" USING btree ("anfitriao_id","id_externo");