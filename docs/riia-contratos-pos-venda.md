# Contratos das rotas que faltam — para a DisparaAI

Tirado do código das rotas e dos esquemas de validação, não de memória. Para
encaminhar junto com os outros documentos.

## Antes de tudo: a especificação é pública

```
GET https://villa-peri.vercel.app/api/v1/openapi.json
```

**Sem chave, sem autenticação.** Se de aí não abre, pode ser bloqueio de saída
da instância — vale conferir, porque ela é o jeito de vocês verem mudanças sem
depender de a gente colar.

Uma ressalva honesta: os esquemas de entrada são gerados do mesmo código que
valida as requisições, mas a **lista de rotas** é escrita à mão. Ao montar este
documento descobrimos que a `obter_cobranca` tinha ficado de fora dela — já
corrigido, e agora com teste que falha se uma rota nova não entrar na
especificação.

Os contratos abaixo são o mesmo conteúdo, escrito à mão para resolver agora.

---

## O que vale para todas

```
Authorization: Bearer vp_<prefixo>_<segredo>
X-Conversa-Externa: <id da conversa de vocês>     (opcional)
Idempotency-Key: <chave>                           (onde indicado)
```

- Valores em **centavos**, inteiros. `162900` é R$ 1.629,00.
- Datas em `AAAA-MM-DD`. Instantes em ISO 8601 com fuso.
- Toda resposta traz `conversaId` no topo quando há conversa — o **nosso** id,
  caso queiram guardar o par.
- Erro, sempre no mesmo formato:

```json
{ "erro": { "codigo": "reserva_nao_encontrada", "mensagem": "…", "dados": {} } }
```

### A regra que vale nas quatro: só o titular

Todas identificam quem pergunta pelo **telefone**, e comparam de forma
canônica — com ou sem o `55`, com ou sem símbolos, dá na mesma.

Código inexistente e código de outra pessoa devolvem **o mesmo `404`**. Isso é
de propósito: distinguir confirmaria, a quem testa códigos, que aquele existe —
e o código tem quatro caracteres depois do `VP-`.

---

## 1 · `consultar_reserva` — a mais importante

```
GET /api/v1/reservas/{codigo}?telefone=5562988887777
```

`codigo` vem no caminho. Se mandarem também na query, o do caminho vence.

**Resposta 200:**

```json
{
  "codigo": "VP-3K2M",
  "status": "confirmada",
  "statusTexto": "Confirmada",
  "entrada": "2026-12-15",
  "saida": "2026-12-18",
  "noites": 3,
  "pessoas": { "adultos": 2, "criancas": 0 },
  "titular": { "nome": "Marcos Vinicius" },
  "valores": {
    "totalCentavos": 162900,
    "pagoCentavos": 48870,
    "faltaCentavos": 114030,
    "aDevolverCentavos": 0,
    "sinalCentavos": 48870
  },
  "fnrh": { "status": "link_enviado", "pendente": true },
  "expiraEm": null,
  "instrucoes": {
    "checkin": "A partir das 14:00",
    "checkout": "Até as 12:00",
    "endereco": "…"
  },
  "conversaId": "…"
}
```

`status`: `pre_reserva`, `aguardando_aprovacao`, `confirmada`, `hospedado`,
`concluida`, `cancelada`, `no_show`.

`fnrh.status`: `nao_enviada`, `link_enviado`, `preenchida`, `conferida`.
`pendente` é `true` nos dois primeiros.

**Para o follow-up que vocês querem fazer:** `status` responde se já fechou.
`pre_reserva` com `expiraEm` no futuro é quem ainda pode fechar;
`confirmada`, `hospedado` e `concluida` são quem **não** deve receber cobrança
de fechamento.

**O documento do hóspede não sai daqui**, nem para o titular. A Peri não
precisa dele para responder nada.

**Erros:** `404 reserva_nao_encontrada`.

---

## 2 · `obter_cobranca` — o Pix

```
GET /api/v1/reservas/{codigo}/cobranca?telefone=5562988887777&parte=sinal
```

`parte`: `total`, `sinal` ou `saldo`. **Padrão é `saldo`** se omitirem — então
mandem sempre explícito, porque o padrão não é o que vocês querem logo depois
da pré-reserva.

- `sinal` — a entrada que confirma a reserva.
- `total` — tudo o que ainda falta.
- `saldo` — o que sobra depois do sinal. **Só este tem `vence`.**

**Resposta 200:**

```json
{
  "codigo": "VP-3K2M",
  "parte": "sinal",
  "valorCentavos": 48870,
  "valorTexto": "R$ 488,70",
  "pix": "00020126580014br.gov.bcb.pix…",
  "vence": null,
  "venceTexto": null,
  "aviso": "Este Pix não confirma sozinho. Diga que a casa confirma assim que o pagamento cair, e nunca que já foi confirmado."
}
```

`pix` é o **copia-e-cola** pronto, com o valor exato e o código da reserva na
identificação, para a casa reconhecer no extrato. Manda como está, sem
reformatar.

O saldo vence **na véspera da entrada**, não no check-in.

**Erros:**

| Código | HTTP | Quando |
|---|---|---|
| `reserva_nao_encontrada` | 404 | código errado, ou telefone não é do titular |
| `sem_chave_pix` | 409 | a casa não cadastrou a chave — passe para a recepção |
| `nada_a_cobrar` | 409 | já quitada |

A chave Pix **já está cadastrada**, então `sem_chave_pix` não deve aparecer.

---

## 3 · `enviar_link_fnrh` — reenviar a ficha

```
POST /api/v1/reservas/{codigo}/fnrh
Idempotency-Key: <chave>

{ "telefone": "5562988887777" }
```

**Resposta 200:**

```json
{
  "codigo": "VP-3K2M",
  "url": "https://villa-peri.vercel.app/fnrh/…",
  "mensagemSugerida": "Aqui está a ficha de registro de hóspedes, obrigatória por lei e feita pelo celular em dois minutos: …"
}
```

O link volta na resposta **e** a mensagem sai por e-mail. Serve para quando o
hóspede perdeu o link — o envio automático na confirmação continua como está.

**Erros:** `404 reserva_nao_encontrada`; `409 reserva_nao_confirmada` quando a
reserva ainda é pré-reserva (a ficha só vale a partir da confirmação — pedir
documento a quem só segurou uma data é pedir dado pessoal sem necessidade). O
`dados.status` do erro diz em que status ela está.

---

## 4 · `solicitar_cancelamento` — calcula e abre o pedido

```
POST /api/v1/reservas/{codigo}/cancelamento
Idempotency-Key: <chave>

{ "telefone": "5562988887777", "motivo": "mudança de planos" }
```

`motivo` é opcional, até 500 caracteres.

**Não cancela.** Faz a conta e abre o pedido para a recepção, transferindo a
conversa com o número já calculado no resumo.

**Resposta 200:**

```json
{
  "codigo": "VP-3K2M",
  "cancelada": false,
  "pedidoAberto": true,
  "antecedenciaDias": 8,
  "pagoCentavos": 48870,
  "devolucaoPrevistaCentavos": 48870,
  "percentualDevolvido": 100,
  "mensagemSugerida": "Abri o pedido de cancelamento da reserva VP-3K2M. Pela nossa política, com 8 dias de antecedência a devolução prevista é de R$ 488,70. A recepção confirma e dá retorno por aqui."
}
```

`cancelada: false` está na resposta de propósito, para a Peri não anunciar um
cancelamento que ainda não aconteceu.

**Erros:** `404 reserva_nao_encontrada`; `409 reserva_encerrada` quando já está
`cancelada`, `no_show` ou `concluida`.

---

## 5 · `criar_pre_reserva` — já que vocês vão ligar

```
POST /api/v1/pre-reservas
Idempotency-Key: <chave>

{
  "entrada": "2026-12-15",
  "saida": "2026-12-18",
  "adultos": 2,
  "criancas": 0,
  "nome": "Marcos Vinicius",
  "telefone": "5562988887777",
  "email": "",
  "observacao": ""
}
```

`criancas` são as de 5 a 9 anos, que pagam meia. `email` e `observacao` são
opcionais.

**Resposta 201:**

```json
{
  "codigo": "VP-3K2M",
  "status": "pre_reserva",
  "entrada": "2026-12-15",
  "saida": "2026-12-18",
  "noites": 3,
  "totalCentavos": 162900,
  "sinalCentavos": 48870,
  "saldoCentavos": 114030,
  "expiraEm": "2026-12-09T06:00:00.000Z",
  "mensagemSugerida": "Segurei as datas …"
}
```

Dois limites que valem conhecer: a pré-reserva da RIIA segura as noites por
**72 horas** — o prazo é um só em todos os canais, e o proprietário o edita no
painel, então leiam o campo `expiraEm` da resposta em vez de contar as horas
por conta —, e o mesmo telefone pode ter no máximo **2 pré-reservas abertas**
ao mesmo tempo.

**Erro de corrida:** `409 noite_ocupada`, quando alguém tomou a data entre a
consulta e a gravação. `dados.noite` diz qual. Nesse caso vale refazer a
disponibilidade e oferecer alternativa, não repetir a criação.

---

## Sobre o volume: a conta de vocês está certa

Eu tinha escrito "3 a 4 chamadas por mensagem" sem saber do cache de 30
minutos das três leituras iniciais. Com ele, a conta é a de vocês: uma por
mensagem com datas, duas quando não servem, mais duas no fechamento. O teto de
60 por minuto sobra com folga. Já corrigi o número no nosso documento.

E a conduta de não repetir no mesmo turno quando der `limite_excedido`, com a
Peri dizendo que está conferindo, é melhor do que repetir. Fica assim.
