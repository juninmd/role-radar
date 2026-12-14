import {
  inRegion,
  norm,
  REGION_CITIES,
  SEARCH_CITIES,
} from "../config/region.ts";
import { upsertEvent } from "../db.ts";
import { pool } from "../pool.ts";
import type { Parsed } from "./comum.ts";
import { MAX_SOURCE_BODY, readBytesCapped } from "./public-url.ts";

// Em 12/2026 o Ticket360 virou Next.js: a busca antiga (/eventos/pesquisar)
// responde 404, e a nova (/busca?q=) devolve no máximo 20. A página de cidade
// (/cidade/<uf>/<slug>) traz o catálogo inteiro da cidade numa resposta: só
// 24 cards aparecem ("Carregar mais"), mas todos os eventos estão no JSON
// embutido (self.__next_f.push). As cidades com página saem do sitemap.
const SITE = "https://www.ticket360.com.br";
const SITEMAP = `${SITE}/sitemap/cidades.xml`;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";

const slug = (city: string) => norm(city).replace(/\s+/g, "-");
const REGIAO = new Map(REGION_CITIES.map((c) => [slug(c), c]));

interface T360Event {
  id?: string | number;
  slug?: string;
  title?: string;
  venue?: string;
  city?: string;
  uf?: string;
  date?: string;
  time?: string;
  image?: string;
}

async function get(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { "user-agent": UA },
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  // O site antigo respondia em ISO-8859-1; o novo diz o charset no header.
  const charset =
    res.headers.get("content-type")?.match(/charset=([\w-]+)/i)?.[1] ?? "utf-8";
  return new TextDecoder(charset).decode(
    await readBytesCapped(res, MAX_SOURCE_BODY),
  );
}

/**
 * Páginas de cidade da região que o Ticket360 publica no sitemap, mais as
 * cidades de busca (a página de uma cidade sem evento responde 200 com
 * "não encontrada" e não traz JSON: não grava nada).
 */
export function cityPages(sitemap: string): string[] {
  const urls = new Set<string>();
  for (const m of sitemap.matchAll(
    /<loc>\s*(https:\/\/www\.ticket360\.com\.br\/cidade\/[a-z]{2}\/([a-z0-9-]+))\/?\s*<\/loc>/g,
  ))
    if (REGIAO.has(m[2])) urls.add(m[1]);
  for (const c of SEARCH_CITIES) urls.add(`${SITE}/cidade/sp/${slug(c)}`);
  return [...urls];
}

/** Lista `"events":[...]` do payload RSC, com as aspas já desescapadas. */
export function eventosEmbutidos(html: string): T360Event[] {
  const texto = html.replaceAll('\\"', '"');
  const out: T360Event[] = [];
  let de = 0;
  for (;;) {
    const ini = texto.indexOf('"events":[', de);
    if (ini < 0) break;
    // Fecha o array contando colchetes fora de string.
    let i = ini + '"events":'.length;
    let nivel = 0;
    let emString = false;
    for (; i < texto.length; i++) {
      const ch = texto[i];
      if (emString) {
        if (ch === "\\") i++;
        else if (ch === '"') emString = false;
      } else if (ch === '"') emString = true;
      else if (ch === "[") nivel++;
      else if (ch === "]" && --nivel === 0) break;
    }
    try {
      const lista = JSON.parse(texto.slice(ini + '"events":'.length, i + 1));
      if (Array.isArray(lista)) out.push(...lista);
    } catch {
      // Trecho que não é a lista de eventos (ou veio cortado): segue.
    }
    de = i + 1;
  }
  return out;
}

const hora = (t?: string) => {
  const m = t?.match(/^(\d{1,2})h(\d{2})?$/i) ?? t?.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const hhmm = `${m[1].padStart(2, "0")}:${m[2] ?? "00"}`;
  return hhmm === "00:00" ? null : hhmm;
};

/** Eventos de uma página de cidade do Ticket360. */
export async function scrapeTicket360(
  url: string,
  today: string,
): Promise<Parsed[]> {
  const out: Parsed[] = [];
  for (const ev of eventosEmbutidos(await get(url))) {
    if (!ev?.title || !/^\d{4}-\d{2}-\d{2}$/.test(ev.date ?? "")) continue;
    const date = ev.date as string;
    if (date < today) continue;
    out.push({
      title: ev.title.trim(),
      date,
      time: hora(ev.time),
      venue: ev.venue?.trim() || null,
      city: ev.city?.trim() || null,
      price: null,
      link:
        ev.id && ev.slug
          ? `${SITE}/evento/${encodeURIComponent(String(ev.id))}/${encodeURIComponent(ev.slug)}`
          : SITE,
      image: /^https?:\/\//.test(ev.image ?? "") ? (ev.image as string) : null,
    });
  }
  return out;
}

/** Eventos do Ticket360 na região. */
export async function syncTicket360(today: string): Promise<number> {
  let paginas: string[];
  try {
    paginas = cityPages(await get(SITEMAP));
  } catch (err) {
    console.warn(`[ticket360] sitemap falhou: ${err}`);
    paginas = cityPages("");
  }
  const vistos = new Set<string>();
  const counts = await pool(paginas, 2, async (url) => {
    let n = 0;
    try {
      for (const ev of await scrapeTicket360(url, today)) {
        // A página da cidade pode trazer evento de outra cidade em destaque.
        if (!inRegion(ev.city)) continue;
        const chave = `${ev.title}|${ev.date}`;
        if (vistos.has(chave)) continue;
        vistos.add(chave);
        upsertEvent(ev);
        n++;
      }
    } catch (err) {
      console.warn(`[ticket360] falhou ${url}: ${err}`);
    }
    return n;
  });
  const stored = counts.reduce((a, b) => a + b, 0);
  console.log(`[ticket360] ${stored} eventos (${paginas.length} cidades)`);
  return stored;
}
