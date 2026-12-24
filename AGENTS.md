# AGENTS.md

Rolê Radar: Bun + TypeScript service that collects shows, theatre, stand-up, cinema and attractions around Franca-SP and
Ribeirão Preto-SP (~100 km), dedupes them in SQLite, reads news with an OpenAI-compatible model, and delivers a daily
Telegram digest plus a web dashboard over the same database. User-facing text is pt-BR.

## Commands

```sh
bun install                    # Docker and CI use --frozen-lockfile
bun run demo                   # dashboard with fictional data on :3000 (PORT to change); no keys, no scraping
bun test                       # ~430 tests, 10 s; one file: bun test test/ics.test.ts
bun run typecheck              # tsc --noEmit (bun run build is the same)
bunx biome check .             # read-only lint; `bun run lint` REWRITES files
bun run bench                  # catalog benchmark (2000 events)
```

`bun run dev`, `ingest`, `digest` and `start` hit real sites and, with a token set, really post to Telegram. Use `demo` to look at UI changes.

## Where things live

| Path                                             | Role                                                                                           |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `src/index.ts`                                   | flags `--loop`, `--ingest`, `--digest`, `--serve`; none = one cycle                            |
| `src/sources/`                                   | one scraper per site or feed; shared parsing in `comum.ts`, SSRF-safe fetch in `public-url.ts` |
| `src/ingest.ts`, `src/extract.ts`, `src/ai.ts`   | RSS intake, then date/place/price extraction                                                   |
| `src/db.ts`                                      | schema, migrations, dedupe (canonical title + date), offers per ticket store                   |
| `src/digest.ts`, `src/telegram.ts`, `src/bot.ts` | digest, sending, chat commands                                                                 |
| `src/web/`                                       | server, catalog, categories (`classify.ts`), geocoding, `.ics`                                 |
| `public/`                                        | vanilla JS/CSS served as is, no bundler; Leaflet loads only on the map tab                     |
| `scripts/demo.ts`                                | fictional agenda for local use and README screenshots                                          |

## Rules

- Every source in `src/sources/` has a test that mocks the network. No test calls a live site or Telegram (`test/setup.ts` neutralizes `.env`).
- Fetch third-party URLs through `fetchPublic` + `readCapped` (`src/sources/public-url.ts`), never plain `fetch`: it blocks private hosts on every redirect and caps the body.
- New environment variable: `src/config/env.ts`, a comment in `.env.example` (no value) and a row in `docs/operacao.md`.
- New scheduled job: wrap it in `semSobreposicao` (`src/job-guard.ts`); job and dashboard share one SQLite file.
- Never log or commit `LITELLM_API_KEY`, `TELEGRAM_BOT_TOKEN` or chat ids.
- Instagram, Facebook and X need a login and stay out.

## Gotchas

- The same rule lives twice when browser and server both need it (`venueSlug`, calendar end time). Change `public/js` and `src/web` together; tests compare them.
- New file in `public/js` or `public/css`: add it to `SHELL` in `public/sw.js`, or the installed app breaks offline.
- An event's `id` comes from title and date in `upsertEvent`; never build it in a source.
- `test/news-article.test.ts` ("além de 2 MB") takes about 5 s and can hit Bun's default timeout on a slow machine: rerun with `--timeout 20000`.
- The runtime image is distroless (no shell) and runs as uid 10001; `DB_PATH=/data/store.db` must be writable by it.
- Every push to `main` publishes `ghcr.io/juninmd/role-radar-app`.

<!-- base-actions-main-policy -->
## GitHub Actions — padrão obrigatório (@main)

- Referencie as actions internas sempre pelo branch, nunca por SHA:
  - `uses: juninmd/base-actions/<action>@main`
  - `uses: juninmd/base-actions/.github/workflows/<arquivo>.yml@main`
- Não fixe `@<sha>` em `juninmd/base-actions`: a atualização é centralizada no
  `main` e passa a valer no próximo run.
- PRs cujos checks não iniciam por billing/spending limit são mesclados pelo bot central
  `juninmd/base-actions/.github/workflows/auto-merge-billing-blocked.yml`.
  Para impedir o merge automático de um PR, aplique a label `do-not-merge`.
