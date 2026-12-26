<div align="center">

# 📡 Rolê Radar

**O que fazer em Franca-SP, Ribeirão Preto-SP e região, num site e num digest diário no Telegram.**<br/>
Junta 30 bilheterias e agendas mais notícias, tira as repetidas e mostra data, local, preço e distância, até ~100 km.

![Bun](https://img.shields.io/badge/runtime-Bun-black?style=flat-square&logo=bun)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?style=flat-square&logo=typescript&logoColor=white)
![SQLite](https://img.shields.io/badge/banco-SQLite-003b57?style=flat-square&logo=sqlite)
[![Imagem Docker](https://img.shields.io/badge/ghcr.io-role--radar--app-2496ed?style=flat-square&logo=docker&logoColor=white)](https://github.com/juninmd/role-radar/pkgs/container/role-radar-app)

[Tour](#tour) · [Rodar](#rodar) · [Bot](#bot-do-telegram) · [Como funciona](#como-funciona) · [Documentação](#documentação)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/screenshots/home-dark.webp" />
  <img src=".github/assets/screenshots/home-light.webp" alt="Aba Explorar com os rolês de hoje, a faixa de dias e os filtros" width="900" />
</picture>

</div>

> **Quer ver funcionando em um minuto?** `bun install && bun run demo` abre o site em `http://localhost:3000` com uma agenda fictícia: sem chave, sem token e sem raspar nada.

## Por que usar

- **Uma lista só.** O mesmo show anunciado em três sites vira um card, com **Onde comprar** e a bilheteria mais barata em destaque.
- **Ajuda a decidir.** Sorteio, duelo ou o fim de semana inteiro montado dentro do orçamento, com tempo de deslocamento e chuva na conta.
- **Vai até você.** Digest de manhã no Telegram, lembrete na véspera, alerta de artista ou local e aviso quando o preço sobe ou esgota.
- **Leve.** Um processo Bun, um arquivo SQLite e um site em JavaScript puro que instala como app e abre a última lista sem internet.

## Tour

<table>
<tr>
<td width="50%"><img src=".github/assets/screenshots/detalhe.webp" alt="Detalhe de um baile com horário, local, preço e duas bilheterias" /><br/><b>Detalhe</b> &ndash; horário, endereço, idade, previsão do tempo e o preço em cada bilheteria.</td>
<td width="50%"><img src=".github/assets/screenshots/mapa.webp" alt="Mapa com anéis de 10, 50 e 100 km em volta de Franca" /><br/><b>Mapa</b> &ndash; anéis de 10, 50 e 100 km; contorno tracejado quando o local é aproximado.</td>
</tr>
<tr>
<td><img src=".github/assets/screenshots/fim-de-semana.webp" alt="Fim de semana montado com cinco rolês por R$ 175" /><br/><b>Fim de semana</b> &ndash; sexta, sábado e domingo de uma vez, sem horário que se cruza. Dá para trocar um, votar com a galera e pôr tudo na agenda.</td>
<td><img src=".github/assets/screenshots/decide.webp" alt="Sorteio com o resultado Baile do Armazém" /><br/><b>Me decide</b> &ndash; responda com quem, vibe, orçamento e distância, e a roleta escolhe.</td>
</tr>
</table>

<p align="center"><img src=".github/assets/screenshots/mobile.webp" alt="Site no celular, com os rolês de hoje" width="300" /></p>

<sub>Prints do app rodando com `bun run demo`: rolês, lugares e preços são fictícios. No mapa, o fundo é neutro porque os tiles do OpenStreetMap não carregam onde o print foi feito.</sub>

Todos os filtros, selos e rotas (inclusive a agenda `.ics` para assinar) estão em [docs/dashboard.md](docs/dashboard.md).

## Rodar

Precisa do [Bun](https://bun.sh).

```sh
bun install
bun run demo           # site com agenda fictícia em http://localhost:3000
```

Com dados de verdade:

```sh
cp .env.example .env   # todas as variáveis são opcionais
bun run dev            # um ciclo: coleta + digest (sem token do Telegram, sai no console)
bun run serve          # site em http://localhost:3000, lendo o banco que o ciclo encheu
bun start              # loop: coleta a cada 30 min, digest às 8h de Brasília, bot ligado
```

O essencial do `.env`; a lista completa está em [docs/operacao.md](docs/operacao.md#configuração):

| Variável                                  | Para quê                                                   |
| ----------------------------------------- | ---------------------------------------------------------- |
| `LITELLM_BASE_URL`, `LITELLM_API_KEY`     | endpoint compatível com a API da OpenAI que lê as notícias |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_IDS` | envio do digest e chats atendidos pelo bot                 |
| `TELEGRAM_BOT_USERNAME`                   | liga o botão "Lembrar no Telegram" do site                 |
| `PUBLIC_URL`                              | endereço público, usado na prévia dos links                |

> [!NOTE]
> A IA só é usada nas notícias. As bilheterias e agendas têm dado estruturado e funcionam sem ela.

## Bot do Telegram

No modo `--loop` (`bun start`), o bot faz long polling para os chats de `TELEGRAM_CHAT_IDS`:

| Comando                                          | O que faz                                                                                           |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `/hoje`                                          | eventos do dia, com os filtros do chat                                                              |
| `/semana`                                        | agenda dos próximos 7 dias                                                                          |
| `/fds`                                           | sexta, sábado e domingo separados, com o tempo de cada dia (também sai sozinho no digest de quinta) |
| `/dia 31/12`                                     | rolês de qualquer data futura (aceita `25 de janeiro`, `réveillon`, `natal`)                        |
| `/categoria show\|teatro\|cinema\|…\|todas`      | escolhe as categorias                                                                               |
| `/silenciar <cidade>[, <cidade>…]`               | liga/desliga uma ou mais cidades                                                                    |
| `/lembretes`                                     | rolês que o bot vai lembrar na véspera (`/esquecer <id>` cancela)                                   |
| `/alerta <artista, local ou tipo> [em <cidade>]` | avisa quando aparecer rolê novo assim (ex.: `/alerta comedia em Franca`)                            |
| `/alertas`                                       | buscas salvas (`/desalertar <n>` apaga)                                                             |
| `/ajuda`                                         | comandos e preferências salvas                                                                      |

No site, o botão **🔔 Lembrar no Telegram** de um evento abre o bot com o lembrete pronto (precisa de `TELEGRAM_BOT_USERNAME`). A cada digest o bot relê a página dos rolês com lembrete e avisa na hora se ele esgotou, está nos últimos ingressos, foi adiado ou cancelado (cancelado sai dos lembretes e não manda o "É amanhã!"). Também avisa quando o ingresso de um rolê lembrado sobe de preço na mesma bilheteria, dizendo onde ainda está mais barato. O digest diário também avisa quando uma fonte que trazia eventos fica dois dias seguidos sem nenhum.

## Como funciona

```mermaid
flowchart LR
  S["src/sources<br/>bilheterias e agendas"] --> DB[("SQLite<br/>src/db.ts")]
  R["src/ingest.ts<br/>RSS e perfis públicos"] --> X["src/extract.ts + src/ai.ts<br/>data, local e preço"] --> DB
  DB --> D["src/digest.ts"] --> T["Telegram<br/>src/bot.ts"]
  DB --> C["src/web/catalog.ts"] --> W["Site<br/>public/"]
  C --> I["/agenda.ics"]
```

- **Repetidos:** título canônico + data identificam o rolê; temporada e festival viram um só, e cada bilheteria guarda o próprio preço.
- **Notícia:** a matéria original é lida antes da extração, porque é lá que ficam data, local e gratuidade.
- **Falha isolada:** uma fonte fora do ar não derruba as outras, e a que zera dois dias seguidos vira aviso no Telegram.
- **Links externos** passam por validação de host público (anti-SSRF), inclusive em cada redirect.

## Fontes

- **Bilheterias e agendas estruturadas:** Sympla, Q2, OTicket, Fever, Sesc, SESI-SP Cultura, Clube do Ingresso, CorridasBR e outras (detalhes em [`docs/bilheterias.md`](docs/bilheterias.md)).
- **RSS:** Google News por query (shows, teatro, stand-up, ingressos, estreias) e Papelpop. Edite em `src/config/topic.ts`.
- **Perfis públicos (`EXTRA_FEEDS`):** formato `Nome=alvo` separado por `;`, com `bsky:handle`, `yt:UC…` (canal do YouTube), `tg:canal` (portal público `t.me/s/`) ou URL de RSS. Instagram, Facebook e X exigem login e ficam de fora.
- **Região:** cidades e raio em `src/config/region.ts`. O que foi testado e descartado está em [`docs/pesquisa-fontes-eventos.md`](docs/pesquisa-fontes-eventos.md).

## Desenvolver

```sh
bun test               # testes; rede e Telegram são simulados
bun run typecheck      # tsc --noEmit (o `bun run build` é o mesmo comando)
bunx biome check .     # lint e formatação, sem escrever
bun run lint           # o mesmo, corrigindo os arquivos
bun run bench          # montagem do catálogo com 2000 eventos
bun run demo           # site com agenda fictícia (banco em /tmp)
```

Commits seguem Conventional Commits. As regras do projeto e as armadilhas estão no [AGENTS.md](AGENTS.md). Há um `Dockerfile` (distroless, uid 10001, banco no volume `/data`); cada push na `main` publica a imagem no GHCR.

## Documentação

| Documento                                                | O que tem                                               |
| -------------------------------------------------------- | ------------------------------------------------------- |
| 🔎 [Dashboard](docs/dashboard.md)                        | cada aba, filtro, selo e rota                           |
| ⚙️ [Operação](docs/operacao.md)                          | variáveis, falhas, "por que um rolê não apareceu?" e CI |
| 🎟️ [Bilheterias](docs/bilheterias.md)                    | como cada site de ingresso é lido                       |
| 🗞️ [Pesquisa de fontes](docs/pesquisa-fontes-eventos.md) | o que foi testado, aceito e descartado                  |

## Limites conhecidos

- Só cobre Franca, Ribeirão Preto e cidades até ~100 km (`src/config/region.ts`).
- Preço, término e classificação aparecem quando a página de venda informa. Confira no site antes de comprar.
- Instagram, Facebook e X exigem login e não são lidos.
- Raspador depende do HTML dos outros: quando um site muda, a fonte some até ser corrigida (o painel `/status` mostra).
- Local sem endereço geocodificado aparece no centro da cidade.
