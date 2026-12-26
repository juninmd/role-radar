# Dashboard

`bun run serve` sobe um `Bun.serve` que lê o mesmo SQLite do job de coleta: o que o digest grava aparece no site sem deploy novo. Para ver tudo com uma agenda fictícia, sem raspar nada, use `bun run demo`.

## 🔎 Explorar

Abre com o bloco **Hoje** (ou **Hoje à noite**, a partir das 17h): os rolês do dia num carrossel, com o tempo em Franca. Embaixo, faixa de 14 dias com "calor" por dia, um botão 📅 para pular para qualquer data e um botão por mês com rolê (réveillon, carnaval, férias), e lista agrupada por data, em cards com foto ou em linhas compactas. Rolê com 60% ou mais de chance de chuva ganha o selo ☔. Quando a página do evento informa, o card mostra **ESGOTADO**, **CANCELADO**, **ADIADO** ou **🔥 ÚLTIMOS INGRESSOS**; esgotado e cancelado descem para o fim do dia (cancelado sai do bloco Hoje) e o filtro **🎟️ só o que está à venda** esconde os dois.

![Aba Explorar](../.github/assets/screenshots/home-dark.webp)

## 🗺️ Mapa

Leaflet com tiles do OpenStreetMap em tema escuro, anéis de 10, 50 e 100 km e legenda por categoria. Local sem endereço geocodificado aparece no centro da cidade, com contorno tracejado.

![Aba Mapa](../.github/assets/screenshots/mapa.webp)

## 🎲 Me decide

Três modos: **Sorteio** (quiz de com quem, vibe, quando, orçamento e distância, que vira um ranking com % de match e uma roleta ponderada), **Duelo** ("esse ou esse?" até sobrar um) e **Fim de semana**.

**🗓️ Fim de semana** monta sexta, sábado e domingo de uma vez, a partir de cinco respostas (com quem, vibe, quanto por pessoa, ritmo e distância). Horários não se cruzam, o caminho entre um rolê e outro entra na conta, há pelo menos 8 h de descanso entre os dias, o total fica dentro do orçamento e, com 60% ou mais de chance de chuva, o que é ao ar livre perde pontos. **🔄 Trocar** muda um rolê e mantém os outros, **📨 Mandar para a galera** vira votação e **📅 Pôr tudo na agenda** baixa cada rolê no dia escolhido. O link direto é `/#v=decide&m=fds`, e o post de quinta no Telegram leva até ele.

![Fim de semana montado](../.github/assets/screenshots/fim-de-semana.webp)

## No detalhe e na lista

**Também tem:** busca e filtros (tipo, quando, período, vibe, cidade, preço, distância, favoritos, só novidades), tudo no hash da URL para compartilhar o link já filtrado; selo **NOVO** no que entrou nas últimas 24h; favoritos no `localStorage`; "Perto de mim"; tema claro e escuro (segue o sistema, com botão para trocar); instalável como app (PWA), abrindo a última lista sem internet; prévia com imagem ao compartilhar o link; e agenda `.ics` para baixar ou assinar, recortada pelo filtro atual.

No detalhe de um evento aparecem o horário de término, o endereço e a classificação etária (quando a bilheteria informa), a previsão do tempo do dia (Open-Meteo, gravada pelo digest) e, quando o local tem endereço, os bares, restaurantes e cafés dos lugares fixos a até 1,5 km (**Antes do rolê, perto dali**). Com uma busca, cidade ou vibe escolhida, o botão **🔔 Me avisa quando tiver** abre o bot com o alerta pronto.

Quando o mesmo rolê está à venda em mais de uma bilheteria, o detalhe mostra **🎟️ Onde comprar**, com o preço de cada uma e a mais barata em destaque; o botão de ingressos e o preço do card vêm sempre da mesma bilheteria. Se o preço sobe mais de 10% na mesma bilheteria (virada de lote), o card ganha **↑ PREÇO SUBIU** por 3 dias. No fim do detalhe, **Também pode curtir** sugere até 3 rolês da mesma categoria nos próximos 14 dias, à venda, primeiro do mesmo lugar; num rolê esgotado ou cancelado, essas alternativas aparecem no topo. Tocar no nome do lugar abre a página dele (`/local/<nome-cidade>`), com tudo o que vai rolar lá, como chegar e o alerta do bot com o local preenchido.

Com favoritos salvos, **📨 Mandar para a galera** cria uma lista com link próprio (`/l/<código>`): cada amigo toca no que topa, sem conta, e todo mundo vê a contagem. A lista some quando o último rolê dela passa.

## Rotas

| Rota                         | O que entrega                                                          |
| ---------------------------- | ---------------------------------------------------------------------- |
| `/`                          | o app                                                                  |
| `/e/<id>`                    | link próprio do evento; a prévia do WhatsApp mostra capa, data e local |
| `/l/<código>`                | lista para votar (API em `/api/listas`)                                |
| `/local/<slug>`              | página do lugar, com prévia própria no WhatsApp                        |
| `/api/catalog`               | catálogo em JSON                                                       |
| `/agenda.ics`                | agenda para Google, Apple ou Outlook                                   |
| `/health`                    | `{"ok":true,"events":N}`                                               |
| `/status?chave=<STATUS_KEY>` | painel interno com a saúde das fontes (`/api/status` em JSON)          |

`/agenda.ics` aceita recorte: `?ids=`, `?cidade=`, `?cat=`, `?preco=gratis|50|100` e `semPreco=1`. `?plano=<id>.<dia>,…` traz só esses rolês, cada um no dia escolhido.
