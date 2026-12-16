import { alertPayload, venueItems, venueSlug } from "./data.js";
import { openDetail, openSheet } from "./detail.js";
import { DEFAULT_FILTERS, state } from "./state.js";
import { fmtPrice, h, humanDay, STATUS, toast } from "./util.js";

export const venueUrl = (it) =>
  `${location.origin}/local/${venueSlug(it.venue, it.city)}`;

/** Botão "me avisa" com o local já na busca e a cidade como filtro. */
function alertLink(venue, city) {
  const bot = state.catalog?.botUsername;
  const payload = alertPayload({
    ...DEFAULT_FILTERS,
    q: venue,
    cities: city ? [city] : [],
  });
  if (!bot || !payload) return null;
  return h(
    "a",
    {
      class: "btn primary",
      href: `https://t.me/${encodeURIComponent(bot)}?start=${payload}`,
      target: "_blank",
      rel: "noopener noreferrer",
    },
    "🔔 Me avisa quando tiver rolê aqui",
  );
}

/**
 * Página do local (/local/<slug>) no painel lateral: os próximos rolês de lá,
 * como chegar, alerta no bot e um link próprio para mandar no grupo.
 */
export function openVenue(slug) {
  const evs = venueItems(state.items, slug);
  if (!evs.length) {
    toast("Nada marcado nesse lugar por enquanto.");
    if (location.pathname.startsWith("/local/"))
      history.replaceState(null, "", `/${location.hash}`);
    return false;
  }
  const first = evs[0];
  const address = evs.find((e) => e.address)?.address ?? null;
  const pin = evs.find((e) => e.pin && !e.pin.approx)?.pin ?? null;
  const today = state.catalog.today;
  const url = venueUrl(first);
  const maps = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    pin
      ? `${pin.lat},${pin.lng}`
      : [first.venue, address, first.city, "SP"].filter(Boolean).join(", "),
  )}`;
  openSheet([
    h("h2", { id: "drawer-title" }, `📍 ${first.venue}`),
    h(
      "p",
      { class: "muted" },
      [address, first.city].filter(Boolean).join(" · "),
      h("br"),
      `${evs.length} ${evs.length === 1 ? "rolê marcado" : "rolês marcados"}`,
    ),
    h(
      "section",
      { class: "near", "aria-labelledby": "venue-list" },
      h("h3", { id: "venue-list" }, "Vai rolar aqui"),
      h(
        "ul",
        {},
        evs.map((it) =>
          h(
            "li",
            {},
            h(
              "button",
              {
                type: "button",
                class: "near-item wide",
                onclick: () => openDetail(it),
              },
              h("b", {}, humanDay(it.date, today)),
              h(
                "span",
                {},
                it.title,
                h(
                  "small",
                  { class: "muted" },
                  [it.time, STATUS[it.status]?.badge, fmtPrice(it)]
                    .filter(Boolean)
                    .join(" · "),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
    h(
      "div",
      { class: "actions" },
      alertLink(first.venue, first.city),
      h(
        "a",
        {
          class: "btn",
          href: maps,
          target: "_blank",
          rel: "noopener noreferrer",
        },
        "🚗 Como chegar",
      ),
      h(
        "button",
        {
          type: "button",
          class: "btn",
          onclick: async () => {
            const text = `${first.venue}: ${evs.length} ${evs.length === 1 ? "rolê" : "rolês"} no Rolê Radar`;
            try {
              if (navigator.share)
                await navigator.share({ title: first.venue, text, url });
              else {
                await navigator.clipboard.writeText(`${text}\n${url}`);
                toast("Link copiado!");
              }
            } catch {
              // usuário cancelou o share nativo
            }
          },
        },
        "📤 Compartilhar",
      ),
    ),
  ]);
  // A barra de endereço mostra o link do local: dá para copiar dali também.
  const path = `/local/${slug}`;
  if (location.pathname !== path)
    history.replaceState(null, "", `${path}${location.hash}`);
  return true;
}
