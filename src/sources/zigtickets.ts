import { inRegion, norm } from "../config/region.ts";
import { upsertEvent } from "../db.ts";
import { diaFinal, endereco, todasAsPaginas } from "./comum.ts";
import { readCapped } from "./public-url.ts";

// Zig.tickets (antiga Superticket): forte presença em pubs, baladas e shows (Old Barn, Art House, etc.).
// A home renderiza via Next.js com __NEXT_DATA__ contendo o catálogo nacional de eventos.
const URL = "https://zig.tickets/";
const SITE = "https://zig.tickets";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
// A home tem ~1,1 MB com o catálogo; o teto só corta resposta fora do normal.
const MAX_HTML = 5_000_000;

interface ZigLocation {
  name?: string;
  city?: string;
  formatted_address?: string;
}

/**
 * "R. Eliseu Guilherme, 354 - Jardim Sumare, Ribeirão Preto, SP - Art House":
 * cidade, UF e o que vem depois já estão no card — fica a rua e o bairro.
 */
export function semCidade(
  endereco_: string | null | undefined,
  city: string | null | undefined,
): string | null {
  if (!endereco_) return null;
  const partes = endereco_.split(",");
  const corte = partes.findIndex(
    (p, i) => i > 0 && city && norm(p).trim() === norm(city),
  );
  return endereco((corte > 0 ? partes.slice(0, corte) : partes).join(","));
}

// Hora local de um ISO com fuso ("2026-10-31T05:00:00.000-03:00" → "05:00").
const horaLocal = (iso?: string | null) => {
  const h = iso?.slice(11, 16) ?? null;
  return h && h !== "00:00" ? h : null;
};

interface ZigEvent {
  id?: number;
  name?: string;
  slug?: string;
  start_date?: string;
  end_date?: string | null;
  banner?: string | null;
  vertical_banner?: string | null;
  event_location?: ZigLocation;
  is_online?: boolean;
}

interface NextData {
  props?: {
    pageProps?: {
      events?: {
        events?: ZigEvent[];
      };
    };
  };
}

// API pública: catálogo nacional inteiro, 50 por página, `meta.last_page`
// diz quando acabou (medido em 13/12/2026: 7 páginas, 314 eventos, contra os
// destaques da home). Não dá para parar em página incompleta: a 1ª trouxe 48.
const API = "https://zig.tickets/api/public/v1/events?per_page=50&page=";

interface ApiEvent {
  id?: number;
  slug?: string;
  name?: string;
  status?: string;
  starts_at?: string;
  ends_at?: string | null;
  is_closed?: boolean;
  url?: string;
  images?: { banner?: string | null; thumbnail?: string | null };
  location?: { name?: string; city?: string; formatted_address?: string };
}

interface ApiPage {
  data?: (ApiEvent | null)[];
  meta?: { last_page?: number };
}

/** Todas as páginas da API → eventos da região gravados. */
async function syncZigApi(today: string): Promise<number> {
  const todos = await todasAsPaginas<ApiEvent | null>(
    "zigtickets",
    async (page) => {
      const res = await fetch(`${API}${page}`, {
        headers: { "user-agent": UA, accept: "application/json" },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = JSON.parse(await readCapped(res, MAX_HTML)) as ApiPage;
      return {
        itens: json.data ?? [],
        fim: page >= (json.meta?.last_page ?? 1),
      };
    },
    (ev) => String(ev?.id ?? `${ev?.slug}|${ev?.starts_at}`),
  );
  let stored = 0;
  for (const ev of todos) {
    if (!ev?.name || !ev.starts_at || ev.is_closed) continue;
    const city = ev.location?.city;
    if (!inRegion(city)) continue;
    const date = ev.starts_at.slice(0, 10);
    const validEnd = diaFinal(ev.starts_at, ev.ends_at);
    if ((validEnd ?? date) < today) continue;
    const time = ev.starts_at.slice(11, 16);
    upsertEvent({
      title: ev.name.trim(),
      date,
      end_date: validEnd,
      time: time === "00:00" ? null : time,
      venue: ev.location?.name || null,
      city: city ?? null,
      price: null,
      link: ev.url?.startsWith(`${SITE}/`)
        ? ev.url
        : ev.slug
          ? `${SITE}/evento/${ev.slug}`
          : SITE,
      image: ev.images?.banner || ev.images?.thumbnail || null,
      end_time: horaLocal(ev.ends_at),
      address: semCidade(ev.location?.formatted_address, city),
    });
    stored++;
  }
  console.log(`[zigtickets] API: ${stored} eventos de ${todos.length}`);
  return stored;
}

/** Eventos da Zig Tickets na região: API paginada inteira + destaques da home. */
export async function syncZigTickets(today: string): Promise<number> {
  let stored = 0;
  try {
    stored += await syncZigApi(today);
  } catch (err) {
    console.warn(`[zigtickets] API falhou: ${err}`);
  }
  try {
    const res = await fetch(URL, {
      headers: { "user-agent": UA },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await readCapped(res, MAX_HTML);

    const m = html.match(
      /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/,
    );
    if (!m) throw new Error("sem __NEXT_DATA__ no HTML");
    const json = JSON.parse(m[1]) as NextData;
    const list = json.props?.pageProps?.events?.events ?? [];

    for (const ev of list) {
      if (!ev?.name || !ev.start_date || ev.is_online) continue;
      const city = ev.event_location?.city;
      if (!inRegion(city)) continue;

      const date = ev.start_date.slice(0, 10);
      const validEnd = diaFinal(ev.start_date, ev.end_date);
      if ((validEnd ?? date) < today) continue;

      const time = ev.start_date.slice(11, 16);
      const venue = ev.event_location?.name || null;
      const link = ev.slug ? `${SITE}/eventos/${ev.slug}` : SITE;

      upsertEvent({
        title: ev.name.trim(),
        date,
        end_date: validEnd,
        time: time === "00:00" ? null : time,
        venue,
        city: city ?? null,
        price: null,
        link,
        image: ev.banner ?? ev.vertical_banner ?? null,
        end_time: horaLocal(ev.end_date),
        address: semCidade(ev.event_location?.formatted_address, city),
      });
      stored++;
    }
    console.log(`[zigtickets] ${stored} eventos de ${list.length} no catálogo`);
  } catch (err) {
    console.warn(`[zigtickets] falhou: ${err}`);
  }
  return stored;
}
