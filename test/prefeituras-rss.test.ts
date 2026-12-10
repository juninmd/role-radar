import { expect, test } from "bun:test";
import { topic } from "../src/config/topic.ts";
import { db } from "../src/db.ts";
import { ingest } from "../src/ingest.ts";
import { stubFetch } from "./fetch.ts";

// Estrutura copiada dos feeds reais (dez/2026). Portal Instar: <description>
// sem CDATA com <img> cru no fim, pubDate "AAAA-MM-DD hh:mm:ss" e <image>
// com url/title/link dentro do item.
const INSTAR = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>Prefeitura Municipal de Sertãozinho / SP</title>
<link>https://www.sertaozinho.sp.gov.br</link><language>pt-br</language>
<item><title>SERTÃOZINHO CELEBRA 130 ANOS COM PROGRAMAÇÃO ESPECIAL DE SHOWS, CULTURA, ESPORTE E ATRAÇÕES PARA TODA A FAMÍLIA</title>
<description>A programação começa no dia 4 de dezembro, no Parque Gustavo Simioni, com show de Gusttavo Lima. <img src="https://www.sertaozinho.sp.gov.br/fotos/ad8cf65c.jpg" /></description>
<pubDate>2026-12-04 13:25:00</pubDate>
<link>https://www.sertaozinho.sp.gov.br/portal/noticias/0/3/13326/sertaozinho-celebra-130-anos</link>
<image><url>https://www.sertaozinho.sp.gov.br/fotos/ad8cf65c.jpg</url><title>130 anos</title><link>https://www.sertaozinho.sp.gov.br/portal/noticias/0/3/13326/sertaozinho-celebra-130-anos</link></image></item>
<item><title>1ª CORRIDA DA CIDADE DE SERTÃOZINHO ACONTECE NESTE DOMINGO (6/12)</title>
<description>Largada às 7h na Avenida Marginal Amâncio Lopes.</description>
<pubDate>2026-12-03 10:02:00</pubDate>
<link>https://www.sertaozinho.sp.gov.br/portal/noticias/0/3/13323/1-corrida-da-cidade</link>
<image><url></url><title></title><link></link></image></item>
</channel></rss>`;

// Joomla/K2 (Bebedouro): RSS 2.0 comum, pubDate RFC 822.
const JOOMLA = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>Ver todas as notícias</title><description>Prefeitura de Bebedouro</description>
<link>https://www.bebedouro.sp.gov.br/portal/index.php/ver-todas-as-noticias</link>
<item><title>Chegada do Papai Noel marca abertura do comércio em horário especial</title>
<link>https://www.bebedouro.sp.gov.br/portal/index.php/ver-todas-as-noticias/item/29293-chegada-do-papai-noel</link>
<description>&lt;p&gt;O Papai Noel chega à Praça da Matriz na quinta-feira (10), às 20h.&lt;/p&gt;</description>
<pubDate>Fri, 04 Dec 2026 11:36:45 -0300</pubDate></item>
</channel></rss>`;

const SERTAOZINHO = "https://www.sertaozinho.sp.gov.br/portal/rss";
const BEBEDOURO =
  "https://www.bebedouro.sp.gov.br/portal/index.php/ver-todas-as-noticias?format=feed&type=rss";
const SALES = "https://www.salesoliveira.sp.gov.br/portal/rss";

type Row = {
  title: string;
  summary: string;
  image: string | null;
  published: string;
};
const rows = (source: string) =>
  db
    .query(
      "SELECT title, summary, image, published FROM items WHERE source = ? ORDER BY published DESC",
    )
    .all(source) as Row[];

test("feeds das prefeituras estão no tópico", () => {
  const urls = topic.feeds.map((f) => f.url);
  for (const u of [SERTAOZINHO, BEBEDOURO, SALES]) expect(urls).toContain(u);
});

test("portal Instar e Joomla viram itens com texto, data e foto", async () => {
  stubFetch(async (url) => {
    if (url === SERTAOZINHO) return new Response(INSTAR);
    // Mesmo formato, links próprios: o id do item é o hash do link.
    if (url === SALES)
      return new Response(
        INSTAR.replaceAll("sertaozinho.sp", "salesoliveira.sp"),
      );
    if (url === BEBEDOURO) return new Response(JOOMLA);
    return new Response("", { status: 404 });
  });
  await ingest();

  const stz = rows("Prefeitura de Sertãozinho");
  expect(stz).toHaveLength(2);
  expect(stz[0].title).toStartWith("SERTÃOZINHO CELEBRA 130 ANOS");
  // O <img> cru da descrição sai do texto; a foto vem do <image> do item.
  expect(stz[0].summary).toBe(
    "A programação começa no dia 4 de dezembro, no Parque Gustavo Simioni, com show de Gusttavo Lima.",
  );
  expect(stz[0].image).toBe(
    "https://www.sertaozinho.sp.gov.br/fotos/ad8cf65c.jpg",
  );
  expect(stz[0].published.slice(0, 10)).toBe("2026-12-04");
  // <image> vazio não vira foto.
  expect(stz[1].image).toBeNull();

  expect(rows("Prefeitura de Sales Oliveira")).toHaveLength(2);

  const beb = rows("Prefeitura de Bebedouro");
  expect(beb).toHaveLength(1);
  expect(beb[0].summary).toBe(
    "O Papai Noel chega à Praça da Matriz na quinta-feira (10), às 20h.",
  );
  expect(beb[0].published).toBe("2026-12-04T14:36:45.000Z");
});
