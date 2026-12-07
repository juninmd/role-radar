import { createHash } from "node:crypto";
import Parser from "rss-parser";
import { env } from "./config/env.ts";
import { topic } from "./config/topic.ts";
import { insertItem } from "./db.ts";
import { fetchPublic, readCapped } from "./sources/public-url.ts";
import {
  parseExtraFeeds,
  parseTelegramChannel,
  TELEGRAM_PREFIX,
} from "./sources/social.ts";

// Feeds medidos têm 65–165 KB; o teto só corta resposta fora do normal.
const MAX_FEED = 5_000_000;

const parser = new Parser({
  customFields: {
    item: [
      ["media:content", "media"],
      // Portal Instar das prefeituras (Sertãozinho, Sales Oliveira) põe
      // <image><url>…</url></image> dentro de cada item.
      ["image", "itemImage"],
    ],
  },
});

/**
 * rss-parser usa https.get cru e nunca descomprime — o G1 manda gzip mesmo
 * pedindo Accept-Encoding: identity (visto saindo da rede do cluster, não
 * daqui), e os bytes binários viram "Non-whitespace before first tag". O
 * fetch() do runtime descomprime de verdade, então buscamos o texto por fora
 * e só usamos o rss-parser pra interpretar o XML já decodificado.
 */
async function fetchFeed(url: string) {
  const res = await fetchPublic(url, {
    headers: { "user-agent": "rss-parser" },
    signal: AbortSignal.timeout(env.feedTimeoutMs),
    redirect: "follow",
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await readCapped(res, MAX_FEED);
  // Canal público do Telegram não tem RSS: os posts saem do HTML de t.me/s.
  if (url.startsWith(TELEGRAM_PREFIX))
    return { items: parseTelegramChannel(body) };
  return parser.parseString(body);
}

const itemImage = (it: Record<string, unknown>): string | null => {
  const enclosure = it.enclosure as { url?: string; type?: string } | undefined;
  if (enclosure?.url && (enclosure.type ?? "").startsWith("image"))
    return enclosure.url;
  const media = it.media as { $?: { url?: string } } | undefined;
  if (media?.$?.url) return media.$.url;
  const instar = it.itemImage as { url?: unknown[] } | undefined;
  const url = instar?.url?.[0];
  return typeof url === "string" && url.trim() ? url.trim() : null;
};

const hash = (s: string) => createHash("sha1").update(s).digest("hex");
const clean = (s?: string) => {
  const texto = (s ?? "")
    .replace(/<[^>]+>/g, " ")
    // Entidades do feed (ex.: "&amp;") viram texto; &amp; por último.
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
  // Corta por ponto de código: não deixa um surrogate isolado no fim.
  return [...texto].slice(0, 500).join("");
};

/** Fetch every configured feed, store new items. Returns count of new items. */
export async function ingest(): Promise<number> {
  let added = 0;
  const now = new Date().toISOString();

  const results = await Promise.allSettled(
    [...topic.feeds, ...parseExtraFeeds(env.extraFeeds)].map(async (feed) => {
      try {
        const parsed = await fetchFeed(feed.url);
        const items = (parsed.items ?? []).slice(0, env.maxItemsPerFeed);
        let feedAdded = 0;
        for (const it of items) {
          const link = it.link ?? "";
          // Post de rede social (Bluesky) vem sem <title>: a 1ª linha do texto serve.
          // "" não cai no fallback com ??: título vazio usa a 1ª linha do texto.
          // Corta o fallback por ponto de código: não deixa um surrogate isolado.
          const title =
            it.title?.trim() ||
            Array.from(it.contentSnippet?.split("\n")[0] ?? "")
              .slice(0, 140)
              .join("")
              .trim();
          if (!link || !title) continue;
          const isNew = insertItem({
            id: hash(link),
            title,
            link,
            source: feed.name,
            summary: clean(it.contentSnippet ?? it.content),
            published: it.isoDate ?? it.pubDate ?? null,
            image: itemImage(it as unknown as Record<string, unknown>),
            fetched_at: now,
          });
          if (isNew) feedAdded++;
        }
        return { name: feed.name, feedAdded };
      } catch (err) {
        throw new Error(`${feed.name}: ${err}`);
      }
    }),
  );

  for (const r of results) {
    if (r.status === "fulfilled") {
      added += r.value.feedAdded;
      if (r.value.feedAdded)
        console.log(`  + ${r.value.feedAdded} de ${r.value.name}`);
    } else {
      console.warn(`  ! feed falhou: ${r.reason}`);
    }
  }
  console.log(`[ingest] ${added} itens novos`);
  return added;
}
