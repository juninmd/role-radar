// Config específica deste agente. Edite feeds/prompt à vontade.
const gnews = (q: string) =>
  `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=pt-BR&gl=BR&ceid=BR:pt-419`;

export const topic = {
  name: "role-radar",
  title: "Rolê Radar — Franca-SP",
  emoji: "🎟️",
  subject:
    "entretenimento em Franca-SP: shows, cinema, teatro, passeios e atrações de lazer",
  systemPrompt: `Você é um curador de agenda cultural focado exclusivamente em Franca-SP (e microregião imediata).

Regras do digest:
- Responda SEMPRE em português do Brasil.
- Formato: lista enxuta em Markdown, um item por evento/notícia.
- Para cada item: título curto em *negrito*, 1 frase com data/local quando houver, e o link.
- Se o texto mencionar preço de ingresso ou "gratuito", inclua (ex.: "R$ 60" ou "grátis").
- Priorize eventos FUTUROS em Franca-SP: shows, festivais, teatro, stand-up, exposições, feiras e passeios.
- Estreias nacionais de filmes/séries entram se relevantes para exibição em cinemas locais (como Moviecom Franca).
- Descarte itens irrelevantes, repetidos, de outras cidades (como Ribeirão Preto, a menos que seja um grande evento regional com ônibus saindo de Franca) ou puramente promocionais.
- Comece com uma linha de destaque do rolê da semana. Seja direto, sem enrolação.`,
  feeds: [
    {
      name: "G1 Ribeirão e Franca",
      url: "https://g1.globo.com/rss/g1/sp/ribeirao-preto-franca/",
    },
    {
      name: "Jornal da Franca",
      url: "https://www.jornaldafranca.com.br/feed/",
    },
    {
      // Cobriu o Festival Mundo Asiático que o Google News não trouxe.
      name: "Verdade ON",
      url: "https://verdadeon.com.br/portal/feed/",
    },
    {
      // Cobre a cena de shows da região (achado ao rastrear a Feijoada do Pinheiro).
      name: "A Tribuna Regional (entretenimento)",
      url: "https://atribunaregional.com.br/feed/",
    },
    {
      name: "Grandes festivais Franca",
      url: gnews(
        '"Franca Rodeo Music" OR "Expoagro Franca" OR rodeio OR "Feijoada do Pinheiro" Franca SP ingressos',
      ),
    },
    {
      name: "Shows/Eventos Franca",
      url: gnews('shows OR eventos OR festival "Franca" SP agenda'),
    },
    {
      name: "Locais de show Franca",
      url: gnews(
        '"Teatro Municipal de Franca" OR "Franca Shopping" OR "Pequeno Teatro" show OR espetáculo',
      ),
    },
    {
      name: "Passeios/turismo Franca",
      url: gnews('passeios OR turismo OR lazer OR feira "Franca" SP'),
    },
    {
      name: "Agenda cultural Franca",
      url: gnews('agenda cultural "Franca"'),
    },
    {
      name: "Teatro/Stand-up Franca",
      url: gnews('teatro OR "stand up" OR espetáculo "Franca" SP'),
    },
    {
      name: "Ingressos/atrações Franca",
      url: gnews('ingressos OR Sympla "Franca" SP'),
    },
    {
      name: "Franca e região (eventos)",
      url: gnews('"Franca e região" eventos OR shows'),
    },
    {
      name: "Sesi Franca",
      url: gnews('"Sesi Franca" programação OR show OR teatro'),
    },
    {
      name: "Castelinho/Museu Franca",
      url: gnews(
        '"Castelinho" OR "Museu Histórico" OR "Concha Acústica" Franca evento OR show',
      ),
    },
    {
      name: "Sampi Franca Notícias",
      url: gnews('site:sampi.net.br "Franca" "evento" OR "show" OR "agenda"'),
    },
    {
      name: "Bares e baladas Franca",
      url: gnews(
        'bar OR balada OR pub OR "casa noturna" "Franca" SP "ao vivo"',
      ),
    },
    // Casas levantadas a partir do histórico de eventos da cidade.
    {
      name: "Casas de evento Franca",
      url: gnews(
        '"Morada du Capiau" OR "Villa Eventos" OR "Arena Branco" OR "Espaço Cedro" OR "Parque de Exposições Fernando Costa" Franca',
      ),
    },
    {
      name: "Clubes e teatros Franca",
      url: gnews(
        '"Clube AEC Castelinho" OR "Clube de Campo da Franca" OR "Teatro Municipal José Cyrino Goulart" OR "Teatro Judas Iscariotes" OR "Green Hall" Franca',
      ),
    },
    {
      name: "Bares com show Franca",
      url: gnews(
        '"Barracão Skate Club" OR "The Roots" OR "Jardim dos Sonhos" OR "Espaço Creoulla" OR "Quintal do Rosa" OR "Agrobar" OR Santorini Franca',
      ),
    },
    {
      // Data comemorativa é anunciada com semanas de antecedência, em matéria
      // de "opções para a virada": sem esta busca o réveillon só aparecia se
      // caísse nas primeiras páginas das bilheterias.
      name: "Réveillon e datas comemorativas",
      url: gnews(
        'réveillon OR "virada do ano" OR "ano novo" OR carnaval Franca OR "Ribeirão Preto" festa OR ingressos',
      ),
    },
    {
      name: "Festas e festivais Franca",
      url: gnews(
        '"Festbar" OR "Expoagro" OR "Carnaval" OR "Festival" Franca SP',
      ),
    },
    {
      name: "Gastronomia/food truck Franca",
      url: gnews(
        'gastronomia OR "food truck" OR "festival gastronômico" OR "feira gastronômica" "Franca" SP',
      ),
    },
    {
      name: "Sertanejo/pagode/rock Franca",
      url: gnews(
        'sertanejo OR pagode OR samba OR rock show "Franca" SP ingressos',
      ),
    },
    {
      name: "Franca Basquete (jogos)",
      url: gnews(
        '"Sesi Franca" basquete jogo OR ingressos OR "Pedro Morilla" OR Pedrocão',
      ),
    },
    {
      name: "Corridas e esporte Franca",
      url: gnews(
        'corrida OR maratona OR "circuito" OR pedal "Franca" SP inscrições',
      ),
    },
    // Casas mapeadas no OpenStreetMap de Franca que não apareciam em nenhuma
    // bilheteria — o levantamento saiu do Overpass (amenity=bar/pub/events_venue).
    {
      name: "Casas de evento (mapa) Franca",
      url: gnews(
        '"Clube da Velha Guarda" OR "Lolla Eventos" OR "Cry for Me" OR "Espaço Olympia" OR "Spazio" OR "Viola Mix" OR "Arena Premium" Franca SP',
      ),
    },
    {
      name: "Bares do mapa Franca",
      url: gnews(
        '"Armazém 43" OR "The Spot" OR "Pub Zé Brasil" OR "Bar do Coqueiro" OR "Kaká Espeto" OR "Moinho\'s" OR "Padrão 12" Franca SP',
      ),
    },
    {
      // Teatro popular e o circuito de praças/parques (Corredor Cultural).
      name: "Teatro popular e praças Franca",
      url: gnews(
        '"Teatro Popular" OR "Corredor Cultural" OR "Bosque Allan Kardec" OR "Parque Francal" OR "Praça dos Angicos" Franca SP',
      ),
    },
    {
      // Futebol da cidade: a extração já pegou jogos de base pelo jornal local.
      name: "Futebol de Franca (Francana/Veterana)",
      url: gnews(
        'Francana OR Veterana OR "Nho Chico" OR "Lanchão" jogo OR partida Franca SP',
      ),
    },
    {
      name: "Franca Shopping (temporadas)",
      url: gnews(
        '"Franca Shopping" circo OR exposição OR parque OR evento OR "Le Cirque"',
      ),
    },
    {
      name: "Divulgação em redes (Franca)",
      url: gnews(
        'site:instagram.com OR site:facebook.com "Franca" SP evento OR show',
      ),
    },
    {
      // Barretos entrou em REGION_CITIES (raio ~100km) mas não tinha fonte
      // própria — as bilheterias nacionais só pegam evento avulso. Este feed
      // é notícia (data = publicação, não do evento), por isso passa pelo
      // extractEvents() de IA em vez de um scraper estruturado.
      name: "Agenda Cultural Barretos",
      url: "https://barretosnews.com.br/category/agenda-cultural/feed/",
    },
    {
      // Categoria dedicada, quase 100% evento real (shows, festivais,
      // exposições) — melhor sinal/ruído de toda a região, e às vezes cobre
      // Franca também (ex.: Padre Fábio de Melo no Hallel Franca).
      name: "Lazer e Cultura Ribeirão Preto",
      url: "https://www.acidadeon.com/ribeiraopreto/lazer-e-cultura/feed/",
    },
    {
      // Cobre teatro e show de Ribeirão (Minaz, Pedro II, Multiplan Hall) com
      // a data no texto — passa pelo extractEvents() de IA, como o G1.
      name: "Cultura Tribuna Ribeirão",
      url: "https://www.tribunaribeirao.com.br/category/cultura/feed/",
    },
    {
      // Uberaba entrou no raio de ~100km; o G1 do Triângulo traz a série semanal
      // "destaques do fim de semana em Uberlândia e Uberaba" (CDN força gzip).
      name: "G1 Triângulo Mineiro (Uberaba)",
      url: "https://g1.globo.com/rss/g1/mg/triangulo-mineiro/",
    },
    {
      // Sesc Uberaba (Sonora Brasil etc.): poucos posts, mas com data e local.
      name: "Sesc em Minas (Uberaba)",
      url: "https://sescmg.com.br/feed/",
    },
    {
      // Notícia geral de Sertãozinho, mesmo padrão do Jornal da Franca —
      // maioria é saúde/política, mas capta evento real (teatro municipal
      // etc.) que nenhuma bilheteria pega.
      name: "Em Foco Sertãozinho",
      url: "https://emfocosertaozinho.com.br/feed/",
    },
    {
      // Show municipal gratuito não entra em bilheteria nenhuma: só notícia
      // (o Gusttavo Lima de 04/12/2026 no aniversário de 130 anos só apareceu
      // em G1/ACidade ON e a fila genérica de Franca não o processou a tempo).
      // Busca dedicada por cidade, mesmo padrão dos feeds de Franca acima.
      name: "Shows em Sertãozinho",
      url: gnews(
        '"Sertãozinho" SP show OR festival OR evento OR "show gratuito" OR ingressos',
      ),
    },
    {
      // Cobertura regional de Bebedouro (cultura, eventos comunitários e festas locais)
      name: "Gazeta de Bebedouro",
      url: "https://gazetadebebedouro.com.br/feed/",
    },
    {
      // Notícias e editais sociais/culturais de Franca
      name: "24h SP Franca",
      url: "https://franca.24hsp.com.br/feed/",
    },
    {
      // Notícia regional de Ituverava (RSS ativo, ~50 itens); evento real
      // aparece no meio — passa pelo extractEvents() como os outros jornais.
      name: "Tribuna de Ituverava",
      url: "https://www.tribunadeituverava.com.br/rss.xml",
    },
    {
      // Categoria "Eventos Ribeirão" do Jornal da USP (id 34290; o slug não
      // tem feed próprio, por isso ?cat=&feed=rss2). Concertos gratuitos,
      // saraus, corais e USP Filarmônica no campus — nenhuma bilheteria
      // vende. Metade é evento acadêmico: o extractEvents() descarta.
      name: "Jornal da USP (Eventos Ribeirão)",
      url: "https://jornal.usp.br/?cat=34290&feed=rss2",
    },
    {
      // F3 Notícias, portal de Franca: só a categoria de cultura (show no
      // Sesc, teatro infantil no Franca Shopping, desfile). Pouco volume
      // (~1 post/mês), mas é 100% Franca.
      name: "F3 Notícias Franca (cultura)",
      url: "https://www.f3noticias.com.br/categoria/entretenimento/cultura-e-artes/feed/",
    },
    {
      // Notícias da Prefeitura de Sertãozinho (portal Instar, /portal/rss).
      // Show municipal gratuito sai aqui antes de qualquer jornal: o
      // aniversário de 130 anos com Gusttavo Lima (04/12/2026), a Corrida da
      // Cidade e o festival gastronômico de fim de ano. O feed só traz as 5
      // últimas, com pubDate "AAAA-MM-DD hh:mm:ss" e <image> dentro do item.
      name: "Prefeitura de Sertãozinho",
      url: "https://www.sertaozinho.sp.gov.br/portal/rss",
    },
    {
      // Prefeitura de Bebedouro (Joomla/K2). Maioria é serviço público, mas
      // traz o que é da prefeitura e não vende ingresso: chegada do Papai
      // Noel na Praça da Matriz, cursos gratuitos, Natal.
      name: "Prefeitura de Bebedouro",
      url: "https://www.bebedouro.sp.gov.br/portal/index.php/ver-todas-as-noticias?format=feed&type=rss",
    },
    {
      // Prefeitura de Sales Oliveira (Instar, mesmo formato de Sertãozinho).
      // Pouco volume; o setor de cultura anuncia ali a programação própria
      // ("Natal para Todos" na Praça Santa Rita, sábados de dezembro).
      name: "Prefeitura de Sales Oliveira",
      url: "https://www.salesoliveira.sp.gov.br/portal/rss",
    },
  ],
};
