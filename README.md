<p align="center">
  <img src="docs/screenshots/hero.webp" alt="Rolê Radar: dashboard com a aba Explorar no desktop e no celular" width="100%">
</p>

<h1 align="center">📡 Rolê Radar</h1>

<p align="center">
  Shows, festivais, teatro, stand-up, cinema e atrações de <b>Franca-SP</b>, <b>Ribeirão Preto-SP</b> e região (até ~100 km),<br>
  com preço quando disponível. Dashboard web + digest diário no Telegram, tudo em pt-BR.
</p>

<p align="center">
  <img alt="Bun" src="https://img.shields.io/badge/runtime-Bun-black?logo=bun">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white">
  <img alt="SQLite" src="https://img.shields.io/badge/db-SQLite-003b57?logo=sqlite">
</p>

---

## Como funciona

```
bilheterias + agendas + RSS ──► SQLite (dedupe) ──► curadoria com IA ──► Telegram
                                     │
                                     └──► dashboard web (Explorar · Mapa · Me decide)
```

1. **Coleta:** ~30 raspadores de bilheterias e agendas (`src/sources/`) e feeds RSS (Google News por query, Papelpop, perfis públicos).
2. **Dedupe:** tudo vai para o SQLite; título canônico + data identifica o evento, e temporadas/festivais viram um só.
3. **Curadoria:** um modelo compatível com a API da OpenAI filtra o que é rolê de verdade e extrai data, local e preço.
4. **Entrega:** digest diário no Telegram e dashboard web lendo o mesmo banco.

## Dashboard

`bun run serve` sobe um `Bun.serve` que lê o mesmo SQLite do job de coleta: o que o digest grava aparece no dash sem deploy novo.

### 🔎 Explorar

Abre com o bloco **Hoje** (ou **Hoje à noite**, a partir das 17h): os rolês do dia num carrossel, com o tempo em Franca. Embaixo, faixa de 14 dias com "calor" por dia, um botão 📅 para pular para qualquer data e um botão por mês com rolê (réveillon, carnaval, férias), e lista agrupada por data, em cards com foto ou em linhas compactas. Rolê com 60% ou mais de chance de chuva ganha o selo ☔. Quando a página do evento informa, o card mostra **ESGOTADO**, **CANCELADO**, **ADIADO** ou **🔥 ÚLTIMOS INGRESSOS**; esgotado e cancelado descem para o fim do dia (cancelado sai do bloco Hoje) e o filtro **🎟️ só o que está à venda** esconde os dois.

![Aba Explorar](docs/screenshots/explorar.webp)

### 🗺️ Mapa

Leaflet com tiles do OpenStreetMap em tema escuro, anéis de 10, 50 e 100 km e legenda por categoria. Local sem endereço geocodificado aparece no centro da cidade, com contorno tracejado.

![Aba Mapa](docs/screenshots/mapa.webp)

> Neste print os tiles do mapa foram trocados por um fundo neutro, porque ele foi gerado offline.

### 🎲 Me decide

Três modos: **Sorteio** (quiz de com quem, vibe, quando, orçamento e distância, que vira um ranking com % de match e uma roleta ponderada), **Duelo** ("esse ou esse?" até sobrar um) e **Fim de semana**.

**🗓️ Fim de semana** monta sexta, sábado e domingo de uma vez, a partir de cinco respostas (com quem, vibe, quanto por pessoa, ritmo e distância). Horários não se cruzam, o caminho entre um rolê e outro entra na conta, há pelo menos 8 h de descanso entre os dias, o total fica dentro do orçamento e, com 60% ou mais de chance de chuva, o que é ao ar livre perde pontos. **🔄 Trocar** muda um rolê e mantém os outros, **📨 Mandar para a galera** vira votação e **📅 Pôr tudo na agenda** baixa cada rolê no dia escolhido. O link direto é `/#v=decide&m=fds`, e o post de quinta no Telegram leva até ele.

![Fim de semana montado](docs/screenshots/fim-de-semana.webp)

![Aba Me decide](docs/screenshots/decide.webp)

### 📱 No celular

<p align="center"><img src="docs/screenshots/mobile.webp" alt="Dashboard no celular" width="320"></p>

**Também tem:** busca e filtros (tipo, quando, período, vibe, cidade, preço, distância, favoritos, só novidades), tudo no hash da URL para compartilhar o link já filtrado; selo **NOVO** no que entrou nas últimas 24h; favoritos no `localStorage`; "Perto de mim"; tema claro e escuro (segue o sistema, com botão para trocar); instalável como app (PWA), abrindo a última lista sem internet; prévia com imagem ao compartilhar o link; e agenda `.ics` para baixar ou assinar, recortada pelo filtro atual.

No detalhe de um evento aparecem o horário de término, o endereço e a classificação etária (quando a bilheteria informa), a previsão do tempo do dia (Open-Meteo, gravada pelo digest) e, quando o local tem endereço, os bares, restaurantes e cafés dos lugares fixos a até 1,5 km (**Antes do rolê, perto dali**). Com uma busca, cidade ou vibe escolhida, o botão **🔔 Me avisa quando tiver** abre o bot com o alerta pronto.

Quando o mesmo rolê está à venda em mais de uma bilheteria, o detalhe mostra **🎟️ Onde comprar**, com o preço de cada uma e a mais barata em destaque; o botão de ingressos e o preço do card vêm sempre da mesma bilheteria. Se o preço sobe mais de 10% na mesma bilheteria (virada de lote), o card ganha **↑ PREÇO SUBIU** por 3 dias. No fim do detalhe, **Também pode curtir** sugere até 3 rolês da mesma categoria nos próximos 14 dias, à venda, primeiro do mesmo lugar; num rolê esgotado ou cancelado, essas alternativas aparecem no topo. Tocar no nome do lugar abre a página dele (`/local/<nome-cidade>`), com tudo o que vai rolar lá, como chegar e o alerta do bot com o local preenchido.

Com favoritos salvos, **📨 Mandar para a galera** cria uma lista com link próprio (`/l/<código>`): cada amigo toca no que topa, sem conta, e todo mundo vê a contagem. A lista some quando o último rolê dela passa.

**Rotas:** `/` (app), `/e/<id>` (link próprio do evento: a prévia do WhatsApp mostra capa, data e local), `/l/<código>` (lista para votar; API em `/api/listas`), `/local/<slug>` (página do lugar, com prévia própria no WhatsApp), `/api/catalog` (JSON), `/agenda.ics` (Google, Apple ou Outlook; aceita `?ids=`, `?cidade=`, `?cat=`, `?preco=gratis|50|100` e `semPreco=1`; `?plano=<id>.<dia>,…` traz só esses rolês, cada um no dia escolhido), `/health` e `/status?chave=<STATUS_KEY>` (painel interno com a saúde das fontes; `/api/status` em JSON).

> Os prints usam dados de exemplo gerados localmente.

## Bot do Telegram

No modo `--loop` (`bun start`), o bot faz long polling para os chats de `TELEGRAM_CHAT_IDS`:

| Comando                                          | O que faz                                                                                           |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `/hoje`                                          | eventos do dia, com os filtros do chat                                                              |
| `/semana`                                        | agenda dos próximos 7 dias                                                                          |
| `/fds`                                           | sexta, sábado e domingo separados, com o tempo de cada dia (também sai sozinho no digest de quinta) |
| `/dia 31/12`                                     | rolês de qualquer data futura (aceita `25 de janeiro`, `réveillon`, `natal`)                        |
| `/categoria show\|teatro\|cinema\|…\|todas`      | escolhe as categorias                                                                               |
| `/silenciar <cidade>`                            | liga/desliga uma cidade                                                                             |
| `/lembretes`                                     | rolês que o bot vai lembrar na véspera (`/esquecer <id>` cancela)                                   |
| `/alerta <artista, local ou tipo> [em <cidade>]` | avisa quando aparecer rolê novo assim (ex.: `/alerta comedia em Franca`)                            |
| `/alertas`                                       | buscas salvas (`/desalertar <n>` apaga)                                                             |
| `/ajuda`                                         | comandos e preferências salvas                                                                      |

No site, o botão **🔔 Lembrar no Telegram** de um evento abre o bot com o lembrete pronto (precisa de `TELEGRAM_BOT_USERNAME`). A cada digest o bot relê a página dos rolês com lembrete e avisa na hora se ele esgotou, está nos últimos ingressos, foi adiado ou cancelado (cancelado sai dos lembretes e não manda o "É amanhã!"). Também avisa quando o ingresso de um rolê lembrado sobe de preço na mesma bilheteria, dizendo onde ainda está mais barato. O digest diário também avisa quando uma fonte que trazia eventos fica dois dias seguidos sem nenhum.

## Fontes

- **Bilheterias e agendas estruturadas:** Sympla, Q2, OTicket, Fever, Sesc, SESI-SP Cultura, Clube do Ingresso, CorridasBR e outras (detalhes em [`docs/bilheterias.md`](docs/bilheterias.md)).
- **RSS:** Google News por query (shows, teatro, stand-up, ingressos, estreias) e Papelpop. Edite em `src/config/topic.ts`.
- **Perfis públicos (`EXTRA_FEEDS`):** formato `Nome=alvo` separado por `;`, com `bsky:handle`, `yt:UC…` (canal do YouTube), `tg:canal` (portal público `t.me/s/`) ou URL de RSS. Instagram, Facebook e X exigem login e ficam de fora.
- **Região:** cidades e raio em `src/config/region.ts`. O que foi testado e descartado está em [`docs/pesquisa-fontes-eventos.md`](docs/pesquisa-fontes-eventos.md).

O ponto de venda é reconhecido pelo domínio do link e aparece no card como `🎫 Vendas: <Nome>`. Notícia com cara de rolê tem a matéria original lida antes da extração, porque é lá que ficam data, local e gratuidade. Todo link externo passa por validação de host público (anti-SSRF), inclusive em cada redirect.

## CI e guardrails

Os checks de CI chamam os reusable workflows de [`juninmd/base-actions`](https://github.com/juninmd/base-actions) sempre por `@main`; actions de terceiros, quando existirem, ficam fixadas pelo SHA completo do commit.

| Workflow | Gatilhos | O que cobre |
| --- | --- | --- |
| `validate.yml` | `pull_request`, `push` em `main` | lint, testes, typecheck e auditoria de dependências via `reusable-validate.yml` |
| `security.yml` | `push` em `main`, agendamento semanal e `workflow_dispatch` | varredura de segredos no histórico git via `reusable-security-scan.yml` |
| `sast.yml` | `push` em `main`, `workflow_dispatch` | análise estática do filesystem via `reusable-sast.yml` |
| `comments-scan.yml` | eventos de `issue_comment`, `issues`, revisões e comentários de PR + `workflow_dispatch` | procura de segredos em issues, PRs e comentários via `reusable-comments-scan.yml`, sem cron próprio para não gastar minutos de Actions |
| `docker.yml` | `push` em `main` e `workflow_dispatch` | build e publicação da imagem em `ghcr.io/juninmd/role-radar-app` via `reusable-docker-build.yml` |

Todos os workflows declaram `permissions:` explícitas no topo (menor privilégio) e os fluxos com `pull_request` usam `concurrency` com `cancel-in-progress: true`. O repositório não publica releases versionadas, então o guardrail de release-drafter não se aplica.

## Uso

```sh
bun install
cp .env.example .env   # preencha o que for usar
bun run dev            # 1 ciclo: coleta + digest
bun start              # loop com cron (coleta a cada 30 min, digest diário)
bun run ingest         # só coleta
bun run digest         # só envia o digest
bun run serve          # dashboard em http://localhost:3000
bun test               # testes (rede e Telegram mockados)
bun run typecheck
bun run build          # tsc --noEmit (mesmo check do CI)
bun run lint           # biome check --write
bun run bench          # benchmark do catálogo (2000 eventos)
```

Também há um `Dockerfile` para rodar em container. O banco fica em `/data` (volume), que a imagem já cria com dono uid 10001.

## Fallbacks

- IA fora do ar ou lenta (`AI_TIMEOUT_MS`): o lote fica na fila para o próximo digest.
- Telegram falhou (429 respeita `retry_after`): o evento não é marcado como enviado, e outra rodada no mesmo dia manda só o que faltou.
- Sem `TELEGRAM_BOT_TOKEN`: o digest é impresso no console.
- Um feed com erro não derruba os outros (`Promise.allSettled`).

## Por que um rolê não apareceu?

Cada rodada de extração imprime um resumo com os descartes por motivo e uma amostra dos títulos recusados. O motivo de cada item fica gravado em `items.skip_reason` (`null` quando virou evento):

| Motivo                        | Quer dizer                                                                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `sem_data`                    | nenhum sinal de data no título, resumo ou matéria; nem foi para a IA                                                                  |
| `publicacao_antiga`           | matéria publicada mais de 45 dias antes de ser coletada                                                                               |
| `duplicata`                   | mesma matéria vinda de outro feed no mesmo dia                                                                                        |
| `ia_sem_evento`               | a IA leu e não achou evento com data                                                                                                  |
| `manchete`                    | a IA devolveu a manchete como nome do evento, e a segunda chance (pedir só o nome do cartaz, até 8 palavras) também não achou um nome |
| `ja_passou` / `data_invalida` | data do evento no passado ou fora do formato                                                                                          |
| `tentativas_esgotadas`        | a IA falhou com o item 3 vezes; ele sai da fila                                                                                       |

Item recuperado na segunda chance vira evento e fica marcado em `items.rescued`. O mesmo resumo, com os recuperados, por fonte e nos últimos 14 dias, fica no painel `/status?chave=<STATUS_KEY>`.

```sh
sqlite3 data/store.db "SELECT skip_reason, source, title FROM items WHERE title LIKE '%Gusttavo%'"
```

## Configuração

Copie `.env.example` para `.env` (o Bun carrega sozinho). Todas as variáveis são opcionais; os padrões ficam em `src/config/env.ts`, e valor numérico inválido cai no padrão.

| Variável                            | Padrão                        | Descrição                                                                                                         |
| ----------------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `LITELLM_BASE_URL`                  | —                             | endpoint compatível com a API da OpenAI (ex.: um proxy LiteLLM)                                                   |
| `LITELLM_API_KEY`                   | —                             | chave do endpoint                                                                                                 |
| `LITELLM_MODEL`                     | `cloud/auto`                  | modelo da curadoria                                                                                               |
| `TELEGRAM_BOT_TOKEN`                | —                             | sem token, o digest vai para o console                                                                            |
| `TELEGRAM_CHAT_IDS`                 | —                             | chat ids separados por vírgula                                                                                    |
| `TELEGRAM_BOT_USERNAME`             | —                             | @ do bot, sem o `@`; liga o botão "Lembrar no Telegram" do site                                                   |
| `STATUS_KEY`                        | —                             | chave do painel `/status`; vazio deixa o painel desligado                                                         |
| `PUBLIC_URL`                        | —                             | endereço público do dashboard para a prévia de link; vazio usa o Host da requisição                               |
| `CRON_INGESTION` / `CRON_DIGEST`    | `*/30 * * * *` / `0 11 * * *` | agendas do `--loop` (UTC; 11h UTC = 8h BRT)                                                                       |
| `DB_PATH`                           | `./data/store.db`             | arquivo SQLite                                                                                                    |
| `PORT`                              | `3000`                        | porta do dashboard                                                                                                |
| `MAX_ITEMS_PER_FEED`                | `0`                           | itens lidos por página de feed (0 = todos; feed WordPress desce para as páginas seguintes enquanto tudo for novo) |
| `DIGEST_MAX_ITEMS`                  | `120`                         | teto de itens enviados à IA por digest                                                                            |
| `FEED_TIMEOUT_MS` / `AI_TIMEOUT_MS` | `12000` / `60000`             | timeouts de feed e de IA                                                                                          |
| `AI_MAX_TOKENS`                     | `4096`                        | teto de tokens de saída por chamada                                                                               |
| `GEOCODE_MAX`                       | `25`                          | locais geocodificados por rodada no Nominatim (`0` desliga)                                                       |
| `ARTICLE_MAX`                       | `40`                          | matérias abertas por rodada                                                                                       |
| `EXTRA_FEEDS`                       | —                             | perfis públicos extras (ver Fontes)                                                                               |
| `GOOGLE_IPV6`                       | —                             | `1` consulta o Google News por IPv6                                                                               |

## Stack

[Bun](https://bun.sh) (TypeScript nativo, `bun:sqlite`), `rss-parser`, `node-cron`, Leaflet + OpenStreetMap no front, e IA via `fetch` para qualquer endpoint compatível com a API da OpenAI.
