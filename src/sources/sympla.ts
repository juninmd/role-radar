import { citySlug, inRegion, SEARCH_CITIES } from "../config/region.ts";
import { upsertEvent } from "../db.ts";
import { pool } from "../pool.ts";
import { diaFinal, endereco, PAGINAS_SEGURANCA } from "./comum.ts";
import { readCapped } from "./public-url.ts";

// Derivado de SEARCH_CITIES: a lista de cidades vive num lugar só, então
// incluir uma cidade nova na região passa a valer aqui automaticamente.
const CITY_SLUGS = SEARCH_CITIES.map(citySlug);
// Página de busca tem ~270 KB; o teto só corta resposta fora do normal.
const MAX_HTML = 5_000_000;
// Todas as páginas de cada cidade. O Sympla completa a lista da cidade com
// eventos de OUTRAS cidades (medido em 2026-07-26: páginas 2-4 de franca-sp
// eram 100% de fora), então a leitura para na primeira página sem nenhum
// evento da região — depois dela só vem o resto do Brasil. Também para em
// página incompleta (a última) e em página que só repete o que já veio.
// Medido em 2026-12-14: ribeirao-preto-sp tinha 77 eventos (24 por página) e
// os réveillons (Hard Rock, TRYP) só apareciam da página 3 em diante.
const FULL_PAGE = 20;

interface SymplaEvent {
  name: string;
  url: string;
  start_date: string;
  end_date?: string;
  images?: { lg?: string; original?: string };
  location?: {
    name?: string;
    city?: string;
    neighborhood?: string;
    address?: string;
    address_num?: string;
  };
  organizer?: { name?: string };
}

/** Data/hora local (UTC-3) de um timestamp UTC do Sympla. */
const localIso = (utc: string): string | null => {
  const d = new Date(utc);
  // Data inválida faria toISOString lançar e derrubar a página inteira.
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCHours(d.getUTCHours() - 3);
  return d.toISOString();
};

/** Uma página de listagem do Sympla (payload RSC) → eventos gravados. */
async function scrapePage(
  url: string,
  today: string,
  seen: Set<string>,
): Promise<{
  stored: number;
  cards: number;
  regional: number;
  fresh: number;
}> {
  let n = 0;
  let cards = 0;
  let regional = 0;
  let fresh = 0;
  try {
    const res = await fetch(url, {
      headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = (await readCapped(res, MAX_HTML)).replaceAll('\\"', '"');
    const chunks = html.match(/\{"end_date":.*?"event_type":"[A-Z]+"\}/g);
    cards = chunks?.length ?? 0;
    for (const chunk of chunks ?? []) {
      let ev: SymplaEvent;
      try {
        ev = JSON.parse(chunk) as SymplaEvent;
      } catch {
        continue;
      }
      if (!ev.name || !ev.url || !ev.start_date) continue;
      if (!seen.has(ev.url)) {
        seen.add(ev.url);
        fresh++;
      }
      // Páginas de cidade pequena vazam eventos de fora da região pedida.
      if (!inRegion(ev.location?.city)) continue;
      regional++;
      // Webinar/curso online não é rolê — o Sympla marca isso no nome do local.
      if (/\bonline\b/i.test(ev.location?.name ?? "")) continue;
      // start_date vem em UTC; evento local = UTC-3.
      const local = new Date(ev.start_date);
      // Data que não existe não pode lançar em toISOString e derrubar a página.
      if (Number.isNaN(local.getTime())) continue;
      local.setUTCHours(local.getUTCHours() - 3);
      const date = local.toISOString().slice(0, 10);
      const time = local.toISOString().slice(11, 16);
      // Fim antes do início é lixo da fonte, e a madrugada seguinte é a
      // mesma noite: nos dois casos, evento de um dia.
      const endDate = diaFinal(
        local.toISOString(),
        ev.end_date ? localIso(ev.end_date) : null,
      );
      // Festival que começou ontem e vai até domingo ainda é rolê.
      if ((endDate ?? date) < today) continue;
      const descParts = [
        ev.organizer?.name ? `Produção: ${ev.organizer.name}` : null,
      ].filter(Boolean);
      const rua = [ev.location?.address, ev.location?.address_num]
        .filter(Boolean)
        .join(", ");
      const fim = ev.end_date ? localIso(ev.end_date) : null;
      const description =
        descParts.length > 0
          ? Array.from(descParts.join(" · ")).slice(0, 300).join("")
          : null;

      upsertEvent({
        title: ev.name.trim(),
        date,
        time,
        venue: ev.location?.name ?? null,
        city: ev.location?.city ?? null,
        price: null,
        description,
        link: ev.url,
        image: ev.images?.lg ?? ev.images?.original ?? null,
        end_date: endDate,
        end_time: fim?.slice(11, 16) ?? null,
        address: endereco(
          [rua, ev.location?.neighborhood].filter(Boolean).join(" - "),
        ),
      });
      n++;
    }
  } catch (err) {
    console.warn(`[sympla] falhou ${url}: ${err}`);
  }
  return { stored: n, cards, regional, fresh };
}

/** Scrape Sympla city listings (RSC payload) into structured events. */
export async function syncSympla(today: string): Promise<number> {
  // Cidades em pool; as páginas de uma cidade em série, porque a próxima só
  // vale a pena se a anterior veio cheia de evento da região.
  const perUrl = await pool(CITY_SLUGS, 5, async (slug) => {
    const base = `https://www.sympla.com.br/eventos/${slug}`;
    const seen = new Set<string>();
    let total = 0;
    for (let page = 1; page <= PAGINAS_SEGURANCA; page++) {
      const r = await scrapePage(
        page === 1 ? base : `${base}?page=${page}`,
        today,
        seen,
      );
      total += r.stored;
      if (r.cards < FULL_PAGE || !r.regional || !r.fresh) break;
      if (page === PAGINAS_SEGURANCA)
        console.warn(`[sympla] ${slug} parou na trava de páginas`);
    }
    return total;
  });

  const stored = perUrl.reduce((a, b) => a + b, 0);
  console.log(`[sympla] ${stored} eventos`);
  return stored;
}
