# Por que a Peri não consulta o calendário — e o que mandar para a DisparaAI

Levantado em 07/12/2026, direto do registro de chamadas de produção
(`acao_riia` no Supabase). Todo número aqui veio de consulta ao banco, não de
leitura de conversa.

> **Correção de um número meu.** A mensagem do commit `b8eda7e` diz que
> `buscar_disponibilidade` tem "zero chamadas". Está errado: são **3 chamadas**,
> todas em 29/11. O que é zero é chamada **em conversa real** e **rejeição**.
> O diagnóstico não muda — fica mais forte, porque prova que a ferramenta
> funciona.

---

## As três evidências

### 1 · A ferramenta funciona. Ela só não é chamada.

`buscar_disponibilidade` foi chamada **3 vezes**, todas em **29/11/2026**:

| Quando | Parâmetros | Status |
|---|---|---|
| 29/11 01:01:20 | 08 a 11/03/2027, 2 adultos, 0 crianças | **200** |
| 29/11 14:36:00 | 08 a 11/03/2027, 2 adultos, 0 crianças | **200** |
| 29/11 14:36:37 | 08 a 11/03/2027, 2 adultos | **200** |

Sempre o mesmo período, sempre 200. Isso é teste de integração, não
atendimento. **Depois de 29/11, nenhuma chamada.**

Importa dizer isso com clareza: a chave tem permissão, a rota responde, o
contrato está certo. Não há nada a consertar do nosso lado para a ferramenta
poder ser usada.

### 2 · Na conversa de 07/12 saiu um bootstrap, e nada mais

O hóspede escreveu as datas (`31/12 a 02/01`). As chamadas daquele dia foram:

| Horário | Ferramenta | Status |
|---|---|---|
| 21:32:19.826 | `consultar_base_local` | 200 |
| 21:32:19.836 | `obter_politicas` | 200 |
| 21:32:19.862 | `obter_acomodacoes` | 200 |

**36 milissegundos** entre a primeira e a última. Três ferramentas disparadas de
uma vez, no início da conversa, antes de qualquer coisa que o hóspede tenha
dito. Nenhuma consulta de disponibilidade depois, em nenhum momento da conversa.

E **nenhuma rejeição em toda a tabela** (`status_http >= 400` devolve zero
linhas). Então também não é tentar-e-falhar: a chamada não acontece.

### 3 · Ela responde de memória até o que acabou de buscar

Esta é a mais grave, e é independente da primeira.

Naquela mesma conversa, a resposta de `obter_acomodacoes` que ela recebeu
continha:

```json
{ "camas": 7, "capacidade": 11 }
```

Está gravado no campo `resultado` da chamada — é o corpo exato que saiu daqui.
E ela disse **"6 camas"** ao hóspede.

Seis é o que o cadastro da casa dizia **antes** de confirmarmos a cama de
solteiro do mezanino. Ou seja: ela chamou a ferramenta, recebeu 7, e respondeu
com o 6 que tinha na memória de uma versão antiga do material.

---

## O que mandar para eles

> Levantamos no registro de chamadas da nossa API e temos três pontos
> objetivos:
>
> 1. `buscar_disponibilidade` só foi chamada 3 vezes, todas em 29/11, todas com
> o mesmo período de teste (08–11/03/2027) e todas com status 200. A ferramenta
> funciona e a chave tem permissão. Desde 29/11 ela não foi chamada em nenhuma
> conversa.
>
> 2. Na conversa de 07/12 às 21:32, em que o cliente informou as datas
> (31/12 a 02/01), saíram apenas 3 chamadas — `consultar_base_local`,
> `obter_politicas` e `obter_acomodacoes` — dentro de 36ms uma da outra, no
> início da conversa. Nenhuma consulta de disponibilidade. E não há **nenhuma**
> chamada rejeitada na nossa tabela (zero respostas 4xx/5xx em todo o período),
> então não é caso de tentativa que falhou.
>
> **Pedido 1:** a data informada pelo cliente precisa acionar
> `buscar_disponibilidade` na hora, e não só quando ele perguntar preço. A
> conversão para `AAAA-MM-DD` é obrigatória (a rota recusa outro formato), e no
> caso de "31/12 a 02/01" a saída cai no ano seguinte: `2026-12-31` e
> `2027-01-02`.
>
> 3. Na mesma conversa, a resposta de `obter_acomodacoes` devolveu
> `"camas": 7` e `"capacidade": 11` — está gravado no nosso log, com o corpo
> exato — e a assistente respondeu "6 camas" ao cliente. 6 era o valor antigo
> do cadastro. Ela chamou a ferramenta e respondeu pela memória.
>
> **Pedido 2:** a resposta da ferramenta tem de prevalecer sobre qualquer
> número do material de treinamento. Passamos a devolver um campo `aviso` em
> `obter_acomodacoes` e `obter_politicas` dizendo exatamente isso, para o caso
> de o prompt não cobrir.
>
> Seguem também a persona e o funil atualizados para cadastro
> (`riia-persona.md` e `riia-funil.md`), já com a data como gatilho.

---

## Como conferir de novo

```sql
-- quantas vezes cada ferramenta foi chamada, e quando
select ferramenta, count(*) n, min(criado_em) primeira, max(criado_em) ultima
from acao_riia group by ferramenta order by n desc;

-- alguma chamada foi recusada?
select criado_em, ferramenta, status_http from acao_riia where status_http >= 400;

-- o que ela recebeu de camas e capacidade
select criado_em, resultado->'casa'->'camas' camas, resultado->'casa'->'capacidade' capacidade
from acao_riia where ferramenta = 'obter_acomodacoes' order by criado_em desc;
```

## Uma observação de lado — resolvida em 16/12

Quando este documento foi escrito, a tabela `conversa` estava **vazia**: as
chamadas chegavam sem `conversa_id` e a correlação acima teve de ser feita
pelo horário. O cabeçalho `X-Conversa-Externa` foi publicado em 08/12 e
começou a chegar em 16/12; hoje as chamadas de um mesmo atendimento vêm
agrupadas. Os números deste documento continuam valendo — a conferência de
19/12, em `disparaia-19-12.md`, mostra que o padrão não mudou.
