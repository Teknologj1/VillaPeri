# Pacote de entrega para a RIIA

Tudo o que a secretária de IA precisa para atender pela Villa Peri, num
documento só. Estado conferido em produção em 29/11/2026.

Os três outros documentos continuam valendo e tratam de pedaços:
`integracao-riia.md` (como a API funciona), `envios-para-a-riia.md` (o que
mandamos pelo webhook) e `resposta-disparaia.md` (o contrato de envio).
Este aqui é o que se entrega.

---

## 1. Endereço e credencial

| | |
|---|---|
| Base da API | `https://villa-peri.vercel.app/api/v1` |
| Especificação | `GET /api/v1/openapi.json` — pública, sem chave |
| Autenticação | `Authorization: Bearer vp_<prefixo>_<segredo>` |
| Chave de produção | nome `DisparaAI`, nível 2, 60 chamadas por minuto |
| Conversa (opcional) | `X-Conversa-Externa: <id da conversa do lado de vocês>` |

A chave em si **não está escrita aqui, e não está em lugar nenhum**: o banco
guarda só o `sha256`. Foi entregue uma vez, por canal direto. Perdida, cria-se
outra em `/painel/riia` e revoga-se a anterior — a revogação vale na chamada
seguinte.

A especificação é gerada a partir dos mesmos esquemas que validam as
requisições, então ela não diverge do que a API aceita: são a mesma fonte.

---

## 2. O que a chave de nível 2 pode

Dez ferramentas. Os escopos vêm do nível, e não de uma lista escrita à mão.

**Nível 1 — consulta**

| Ferramenta | O que faz |
|---|---|
| `buscar_disponibilidade` | datas e pessoas → total, noite a noite, regras; sem oferta, devolve o **motivo** |
| `sugerir_datas` | quando não há oferta, propõe datas próximas que cabem nas regras |
| `obter_acomodacoes` | descrição, capacidade, comodidades e fotos |
| `obter_politicas` | horários, cancelamento, crianças, pets, café |
| `consultar_base_local` | passeios, como chegar, perguntas frequentes |
| `transferir_para_humano` | abre tarefa para a recepção, com resumo e motivo |

**Nível 2 — acrescenta**

| Ferramenta | O que faz |
|---|---|
| `criar_pre_reserva` | cria a pré-reserva e devolve código, prazo e sinal |
| `consultar_reserva` | status e saldo, **só** quando o telefone da conversa é o do titular |
| `enviar_link_fnrh` | entrega o link da ficha e registra o envio |
| `solicitar_cancelamento` | calcula o que a política devolve e abre o pedido |

**Fora do nível 2:** `gerar_cobranca` é nível 3 e é da Fase 3. A chave atual
recebe `403` com `codigo: "sem_escopo"`, e a mensagem diz se a tranca é o
escopo da chave ou o nível da conta — são lugares diferentes de resolver.

### Nesta primeira etapa, só as de consulta

A DisparaAI informou que começa usando as seis de nível 1 — as cinco de
consulta e a transferência. Pré-reserva, consulta de reserva, ficha e
cancelamento ficam para a etapa seguinte.

A chave entregue é de **nível 2** mesmo assim, por decisão do proprietário:
quando a etapa seguinte chegar, não há troca de credencial no meio do
caminho. Em troca, as quatro ferramentas de nível 2 ficam alcançáveis por
quem tiver a chave antes de serem usadas de propósito — e é por isso que a
revogação é imediata e existe num comando:

```
npm run chave:api -- --revogar "DisparaAI"
```

Conferi as duas pontas em produção antes de decidir: uma chave de nível 1
consulta (200) e transferência (200), e é **recusada com 403** ao tentar
criar pré-reserva, com a mensagem dizendo que a ferramenta é do nível 2 e a
conta está no 1. O menor privilégio funciona de verdade, caso um dia se
queira voltar a ele.

---

## 3. As três regras que não se negociam na conversa

Estas são de desenho, e valem mesmo que o hóspede peça com jeito. A API não
abre exceção, então a RIIA não deve prometer nenhuma.

**Preço é o do motor.** Não há segunda tabela. O que `buscar_disponibilidade`
devolve é o mesmo número que o site cota e o mesmo que fica gravado na
reserva — isso é testado como critério de portão, nas três superfícies.
Desconto fora da tabela não existe pela API: é transferência para a recepção.

**Mínimo de noites é o da regra que cobre a NOITE DE ENTRADA.** Quando não
cabe, a resposta vem com `MINIMO_DIARIAS` e o número; a saída é
`sugerir_datas`, não insistir.

**Pré-reserva não é reserva.** Ela segura as noites por um prazo curto e
**expira sozinha** — a expiração é calculada na leitura, não depende de
tarefa agendada. Quem confirma é a recepção, pelo WhatsApp, com o pagamento
do sinal.

---

## 4. Quando transferir para a recepção

Sempre que o pedido sair do que as ferramentas cobrem. Em vez de improvisar:
`transferir_para_humano`, com resumo e motivo — isso vira uma tarefa visível
em `/painel/riia`, e some da fila quando alguém a assume.

Casos claros: desconto, exceção ao mínimo, pedido de reembolso fora da
política, reclamação, dúvida sobre cobrança já feita, e qualquer coisa que
exija decisão sobre dinheiro.

---

## 5. O que a RIIA nunca devolve ao hóspede

- **Documento de hóspede.** Não sai em resposta nenhuma da API, por desenho.
- **Dados de outra reserva.** `consultar_reserva` só responde ao telefone do
  titular; telefone diferente recebe a mesma resposta de "não encontrada".
- **Qualquer informação financeira da casa** além do que diz respeito à
  reserva daquele hóspede.

---

## 6. Base de conhecimento disponível

Treze itens publicados, consultáveis por `consultar_base_local`. É a mesma
fonte que alimenta o site: a RIIA nunca responde diferente do que está
publicado.

| Tema | Itens |
|---|---|
| `politica` | 7 |
| `passeio` | 4 |
| `como_chegar` | 1 |
| `a_casa` | 1 |

Quando a base não cobre, a resposta certa é dizer que vai confirmar e
transferir — não inventar.

---

## 7. Idempotência, limites e erros

**Repetição.** `criar_pre_reserva` aceita `Idempotency-Key`. A mesma chave
devolve a mesma reserva, com o mesmo código, em vez de criar duas — é o que a
conversa do WhatsApp provoca quando reenvia uma mensagem. Mesma chave com
corpo diferente devolve `409`.

**Limite.** 60 chamadas por minuto nesta chave. Acima disso, `429`, com
`Retry-After` em segundos no cabeçalho.

Eu tinha estimado aqui de 3 a 4 chamadas por mensagem do hóspede. Era alto
demais: a DisparaAI guarda as três leituras iniciais (acomodações, políticas e
base local) por 30 minutos por instância, então elas saem no máximo uma vez a
cada meia hora, e não a cada mensagem. A conta real é **uma** chamada por
mensagem com datas, **duas** quando as datas não servem (mais `sugerir_datas`),
e **mais duas** no fechamento. O teto de 60 sobra com folga.

Quando dá `limite_excedido`, eles não repetem na mesma resposta: a secretária
diz que está conferindo com a recepção e a mensagem seguinte do hóspede
consulta de novo. É melhor do que insistir. Subir o teto é mexer num número em
`/painel/riia`, se um dia fizer falta.

**Identificador da conversa.** Opcional, em cabeçalho:

```
X-Conversa-Externa: <o id que a DisparaAI usa para a conversa>
```

Serve para as duas pontas falarem da mesma conversa. Com ele, toda chamada —
inclusive as de consulta, que não levam telefone, e inclusive as recusadas —
fica ligada à conversa em que aconteceu. Sem ele, só as chamadas que levam
telefone têm conversa, e as outras ficam órfãs: foi o que tornou o diagnóstico
de 07/12 um trabalho de cruzar horário na mão.

Regras:

- Vai em **cabeçalho**, não no corpo. Não é dado do hóspede nem parâmetro de
  ferramenta — é metadado de transporte.
- Qualquer texto até 200 caracteres serve; use o que vocês já têm. Em branco
  vale como ausente.
- **O telefone manda.** Quando a chamada traz telefone e id, e cada um aponta
  para uma conversa diferente, vale a do telefone: é por ele que
  `consultar_reserva` decide se quem pergunta é o titular.
- A conversa criada por uma consulta recebe o telefone depois, na primeira
  chamada que o levar — é a mesma conversa, não uma segunda.
- A resposta devolve o **nosso** `conversaId` sempre que há conversa, se
  quiserem guardar o par dos dois lados.

**Erros** vêm sempre no mesmo formato, com código estável e mensagem em
português:

```json
{ "erro": { "codigo": "sem_escopo", "mensagem": "…", "dados": { } } }
```

---

## 8. O caminho de volta: o que a casa manda para a DisparaAI

Documentado em `resposta-disparaia.md` e provado por teste com validador
independente. Em resumo: `POST` no webhook da instância, corpo assinado em
`X-VillaPeri-Assinatura` com HMAC-SHA256 sobre `t.<corpo cru>`, `id` estável
entre tentativas, 202 ao enfileirar, 200 na repetição, 422 para número sem
WhatsApp.

---

## 9. O que falta, e de quem é

| | |
|---|---|
| Provisionar a integração Villa Peri na instância | **DisparaAI** — em andamento |
| Guardar a chave e o segredo do lado deles | **DisparaAI** — em andamento |
| Rodar a sondagem de novo quando avisarem | nós |
| Teste conjunto, com reenvio proposital | os dois, depois do acima |

A sondagem `npm run riia:sondar` responde, sem entregar mensagem a ninguém,
se o segredo bate dos dois lados. Em 28/11 ela devolveu `404 integração Villa
Peri não configurada para esta instância` — e o mesmo 404 para um nome de
instância inexistente, o que mostra que a assinatura nem chegou a ser
avaliada.

A DisparaAI confirmou o diagnóstico: a integração ainda não estava salva do
lado deles. Vão salvar a chave e o segredo e avisar para a sondagem rodar de
novo. Quando avisarem, o resultado esperado muda: a requisição A, com segredo
errado, passa a responder **401**, e a B, com o segredo certo, um 4xx que não
seja 401. É só isso que distingue "segredo bate" de "segredo não bate", e a
sondagem lê as duas e diz qual é o caso.
