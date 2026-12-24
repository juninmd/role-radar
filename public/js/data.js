import { addDays, bearing, daysBetween, distanceKm, weekday } from "./util.js";

export async function fetchCatalog() {
  const res = await fetch("/api/catalog", { cache: "no-cache" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const slug = (t) =>
  t
    .normalize("NFD")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .toLowerCase();

const DAY_MS = 86_400_000;
export const isFresh = (createdAt, now) => {
  const age = Date.parse(now) - Date.parse(createdAt);
  return Number.isFinite(age) && age >= 0 && age < DAY_MS;
};

/** Eventos, filmes em cartaz e lugares fixos viram um formato só. */
export function toItems(cat) {
  const events = cat.events.map((e) => ({
    ...e,
    kind: "evento",
    // Entrou no radar nas últimas 24h (selo "novo" e filtro "só novidades").
    isNew: isFresh(e.createdAt, cat.generatedAt),
    description: e.description ?? null,
    mapsUrl: null,
  }));
  // "Estreia: X" que a fonte de estreias já gravou como evento: o cartão do
  // filme (com cinema e pôster) dobraria o mesmo filme no mesmo dia.
  const estreias = new Set(
    events
      .filter((e) => /^estreia:/i.test(e.title ?? ""))
      .map((e) => `${slug(e.title.replace(/^estreia:\s*/i, ""))}|${e.date}`),
  );
  const films = (cat.cinema?.days ?? []).flatMap((d) =>
    d.movies.flatMap((m) => {
      // A Ingresso.com lista filmes em pré-venda junto do cartaz: eles vão
      // para o dia da estreia, nunca para hoje.
      const presale = Boolean(m.premiere && m.premiere > cat.today);
      const date = presale ? m.premiere : cat.today;
      if (presale && estreias.has(`${slug(m.title)}|${date}`)) return [];
      return [
        {
          // Mesmo título em dois cinemas ou cidades não pode compartilhar id.
          id: `film-${slug(m.title)}-${slug(d.cinema)}-${slug(d.city)}`,
          kind: "filme",
          title: m.title,
          category: "cinema",
          date,
          time: null,
          venue: d.cinema,
          city: d.city,
          price: null,
          priceMin: null,
          pin: d.pin,
          link: m.link,
          image: m.poster,
          trailer: m.trailer,
          presale,
          description: [
            presale &&
              `pré-venda · estreia ${m.premiere.split("-").reverse().join("/")}`,
            m.genre,
            m.rating && `classificação ${m.rating}`,
            m.duration,
          ]
            .filter(Boolean)
            .join(" · "),
          mapsUrl: null,
        },
      ];
    }),
  );
  const spots = cat.spots.map((sp) => ({
    id: sp.id,
    kind: "lugar",
    title: sp.name,
    category: sp.category,
    date: null,
    time: null,
    venue: sp.venue,
    city: "Franca",
    price: null,
    priceMin: null,
    pin: sp.pin,
    link: null,
    image: sp.image,
    trailer: null,
    description: sp.description,
    mapsUrl: sp.mapsUrl,
    daily: sp.id === cat.dailySpot,
  }));
  return [...events, ...films, ...spots];
}

/** Distância/rumo a partir da origem atual e campos de tempo derivados. */
export function enrich(items, origin, today) {
  for (const it of items) {
    it.km = it.pin ? distanceKm(origin, it.pin) : null;
    it.bearing = it.pin ? bearing(origin, it.pin) : null;
    it.daysAhead = it.date ? daysBetween(today, it.date) : null;
    const hour = it.time ? Number(it.time.slice(0, 2)) : null;
    it.period =
      hour === null
        ? null
        : hour < 12
          ? "manha"
          : hour < 18
            ? "tarde"
            : "noite";
  }
  return items;
}

/** Datas do fim de semana (sex–dom) mais próximo, contando hoje. */
export function weekendDays(today) {
  const out = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(today, i);
    const wd = weekday(d);
    if (wd === 5 || wd === 6 || wd === 0) out.push(d);
    if (wd === 0) break;
  }
  return out;
}

/**
 * O filtro `day` aceita um dia ("2026-12-31") ou um mês inteiro ("2027-01"):
 * é o que deixa navegar para qualquer data futura, não só a faixa de 14 dias.
 * Devolve [primeiro, último] dia, ou null se o valor não for nenhum dos dois.
 */
export function dayRange(day) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(day)) return [day, day];
  const m = /^(\d{4})-(\d{2})$/.exec(day);
  if (!m || +m[2] < 1 || +m[2] > 12) return null;
  const last = new Date(Date.UTC(+m[1], +m[2], 0)).getUTCDate();
  return [`${day}-01`, `${day}-${String(last).padStart(2, "0")}`];
}

/**
 * Meses com rolê a partir do mês de hoje: [{ month: "2027-01", n }].
 * `items` chega filtrado por tudo, menos a data.
 */
export function monthsAhead(items, today) {
  const counts = new Map();
  // Só vira botão o mês em que algum rolê começa: um curso de dois anos não
  // pode encher a faixa com 24 meses de "1 rolê".
  const starts = new Set();
  const first = today.slice(0, 7);
  for (const it of items) {
    if (!it.date) continue;
    starts.add(it.date.slice(0, 7) < first ? first : it.date.slice(0, 7));
    // Evento de vários meses (exposição, temporada) conta em cada um deles.
    let m = it.date.slice(0, 7) < first ? first : it.date.slice(0, 7);
    const end = (it.endDate ?? it.date).slice(0, 7);
    for (let guard = 0; m <= end && guard < 36; guard++) {
      counts.set(m, (counts.get(m) ?? 0) + 1);
      const [y, mo] = m.split("-").map(Number);
      m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
    }
  }
  return [...counts]
    .filter(([m]) => starts.has(m))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, n]) => ({ month, n }));
}

/** Festival de vários dias vale para qualquer dia que ele cubra. */
export const covers = (it, from, to) =>
  Boolean(it.date) && it.date <= to && (it.endDate ?? it.date) >= from;

function matchesWhen(it, f, today) {
  if (!it.date) return true; // lugar fixo: sempre aberto pro radar
  const overlaps = (from, to) => covers(it, from, to);
  if (f.day) {
    const r = dayRange(f.day);
    return r ? overlaps(r[0], r[1]) : true;
  }
  switch (f.when) {
    case "hoje":
      return overlaps(today, today);
    case "amanha":
      return overlaps(addDays(today, 1), addDays(today, 1));
    case "fds": {
      const wk = weekendDays(today);
      return overlaps(wk[0], wk.at(-1));
    }
    case "7d":
      return it.daysAhead <= 7;
    case "30d":
      return it.daysAhead <= 30;
    default:
      return true;
  }
}

function matchesPrice(it, f) {
  if (f.price === "qualquer") return true;
  if (it.priceMin === null) return f.unknownPrice;
  return f.price === "gratis"
    ? it.priceMin === 0
    : it.priceMin <= Number(f.price);
}

/** Esgotado ou cancelado: não dá mais para ir (comprando agora). */
export const isOff = (it) =>
  it.status === "esgotado" || it.status === "cancelado";

const norm = (t) =>
  (t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function applyFilters(items, f, today, favs) {
  const q = norm(f.q).trim();
  const out = items.filter(
    (it) =>
      f.kinds.includes(it.kind) &&
      (!f.onlyFav || favs.has(it.id)) &&
      (!f.onlyNew || it.isNew) &&
      (!f.onlySale || !isOff(it)) &&
      (!f.cats.length || f.cats.includes(it.category)) &&
      (!f.cities.length || f.cities.includes(it.city)) &&
      (!f.periods.length ||
        it.kind !== "evento" ||
        f.periods.includes(it.period)) &&
      (!f.maxKm || (it.km !== null && it.km <= f.maxKm)) &&
      matchesWhen(it, f, today) &&
      matchesPrice(it, f) &&
      (!q ||
        norm(
          [it.title, it.venue, it.city, it.description]
            .filter(Boolean)
            .join(" "),
        ).includes(q)),
  );
  // No mesmo dia, esgotado e cancelado descem: o que ainda dá para ir vem antes.
  const byDate = (a, b) =>
    (a.date ?? "9999").localeCompare(b.date ?? "9999") ||
    Number(isOff(a)) - Number(isOff(b)) ||
    (a.time ?? "99").localeCompare(b.time ?? "99");
  const sorters = {
    data: byDate,
    distancia: (a, b) => (a.km ?? 1e9) - (b.km ?? 1e9) || byDate(a, b),
    preco: (a, b) => (a.priceMin ?? 1e9) - (b.priceMin ?? 1e9) || byDate(a, b),
  };
  return out.sort(sorters[f.sort] ?? byDate);
}

/**
 * Query do /agenda.ics a partir dos filtros que fazem sentido numa agenda
 * assinada (cidade, vibe, preço, favoritos). Data relativa ("hoje") não entra.
 */
export function icsQuery(f, favs) {
  const p = new URLSearchParams();
  if (f.onlyFav) p.set("ids", [...favs].join(","));
  if (f.cities.length) p.set("cidade", f.cities.join(","));
  if (f.cats.length) p.set("cat", f.cats.join(","));
  if (f.price !== "qualquer") {
    p.set("preco", f.price);
    if (f.unknownPrice) p.set("semPreco", "1");
  }
  return p.toString();
}

/**
 * Ordem do bloco "Hoje": favorito, depois o que ainda vai começar (de noite
 * primeiro, a partir das 17h), com capa e novo no radar ganhando desempate.
 */
export function todayPicks(items, today, favs, hour) {
  const score = (it) => {
    const hh = it.time ? Number(it.time.slice(0, 2)) : null;
    return (
      (favs.has(it.id) ? 8 : 0) +
      (it.status === "esgotado" ? -20 : 0) +
      (hh === null ? 1 : hh >= hour ? 3 : 0) +
      (hh !== null && hh >= 17 ? 2 : 0) +
      (/^https?:\/\//i.test(it.image ?? "") ? 1 : 0) +
      (it.isNew ? 1 : 0)
    );
  };
  return items
    .filter(
      (it) =>
        it.kind === "evento" &&
        // Cancelado não é rolê de hoje; esgotado fica, mas no fim.
        it.status !== "cancelado" &&
        it.date &&
        it.date <= today &&
        (it.endDate ?? it.date) >= today,
    )
    .map((it) => ({ it, s: score(it) }))
    .sort(
      (a, b) =>
        b.s - a.s || (a.it.time ?? "99").localeCompare(b.it.time ?? "99"),
    )
    .map((x) => x.it);
}

/** Busca/filtro atual vira alerta no bot: /start alerta_<base64url>. */
export function alertPayload(f) {
  const term = f.q.trim();
  const city = f.cities.length === 1 ? f.cities[0] : "";
  const cat = f.cats.length === 1 ? f.cats[0] : "";
  if (!term && !city && !cat) return null;
  const enc = (t) => {
    const bytes = new TextEncoder().encode([t, city, cat].join("\t"));
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };
  let t = term;
  let out = enc(t);
  while (`alerta_${out}`.length > 64 && t) {
    t = Array.from(t).slice(0, -1).join("");
    out = enc(t);
  }
  return `alerta_${out}`.length <= 64 ? `alerta_${out}` : null;
}

/**
 * Slug do local para o link /local/<slug>: "Teatro Exemplo" em "Ribeirão
 * Preto" vira "teatro-exemplo-ribeirao-preto". Igual ao `venueSlug` do
 * servidor (src/web/catalog.ts): os dois lados acham o mesmo lugar.
 */
export function venueSlug(venue, city) {
  return [venue, city]
    .filter(Boolean)
    .join(" ")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

/** Rolês (eventos e filmes) de um local, por data. Lugar fixo não entra. */
export function venueItems(items, slug) {
  return items
    .filter(
      (it) =>
        it.kind !== "lugar" &&
        it.venue &&
        it.date &&
        venueSlug(it.venue, it.city) === slug,
    )
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        (a.time ?? "99").localeCompare(b.time ?? "99"),
    );
}

/** Até quantos dias à frente um "parecido" ainda serve de alternativa. */
export const SIMILAR_DAYS = 14;

/**
 * "Também pode curtir": até `n` eventos da mesma categoria nos próximos 14
 * dias, à venda (sem esgotado nem cancelado), primeiro do mesmo local, depois
 * da mesma cidade, depois o resto; no empate, a data mais próxima.
 */
export function similarItems(it, items, today, n = 3) {
  if (it.kind !== "evento" || !it.category) return [];
  const ate = addDays(today, SIMILAR_DAYS);
  const sameVenue = (x) =>
    it.venue &&
    x.venue &&
    venueSlug(x.venue, x.city) === venueSlug(it.venue, it.city);
  const rank = (x) => (sameVenue(x) ? 0 : x.city && x.city === it.city ? 1 : 2);
  return items
    .filter(
      (x) =>
        x.kind === "evento" &&
        x.id !== it.id &&
        x.title !== it.title &&
        x.category === it.category &&
        x.date &&
        x.date >= today &&
        x.date <= ate &&
        x.status !== "esgotado" &&
        x.status !== "cancelado",
    )
    .map((x) => ({ it: x, why: rank(x) }))
    .sort(
      (a, b) =>
        a.why - b.why ||
        a.it.date.localeCompare(b.it.date) ||
        (a.it.time ?? "99").localeCompare(b.it.time ?? "99"),
    )
    .slice(0, n);
}
