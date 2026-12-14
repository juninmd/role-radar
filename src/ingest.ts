import { createHash } from "node:crypto";
import Parser from "rss-parser";
import { env } from "./config/env.ts";
import { topic } from "./config/topic.ts";
import { insertItem } from "./db.ts";
import { PAGINAS_SEGURANCA } from "./sources/comum.ts";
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

/**
 * Feed WordPress (/feed/, ?feed=rss2) pagina com ?paged=N. Google News devolve
 * a busca inteira numa resposta só, e canal do Telegram não é RSS.
 */
export const paginavel = (url: string) =>
  !url.startsWith(TELEGRAM_PREFIX) &&
  !url.includes("news.google.com") &&
  (/\/feed\/?(\?|$)/.test(url) || /[?&]feed=rss2?\b/.test(url));

export function pageUrl(url: string, pagina: number): string {
  if (pagina === 1) return url;
  const u = new URL(url);
  u.searchParams.set("paged", String(pagina));
  return u.toString();
}

// Mesma régua do extract (publishedStale): matéria de mais de 45 dias não
// anuncia rolê futuro, então não vale descer mais páginas atrás dela.
const VELHA_MS = 45 * 86_400_000;

interface FeedItem {
  link?: string;
  title?: string;
  contentSnippet?: string;
  content?: string;
  isoDate?: string | null;
  pubDate?: string | null;
  [k: string]: unknown;
}

function storeItems(
  items: FeedItem[],
  source: string,
  now: string,
  vistos: Set<string>,
): { added: number; fresh: number; todasVelhas: boolean } {
  let added = 0;
  let fresh = 0;
  let velhas = 0;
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
    const published = it.isoDate ?? it.pubDate ?? null;
    const pub = published ? Date.parse(published) : Number.NaN;
    if (Number.isFinite(pub) && Date.parse(now) - pub > VELHA_MS) velhas++;
    if (!link || !title) continue;
    const id = hash(link);
    if (vistos.has(id)) continue;
    vistos.add(id);
    fresh++;
    const isNew = insertItem({
      id,
      title,
      link,
      source,
      summary: clean(it.contentSnippet ?? it.content),
      published,
      image: itemImage(it),
      fetched_at: now,
    });
    if (isNew) added++;
  }
  return {
    added,
    fresh,
    todasVelhas: items.length > 0 && velhas === items.length,
  };
}

/** Fetch every configured feed, store new items. Returns count of new items. */
export async function ingest(): Promise<number> {
  let added = 0;
  const now = new Date().toISOString();

  const results = await Promise.allSettled(
    [...topic.feeds, ...parseExtraFeeds(env.extraFeeds)].map(async (feed) => {
      try {
        let feedAdded = 0;
        const vistos = new Set<string>();
        for (let pagina = 1; pagina <= PAGINAS_SEGURANCA; pagina++) {
          let parsed: Awaited<ReturnType<typeof fetchFeed>>;
          try {
            parsed = await fetchFeed(pageUrl(feed.url, pagina));
          } catch (err) {
            if (pagina === 1) throw err;
            console.warn(`  ! ${feed.name} página ${pagina}: ${err}`);
            break;
          }
          const items = parsed.items ?? [];
          const limitados = env.maxItemsPerFeed
            ? items.slice(0, env.maxItemsPerFeed)
            : items;
          const r = storeItems(limitados as FeedItem[], feed.name, now, vistos);
          feedAdded += r.added;
          // Só busca a página seguinte quando a página inteira era nova: aí
          // pode ter saído mais coisa desde a última rodada do que cabe numa
          // página. Item já conhecido, página repetida, matéria velha ou
          // feed sem paginação (Google News, Telegram) encerram.
          if (
            !paginavel(feed.url) ||
            !limitados.length ||
            r.fresh < limitados.length ||
            r.added < r.fresh ||
            r.todasVelhas
          )
            break;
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
