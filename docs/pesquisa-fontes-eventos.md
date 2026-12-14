# Mapeamento Completo de Fontes de Eventos — Franca e Região

Este documento cataloga de forma exaustiva todas as fontes de eventos pesquisadas, testadas e avaliadas para o **Rolê Radar** (Franca-SP e raio expandido de ~100km). O objetivo é registrar o comportamento técnico de cada uma para não precisar repetir pesquisas no futuro.

---

## 1. Fontes Estruturadas Integradas (Ativas no Digest)

| Plataforma / Fonte | Endpoint / Método | Tipo de Cobertura | Detalhes Técnicos e Particularidades |
|---|---|---|---|
| **Sympla** | `https://www.sympla.com.br/eventos/{cidade-slug}` | Franca, Ribeirão Preto, Batatais, etc. | Extrai dados do payload React Server Component (RSC). Lê todas as páginas de cada cidade até a primeira sem evento da região (em 12/2026, Ribeirão tinha 4 páginas e o réveillon estava da 3ª em diante). |
| **Q2 Ingressos** | `https://cdn.q2ingressos.com.br/assets/api/nextEvents.json` | Franca (sede da empresa), Batatais, RP | Catálogo JSON leve e oficial servido via CDN. Traz Villa Eventos, Agrobar, Morada du Capiau, congressos e shows regionais. Link: `/events/{Slug}`. |
| **Guichê Web** | `POST https://www.guicheweb.com.br/webservices/api/api.php` | Sertãozinho, Ribeirão Preto, Franca | Requisição multipart com `a=carregar_home&pesquisa={cidade}`. Cobre tardezinhas, festivais cervejeiros, Oktoberfest e shows sertanejos. |
| **Zig.tickets** | API `https://zig.tickets/api/public/v1/events?per_page=50&page=N` + `https://zig.tickets/` (`__NEXT_DATA__`) | Ribeirão Preto, Franca, Altinópolis | Next.js SSR. Objeto `props.pageProps.events.events` expõe catálogo nacional com filtragem regional instantânea. Pubs, Art House, Old Barn, baladas. Link: `/eventos/{slug}`. |
| **Articket** | `GET https://articket.com.br/api/search?q={cidade}` | Ribeirão Preto, região | API JSON aberta. Foco em shows de rock, tributos e casas underground (Toca do Jack Pub, Armazém Baixada). |
| **OTicket** | `GET https://api.oticket.com.br/search?city=&producer=` | Franca (empresa local), Orlândia, RP | API aberta JSON. `city=` vazio traz ~100 eventos da região sem paginação. Club Show Franca, Paggio Gastrobar, Unifran. |
| **Mega Bilheteria** | `GET https://web.megabilheteria.com/api/public/v2/events` | Franca, Bebedouro, Batatais, RP | Filtro de cidade da API é ignorado; radar busca páginas e filtra localmente via `inRegion()`. Teatros municipais e stand-up comedy. |
| **Duoticket** | Home + detalhe de cada evento | Franca e região | Requer raspagem de detalhe para obter endereço e horários precisos. |
| **Evento ON** | `https://www.eventoon.com.br/cidade/franca-sp` | Franca (vitrine parceira) | Morada du Capiau, Teatro Municipal, Royal, Villa. |
| **Blueticket** | `https://api2.blueticket.com.br/events/?origin=capa&pdv=100` | Ribeirão Preto e festivais | Parâmetro de cidade é ignorado no backend; filtra localmente. URL do JSON é a imagem; digest infere og:image se necessário. |
| **Ingresso Digital** | `https://www.ingressodigital.com/pesquisa.php?busca=S&pg=1&txt_busca=` | Franca, RP | HTML server-side. Datas vêm sem ano ("14 de Ago"); calculadas para próximo ano futuro. |
| **Ingresso Nacional** | `GET https://www.ingressonacional.com.br/api/paginas/eventos.php` | Theatro Pedro II e região | Exige headers específicos do AngularJS (`Accept: application/json, text/plain, */*` e `X-Requested-With: XMLHttpRequest`). |
| **Minha Entrada** | `GET https://minhaentrada.com.br/buscar-eventos?buscaNome=&buscaLocal={cidade}` | Ribeirão Preto | AJAX retorna fragmentos HTML de cards de eventos. |
| **Theatro Pedro II** | `https://www.theatropedro2.com.br/agenda.php` | Ribeirão Preto | Agenda oficial própria com horários, sinopses e imagens de capa. |
| **Prefeitura de Franca** | `https://turismo.franca.sp.gov.br/eventos` | Franca | Agenda oficial de turismo e cultura (feiras, praças, teatro municipal). |
| **Franca Shopping** | `https://francashopping.com.br/eventos/` | Franca | Exposições, parques, circo e temporadas longas. |
| **Sesc SP** | `https://www.sescsp.org.br/wp-json/wp/v1/atividades/filter?local={id}` | Franca (1005) e RP (35) | API oficial do Sesc com gratuidade, datas, locais e ingressos. |
| **Ingresso.com** | API de catálogo/cinema | Franca (Moviecom Franca Shopping) | Sessões diárias de cinema, trailers, sinopses e pôsteres em alta definição. |
| **Fever** | `https://feverup.com/en/ribeirao-preto/{candlelight,music-events}` + `/m/{id}/en` | Ribeirão Preto | Lista só dá o link; data, local e menor preço vêm do JSON-LD `Event` de cada página (~1 MB cada, todas lidas). Concertos à luz de vela no Teatro Minaz/USP. Outras cidades da região dão 404. |
| **BolaShow (Bluesky)** | `https://bsky.app/profile/andrebolashow.bsky.social/rss` | Ribeirão Preto, Franca | Única rede social com feed público sem login. Guia de shows de Campinas/interior; posts `ARTISTA 🗓️ data 📌 Local - Cidade` e resumo diário `• ARTISTA | Cidade`. ~1–2 shows/semana da região; Sesc é descartado (já vem de `sesc.ts`). |
| **Franca Basquete** | Raspagem do calendário NBB/CBB | Franca (Pedrocão) | Filtra apenas mando de quadra no Ginásio Pedrocão. |

---

## 2. Feeds de Notícias e Portais Locais (Ingestão RSS + IA)

| Fonte / Veículo | URL do Feed / Mecanismo | Cidade / Região | Diagnóstico e Aproveitamento |
|---|---|---|---|
| **G1 Ribeirão e Franca** | `g1.globo.com/rss/g1/sp/ribeirao-preto-franca/` | Franca e Ribeirão | Feed ativo. Utiliza `extractEvents()` via IA para extrair rolês de matérias jornalísticas. |
| **Jornal da Franca** | `www.jornaldafranca.com.br/feed/` | Franca | Feed WordPress padrão. Excelente cobertura comunitária e cultural local. |
| **Verdade ON** | `verdadeon.com.br/portal/feed/` | Franca | Cobriu eventos independentes como Festival Mundo Asiático. |
| **A Tribuna Regional** | `atribunaregional.com.br/feed/` | Região de Franca | Eventos gastronômicos e grandes feijoadas regionais. |
| **24h SP Franca** | `franca.24hsp.com.br/feed/` | Franca | Feed WordPress ativo (26+ itens). Cobertura de editais sociais e programação cultural. |
| **Gazeta de Bebedouro** | `gazetadebebedouro.com.br/feed/` | Bebedouro | Feed WordPress ativo. Traz festas cívicas, celebrações e eventos da cidade. |
| **A Cidade ON Ribeirão** | `acidadeon.com/ribeiraopreto/lazer-e-cultura/feed/` | Ribeirão Preto / Franca | Categoria exclusiva de cultura e lazer. Altíssimo sinal/ruído. |
| **Agenda Barretos** | `barretosnews.com.br/category/agenda-cultural/feed/` | Barretos | Cobertura cultural focada em Barretos e região. |
| **Cultura Tribuna Ribeirão** | `tribunaribeirao.com.br/category/cultura/feed/` | Ribeirão Preto | Teatro e show (Minaz, Pedro II, Multiplan Hall) com a data no texto; passa pela extração por IA. `/category/agenda/feed/` é categoria inexistente (404). |
| **G1 Triângulo Mineiro** | `g1.globo.com/rss/g1/mg/triangulo-mineiro/` | Uberaba / Uberlândia | Série semanal de destaques do fim de semana; passa pela extração por IA e o filtro `inRegion` descarta Uberlândia. |
| **Sesc em Minas** | `sescmg.com.br/feed/` | Uberaba | Sonora Brasil e oficinas no Sesc Uberaba (~1 de 10 posts); o resto do feed é de outras cidades. |
| **Em Foco Sertãozinho** | `emfocosertaozinho.com.br/feed/` | Sertãozinho | Noticiário local que cobre eventos no Teatro Municipal de Sertãozinho. |
| **Google News RSS (20+ queries)** | `news.google.com/rss/search?q=...` | Franca e cidades vizinhas | Consultas refinadas por casas noturnas, praças, futebol local (Francana) e shows. |

---

## 3. Plataformas Pesquisadas e Status Técnico Detalhado

| Plataforma | URL / Endpoint Testado | Status / Comportamento | Veredito / Motivo de Não Integração Direta |
|---|---|---|---|
| **BaladApp** | `https://baladapp.com.br/` | 200 (Cloudflare Turnstile ativo) | Bloqueio anti-bot ativo (`Just a moment...` / Turnstile) em fetch headless. Eventos de Franca (Villa) entram indiretamente pelo Google News/notícias. |
| **Blacktag** | `https://blacktag.com.br/busca?q=Franca` | 404 / Cloudflare Turnstile | Rotas de busca não expostas como API pública e proteção Cloudflare em requisições diretas. |
| **IngressoLive** | `https://www.ingressolive.com/eventos?cidade=Franca` | 404 na busca | Histórico universitário pontual (Barraco Baco), mas plataforma não oferece busca pública estruturada por cidade para 2026. |
| **INTI (Byinti)** | `https://byinti.com/` | CMS WordPress na home (sem listagem global) | Cada organizador usa seu subdomínio dedicado (ex.: `casacorribeiraopreto.byinti.com`). Sem catálogo unificado de busca. |
| **Ticket360** | `/cidade/<uf>/<slug>` (antes `/eventos/pesquisar?s=`, 404 desde 12/2026) | 200 (0 eventos na região) | API responde, mas locais cadastrados (Castelinho Franca, Ribeirão Shopping) não têm venda ativa. |
| **Ticket Fácil** | `/search.html?q=` | 200 (0 eventos na região) | Sem atrações no interior de SP. |
| **Bilheteria Digital** | `/busca/franca/as/1` | 200 (sem eventos) | Vendas raras no Livre Bar, atualmente sem agenda ativa. |
| **Uhuu** | home `uhuu.com/` (antes `/busca?termo=`, em Disallow no robots.txt) | 200 (sem eventos na região) | Sem casas cadastradas em Franca/região. |
| **Bilheteria Express** | `/agendas/` | 200 (sem eventos na região) | Foco predominante na Grande SP e ABC. |
| **Eventbrite** | `/d/brazil--franca/events/` | 200 (lixo / genérico) | Devolve eventos online internacionais ou repetidos; sem sinal útil local. |
| **Eventim** | `eventim.com.br` | Timeout / 403 | Bloqueio WAF estrito; foco em megashows na capital. |
| **Ticketmaker (BR)** | Catch-all na home | Sem busca | Roteamento catch-all, sem endpoints acessíveis. |
| **Bandsintown** | API / web | 403 Forbidden | Exige credenciais de parceiro fechadas. |
| **Songkick** | Web / API | 406 Not Acceptable | Recusa qualquer User-Agent convencional. |
| **Sampi (GCN Franca)** | `/franca/noticias/cultura` | 404 | Sem feed RSS público ou rota de cultura direta. Monitorado via busca do Google News. |
| **Portal Pop Mundi** | `popmundi.com.br/feed/` | 200 (0 itens RSS) | O feed existe mas devolve XML vazio / redireciona para HTML. |
| **Prefeitura de Batatais** | `batatais.sp.gov.br/feed/` | 200 (0 itens RSS) | Feed institucional vazio. |
| **AppTicket** | `https://appticket.com.br/busca?q={cidade}` | 200 (Nuxt 3 sem dados públicos) | Nuxt SSR com store Pinia fechada. Sem catálogo público aberto. Eventos (Lavoux, Hard Rock RP) são cobertos via notícias. |
| **Comédia Ingressos** | `https://comediaingressos.com.br/` | 200 (RSC sem Franca/RP) | Plataforma de stand-up. No momento sem apresentações agendadas em teatros da região. |
| **Olha o Ingresso** | `https://olhaoingresso.com.br/` | 200 (Showare engine) | Atende eventos pontuais de comédia (ex: Maurício Dollenz no Teatro Judas Iscariotes). Engine Showare é fechada para busca pública. |
| **Redticket** | `https://redticket.com.br/` | 200 (0 eventos na região) | Foco em Piracicaba e região metropolitana de Campinas. |
| **CheersApp** | `https://cheersapp.com.br/` | Sem eventos na região | Foco em festas atléticas de outros estados e capitais. |
| **UniTicket** | `https://uniticket.com.br/` | Sem eventos na região | Sem aderência na região de Franca. |
| **Showpass** | `https://showpass.com.br/` | Sem eventos na região | Sem cobertura no interior de SP. |
| **Disk Ingressos** | `https://diskingressos.com.br/` | 200 (0 eventos na região) | Foco no Paraná/Curitiba. |
| **Shotgun.live** | `https://shotgun.live/` | 200 (0 eventos na região) | Foco na capital SP e capitais. |
| **Instagram / Facebook / X** | Web scraping | Exige login (reverificado 2026-10-31) | Instagram: `web_profile_info` dá 401 `require_login`, o HTML só traz contagem de seguidores. Facebook: shell de login. X: `syndication` dá 429, Nitter/xcancel 451/offline. Coberto via dorks do Google News (`site:instagram.com Franca evento`). |
| **Telegram / YouTube / Mastodon** | `t.me/s/<canal>`, `youtube.com/feeds/videos.xml`, `/tags/*.rss` | Funcionam, mas sem conteúdo útil | Nenhum canal ativo da região no Telegram (os 2 que existem pararam em 2020/2022); YouTube do Sesc/Prefeitura/Pedro II sem agenda; `#franca` no Mastodon é a França. |
| **Shopping Santa Úrsula** | `shoppingsantaursula.com.br/lazer-e-eventos/` | 404 na verificação de 2026-10-31 | Um agente de pesquisa reportou 200 em `/eventos/`, mas não reproduziu; além disso `start_date` é data de publicação, não do evento. Não integrado. |

---

## 4. Diretrizes para Futuras Expansões
1. **Prioridade Geográfica:** Franca (`cityRank = 0`) tem precedência absoluta nos digests do Telegram e no cabeçalho do radar web. Cidades vizinhas (`cityRank = 1`) e Ribeirão Preto (`cityRank = 2`) são agregadas como complemento rodoviário.
2. **Novas Casas de Show:** Antes de criar scraper, verificar se o estabelecimento vende via **Q2**, **OTicket**, **Sympla**, **Guichê Web** ou **Zig.tickets**, que já cobrem 90%+ das vendas estruturadas da região.

---

## 5. Rodada de 2026-12-06

Busca na web por fontes que ainda não estavam nas seções acima. O ambiente
desta rodada não alcançava os sites direto (proxy), então a leitura foi pelo
conteúdo renderizado das páginas; nenhum endpoint JSON foi inspecionado.

**Integradas (RSS, passam pelo `extractEvents()`):**

| Fonte | Feed | Observação |
|---|---|---|
| Jornal da USP – Eventos Ribeirão | `jornal.usp.br/?cat=34290&feed=rss2` | concertos gratuitos, saraus, corais do campus de RP; ~metade é evento acadêmico |
| F3 Notícias – Cultura e artes | `f3noticias.com.br/categoria/entretenimento/cultura-e-artes/feed/` | portal de Franca; ~1 post/mês |

**Candidatas, por valor:**

| # | Fonte | URL | Formato | O que tem | Por que não entrou |
|---|---|---|---|---|---|
| 1 | Revide – Agenda Cultural | `revide.com.br/agenda-cultural/` | HTML, data `DD/MM/AAAA` acima de cada item + linha "horário · local" | ~20 eventos de RP em dez/2026, muitos fora das bilheterias: Rolê na Praça, Goa Lounge, Pitty no CHF Espaço Cultural, Toca do Jack, concertos na Catedral, feira do Coletivo | precisa de scraper próprio e do HTML cru (não capturado nesta rodada). Seletor de mês/ano existe, parâmetros não vistos. Título é manchete: usar o slug/linha de local para casar no dedupe |
| 2 | running.life – calendário | `running.life/calendario-corridas/brasil/sao-paulo/{franca,ribeirao-preto}` | HTML server-side, página por cidade | Franca 3 provas (20/12/2026, 19/09/2027, 02/10/2027); RP ~22 (inclui Sertãozinho e Brodowski), **com ano** e distâncias; link de inscrição (OTicket Play, TFSports) | scraper novo; complementa a CorridasBR, que vem sem ano. Paginação na página de RP (2 páginas) |
| 3 | Shotgun | `shotgun.live/pt-br/cities/ribeirao-preto` | Next.js | já vendeu show em Franca (Criolo no Villa Eventos, 2024), hoje 0 eventos futuros | sem volume; rever em 2027 |
| 4 | Em Ribeirão | `emribeirao.com` (seção Lazer e Cultura) | portal | matérias de teatro/show em RP | `/feed/` não respondeu |
| 5 | Ticket Fairy | `ticketfairy.com/events-in-franca` | HTML | página de Franca existe | 0 eventos |

**Verificadas sem ganho:** Fever (`concerts-festivals` e `things-to-do` de RP só repetem Candlelight + vale-presente), BaresSP (páginas de casas do interior sem agenda), Mercado & Eventos (feiras de negócio; API não respondeu), CBN Ribeirão (sem feed nem data), noticias-do-brasil.news ("agenda cultural Ribeirão e Franca" semanal, reescrita de matérias da EPTV que já entram pelo G1).

---

## 6. Rodada de 2026-12-07: sites das prefeituras

Varredura dos sites oficiais das cidades de `REGION_CITIES` atrás de agenda ou
feed. A nuvem do Claude continua sem acesso direto (proxy bloqueia todos esses
hosts), então a leitura foi pelo conteúdo renderizado; o formato dos feeds
integrados foi reproduzido em `test/prefeituras-rss.test.ts` e passa pelo
`ingest()` de verdade.

**Padrão encontrado:** quase nenhuma prefeitura tem agenda estruturada. As que
usam o portal **Instar** (`/portal/...`: Sertãozinho, Morro Agudo, Patrocínio
Paulista, Sales Oliveira, Ipuã) têm `/portal/agenda/4/` vazia ou parada em
2021, mas expõem `/portal/rss` com as 5 últimas notícias. Esse RSS foge do
padrão: `pubDate` "AAAA-MM-DD hh:mm:ss", `<img>` cru na descrição e `<image>`
dentro do item (o ingest passou a ler essa foto).

**Integradas (RSS, passam pelo `extractEvents()`):**

| Fonte | Feed | Observação |
|---|---|---|
| Prefeitura de Sertãozinho | `sertaozinho.sp.gov.br/portal/rss` | 3 de 5 itens eram evento (130 anos com Gusttavo Lima, Corrida da Cidade, agenda esportiva) |
| Prefeitura de Bebedouro | `bebedouro.sp.gov.br/portal/index.php/ver-todas-as-noticias?format=feed&type=rss` | Joomla/K2, 10 itens; 2 eventos (Papai Noel na Praça da Matriz, cursos de Natal) |
| Prefeitura de Sales Oliveira | `salesoliveira.sp.gov.br/portal/rss` | Instar; "Natal para Todos" aos sábados de dezembro na Praça Santa Rita |

**Verificadas sem ganho:**

| Cidade | O que tem | Motivo |
|---|---|---|
| Ribeirão Preto | `ribeiraopreto.sp.gov.br/portal/cultura/agenda` | robots.txt bloqueia leitura automática; não deu para validar |
| Franca | `franca.sp.gov.br` | página veio binária / robots.txt inacessível; a agenda de turismo já é coletada (`turismo.ts`) |
| Batatais | `/noticias` com bastante evento (Natal Encantado, Dia do Samba); `/cidade/eventos` é calendário anual fixo sem datas | sem RSS (site da 3dots); precisaria de scraper com o HTML cru — **candidata** |
| Uberaba | `portal.uberaba.mg.gov.br/noticias_vejamais` (ex.: show na Feira do Produtor) | sem RSS nem agenda; scraper exigiria HTML cru — **candidata** |
| Morro Agudo, Patrocínio Paulista | Instar `/portal/rss` | só recapitulação de evento já ocorrido; agenda vazia |
| Ipuã | Instar | RSS parado desde mai/2026; agenda só com reuniões de 2021 |
| Ituverava | WordPress `/feed/` | 2 itens (vacina, IPTU 2025) |
| Orlândia | WordPress `/novo/feed/` | só pregões e licitações |
| São Joaquim da Barra | portal ZC Sistemas (`.xhtml`) | sem RSS nem agenda |
| Pedregulho, Cristais Paulista, Restinga | portal `todas_noticias.html` | sem RSS nem agenda |
| Guará, Rifaina | sites próprios | sem RSS; Rifaina só tem página da Casa da Cultura |
| Barretos, Igarapava | página só com "Aguarde..."/título (SPA) | conteúdo não renderiza fora do navegador |
| Cajuru, Miguelópolis, Nuporanga | — | site não respondeu |
| Visite Sertãozinho | `visitesertaozinho.com.br` | sem agenda |
| SESI Cultura MG (Uberaba) | `fiemg.com.br/sesi-cultura/programacao` | ingressos saem pelo Sympla, que já cobre Uberaba |

Revide e running.life (rodada anterior) seguem como candidatas: o HTML cru
continua inacessível daqui.
