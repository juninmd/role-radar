import { env } from "../config/env.ts";
import { canonicalTitle, eventsBetween } from "../db.ts";
import type { CinemaDay } from "../sources/cinema.ts";
import type { Previsao } from "../sources/clima.ts";
import { FRANCA_SPOTS, getDailySpot } from "../sources/spots.ts";
import { type Category, categorize, parsePrice } from "./classify.ts";
import { geoKey, type Place } from "./geocode.ts";
import { CITY_COORDS, jitter, type LatLng, resolveCity } from "./places.ts";
import { allCoords, loadSnapshot } from "./store.ts";

export interface Pin {
  lat: number;
  lng: number;
  /** true = centro da cidade (sem endereço geocodificado). */
  approx: boolean;
}

export interface CatalogEvent {
  id: string;
  title: string;
  date: string;
  time: string | null;
  venue: string | null;
  city: string | null;
  price: string | null;
  priceMin: number | null;
  description: string | null;
  category: Category;
  pin: Pin | null;
  link: string | null;
  image: string | null;
  trailer: string | null;
  /** Último dia (festival/feira); `date` de evento em andamento já vem como hoje. */
  endDate: string | null;
  /** Quando o rolê entrou no radar (ISO) — o selo "novo" sai daqui. */
  createdAt: string;
  /** Previsão do dia na cidade do rolê (Open-Meteo, gravada no digest). */
  weather: Previsao | null;
  /** "esgotado", "ultimos", "cancelado", "adiado"; null = à venda ou sem informação. */
  status: EventStatus | null;
  /** Horário de término ("23:30"), quando a página do evento informa. */
  endTime: string | null;
  /** Classificação etária ("16 anos", "Livre"). */
  ageRating: string | null;
  /** Endereço do local, quando a página do evento informa. */
  address: string | null;
}

export const EVENT_STATUSES = [
  "esgotado",
  "ultimos",
  "cancelado",
  "adiado",
] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

/** Status gravado que não é um dos conhecidos vira null: o front só conhece estes. */
export const eventStatus = (
  s: string | null | undefined,
): EventStatus | null =>
  (EVENT_STATUSES as readonly string[]).includes(s ?? "")
    ? (s as EventStatus)
    : null;

/** Cidade → dia → previsão, como o digest grava no snapshot "clima". */
export type WeatherMap = Record<string, Record<string, Previsao>>;

export interface CatalogSpot {
  id: string;
  name: string;
  description: string;
  venue: string;
  category: Category;
  pin: Pin | null;
  image: string | null;
  mapsUrl: string;
}

export interface Catalog {
  generatedAt: string;
  today: string;
  dailySpot: string;
  origin: { name: string } & LatLng;
  events: CatalogEvent[];
  spots: CatalogSpot[];
  /** @usuário do bot (sem @), para o link "Lembrar no Telegram"; null = sem bot. */
  botUsername: string | null;
  cinema: { at: string; days: (CinemaDay & { pin: Pin | null })[] } | null;
  /** Tempo de hoje em Franca, para o bloco "Hoje" do dashboard. */
  weatherToday: Previsao | null;
}

/** Previsão do dia na cidade (nome cru do evento, canonizado aqui). */
export function weatherFor(
  map: WeatherMap | null,
  city: string | null,
  date: string,
): Previsao | null {
  const c = resolveCity(city);
  return (c && map?.[c]?.[date]) || null;
}

/** Só http(s): texto de fonte externa nunca vira `javascript:` num href. */
export const safeUrl = (u: string | null | undefined): string | null => {
  const t = u?.trim();
  // Quebra de linha no meio do link entra no .ics como propriedade nova.
  return t && /^https?:\/\//i.test(t) && !/[\r\n]/.test(t) ? t : null;
};

function pinFor(
  coords: Map<string, LatLng | null>,
  place: Place | null,
  city: string | null,
  seed: string,
): Pin | null {
  const hit = place ? coords.get(geoKey(place)) : undefined;
  if (hit) return { ...hit, approx: false };
  const resolved = resolveCity(city);
  if (!resolved) return null;
  return { ...jitter(CITY_COORDS[resolved], seed), approx: true };
}

const spotId = (name: string) =>
  `spot-${name
    .normalize("NFD")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .toLowerCase()}`;

/** Lugares fixos como Place pro geocoder (todos ficam em Franca). */
export const spotPlaces = (): Place[] =>
  FRANCA_SPOTS.map((s) => ({ venue: s.venue, city: "Franca" }));

/**
 * Partes separadas por "-" em ordem alfabética: "Léo Santana - paGGodin" e
 * "Paggodin - Leo Santana" são o mesmo show anunciado por sites diferentes.
 */
export const dedupeTitle = (title: string) =>
  title
    .split(/\s+[-–—]\s+|\s*\|\s*/)
    .map(canonicalTitle)
    .filter(Boolean)
    .sort()
    .join(" ");

/**
 * Um cartão por rolê: evento em andamento vira "hoje", então linhas antigas do
 * mesmo título e cidade (uma por dia de temporada, ou da fonte e da notícia)
 * colapsam aqui. Fica a primeira; campos vazios vêm das outras.
 */
export function dedupeEvents(events: CatalogEvent[]): CatalogEvent[] {
  const seen = new Map<string, CatalogEvent>();
  for (const ev of events) {
    const k = `${dedupeTitle(ev.title)}|${ev.date}|${ev.city ?? ""}`;
    const cur = seen.get(k);
    if (!cur) {
      seen.set(k, { ...ev });
      continue;
    }
    for (const f of Object.keys(ev) as (keyof CatalogEvent)[])
      if (cur[f] == null && ev[f] != null) Object.assign(cur, { [f]: ev[f] });
    if (ev.endDate && (!cur.endDate || ev.endDate > cur.endDate))
      cur.endDate = ev.endDate;
    // Novo só se nenhuma das cópias já existia antes.
    if (ev.createdAt < cur.createdAt) cur.createdAt = ev.createdAt;
  }
  return [...seen.values()];
}

export function buildCatalog(today: string): Catalog {
  const coords = allCoords();
  const weather = loadSnapshot<WeatherMap>("clima")?.value ?? null;
  const events = eventsBetween(today, "9999-12-31").map(
    (ev): CatalogEvent => ({
      id: ev.id,
      title: ev.title,
      // Em andamento conta como hoje: radar, agenda e "é hoje" batem sozinhos.
      date: ev.date < today ? today : ev.date,
      time: ev.time,
      venue: ev.venue,
      city: ev.city,
      price: ev.price,
      priceMin: parsePrice(ev.price),
      description: ev.description ?? null,
      category: categorize(ev.title, ev.venue),
      pin: pinFor(
        coords,
        ev.venue ? { venue: ev.venue, city: ev.city } : null,
        ev.city,
        ev.id,
      ),
      link: safeUrl(ev.link),
      image: safeUrl(ev.image),
      trailer: safeUrl(ev.trailer),
      endDate: ev.end_date,
      createdAt: ev.created_at,
      weather: weatherFor(weather, ev.city, ev.date < today ? today : ev.date),
      status: eventStatus(ev.status),
      endTime: ev.end_time ?? null,
      ageRating: ev.age_rating ?? null,
      address: ev.address ?? null,
    }),
  );
  const spots = FRANCA_SPOTS.map(
    (s): CatalogSpot => ({
      id: spotId(s.name),
      name: s.name,
      description: s.description,
      venue: s.venue,
      category: categorize(s.name, s.venue),
      pin: pinFor(coords, { venue: s.venue, city: "Franca" }, "Franca", s.name),
      image: safeUrl(s.image),
      mapsUrl: safeUrl(s.mapsUrl) ?? "",
    }),
  );
  return {
    generatedAt: new Date().toISOString(),
    today,
    dailySpot: spotId(getDailySpot(today).name),
    origin: { name: "Centro de Franca", ...CITY_COORDS.Franca },
    events: dedupeEvents(events),
    spots,
    botUsername: env.telegramBotUsername || null,
    weatherToday: weatherFor(weather, "Franca", today),
    cinema: (() => {
      const snap = loadSnapshot<CinemaDay[]>("cinema");
      if (!snap) return null;
      const days = snap.value.map((d) => ({
        ...d,
        pin: pinFor(
          coords,
          { venue: d.cinema, city: d.city },
          d.city,
          d.cinema,
        ),
        movies: d.movies.map((m) => ({
          ...m,
          link: safeUrl(m.link) ?? "",
          poster: safeUrl(m.poster),
          trailer: safeUrl(m.trailer),
        })),
      }));
      return { at: snap.at, days };
    })(),
  };
}
