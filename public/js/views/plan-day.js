import { nearbyFood, openDetail } from "../detail.js";
import { state } from "../state.js";
import {
  CATS,
  fmtKm,
  fmtWeather,
  h,
  link,
  RAIN_ALERT,
  safeUrl,
} from "../util.js";
import { travelMin } from "./plan-score.js";

export const reais = (n) =>
  `R$ ${n.toLocaleString("pt-BR", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;

/** Endereço completo > local + cidade > pino exato > centro da cidade. */
const stopPlace = (it) => {
  if (it.address) return [it.address, it.city].filter(Boolean).join(", ");
  if (it.venue) return [it.venue, it.city, "SP"].filter(Boolean).join(", ");
  if (it.pin && !it.pin.approx) return `${it.pin.lat},${it.pin.lng}`;
  return it.city ? `${it.city}, SP` : null;
};

/** Link do Google Maps com os rolês do dia na ordem do plano (até 10 paradas). */
export function dayRouteUrl(picks) {
  const route = picks
    .map((p) => stopPlace(p.it))
    .filter(Boolean)
    .slice(0, 10);
  if (!route.length) return null;
  const params = new URLSearchParams({ api: "1", travelmode: "driving" });
  if (route.length === 1) params.set("destination", route[0]);
  else {
    params.set("origin", route[0]);
    params.set("destination", route.at(-1));
    // Com três paradas, a do meio entra como waypoint.
    if (route.length > 2) params.set("waypoints", route.slice(1, -1).join("|"));
  }
  return `https://www.google.com/maps/dir/?${params}`;
}

/** ["Sexta-feira", "25/12"] */
const dayName = (iso) => {
  const d = new Date(`${iso}T12:00:00Z`);
  const f = (o) => d.toLocaleDateString("pt-BR", { ...o, timeZone: "UTC" });
  const nome = f({ weekday: "long" });
  return [
    nome[0].toUpperCase() + nome.slice(1),
    f({ day: "2-digit", month: "2-digit" }),
  ];
};

function pickRow(p, prev, day, onSwap, food) {
  const { it } = p;
  const cat = CATS[it.category] ?? CATS.outros;
  const min = prev ? travelMin(prev.it, it) : null;
  const img = safeUrl(it.image);
  return [
    min
      ? h(
          "li",
          { class: "plan-hop muted small" },
          `🚗 uns ${min} min até o próximo`,
        )
      : null,
    h(
      "li",
      { class: "plan-item", style: { "--cat": cat.color } },
      h(
        "p",
        { class: "plan-time" },
        h(
          "b",
          {},
          it.time ?? (it.endDate ? "durante o dia" : "horário a conferir"),
        ),
        it.time && it.endTime && it.endTime !== "00:00"
          ? h("small", { class: "muted" }, `até ${it.endTime}`)
          : null,
      ),
      h(
        "div",
        { class: "plan-card" },
        h(
          "button",
          {
            type: "button",
            class: "plan-open",
            "data-id": it.id,
            onclick: () => openDetail(it),
          },
          h(
            "span",
            { class: "plan-thumb", "aria-hidden": "true" },
            cat.emoji,
            img
              ? h("img", {
                  src: img,
                  alt: "",
                  width: 56,
                  height: 56,
                  loading: "lazy",
                  decoding: "async",
                  referrerpolicy: "no-referrer",
                  onerror: (e) => e.target.remove(),
                })
              : null,
          ),
          h(
            "span",
            { class: "plan-txt" },
            h("strong", {}, it.title),
            h(
              "small",
              { class: "muted" },
              [it.venue, it.city, it.km === null ? null : fmtKm(it.km)]
                .filter(Boolean)
                .join(" · "),
            ),
            h(
              "small",
              { class: "plan-price" },
              it.priceMin === 0
                ? "Grátis"
                : it.priceMin
                  ? reais(it.priceMin)
                  : it.price || "preço não informado",
            ),
          ),
        ),
        h(
          "button",
          {
            type: "button",
            class: "btn small ghost plan-swap",
            id: `plan-swap-${day}-${it.id}`,
            "aria-label": `Trocar ${it.title} por outro rolê`,
            onclick: () => onSwap(day, it.id),
          },
          "🔄 Trocar",
        ),
      ),
    ),
    food
      ? h(
          "li",
          { class: "plan-hop small" },
          h(
            "button",
            {
              type: "button",
              class: "link-btn",
              onclick: () => openDetail(food.it),
            },
            `🍻 Comer ou beber perto: ${food.it.title} (${fmtKm(food.km)})`,
          ),
        )
      : null,
  ];
}

/** Coluna de um dia: tempo, linha do horário e um lugar para comer perto. */
export function dayColumn(d, usedFood, onSwap) {
  const [semana, data] = dayName(d.day);
  // Um lugar por dia, no primeiro rolê com endereço certo, sem repetir no fim de semana.
  let food = null;
  const foodFor = (it) => {
    if (food) return null;
    food = nearbyFood(it, state.items).find((x) => !usedFood.has(x.it.id));
    if (food) usedFood.add(food.it.id);
    return food;
  };
  const route = dayRouteUrl(d.picks);
  return h(
    "section",
    { class: "plan-day glass pad", "aria-labelledby": `plan-${d.day}` },
    h(
      "div",
      { class: "plan-dayhead" },
      h("h3", { id: `plan-${d.day}` }, semana),
      h("span", { class: "pill" }, data),
      route ? link(route, "🗺️ Rota do dia", "btn small ghost plan-route") : null,
      d.weather
        ? h(
            "p",
            { class: "muted small" },
            `${fmtWeather(d.weather)} em ${d.city}`,
          )
        : null,
    ),
    d.weather?.chuva >= RAIN_ALERT
      ? h(
          "p",
          { class: "muted small" },
          "☔ Deve chover: rolê ao ar livre perdeu pontos.",
        )
      : null,
    d.picks.length
      ? h(
          "ol",
          { class: "plan-list" },
          d.picks.map((p, i) =>
            pickRow(p, d.picks[i - 1], d.day, onSwap, foodFor(p.it)),
          ),
        )
      : h(
          "p",
          { class: "muted center" },
          "🛋️ Dia livre: nada coube no pedido e no orçamento.",
        ),
  );
}
