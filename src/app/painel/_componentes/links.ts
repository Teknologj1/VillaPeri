import type { Modulo } from "@/modules/anfitriao";

/**
 * Um destino do painel, com o portão que a PRÓPRIA tela aplica.
 *
 * O `modulo` aqui não é uma segunda regra de permissão: é a mesma que a tela
 * já verifica, declarada ao lado do link para que o menu não ofereça o que a
 * pessoa não pode abrir. Antes o menu mostrava os catorze destinos a todo
 * perfil, e a Governança clicava em "Relatórios" para receber "Sem acesso" —
 * o menu prometia o que o perfil não faz.
 *
 * Se as duas divergirem, quem manda é a tela: o menu só esconde o link, nunca
 * libera nada. `menu.int.test.ts` compara os dois lados.
 */
export type LinkDoPainel = {
  href: string;
  texto: string;
  /** O módulo que a tela exige em nível `ver`. Nulo = aberto a quem entra. */
  modulo: Modulo | null;
};

export type GrupoDeLinks = {
  titulo: string;
  links: LinkDoPainel[];
};

/**
 * Os destinos, agrupados pelo que a pessoa está tentando fazer.
 *
 * A ordem dos grupos é a do dia: primeiro o que acontece hoje, depois a casa,
 * depois o dinheiro, por último o que se configura uma vez e se esquece.
 */
export const GRUPOS: GrupoDeLinks[] = [
  {
    titulo: "O dia",
    links: [
      { href: "/painel", texto: "Início", modulo: null },
      { href: "/painel/hoje", texto: "Hoje na casa", modulo: "reservas" },
      { href: "/painel/calendario", texto: "Calendário", modulo: "calendario" },
      { href: "/painel/reservas", texto: "Reservas", modulo: "reservas" },
      { href: "/painel/pedidos", texto: "Pedidos", modulo: "reservas" },
      { href: "/painel/hospedes", texto: "Hóspedes", modulo: "hospedes" },
    ],
  },
  {
    titulo: "A casa",
    links: [
      { href: "/painel/limpeza", texto: "Limpeza", modulo: "limpeza" },
      { href: "/painel/enxoval", texto: "Enxoval", modulo: "enxoval" },
    ],
  },
  {
    titulo: "Dinheiro",
    links: [
      { href: "/painel/despesas", texto: "Despesas", modulo: "despesas" },
      { href: "/painel/relatorios", texto: "Relatórios", modulo: "relatorios" },
      { href: "/painel/tarifas", texto: "Tarifas", modulo: "tarifas" },
      { href: "/painel/simulador", texto: "Simulador", modulo: "tarifas" },
    ],
  },
  {
    titulo: "Configuração",
    links: [
      { href: "/painel/riia", texto: "RIIA", modulo: "reservas" },
      { href: "/painel/usuarios", texto: "Usuários", modulo: "usuarios" },
    ],
  },
];

/** Todos os destinos, sem agrupamento. */
export const TODOS_OS_LINKS: LinkDoPainel[] = GRUPOS.flatMap((g) => g.links);
