# Operação

Variáveis de ambiente, o que acontece quando algo falha, como descobrir por que um rolê sumiu e o que o CI cobre.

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

## CI e guardrails

Os checks de CI chamam os reusable workflows de [`juninmd/base-actions`](https://github.com/juninmd/base-actions) sempre por `@main`; actions de terceiros, quando existirem, ficam fixadas pelo SHA completo do commit.

| Workflow            | Gatilhos                                                                                 | O que cobre                                                                                                                            |
| ------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `validate.yml`      | `pull_request`, `push` em `main`                                                         | lint, testes, typecheck e auditoria de dependências via `reusable-validate.yml`                                                        |
| `security.yml`      | `push` em `main`, agendamento semanal e `workflow_dispatch`                              | varredura de segredos no histórico git via `reusable-security-scan.yml`                                                                |
| `sast.yml`          | `push` em `main`, `workflow_dispatch`                                                    | análise estática do filesystem via `reusable-sast.yml`                                                                                 |
| `comments-scan.yml` | eventos de `issue_comment`, `issues`, revisões e comentários de PR + `workflow_dispatch` | procura de segredos em issues, PRs e comentários via `reusable-comments-scan.yml`, sem cron próprio para não gastar minutos de Actions |
| `docker.yml`        | `push` em `main` e `workflow_dispatch`                                                   | build e publicação da imagem em `ghcr.io/juninmd/role-radar-app` via `reusable-docker-build.yml`                                       |

Todos os workflows declaram `permissions:` explícitas no topo (menor privilégio) e os fluxos com `pull_request` usam `concurrency` com `cancel-in-progress: true`. O repositório não publica releases versionadas, então o guardrail de release-drafter não se aplica.
