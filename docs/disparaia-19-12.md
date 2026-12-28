# A conferência que prometemos — 19/12/2026

No documento de 08/12 combinamos: *"Avisem e rodamos as consultas na
`acao_riia` no mesmo dia. Mandamos o resultado, com ou sem problema
encontrado."*

Vocês subiram — o cabeçalho começou a chegar em 16/12. Então aqui está o
resultado, com problema encontrado. Todo número veio de consulta ao banco de
produção, não de leitura de conversa.

---

## O resumo em três linhas

1. **O `X-Conversa-Externa` funcionou.** Duas conversas registradas, chamadas
   agrupadas corretamente. Essa pendência está fechada.
2. **`buscar_disponibilidade` continua parada em 29/11.** Vinte dias. É o
   mesmo problema do documento de 07/12, e é o único que trava o funil.
3. **Nenhuma chamada nossa foi recusada.** Zero respostas 4xx ou 5xx em toda a
   tabela, desde sempre. Não há o que consertar deste lado.

---

## 1 · O que funcionou: o cabeçalho

| Conversa aberta | `id_externo` | Chamadas |
|---|---|---|
| 16/12 18:46 | `a7946164…` | 1 |
| 18/12 07:32 | `bc610cad…` | 4 |

As chamadas de 18/12 às 07:32 e às 10:52 caíram na **mesma** conversa, que é
exatamente o comportamento esperado: um id, um atendimento, mesmo com horas de
intervalo. Obrigado — isso resolve o diagnóstico cego de que reclamávamos.

**Uma peça ainda falta.** Nas duas conversas, `telefone` está nulo, porque
nenhuma das ferramentas chamadas até agora leva telefone. Isso não é defeito
de vocês; é consequência de só as três de leitura estarem sendo usadas. Na
primeira chamada que levar telefone — `criar_pre_reserva`, `obter_cobranca`,
`consultar_reserva` — a conversa que já existe recebe o número, e aí dá para
ligar atendimento a hóspede e a reserva. Não precisa fazer nada diferente.

## 2 · O que não mudou: a disponibilidade

```
buscar_disponibilidade ·  3 chamadas · última em 29/11 · 0 em conversa real
```

As três são de 29/11, todas com o mesmo período (08–11/03/2027), todas 200. É
teste de integração. **Desde 29/11, nenhuma chamada.**

E o padrão de 07/12 se repetiu em 18/12, agora com conversa e carimbo melhor:

| Horário | Ferramenta | Status |
|---|---|---|
| 18/12 10:52:07 | `obter_politicas` | 200 |
| 18/12 10:52:07 | `consultar_base_local` | 200 |
| 18/12 10:52:07 | `obter_acomodacoes` | 200 |

Três ferramentas no mesmo segundo, no início da conversa, e nada depois.
Nenhuma consulta de data em momento nenhum do atendimento.

**É o pedido 1 do documento de 07/12, ainda de pé:** a data que o hóspede
informa precisa acionar `buscar_disponibilidade` na hora, não só quando ele
perguntar preço. Dois detalhes que valem repetir porque é onde costuma falhar:

- **Formato `AAAA-MM-DD`.** Outro formato devolve `422` com
  `erro.codigo: "entrada_invalida"` e, em `erro.dados.problemas`, uma lista
  de `{ campo, mensagem }` dizendo qual parâmetro reprovou e por quê.
- **Virada de ano.** "31/12 a 02/01" é `2026-12-31` → `2027-01-02`. Mandar
  `2026-01-02` é período negativo e também cai em `422`.

## 3 · As sete que nunca foram chamadas

| Ferramenta | Nível | Chamadas |
|---|---|---|
| `sugerir_datas` | 1 | **0** |
| `transferir_para_humano` | 1 | **0** |
| `criar_pre_reserva` | 2 | **0** |
| `obter_cobranca` | 2 | **0** |
| `consultar_reserva` | 2 | **0** |
| `enviar_link_fnrh` | 2 | **0** |
| `solicitar_cancelamento` | 2 | **0** |

O funil inteiro, do preço ao fechamento, está apoiado em três ferramentas de
leitura. `obter_cobranca` **já está publicada** — a ressalva do documento de
08/12 não vale mais, pode ligar.

## 4 · A memória contra a ferramenta: coberto dos dois lados

`obter_acomodacoes` devolveu `camas: 7`, `capacidade: 11` e o campo `aviso`
nas chamadas de 16/12 e 18/12 — conferido no corpo gravado. Do nosso lado
está tudo indo. Se ainda sair "6 camas" em alguma conversa, é prompt, e aí
mandem a conversa que a gente cruza pelo horário.

> **Retificado em 28/12/2026.** O parágrafo acima estava errado, e a parte
> errada é a frase "do nosso lado está tudo indo". Conferimos a ferramenta e
> não conferimos o texto: o item "A casa é locada inteira" seguia dizendo
> **6 camas** no nosso banco, e ia inteiro em toda chamada a
> `consultar_base_local`. Mandávamos 7 por uma porta e 6 pela outra, e
> atribuímos ao prompt do parceiro uma contradição que era nossa. Corrigido,
> com uma conferência automática por cima — ver
> `docs/disparaia-incidente-28-12.md`, seção 6.

---

## O que mudou aqui desde 08/12

Três coisas que tocam o material de vocês.

### O prazo do sinal agora é 72 horas, e é um só

Antes eram três prazos diferentes, um por canal — a pré-reserva criada por
vocês durava **12 horas**. Agora o prazo é único em todos os caminhos,
**72 horas**, e o proprietário o edita no painel sem mexer em código.

Por isso: **não fixem o número no prompt.** A resposta de `criar_pre_reserva`
traz `expiraEm` com a data e a hora exatas — usem esse campo. No dia em que a
casa mudar o prazo, quem leu o campo continua certo e quem decorou o número
passa a mentir para o hóspede.

### As mensagens que mandamos agora dizem para quem são

O corpo do webhook ganhou `para_quem`, logo depois de `evento`:

```json
{ "evento": "checkin.hoje", "para_quem": "anfitriao", … }
```

Vale `"hospede"` ou `"anfitriao"`. Era o terceiro ponto que vocês levantaram:
o aviso de check-in e os que vão para os dois chegam ao número do
proprietário, e sem esse campo a Peri o atendia como se fosse hóspede. Agora
dá para distinguir antes de responder.

### Os dois prefixos de código, e os dois valem

O hóspede pode citar `VP-3K2M` ou `R-4K7P`. São coisas diferentes — um é o
código da reserva, o outro o do pedido que a originou — e as nossas rotas
aceitam os dois, resolvendo para a mesma reserva. Não peçam ao hóspede para
"conferir o código" quando ele mandar um `R-`.

---

## O que pedimos, em ordem

1. **`buscar_disponibilidade` na data informada.** É o que destrava tudo o
   mais; sem ela as outras seis não têm como ser chamadas.
2. **`sugerir_datas` em toda negativa.** Hoje, quando as datas não servem, a
   conversa termina sem alternativa — e a pessoa procura outra casa em vez de
   outra data.
3. **`criar_pre_reserva` e `obter_cobranca`,** nessa ordem, para o funil
   fechar sem passar pela recepção.
4. **`expiraEm` em vez do número de horas** no texto que vai ao hóspede.

## Como vamos conferir de novo

As mesmas consultas, no dia em que vocês avisarem:

```sql
select ferramenta, count(*) n, min(criado_em) primeira, max(criado_em) ultima
from acao_riia group by ferramenta order by n desc;

select criado_em, ferramenta, status_http, parametros
from acao_riia where status_http >= 400 order by criado_em desc;

select criado_em, id_externo, telefone is not null as tem_telefone
from conversa order by criado_em;
```

O sinal de que funcionou: `buscar_disponibilidade` com datas diferentes de
08–11/03/2027, e as ferramentas de fechamento saindo de zero.

---

## Documentos que seguem junto

| Documento | Para quê |
|---|---|
| `integracao-riia.md` | O contrato das rotas: autenticação, as onze ferramentas, erros |
| `riia-contratos-pos-venda.md` | Os corpos exatos de `criar_pre_reserva`, `obter_cobranca` e das outras que faltam ligar |
| `riia-ajustes-pendentes.md` | Ferramenta por ferramenta, o que cada uma destrava |
| `riia-diagnostico-disponibilidade.md` | O levantamento de 07/12 que originou o pedido 1 |
| `envios-para-a-riia.md` | O webhook de saída: o que mandamos e o corpo, já com `para_quem` |

O webhook de saída, aliás, está funcionando: **21 mensagens entregues**, a
última em 17/12 23:43, e uma única falha em 26/11. Desse lado não há pendência.
