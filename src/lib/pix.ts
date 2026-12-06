/**
 * O código Pix "copia e cola" — o BR Code do Banco Central.
 *
 * É um TLV: cada campo é ID (2 dígitos) + tamanho (2 dígitos) + valor. O
 * último campo é o CRC, calculado sobre TUDO que vem antes dele, inclusive o
 * próprio "6304". Errar um byte faz o aplicativo do banco recusar o código
 * sem dizer por quê — o hóspede só vê "código inválido" e desiste.
 *
 * Estático e sem provedor: ninguém confirma o pagamento sozinho. Quem vê o
 * dinheiro cair é a casa, e é a casa que lança o pagamento no painel.
 */

/** Um campo do BR Code: ID, tamanho em dois dígitos, valor. */
function campo(id: string, valor: string): string {
  const tamanho = String(valor.length).padStart(2, "0");
  return `${id}${tamanho}${valor}`;
}

/**
 * CRC-16/CCITT-FALSE: polinômio 0x1021, valor inicial 0xFFFF, sem reflexão.
 *
 * É o que a especificação do BR Code manda. O teste confere contra o valor
 * de referência da própria norma — CRC de "123456789" é 0x29B1 —, porque uma
 * implementação de CRC errada produz um código que PARECE certo e só falha
 * no aplicativo do banco.
 */
export function crc16(texto: string): string {
  let crc = 0xffff;
  for (let i = 0; i < texto.length; i += 1) {
    crc ^= texto.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/**
 * Tira o que o BR Code não aceita.
 *
 * O padrão é restrito a um subconjunto do ASCII: acento e símbolo viram lixo
 * no aplicativo do banco, ou fazem o código ser recusado. "Villa Peri" passa;
 * "Pousada Água Clara" vira "Pousada Agua Clara".
 */
function limpar(texto: string, limite: number): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9 ]/g, "")
    .trim()
    .slice(0, limite)
    .toUpperCase();
}

/**
 * O identificador da cobrança, que volta no extrato.
 *
 * Só letras e números, até 25 caracteres: é por ele que a casa reconhece de
 * qual reserva é o Pix que caiu. O código da reserva entra aqui justamente
 * para isso.
 */
function identificador(texto: string): string {
  const limpo = texto.replace(/[^A-Za-z0-9]/g, "").slice(0, 25);
  // "***" é o que o padrão manda quando não há identificador.
  return limpo.length > 0 ? limpo : "***";
}

export type DadosDoPix = {
  /** A chave Pix de quem recebe, como cadastrada. */
  chave: string;
  /** Nome de quem recebe. Vai sem acento e em maiúsculas, até 25. */
  nome: string;
  /** Cidade de quem recebe, até 15. */
  cidade: string;
  /** Em centavos. Zero ou ausente gera código sem valor definido. */
  valorCentavos?: number;
  /** O que identifica a cobrança no extrato — use o código da reserva. */
  identificador?: string;
};

/**
 * Monta o código Pix copia-e-cola.
 *
 * A ordem dos campos é a da especificação, e não é livre: alguns aplicativos
 * leem na marra, por posição, em vez de interpretar o TLV.
 */
export function codigoPix(d: DadosDoPix): string {
  const chave = d.chave.trim();
  if (!chave) throw new Error("Sem chave Pix cadastrada.");

  const conta =
    campo("00", "br.gov.bcb.pix") + campo("01", chave);

  const partes = [
    campo("00", "01"),
    // "12" é cobrança de uso único: o valor está no código e ele vale para
    // este pagamento. "11" seria um código reutilizável, de valor livre.
    campo("01", "12"),
    campo("26", conta),
    campo("52", "0000"),
    campo("53", "986"),
  ];

  if (d.valorCentavos && d.valorCentavos > 0) {
    // Sempre com duas casas e ponto decimal, como o padrão exige.
    partes.push(campo("54", (d.valorCentavos / 100).toFixed(2)));
  }

  partes.push(
    campo("58", "BR"),
    campo("59", limpar(d.nome, 25) || "RECEBEDOR"),
    campo("60", limpar(d.cidade, 15) || "BRASIL"),
    campo("62", campo("05", identificador(d.identificador ?? ""))),
  );

  // O CRC entra por cima do payload JÁ COM "6304" no fim — é o que a
  // especificação manda, e é o erro mais comum de quem implementa isto.
  const semCrc = `${partes.join("")}6304`;
  return `${semCrc}${crc16(semCrc)}`;
}

/**
 * Lê um BR Code de volta para campos, para conferir o que foi gerado.
 *
 * Existe para o teste: montar e nunca desmontar deixa passar tamanho errado,
 * que é o defeito que o aplicativo do banco recusa sem explicar.
 */
export function lerCodigoPix(codigo: string): Map<string, string> {
  const campos = new Map<string, string>();
  let i = 0;
  while (i + 4 <= codigo.length) {
    const id = codigo.slice(i, i + 2);
    const tamanho = Number(codigo.slice(i + 2, i + 4));
    if (!Number.isFinite(tamanho)) break;
    campos.set(id, codigo.slice(i + 4, i + 4 + tamanho));
    i += 4 + tamanho;
  }
  return campos;
}

/** Confere que o CRC do fim bate com o conteúdo. */
export function codigoPixValido(codigo: string): boolean {
  if (codigo.length < 8) return false;
  const corpo = codigo.slice(0, -4);
  if (!corpo.endsWith("6304")) return false;
  return crc16(corpo) === codigo.slice(-4).toUpperCase();
}
