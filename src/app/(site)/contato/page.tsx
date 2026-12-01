import type { Metadata } from "next";
import Image from "next/image";

import { contatoDaCasa } from "@/lib/contato-da-casa";
import { CASA, caminhoFoto, fotosDaCategoria } from "@/modules/conteudo";

import { BotaoWhatsApp } from "../_componentes/BotaoWhatsApp";

export const metadata: Metadata = {
  title: "Contato",
  description: `Fale com a ${CASA.nome} para consultar datas, valores e condições de reserva.`,
  alternates: { canonical: "/contato" },
};

const [FACHADA] = fotosDaCategoria("fachada");

export default async function Contato() {
  const { whatsapp } = await contatoDaCasa();

  return (
    <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
      <div className="grid gap-12 lg:grid-cols-2 lg:items-center">
        <div>
          <h1 className="font-display text-4xl sm:text-5xl">Contato</h1>
          <p className="mt-5 text-lg leading-relaxed text-tinta-suave">
            Fale com a gente para consultar datas, valores e condições. A casa é
            locada inteira e exclusiva para uma única reserva.
          </p>

          <div className="mt-8">
            <BotaoWhatsApp
              mensagem={`Olá! Vi o site da ${CASA.nome} e gostaria de consultar disponibilidade e valores.`}
            >
              {whatsapp ? "Falar no WhatsApp" : "WhatsApp"}
            </BotaoWhatsApp>
          </div>

          {!whatsapp && (
            /*
              Enquanto o número não está configurado, o site diz isso em vez de
              oferecer um botão que não leva a lugar nenhum. Some sozinho
              quando o número for cadastrado no painel.
            */
            <p className="mt-4 rounded-lg border border-borda bg-creme-fundo p-4 text-sm text-tinta-suave">
              O número de WhatsApp ainda não foi cadastrado. Quem cadastra é o
              proprietário, no painel, em Tarifas → condições da casa.
            </p>
          )}

          <dl className="mt-10 space-y-5 text-tinta-suave">
            <div>
              <dt className="text-sm uppercase tracking-wide text-tinta">
                Onde fica
              </dt>
              <dd className="mt-1">
                {CASA.bairro}, {CASA.cidade} — {CASA.uf}
                <br />
                A 6 minutos de carro do Centro Histórico.
              </dd>
            </div>
            <div>
              <dt className="text-sm uppercase tracking-wide text-tinta">
                Como chegar
              </dt>
              <dd className="mt-1">
                Cerca de 150 km de Goiânia e 190 km de Brasília. Garagem
                sombreada para até 4 carros.
              </dd>
            </div>
          </dl>
        </div>

        {FACHADA && (
          <div className="relative aspect-4/3 overflow-hidden rounded-2xl">
            <Image
              src={caminhoFoto(FACHADA)}
              alt={FACHADA.alt}
              fill
              sizes="(max-width: 1024px) 100vw, 50vw"
              className="object-cover"
            />
          </div>
        )}
      </div>
    </div>
  );
}
