# Resposta à DisparaAI — 08/12/2026

Para encaminhar **depois da nossa publicação**. O cabeçalho está implementado e
testado, mas ainda não publicado: produção roda a versão anterior. Mandar antes
faria eles desenvolverem contra algo que a API ainda ignora em silêncio.

---

Oi! Obrigado pela resposta, e por terem ido ao detalhe nos três pontos.

## O identificador da conversa: o cabeçalho é este

```
X-Conversa-Externa
```

Está implementado e testado do nosso lado, e **publicamos antes de vocês
subirem** — avisamos no dia. Até então a API ignora o cabeçalho sem reclamar,
então não vale testar contra produção ainda.

O formato completo:

```
X-Conversa-Externa: <o id que vocês usam para a conversa>
```

Opcional, em qualquer rota. Qualquer texto até 200 caracteres serve — usem o
que já tiverem, não precisa ser formato nenhum. Em branco vale como ausente.

Com ele, toda chamada fica ligada à conversa em que aconteceu, inclusive as de
consulta (que não levam telefone) e inclusive as recusadas. Três coisas que
vale saber:

- **O telefone manda.** Se uma chamada traz telefone e id, e cada um aponta
  para uma conversa diferente, vale a do telefone — é por ele que
  `consultar_reserva` decide se quem pergunta é o titular, e essa decisão não
  pode depender de um rótulo externo.
- **A conversa criada numa consulta recebe o telefone depois**, na primeira
  chamada que o levar. É a mesma conversa, não uma segunda. Então não há
  problema em mandar o cabeçalho desde a primeira consulta, antes de vocês
  saberem o telefone.
- A resposta devolve o **nosso** `conversaId` sempre que houver conversa, se
  quiserem guardar o par.

## Os dois ajustes que vocês fizeram no funil: concordamos

O "Pronto, está reservado" era contradição nossa — o mesmo documento proíbe
anunciar confirmação antes do sinal, e a frase de exemplo fazia exatamente
isso. Corrigimos: agora é "suas datas estão seguras até o prazo", e o documento
proíbe a palavra "reservado" explicitamente.

Sobre a terceira negativa: **oferecer a recepção e transferir quando o hóspede
aceitar é melhor** do que a transferência automática. Transferir calado deixa a
pessoa esperando resposta de alguém que ela não sabe que foi chamado. Fica como
vocês fizeram, não precisa construir a automática.

Também já ajustamos o nosso documento: ele estava escrito como se a Peri
acionasse as ferramentas por decisão própria. Entendido que de fato vocês
consultam antes de cada resposta e ela usa o resultado — o efeito pretendido é
o mesmo, e nesse desenho o ponto 2 (a resposta vale mais que a base) fica ainda
mais importante, porque ela recebe o dado certo em toda resposta.

## Um número para vocês terem em conta

Consultar antes de cada resposta dá 3 a 4 chamadas por mensagem do hóspede. A
chave está em **60 chamadas por minuto**, ou seja cerca de 15 mensagens por
minuto somando todas as conversas. Até hoje nunca foi atingido — não há nenhum
`429` registrado —, mas se vocês virem `limite_excedido`, a resposta traz
`Retry-After` em segundos e é só nos avisar que subimos o teto. Não queremos
que o limite apareça primeiro numa véspera de feriado.

## Conferência depois que vocês subirem

Combinado. Avisem e rodamos as consultas na `acao_riia` no mesmo dia. O que
vamos procurar:

- chamadas de `buscar_disponibilidade` com datas diferentes do período de teste
  (08–11/03/2027), que é o único que aparece hoje;
- `conversa_id` preenchido, agora que o cabeçalho existe;
- e, nas respostas de `obter_acomodacoes`, se o que vocês falam ao hóspede
  bate com o `camas`/`capacidade` que devolvemos.

Mandamos o resultado, com ou sem problema encontrado.

Obrigado pelo cuidado na apuração — foi mais rápido do que costuma ser.
