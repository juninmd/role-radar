import { afterEach, beforeEach, expect, test } from "bun:test";
import { topic } from "../src/config/topic.ts";
import { db } from "../src/db.ts";
import { ingest, pageUrl, paginavel } from "../src/ingest.ts";
import { stubFetch } from "./fetch.ts";

const originais = [...topic.feeds];
afterEach(() => {
  topic.feeds = [...originais];
});
beforeEach(() => db.exec("DELETE FROM items;"));

const agora = Date.now();
const rss = (ids: number[], diasAtras = 1) => `<?xml version="1.0"?>
<rss version="2.0"><channel><title>t</title>
${ids
  .map(
    (i) =>
      `<item><title>Show ${i}</title><link>https://wp.test/show-${i}</link><pubDate>${new Date(agora - diasAtras * 86_400_000).toUTCString()}</pubDate></item>`,
  )
  .join("\n")}
</channel></rss>`;

const pagina = (url: string) =>
  Number(new URL(url).searchParams.get("paged") ?? "1");

test("paginavel: WordPress sim, Google News e Telegram não", () => {
  expect(paginavel("https://jornal.test/feed/")).toBe(true);
  expect(paginavel("https://jornal.usp.br/?cat=34290&feed=rss2")).toBe(true);
  expect(paginavel("https://site.test/category/cultura/feed/")).toBe(true);
  expect(
    paginavel("https://news.google.com/rss/search?q=feed%2F&hl=pt-BR"),
  ).toBe(false);
  expect(paginavel("https://t.me/s/canal")).toBe(false);
  expect(
    paginavel("https://g1.globo.com/rss/g1/sp/ribeirao-preto-franca/"),
  ).toBe(false);
  expect(pageUrl("https://j.test/feed/", 1)).toBe("https://j.test/feed/");
  expect(pageUrl("https://j.test/?feed=rss2", 3)).toBe(
    "https://j.test/?feed=rss2&paged=3",
  );
});

test("feed WordPress desce páginas enquanto tudo for novo e para no conhecido", async () => {
  topic.feeds = [{ name: "WP", url: "https://wp.test/feed/" }];
  const hits: string[] = [];
  stubFetch(async (url) => {
    hits.push(url);
    const p = pagina(url);
    // Página 3 já tem um item conhecido (o 20, da página 2 repetido).
    return new Response(
      p === 1
        ? rss([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
        : p === 2
          ? rss([11, 12, 13, 14, 15, 16, 17, 18, 19, 20])
          : rss([20, 21, 22]),
    );
  });
  const added = await ingest();
  expect(added).toBe(22);
  expect(hits).toHaveLength(3);

  // Na rodada seguinte a página 1 já é conhecida: nenhuma página a mais.
  hits.length = 0;
  await ingest();
  expect(hits).toHaveLength(1);
});

test("feed WordPress não desce atrás de matéria com mais de 45 dias", async () => {
  topic.feeds = [{ name: "WP", url: "https://wp.test/feed/" }];
  const hits: string[] = [];
  stubFetch(async (url) => {
    hits.push(url);
    const p = pagina(url);
    return new Response(rss([p * 10 + 1, p * 10 + 2], 60));
  });
  await ingest();
  expect(hits).toHaveLength(1);
});

test("Google News lê todos os itens da resposta, sem o teto antigo de 20", async () => {
  topic.feeds = [
    { name: "GN", url: "https://news.google.com/rss/search?q=show" },
  ];
  const hits: string[] = [];
  stubFetch(async (url) => {
    hits.push(url);
    return new Response(rss(Array.from({ length: 100 }, (_, i) => i + 1)));
  });
  const added = await ingest();
  expect(added).toBe(100);
  expect(hits).toHaveLength(1);
});
