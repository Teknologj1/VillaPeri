# O que falta ligar na DisparaAI — 08/12/2026

Levantado do registro de chamadas de produção (`acao_riia`), não de leitura de
conversa. Segue junto com `disparaia-19-12.md`, que traz a conferência mais
recente.

**Publicado.** A ressalva que havia aqui — esperar a nossa publicação — não
vale mais: o campo `aviso` e a rota `obter_cobranca` estão no ar desde 08/12.
Os números da tabela abaixo são de 08/12; a contagem de 19/12 está na carta,
e o quadro não mudou: `buscar_disponibilidade` segue em 29/11 e as sete de
fechamento seguem em zero.

---

## O quadro em uma tabela

Onze ferramentas liberadas para a chave de vocês (nível 2). **Quatro foram
chamadas alguma vez. Sete nunca.**

| Ferramenta | Nível | Chamadas | Última | Situação |
|---|---|---|---|---|
| `obter_acomodacoes` | 1 | 6 | 07/12 | ✅ ligada |
| `obter_politicas` | 1 | 6 | 07/12 | ✅ ligada |
| `consultar_base_local` | 1 | 6 | 07/12 | ✅ ligada |
| `buscar_disponibilidade` | 1 | 3 | **29/11** | ⚠️ só em teste |
| `sugerir_datas` | 1 | **0** | — | ❌ nunca |
| `transferir_para_humano` | 1 | **0** | — | ❌ nunca |
| `criar_pre_reserva` | 2 | **0** | — | ❌ nunca |
| `consultar_reserva` | 2 | **0** | — | ❌ nunca |
| `obter_cobranca` | 2 | **0** | — | ❌ nunca (publicada em 08/12) |
| `enviar_link_fnrh` | 2 | **0** | — | ❌ nunca |
| `solicitar_cancelamento` | 2 | **0** | — | ❌ nunca |

As três do topo são o bootstrap de início de conversa. **O funil inteiro, do
preço ao fechamento, está apoiado em três ferramentas de leitura.**

---

## 1 · `buscar_disponibilidade` — a que vocês já estão corrigindo

As 3 chamadas são de 29/11, todas com o mesmo período (08–11/03/2027) e todas
com status 200. É teste de integração, não atendimento.

Como vocês já identificaram, faltava o gatilho. Dois detalhes que valem fixar:

- **Formato.** `entrada` e `saida` em `AAAA-MM-DD`. Outro formato devolve
  `422` com `erro.codigo: "entrada_invalida"` e, em `erro.dados.problemas`,
  uma lista de `{ campo, mensagem }` com o parâmetro que reprovou.
- **Virada de ano.** "31/12 a 02/01" é `2026-12-31` → `2027-01-02`. Mandar
  `2026-01-02` é período negativo e também cai em `422`.

A partir de agora, se uma chamada for recusada ela **fica registrada** com o
que veio e o porquê, então conseguimos dizer a vocês o campo exato em vez de
"não funcionou".

## 2 · `sugerir_datas` — nunca chamada, e é a que salva a conversa

Toda negativa de disponibilidade deveria disparar esta. Hoje, quando as datas
não servem, a conversa termina sem alternativa — e a pessoa procura outra casa
em vez de outra data.

Entra `entrada`, `saida`, `adultos`; sai uma lista de períodos próximos que
cabem nas regras da casa, com o motivo estruturado da recusa original (mínimo
de noites, bloqueio, já reservado). O motivo vira frase: "neste período o
mínimo é de 3 noites".

## 3 · `criar_pre_reserva` — o funil não fecha sem ela

A chave já é nível 2 e permite. Sem isto, o melhor desfecho possível hoje é a
Peri pedir para a recepção lançar à mão.

- Precisa de **nome e telefone**. O telefone vocês já têm, é o da conversa.
- Aceita `Idempotency-Key`: a mesma chave devolve a mesma reserva em vez de
  criar duas. O WhatsApp reenvia mensagem, então vale usar.
- Devolve **código, prazo e valor**. Os três vão na mesma mensagem ao hóspede.
- Não diga "reservado": as datas ficam **seguras até o prazo**, e a reserva se
  confirma com o pagamento.

## 4 · `obter_cobranca` — o Pix, logo depois da pré-reserva

Devolve o Pix copia-e-cola da reserva, com o valor certo e o código na
identificação, para a casa reconhecer no extrato.

- `parte` é `total`, `sinal` ou `saldo`. **Pergunte ao hóspede** se quer pagar
  tudo ou só o sinal — não decida por ele.
- Só responde ao titular: o telefone da conversa tem de bater com o da reserva.
  Para qualquer outro, devolve `404`, igual a código inexistente (distinguir
  confirmaria a quem testa códigos que aquele existe).
- O saldo vence **na véspera da entrada**, não no check-in.
- O Pix é estático: **ninguém confirma pagamento sozinho**. Quem vê o dinheiro
  cair é a casa. A resposta traz um `aviso` dizendo isso.

✅ Publicada em 08/12. Pode ligar.

## 5 · `enviar_link_fnrh` — a ficha de cadastro

Hoje a ficha sai sozinha quando a recepção lança o pagamento, então o fluxo
principal não depende desta ferramenta. Ela serve para quando o hóspede pede a
ficha de novo, ou perdeu o link. Vale ligar, é barato.

## 6 · `transferir_para_humano` — nunca chamada, e isso preocupa

Zero chamadas significa que **nenhuma conversa foi transferida pela
ferramenta** desde o começo. Ou nenhuma precisou, ou a Peri está respondendo
coisas que deveria passar adiante.

Deveria disparar quando: pedirem exceção (desconto, mínimo de noites, horário),
pedirem falar com uma pessoa, reclamarem, for grupo ou evento, ou a terceira
alternativa de data não servir. Manda resumo e motivo, e vira tarefa no nosso
painel.

Combinamos que na terceira negativa ela **oferece** a recepção e transfere
quando o hóspede aceitar — não automaticamente.

## 7 · `consultar_reserva` e `solicitar_cancelamento` — pós-venda

Nenhuma das duas foi chamada. Fazem falta quando o hóspede volta: "qual era meu
código?", "quanto falta pagar?", "preciso cancelar". Hoje tudo isso cai na
recepção.

`solicitar_cancelamento` calcula o que a política devolve e **abre um pedido**
— não cancela sozinha.

---

## E uma que não é de vocês

`obter_acomodacoes` devolveu `camas: 7` e `capacidade: 11` em 07/12, e a Peri
disse "6 camas". Vocês já corrigiram no prompt, e nós passamos a devolver um
campo `aviso` na resposta dizendo que ela vale mais que a memória. As duas
pontas cobertas.

---

## Como vamos conferir

Depois que vocês subirem, rodamos:

```sql
select ferramenta, count(*) n, min(criado_em), max(criado_em)
from acao_riia group by ferramenta order by ferramenta;

select criado_em, ferramenta, status_http, parametros, resultado
from acao_riia where status_http >= 400 order by criado_em desc;
```

O que esperamos ver: `buscar_disponibilidade` com datas diferentes de
08–11/03/2027, `conversa_id` preenchido pelo cabeçalho `X-Conversa-Externa`, e
as ferramentas de fechamento saindo de zero.

Se aparecer recusa, mandamos o campo e o motivo exatos — agora elas ficam
registradas.
