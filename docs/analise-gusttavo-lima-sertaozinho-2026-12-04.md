# Por que o show do Gusttavo Lima (04/12/2026, Sertãozinho) não apareceu

Show gratuito do aniversário de 130 anos de Sertãozinho: sexta 04/12/2026,
portões 19h, Gusttavo Lima às 23h no Parque Ecológico e de Lazer
"Gustavo Simioni", com Mary Drum e DJ Serginho antes; entrada solidária
(1 kg de alimento/ração) na pista e Espaço do Bem a R$ 150.

## Linha do tempo (evidência do SQLite na junin-vm, 05/12/2026)

| Quando                 | Fato                                                                                                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 13/11/2026 13h20 (BRT) | ACidade ON publica "Gusttavo Lima é confirmado em show gratuito; veja quando"                                                                                      |
| 14/11 08h BRT          | Item entra na fila (`fetched_at` 11:00Z), 1 tentativa de IA, marcado `digested=1` — **sem gerar evento**                                                           |
| 03/12 15h17 BRT        | G1 publica o guia completo do show (data, local, horário, entrada)                                                                                                 |
| 04/12 08h BRT          | Rodada diária busca o G1; os dois itens do G1 ficam `digested=0` (não lidos)                                                                                       |
| 04/12 08h BRT          | Sai do lote um item "fim de semana" e vira o evento errado "Show Gusttavo Lima", **05/12 em Ribeirão Preto**                                                       |
| 04/12 23h              | O show acontece — sem nunca ter entrado no radar                                                                                                                   |
| 05/12 08h BRT          | Rodada do dia cria "Gusttavo Lima Festival Repique Lagum" (também 05/12/Ribeirão) a partir da agenda de fim de semana; os itens do G1 de 03/12 seguem `digested=0` |

Consulta à base na época: 0 eventos com cidade Sertãozinho, 301 itens
pendentes, ~94–118 itens novos/dia contra um teto de leitura bem menor.

## Motivos (em ordem de impacto)

1. **Imagem implantada parada desde 08/11/2026.** A CI deste repo publica
   `ghcr.io/juninmd/role-radar-app:latest` (30 min após cada merge), mas o
   cluster k3s da junin-vm puxava `ghcr.io/juninmd/role-radar:latest`
   (manifesto em `juninmd/app-charts`), cujo último push foi 08/11/2026
   (commit `101ccdd`, #143). Eram 81 commits de diferença — incluía a tabela
   `source_runs` (saúde das fontes) e todas as correções das semanas
   seguintes. O pod web ainda era de ~17/11.
2. **Fila de extração com teto menor que a entrada diária.** O CronJob
   diário (08h BRT) tinha `DIGEST_MAX_ITEMS=40` enquanto entravam ~100
   itens/dia de 30+ feeds. Quem não coubesse no lote ficava para o dia
   seguinte — e evento de ontem a extração já recusa (`date < hoje`).
   A matéria do G1 (03/12) só foi buscada na rodada da manhã de 04/12 e
   não coube: perdeu a janela.
3. **Ordem da fila não prioriza rolê.** Itens buscados no mesmo segundo
   (a rodada inteira) ficavam em ordem arbitrária; notícia policial com
   "dia"/"sábado" no texto disputava o mesmo lote que matéria de show,
   e a mesma matéria consumia vaga duas vezes (link direto + redirect do
   Google News). Artigo de 2012 republicado pelo Google News
   ("Rodeio de Sertãozinho tem Gusttavo Lima…") também entrava na fila.
4. **Sem fonte estruturada para show gratuito de prefeitura.** Entrada
   solidária não passa por bilheteria (Sympla, Guichê Web etc. não tinham
   o evento): só notícia. E não havia busca dedicada a Sertãozinho —
   só o RSS geral do Em Foco e os feeds genéricos de Franca/G1.
5. **Silêncio quando a IA não extrai.** O item de 13/11 foi consumido
   (`digested=1`, 1 tentativa) sem evento e sem nenhum sinal: não há
   alerta para "candidato com data que rendeu zero evento".

## Correções

- **Deploy**: manifesto do `app-charts` passa a puxar
  `ghcr.io/juninmd/role-radar-app:latest` e `DIGEST_MAX_ITEMS` 40 → 120
  (mesmo valor do `.env.example`); CI documenta qual é a imagem válida.
- **Fila** (`src/extract.ts`): manchete com cara de rolê primeiro dentro
  do teto; duplicata da mesma matéria (título canônico + dia de
  publicação, ignorando o sufixo "- Fonte" do Google News) fora do lote;
  artigo publicado há mais de 45 dias antes da busca descartado sem
  gastar IA.
- **Fonte**: feed Google News dedicado "Shows em Sertãozinho".

O evento de 04/12 não é recuperado retroativamente de propósito: a
extração recusa data passada e a poda diária apaga evento vencido —
o conserto vale para os próximos.
