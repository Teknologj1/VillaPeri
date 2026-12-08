# Roadmap — onde estamos e o que vem

Conferido contra produção em **08/12/2026**, não contra memória: cada número
aqui saiu de uma consulta ao banco de produção, de uma chamada à API publicada
ou do próprio código. A especificação funcional completa continua no documento
do projeto; este arquivo é o estado de execução.

---

## Fase 1A — núcleo e site · **concluída e publicada**

Calendário, tarifas, reservas, hóspedes, site público e a API que a RIIA
consome. O portão da fase era um critério só: **site, simulador e reserva têm
de dar o mesmo valor para as mesmas datas** — garantido por um motor único
(`src/modules/tarifas/motor.ts`) e por um teste de integração que falha se os
três divergirem.

## Fase 1B — operação da casa · **concluída e publicada**

Rotina da governança (limpeza), despesas, enxoval, relatórios e fechamento
mensal. Publicada em **08/12/2026** pelo PR #32.

Conferência em produção, no mesmo dia:

| O quê | Como conferi | Resultado |
| --- | --- | --- |
| Rotas da API | `GET /api/v1/openapi.json` | 11 rotas, com `/reservas/{codigo}/cobranca` |
| Calendário de período | HTML de `/reservar` | presente |
| WhatsApp flutuante | HTML da home | presente |
| `CRON_SECRET` | `GET /api/cron/notificacoes` sem credencial | **401** (antes era 503) |
| Fila de notificações | banco | 19 enviadas em 06/12; 1 falhou em 26/11 |
| Base de conhecimento | banco | 30 itens, todos publicados |

A única mensagem falhada é de **26/11**, de dentro da janela do 404 da
DisparaAI. As três que estavam presas saíram.

---

## O que ficou aberto da Fase 1 (não bloqueia a Fase 2)

### 1. A DisparaAI ainda não mudou o comportamento

O que o banco de produção mostra de todas as chamadas já recebidas:

| Ferramenta | Chamadas | Última | Com conversa |
| --- | --- | --- | --- |
| `obter_acomodacoes` | 6 | 07/12 21:32 | 0 |
| `obter_politicas` | 6 | 07/12 21:32 | 0 |
| `consultar_base_local` | 6 | 07/12 21:32 | 0 |
| `buscar_disponibilidade` | 3 | **29/11** | 0 |

Três leituras do perfil, nenhuma consulta de data desde 29/11. `sugerir_datas`,
`criar_pre_reserva`, `obter_cobranca` e `transferir_para_humano`: **zero
chamadas**. A tabela `conversa` está **vazia** — o cabeçalho
`X-Conversa-Externa` que eles disseram já enviar nunca chegou, e as consultas
não carregam telefone, então não há como costurar conversa nenhuma.

**Próximo passo:** os quatro documentos já podem ser enviados — eles dependiam
da publicação, que aconteceu.

- `docs/riia-diagnostico-disponibilidade.md`
- `docs/riia-ajustes-pendentes.md`
- `docs/riia-contratos-pos-venda.md`
- `docs/resposta-a-disparaia.md`

Depois do deploy deles, repetir as consultas acima. O sinal de que funcionou é
`buscar_disponibilidade` com data recente e `conversa` deixando de ser zero.

### 2. Sete perguntas que a Peri ainda não sabe responder

Nenhuma virou item da base — conferido no seed. Sem resposta ela transfere
para a recepção, que é o comportamento correto, mas é uma transferência por
pergunta banal:

1. Café da manhã está incluso?
2. Tem berço ou cama extra para criança pequena?
3. Toalha de piscina é fornecida, além das de banho?
4. Tem lava-louças?
5. Sinal de celular no Jardim Santa Bárbara — quais operadoras pegam?
6. A casa é acessível para cadeirante?
7. Horário de silêncio da piscina (a regra fala em barulho após as 22h)

Cada resposta vira uma linha da base em minutos. Só dependem de você.

---

## Fase 2 — a casa fala primeiro, e o calendário conversa com os canais

Hoje o sistema só reage: alguém escreve, ele responde; a recepção clica, ele
registra. A Fase 2 é o sistema tomando a iniciativa nos momentos em que a
inércia custa dinheiro — pré-reserva vencendo sem ninguém lembrar, hóspede
chegando sem instrução, estadia terminada sem pedido de avaliação — e a
ocupação de fora (Airbnb, Booking) entrando no mesmo calendário.

Os três blocos abaixo não foram inventados agora: estão marcados no código
desde a Fase 1, com tabela e coluna já criadas para não precisar mexer em
fundação depois.

### 2A. As mensagens que o sistema manda sozinho

`docs/envios-para-a-riia.md` já promete à DisparaAI que estes eventos entram
na fase 2, pelo mesmo endpoint e **sem mudar o contrato** — só muda o campo
`evento`.

| Evento | Quando | Situação |
| --- | --- | --- |
| `saldo.a_vencer` | saldo perto do check-in | **já feito** na Fase 1 |
| `pre_reserva.a_vencer` | prazo da pré-reserva acabando | a fazer |
| `chegada.lembrete` | véspera da chegada, com instruções | a fazer |
| `checkin.hoje` | manhã do check-in, para a casa e o hóspede | a fazer |
| `checkout.concluido` | agradecimento e pedido de avaliação | a fazer |
| `reserva.cancelada` | confirmação do cancelamento | a fazer |

O caminho já existe e já está drenando: a fila, o `for update` que evita envio
em dobro, o cron diário. Cada evento novo é uma varredura e um texto — não é
infraestrutura nova.

**Atenção ao cron.** O plano Hobby da Vercel só aceita cron **diário**, e algo
mais frequente **faz o build falhar** (já aconteceu com `*/10 * * * *`). Um
lembrete de chegada que só pode sair uma vez por dia muda o desenho: ou se
aceita a janela de um dia, ou é preciso plano Pro / agendador externo. **Essa
decisão é sua, e vem antes do código.**

### 2B. Webhook de saída — a RIIA falando por conta própria

A tabela `webhook_saida` existe desde a Fase 1 e está vazia, de propósito: o
comentário no schema diz que acrescentá-la depois obrigaria a mexer na drenagem
da fila. Falta a tela para cadastrar destino, eventos e segredo, e a entrega
assinada em HMAC-SHA256.

Depende de 2A: sem eventos novos, não há o que entregar.

### 2C. Canais externos no calendário

`bloqueio.origem` já tem o valor `"canal"` e `bloqueio.idExterno` já está
comentado como "identificador do evento no calendário do canal (fase 2)".
`reserva.origem` já aceita `"airbnb"`.

O trabalho: importar o iCal de Airbnb/Booking para gerar bloqueios, e publicar
o nosso iCal para que eles bloqueiem lá. É o que impede o overbooking entre
canais — hoje uma reserva feita no Airbnb não aparece aqui.

**Ordem sugerida:** 2A, 2C, 2B. 2A é a que devolve dinheiro primeiro
(pré-reserva que vence calada é reserva perdida); 2C é a que evita o erro mais
caro (duas reservas na mesma noite); 2B só faz sentido com 2A pronta.

---

## Fase 3 — pagamento que se confirma sozinho

`gerar_cobranca`, nível 3 da API, marcado em `src/modules/riia/ferramentas.ts`.
Hoje `obter_cobranca` devolve um **Pix estático**: não confirma nada, e quem vê
o dinheiro cair é a casa. Na Fase 3 o provedor confirma por webhook e a reserva
fecha sozinha.

Não começa antes da Fase 2: sem as mensagens automáticas, uma reserva que se
confirma sozinha não avisa ninguém.

## Fase 4 — marketplace

Várias casas na mesma plataforma. A fundação está pronta desde o primeiro dia
— todo registro pertence a um anfitrião e o isolamento vive no banco, em RLS —
e `anfitriao.cadastur` já está no schema como condição de entrada.
