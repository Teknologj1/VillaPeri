# O que precisamos que a RIIA construa para os envios

**Para:** equipe da DisparaAI
**De:** Villa Peri — sistema de gestão
**Assunto:** o endpoint que recebe as mensagens que o sistema manda ao hóspede

---

## Em uma frase

Precisamos de **um endpoint HTTPS** no lado de vocês. Quando acontece um fato
na reserva — pedido recebido, reserva confirmada, ficha de registro a
preencher —, o sistema faz um `POST` nesse endereço com o texto pronto, e a
RIIA entrega no WhatsApp do hóspede.

Nada mais. Vocês não precisam consultar nada para entregar: o texto vem
escrito.

### Por que por vocês, e não direto pela Meta

A RIIA já atende o WhatsApp da casa. Um segundo caminho de envio significaria
dois números — ou duas vozes no mesmo número — e o hóspede respondendo a um
aviso automático cairia numa conversa que ninguém está acompanhando.

Passando por vocês, a resposta dele chega onde a RIIA está, com o contexto da
mensagem que acabou de sair.

---

## 1. O endpoint

| | |
| --- | --- |
| Método | `POST` |
| Conteúdo | `application/json` |
| Autenticação | assinatura HMAC no cabeçalho (seção 3) |
| Resposta esperada | qualquer `2xx` |

O endereço é de vocês. Mandem para nós e configuramos em
`RIIA_WEBHOOK_URL`.

### Corpo da requisição

```json
{
  "id": "11111111-2222-3333-4444-555555555555",
  "canal": "whatsapp",
  "telefone": "5562988887777",
  "nome": "Carla Souza",
  "texto": "Olá, Carla!\n\nSua reserva na Villa Peri está confirmada.\n\nCódigo: R-4K7P\n…",
  "evento": "reserva.confirmada",
  "para_quem": "hospede",
  "tentativa": 1,
  "referencia": { "tipo": "reserva", "id": "aaaa1111-…" }
}
```

| Campo | O que é |
| --- | --- |
| `id` | **Identificador da mensagem.** Leiam a seção 2 — é o campo mais importante aqui |
| `canal` | Sempre `whatsapp` hoje |
| `telefone` | Só dígitos, com código do país (`55` + DDD + número) |
| `nome` | Nome do destinatário, ou `null` |
| `texto` | A mensagem pronta, em texto puro. Entregar como está |
| `evento` | O fato que originou (seção 5) |
| `para_quem` | `hospede` ou `anfitriao` — de quem é este número (seção 1.1) |
| `tentativa` | Qual tentativa é esta, a partir de 1 |
| `referencia` | A reserva ou solicitação a que se refere, ou `null` |

**O `texto` já vem escrito e revisado.** Não reescrevam, não resumam e não
peçam a um modelo para "melhorar": ele contém código de reserva, valores e
horários que precisam sair exatos. Se quiserem acrescentar uma saudação da
RIIA antes ou depois, tudo bem — o miolo fica como está.

**E há um limite novo, que não existia antes: o bloco do Pix.** Quatro
mensagens (`pre_reserva.criada`, `cobranca.enviada`, `pre_reserva.a_vencer` e
`saldo.a_vencer`) levam dentro um código Pix copia e cola — uma linha longa, sem espaços, que o
hóspede copia inteira e cola no banco. Sobre essa linha:

- **não quebrem em duas mensagens.** O código partido ao meio não é um código.
- **não reformatem.** Nada de quebrar linha no meio, inserir espaço para
  "caber melhor", pôr entre aspas, entre crases, em negrito ou dentro de um
  bloco de código. Qualquer caractere a mais ou a menos invalida.
- **não ponham emoji, seta ou pontuação colados nele.** Se quiserem anunciar
  o Pix, escrevam *antes* da linha, nunca na mesma linha.

A razão de ser tão específico: código Pix com um caractere errado **não falha
com aviso**. O banco do hóspede diz "chave inválida" ou "QR inválido", e ele
conclui que a casa mandou um Pix quebrado. Ninguém nos liga para reclamar —
simplesmente não paga, e a pré-reserva cai sozinha no fim do prazo. É a falha
mais cara da lista justamente porque é silenciosa.

### 1.1 `para_quem`, e por que ele existe

Vocês perguntaram se dá para saber, pelo corpo, quem é o destinatário. Dá: o
campo `para_quem` entrou por causa dessa pergunta.

Nem toda mensagem que sai daqui é para um hóspede. O aviso de chegada do dia, o
de pedido novo e o de reserva confirmada vão **ao número do anfitrião** — é a
casa sendo avisada do que aconteceu, não um cliente sendo atendido. Sem esse
campo, a resposta dele ("ok, obrigado") chegava à RIIA como se fosse de um
hóspede, e ela abria atendimento para o dono da casa.

- `hospede` — é um cliente. Respondeu? É atendimento.
- `anfitriao` — é a casa. Respondeu? Não é atendimento: é o dono comentando um
  aviso interno.

O campo está em **todas** as mensagens, de todos os eventos. Onde os dois lados
são avisados do mesmo fato, saem duas mensagens, cada uma com o seu
`para_quem`.

---

## 2. O `id`, e por que ele importa

**Guardem o `id` e descartem repetição.**

O sistema reenvia uma mensagem quando a entrega falha, até cinco vezes. Mas
"falhou para nós" não é a mesma coisa que "não chegou ao hóspede": se a
requisição der tempo esgotado **depois** de vocês já terem mandado no
WhatsApp, nós vemos uma falha e tentamos de novo — e o hóspede recebe duas
vezes a mesma confirmação de reserva.

O `id` é o mesmo em todas as tentativas da mesma mensagem. O `tentativa`
muda. Então:

```
se já entreguei esta id → responder 200 sem entregar de novo
senão                   → entregar, guardar a id, responder 200
```

Guardar por alguns dias basta.

---

## 3. A assinatura

Toda requisição leva:

```
X-VillaPeri-Assinatura: t=1763829011,v1=7b4d…64 caracteres em hexadecimal
```

Onde `v1` é:

```
HMAC-SHA256( segredo, "<t>.<corpo cru da requisição>" )
```

O `t` é o instante do envio, em **segundos** desde 1970.

**Validem antes de entregar qualquer coisa.** Sem isso, quem descobrir a URL
manda mensagem em nome da Villa Peri para qualquer número.

Duas conferências:

1. O HMAC bate.
2. O `t` não está velho — sugerimos recusar acima de **5 minutos**. O
   timestamp está *dentro* do que é assinado justamente por isso: uma
   requisição capturada não pode ser reenviada depois com data nova.

Use comparação em tempo constante (`crypto.timingSafeEqual`, `hash_equals`),
não `==`.

### Node

```js
import crypto from "node:crypto";

function assinaturaValida(cabecalho, corpoCru, segredo) {
  const partes = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(cabecalho ?? "");
  if (!partes) return false;

  const [, t, recebida] = partes;
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;

  const esperada = crypto
    .createHmac("sha256", segredo)
    .update(`${t}.${corpoCru}`)
    .digest("hex");

  return crypto.timingSafeEqual(
    Buffer.from(esperada, "hex"),
    Buffer.from(recebida, "hex"),
  );
}
```

### PHP

```php
function assinatura_valida(string $cabecalho, string $corpoCru, string $segredo): bool {
    if (!preg_match('/^t=(\d+),v1=([0-9a-f]{64})$/', $cabecalho, $m)) return false;
    [, $t, $recebida] = $m;
    if (abs(time() - (int) $t) > 300) return false;
    $esperada = hash_hmac('sha256', "$t.$corpoCru", $segredo);
    return hash_equals($esperada, $recebida);
}
```

### Python

```python
import hmac, hashlib, re, time

def assinatura_valida(cabecalho, corpo_cru, segredo):
    m = re.fullmatch(r"t=(\d+),v1=([0-9a-f]{64})", cabecalho or "")
    if not m:
        return False
    t, recebida = m.groups()
    if abs(time.time() - int(t)) > 300:
        return False
    esperada = hmac.new(
        segredo.encode(), f"{t}.{corpo_cru}".encode(), hashlib.sha256
    ).hexdigest()
    return hmac.compare_digest(esperada, recebida)
```

> **Atenção:** assinem o **corpo cru**, byte a byte, como chegou. Se o
> framework de vocês já transformou o JSON em objeto e vocês serializarem de
> volta, a ordem das chaves ou o espaçamento mudam e a assinatura não bate.
> No Express isso é `express.raw()`; no Laravel, `$request->getContent()`.

O segredo é combinado entre nós. Geramos com `openssl rand -hex 32` e
enviamos por canal seguro — **não por WhatsApp nem por e-mail**.

---

## 4. O que responder

**Combinado em 22/11/2026, e já implementado dos dois lados:**

| Resposta | O que fazemos |
| --- | --- |
| **`2xx`** | Marcamos como entregue e não mandamos de novo |
| **`422`** | **Paramos na hora.** É o "não adianta reenviar" — número sem WhatsApp. A mensagem vai para `falhou` com o motivo, na primeira tentativa, e aparece para a recepção |
| **`400`** | Idem: o corpo é nosso e reenviar manda o mesmo |
| **`503`** | Tentamos de novo, até cinco vezes. Falha passageira |
| **`401`, `404`, `409`** | Tentamos de novo. São configuração ou disputa momentânea, que uma pessoa ou o tempo resolvem |
| **tempo esgotado** | Tentamos de novo — e é exatamente aqui que o `id` da seção 2 salva o hóspede de receber duas vezes |

A diferença entre 422 e 503 é a razão de ela existir: tratar tudo igual faria
um provedor fora do ar por dois minutos matar a confirmação de reserva de um
hóspede, e faria um número sem WhatsApp gastar cinco tentativas antes de
alguém descobrir que o aviso nunca chegou.

Respondam `2xx` assim que a mensagem entrar na fila de vocês. **Não segurem a
conexão** esperando a confirmação da Meta: se a resposta demorar, nós
tratamos como falha e reenviamos.

Se houver um motivo claro para a mensagem nunca poder ser entregue — número
inválido, hóspede bloqueou —, respondam `4xx` com um texto curto no corpo. Ele
é guardado e aparece para a recepção, que decide o que fazer.

---

## 5. As mensagens que mandamos hoje

| `evento` | Quando | Para quem |
| --- | --- | --- |
| `solicitacao.criada` | Alguém pede reserva pelo site e as datas NÃO estão livres | Hóspede e anfitrião |
| `pre_reserva.criada` | Nasce uma pré-reserva — **traz o Pix do sinal** | Hóspede e anfitrião (ver ressalva) |
| `solicitacao.descartada` | A recepção recusa um pedido do site | Hóspede |
| `cobranca.enviada` | A recepção manda o Pix de novo, à mão — **traz o Pix** | Hóspede |
| `reserva.confirmada` | O sinal entrou, ou a recepção confirmou à mão | Hóspede e anfitrião |
| `fnrh.link_enviado` | Link da ficha de registro de hóspedes | Hóspede |
| `saldo.a_vencer` | Saldo a pagar com o check-in se aproximando | Hóspede |
| `pre_reserva.a_vencer` | A pré-reserva está a poucas horas de cair | Hóspede |
| `chegada.lembrete` | Véspera da chegada: horário, endereço e saldo | Hóspede |
| `checkin.hoje` | Quem chega hoje | Anfitrião |
| `saida.lembrete` | Manhã da saída: horário do check-out e saldo | Hóspede |
| `checkout.concluido` | Um dia depois da saída: agradecimento e avaliação | Hóspede |
| `reserva.cancelada` | A reserva foi cancelada, com o que se devolve | Hóspede e anfitrião |

**Nenhum deles muda o contrato acima** — o corpo é o mesmo, só aparece um
`evento` diferente.

Quatro merecem atenção de vocês:

- **`pre_reserva.criada` é o novo primeiro contato, e o mais importante da
  lista.** Desde dezembro, pedido feito pelo site com as datas livres vira
  pré-reserva na hora: as noites ficam guardadas por 72 horas e esta
  mensagem sai sozinha, com código, datas, valor, prazo e o Pix do sinal. É a
  única mensagem que o hóspede recebe nesse caminho — `solicitacao.criada`
  **não** sai junto, de propósito, para ele não receber dois WhatsApps
  seguidos sobre o mesmo pedido.
- **Ressalva, e foi pergunta de vocês: pré-reserva criada pela RIIA não manda
  WhatsApp ao hóspede.** Quando a pré-reserva nasce por `criar_pre_reserva`,
  quem está conversando com o hóspede é a RIIA, naquele instante. Mandar o
  nosso WhatsApp cairia na MESMA conversa: ela pergunta "sinal ou total?" e,
  no segundo seguinte, chega o Pix do sinal mandado pela casa, respondendo a
  pergunta que ela acabou de fazer. Então, nesse caminho, sai só o **e-mail**
  ao hóspede — que é o registro escrito que ele procura três dias depois — e os
  dois canais ao anfitrião. O Pix do sinal, no WhatsApp, é de vocês: peguem em
  `obter_cobranca` com `parte=sinal` quando o hóspede escolher. Pelo site e
  pelo balcão nada muda: lá não há conversa em curso, e o WhatsApp sai como
  antes.
- **`solicitacao.criada` mudou de significado.** Hoje ela sai só quando as
  datas pedidas NÃO estavam livres. É o aviso de "recebemos, vamos responder",
  não mais o aviso de todo pedido.
- **`pre_reserva.a_vencer`** é o de maior valor comercial. Chega poucas horas
  antes de a pré-reserva cair, já com o Pix do sinal no corpo. Se chegar numa
  conversa que vocês ainda têm aberta, entregá-lo ali vale mais do que por
  e-mail: a pessoa responde no mesmo lugar onde combinou tudo.
- **`checkin.hoje`** vai para o ANFITRIÃO, não para o hóspede — é o único da
  lista que nunca é mensagem de hóspede. Mas não é o único que chega ao número
  dele: metade da tabela avisa os dois lados, e nesses casos saem duas
  mensagens. Roteiem por `para_quem` (seção 1.1), não pelo `evento`.

**Os quatro que levam Pix** — `pre_reserva.criada`, `cobranca.enviada`,
`pre_reserva.a_vencer` e `saldo.a_vencer` — são os que a ressalva do fim da
seção 1 protege. Se houver um lugar no código de vocês onde o texto passa por
tratamento, é nesses quatro que isso dói.

Tratem `evento` desconhecido entregando a mensagem normalmente. É o
comportamento certo: o texto já vem pronto.

---

## 6. A janela de 24 horas — resolvida

Era a única questão aberta. **Não se aplica.**

A RIIA envia pelo WhatsApp Web da própria casa, não pela API oficial da Meta.
Texto livre sai a qualquer hora, e não há modelo a aprovar.

Isso simplifica tudo o que vinha depois: o `texto` que mandamos é o que o
hóspede lê, sem parâmetros estruturados nem variantes por evento. A seção 5
continua valendo como está.

---

## 7. Volume e ritmo

Casa única, locada inteira. Na prática:

- **Algumas dezenas de mensagens por mês.** Não há pico de carga.
- A mensagem sai **logo depois do fato** que a origina — em segundos, não em
  lotes de horário.
- Uma varredura diária recolhe o que tiver falhado, em lotes de até 25.
- Raramente mandamos mais de uma requisição por vez, mas pode acontecer. O
  `id` da seção 2 é o que garante que isso não vire mensagem repetida.

Se por qualquer motivo isso mudar (mais casas no sistema), avisamos antes.

---

## 8. Como testamos juntos

1. Vocês nos mandam a **URL** e combinamos o **segredo**.
2. Configuramos em `RIIA_WEBHOOK_URL` e `RIIA_WEBHOOK_SEGREDO`.
3. Criamos uma solicitação de teste no nosso ambiente e acompanhamos:
   chegou? a assinatura validou? o `id` foi guardado?
4. Reenviamos **a mesma mensagem** de propósito, para conferir que o hóspede
   não recebe duas vezes.
5. Mandamos uma com o hóspede fora da janela de 24 horas, para ver o que
   acontece na prática.

Enquanto a URL não existir, as mensagens ficam **pendentes** na nossa fila —
não são descartadas nem marcadas como enviadas. Nada se perde no caminho.

---

## 9. O outro lado: a API que vocês chamam

Este documento é só sobre os **envios** — o que sai do sistema para vocês.

O caminho inverso — a RIIA consultando disponibilidade, preço, políticas e
criando pré-reserva — está em **`docs/integracao-riia.md`**, com as dez
ferramentas, a chave de API e a especificação OpenAPI viva em
`/api/v1/openapi.json`.

---

## Resumo do que precisávamos de vocês — tudo fechado

Esta lista era de pedidos em aberto. Todos foram respondidos em 23/11 e o
canal está funcionando desde então.

| O que pedimos | Situação |
|---|---|
| A **URL** do endpoint | `https://api.disparaia.net/webhook/villaperi/whatsVilla` |
| Validação da **assinatura** e do **`t`** | Confirmada, igual dos dois lados |
| **`id`** guardado e repetição descartada | Confirmado, 7 dias |
| A **janela de 24 horas** (seção 6) | Não se aplica — resolvida |
| Canal para o **segredo** | Combinado |

**Medido em 19/12:** 21 mensagens entregues, a última em 17/12 23:43, e uma
única falha, de 26/11. O envio não tem pendência.

O que mudou depois desta lista está na seção 1.1: o corpo ganhou
`para_quem`, para distinguir a mensagem que vai ao hóspede da que vai ao
proprietário.

---

## Incidente de 28/12/2026: pré-reserva anunciada sem chamada

A assistente disse a uma cliente que havia criado a pré-reserva
`PERI-20261228-001`, com total, sinal e prazo — sem ter chamado
`criar_pre_reserva` nenhuma vez, e sem ter consultado disponibilidade desde
29/11. As datas estavam vendidas. O relato completo, com o log e o que
pedimos, está em `docs/disparaia-incidente-28-12.md`.
