import { similarItems, venueSlug } from "./data.js";
import { state, toggleFav } from "./state.js";
import {
  CATS,
  distanceKm,
  eventUrl,
  fmtAge,
  fmtKm,
  fmtPrice,
  fmtWeather,
  h,
  humanDay,
  KINDS,
  link,
  RAIN_ALERT,
  relDays,
  STATUS,
  safeUrl,
  toast,
} from "./util.js";
import { openVenue } from "./venue.js";

let lastFocus = null;
let current = null;

const mapsDir = (it) =>
  it.mapsUrl ||
  // Rua e número levam ao lugar; o pino pode ser só o centro geocodificado.
  (it.address
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent([it.address, it.city].filter(Boolean).join(", "))}`
    : null) ||
  (it.venue || it.pin
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(it.pin && !it.pin.approx ? `${it.pin.lat},${it.pin.lng}` : `${it.venue ?? ""}, ${it.city ?? ""}, SP`)}`
    : null);

/** Abre o bot com /start lembrar_<id>: ele avisa na véspera. Só eventos. */
export function reminderUrl(it, bot = state.catalog?.botUsername) {
  if (!bot || it.kind !== "evento" || !/^[a-f0-9]{8,64}$/i.test(it.id))
    return null;
  return `https://t.me/${encodeURIComponent(bot)}?start=lembrar_${it.id}`;
}

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Minutos até o término que a bilheteria informa, já no dia seguinte quando
 * vira a noite ("22:00" a "04:00" = 6 h). Mesma regra do .ics (src/web/ics.ts):
 * "00:00" costuma ser campo vazio, e virada de mais de 12 h é dado trocado.
 */
function durationMin(it) {
  const chute = 180;
  if (it.endDate || it.endTime === "00:00" || !HORA.test(it.endTime ?? ""))
    return chute;
  const min = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const dur = min(it.endTime) - min(it.time);
  if (dur > 0) return dur;
  return dur < 0 && dur + 1440 <= 720 ? dur + 1440 : chute;
}

/** Link "adicionar ao Google Agenda" (sem OAuth: é só um template de URL). */
export function calendarUrl(it) {
  // Cancelado não vai para a agenda (o Telegram já esconde o botão).
  if (!it.date || it.status === "cancelado") return null;
  const d = it.date.replaceAll("-", "");
  const last = it.endDate && it.endDate > it.date ? it.endDate : it.date;
  let dates = `${d}/${d}`;
  if (HORA.test(it.time ?? "")) {
    // Evento de vários dias com horário termina no último dia, não no primeiro.
    const end = new Date(
      Date.parse(`${last}T${it.time}:00Z`) + durationMin(it) * 60_000,
    );
    const fim = end.toISOString().slice(0, 19).replace(/[-:]/g, "");
    dates = `${d}T${it.time.replace(":", "")}00/${fim}`;
  } else if (last > it.date) {
    // Fim de dia inteiro é exclusivo: o último dia entra com +1.
    const fim = new Date(`${last}T00:00:00Z`);
    fim.setUTCDate(fim.getUTCDate() + 1);
    dates = `${d}/${fim.toISOString().slice(0, 10).replaceAll("-", "")}`;
  }
  const p = new URLSearchParams({
    action: "TEMPLATE",
    text: it.title,
    dates,
    ctz: "America/Sao_Paulo",
    location: [it.venue, it.city].filter(Boolean).join(", "),
    details: safeUrl(it.link) ?? "",
  });
  return `https://calendar.google.com/calendar/render?${p}`;
}

/** Raio do "antes do rolê, perto dali": dá para ir a pé. */
const NEAR_KM = 1.5;

/**
 * Bares, restaurantes e cafés (lugares fixos de "comer & beber") perto do
 * local do evento. Só com endereço geocodificado: o centro da cidade daria
 * uma lista que não tem nada a ver com o rolê.
 */
export function nearbyFood(it, items) {
  if (it.kind !== "evento" || !it.pin || it.pin.approx) return [];
  return items
    .filter(
      (x) =>
        x.kind === "lugar" &&
        x.category === "gastronomia" &&
        x.pin &&
        !x.pin.approx,
    )
    .map((x) => ({ it: x, km: distanceKm(it.pin, x.pin) }))
    .filter((x) => x.km <= NEAR_KM)
    .sort((a, b) => a.km - b.km)
    .slice(0, 3);
}

async function share(it) {
  const url = eventUrl(it);
  const text = `${it.title}${it.date ? ` — ${humanDay(it.date, state.catalog.today)}` : ""}`;
  try {
    if (navigator.share) await navigator.share({ title: it.title, text, url });
    else {
      await navigator.clipboard.writeText(`${text}\n${url}`);
      toast("Link copiado!");
    }
  } catch {
    // usuário cancelou o share nativo
  }
}

/** `keepFocus`: ao favoritar, o painel é refeito; o foco volta ao botão, não ao ✕. */
export function openDetail(it, { keepFocus = false } = {}) {
  const drawer = document.getElementById("drawer");
  const backdrop = document.getElementById("backdrop");
  if (!current) lastFocus = document.activeElement;
  current = it;
  const cat = CATS[it.category] ?? CATS.outros;
  const img = safeUrl(it.image);
  const fav = state.favs.has(it.id);
  // Término só em evento de um dia: em festival, "até 05:00" seria de qual dia?
  const ate =
    it.time && it.endTime && !it.endDate && it.endTime !== "00:00"
      ? ` até ${it.endTime}`
      : "";
  const when = it.date
    ? `${humanDay(it.date, state.catalog.today)}${it.endDate ? ` até ${humanDay(it.endDate, state.catalog.today)}` : ""}${it.time ? ` às ${it.time}${ate}` : ""} (${relDays(it.date, state.catalog.today)})`
    : "Sempre aberto — é só chegar";
  const st = STATUS[it.status];
  const soldOut = it.status === "esgotado" || it.status === "cancelado";
  const idade = fmtAge(it.ageRating);

  const close = h(
    "button",
    {
      type: "button",
      class: "icon-btn close",
      "aria-label": "Fechar",
      onclick: closeDetail,
    },
    "✕",
  );
  drawer.replaceChildren(
    h(
      "div",
      { class: "drawer-hero", style: { "--cat": cat.color } },
      img
        ? [
            // Fundo ambiente desfocado (ver .hero-bg): mesma URL, sem custo de rede extra.
            h("img", {
              class: "hero-bg",
              src: img,
              alt: "",
              "aria-hidden": "true",
              loading: "eager",
              decoding: "async",
              referrerpolicy: "no-referrer",
              onerror: (e) => e.target.remove(),
            }),
            h("img", {
              src: img,
              alt: "",
              width: 1200,
              height: 630,
              // É a imagem principal da tela aberta: eager, não lazy.
              loading: "eager",
              fetchpriority: "high",
              decoding: "async",
              referrerpolicy: "no-referrer",
              onerror: (e) => e.target.remove(),
            }),
          ]
        : h("span", { class: "hero-emoji", "aria-hidden": "true" }, cat.emoji),
      close,
    ),
    h(
      "div",
      { class: "drawer-body" },
      h(
        "div",
        { class: "chips" },
        h(
          "span",
          { class: "pill", style: { "--cat": cat.color } },
          `${cat.emoji} ${cat.label}`,
        ),
        h(
          "span",
          { class: "pill" },
          `${KINDS[it.kind].emoji} ${KINDS[it.kind].label}`,
        ),
        it.daily ? h("span", { class: "pill hot" }, "✨ dica do dia") : null,
      ),
      st
        ? h("p", { class: `status-note ${st.cls}`, role: "note" }, st.note)
        : null,
      // Esgotado ou cancelado: as alternativas vêm antes de tudo.
      soldOut ? similarBlock(it) : null,
      h("h2", { id: "drawer-title" }, it.title),
      h(
        "dl",
        { class: "facts" },
        h("dt", {}, "📆 Quando"),
        h("dd", {}, when),
        it.venue || it.city
          ? [
              h("dt", {}, "📍 Onde"),
              h(
                "dd",
                {},
                it.venue && it.kind !== "lugar"
                  ? h(
                      "button",
                      {
                        type: "button",
                        class: "link-btn",
                        title: "Ver tudo o que vai rolar nesse lugar",
                        onclick: () => openVenue(venueSlug(it.venue, it.city)),
                      },
                      `${[it.venue, it.city].filter(Boolean).join(" · ")} ›`,
                    )
                  : [it.venue, it.city].filter(Boolean).join(" · "),
              ),
            ]
          : null,
        it.address
          ? [h("dt", {}, "🗺️ Endereço"), h("dd", {}, it.address)]
          : null,
        idade ? [h("dt", {}, "🪪 Idade"), h("dd", {}, idade)] : null,
        it.km !== null
          ? [
              h("dt", {}, "🧭 Distância"),
              h(
                "dd",
                {},
                `${fmtKm(it.km)} de ${state.origin.name}${it.pin?.approx ? " (aprox., centro da cidade)" : ""}`,
              ),
            ]
          : null,
        fmtPrice(it)
          ? [
              h("dt", {}, "💰 Preço"),
              h(
                "dd",
                {},
                fmtPrice(it),
                it.priceUpFrom
                  ? h(
                      "span",
                      { class: "up-note" },
                      ` ↑ subiu de ${fmtMoney(it.priceUpFrom)}`,
                    )
                  : null,
              ),
            ]
          : null,
        it.weather
          ? [
              h("dt", {}, "🌡️ Tempo"),
              h(
                "dd",
                {},
                `${fmtWeather(it.weather)} (previsão para ${humanDay(it.date < state.catalog.today ? state.catalog.today : it.date, state.catalog.today).toLowerCase()})`,
              ),
            ]
          : null,
      ),
      it.weather?.chuva >= RAIN_ALERT
        ? h(
            "p",
            { class: "rain-note" },
            "☔ Boa chance de chuva nesse dia. Se for ao ar livre, confira com o organizador ou leve capa.",
          )
        : null,
      it.description ? h("p", { class: "desc" }, it.description) : null,
      offersBlock(it),
      nearBlock(it),
      soldOut ? null : similarBlock(it),
      h(
        "div",
        { class: "actions" },
        link(it.link, "🎟️ Ingressos / detalhes", "btn primary"),
        link(it.trailer, "▶️ Trailer"),
        link(mapsDir(it), "🚗 Como chegar"),
        link(calendarUrl(it), "🗓️ Pôr na agenda"),
        it.status === "cancelado"
          ? null
          : link(reminderUrl(it), "🔔 Lembrar no Telegram"),
        h(
          "button",
          {
            type: "button",
            class: "btn",
            "aria-pressed": fav ? "true" : "false",
            "data-fav": "",
            onclick: () => {
              toggleFav(it.id);
              openDetail(it, { keepFocus: true });
            },
          },
          fav ? "⭐ Favorito" : "☆ Favoritar",
        ),
        h(
          "button",
          { type: "button", class: "btn", onclick: () => share(it) },
          "📤 Compartilhar",
        ),
      ),
    ),
  );
  drawer.hidden = false;
  backdrop.hidden = false;
  setPageInert(true);
  requestAnimationFrame(() => drawer.classList.add("open"));
  (keepFocus ? drawer.querySelector("[data-fav]") : close).focus();
}

/**
 * Abre o mesmo painel lateral com outro conteúdo (a lista da galera). O
 * conteúdo precisa de um título com id "drawer-title".
 */
export function openSheet(children) {
  const drawer = document.getElementById("drawer");
  const backdrop = document.getElementById("backdrop");
  if (!current) lastFocus = document.activeElement;
  current = { id: null };
  const close = h(
    "button",
    {
      type: "button",
      class: "icon-btn close",
      "aria-label": "Fechar",
      onclick: closeDetail,
    },
    "✕",
  );
  drawer.replaceChildren(
    h("div", { class: "drawer-body sheet" }, close, children),
  );
  drawer.hidden = false;
  backdrop.hidden = false;
  setPageInert(true);
  requestAnimationFrame(() => drawer.classList.add("open"));
  return drawer;
}

const fmtMoney = (n) =>
  n === 0
    ? "grátis"
    : `R$ ${Number.isInteger(n) ? n : n.toFixed(2).replace(".", ",")}`;

/** "Onde comprar": cada bilheteria com o seu preço, a mais barata primeiro. */
function offersBlock(it) {
  const offers = (it.offers ?? []).filter((o) => safeUrl(o.link));
  if (offers.length < 2) return null;
  return h(
    "section",
    { class: "near offers", "aria-labelledby": "offers-title" },
    h("h3", { id: "offers-title" }, "🎟️ Onde comprar"),
    h(
      "ul",
      {},
      offers.map((o, i) =>
        h(
          "li",
          {},
          h(
            "a",
            {
              class: `near-item wide${i === 0 && o.priceMin !== null ? " best" : ""}`,
              href: safeUrl(o.link),
              target: "_blank",
              rel: "noopener noreferrer",
            },
            h("b", {}, o.priceMin !== null ? fmtMoney(o.priceMin) : "—"),
            h(
              "span",
              {},
              o.store,
              i === 0 && o.priceMin !== null
                ? h("small", { class: "muted" }, "menor preço")
                : null,
            ),
          ),
        ),
      ),
    ),
  );
}

/** "Também pode curtir": mesma categoria, à venda, nos próximos 14 dias. */
function similarBlock(it) {
  const sims = similarItems(it, state.items, state.catalog.today);
  if (!sims.length) return null;
  const cat = CATS[it.category] ?? CATS.outros;
  const why = ["mesmo lugar", "mesma cidade", null];
  return h(
    "section",
    { class: "near similar", "aria-labelledby": "similar-title" },
    h(
      "h3",
      { id: "similar-title" },
      `${cat.emoji} ${it.status === "esgotado" ? "Esgotou? Tem estes" : it.status === "cancelado" ? "No lugar dele" : "Também pode curtir"}`,
    ),
    h(
      "ul",
      {},
      sims.map(({ it: x, why: w }) =>
        h(
          "li",
          {},
          h(
            "button",
            {
              type: "button",
              class: "near-item wide",
              onclick: () => openDetail(x),
            },
            h("b", {}, humanDay(x.date, state.catalog.today)),
            h(
              "span",
              {},
              x.title,
              h(
                "small",
                { class: "muted" },
                [why[w], x.time, w === 0 ? null : x.venue, fmtPrice(x)]
                  .filter(Boolean)
                  .join(" · "),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

function nearBlock(it) {
  const near = nearbyFood(it, state.items);
  if (!near.length) return null;
  return h(
    "section",
    { class: "near", "aria-labelledby": "near-title" },
    h("h3", { id: "near-title" }, "🍻 Antes do rolê, perto dali"),
    h(
      "ul",
      {},
      near.map(({ it: spot, km }) =>
        h(
          "li",
          {},
          h(
            "button",
            {
              type: "button",
              class: "near-item",
              onclick: () => openDetail(spot),
            },
            h("b", {}, fmtKm(km)),
            h("span", {}, spot.title),
          ),
        ),
      ),
    ),
  );
}

// Diálogo modal: o resto da página sai da árvore de foco e da leitura de tela.
function setPageInert(on) {
  for (const el of document.body.children) {
    if (["drawer", "backdrop", "toast"].includes(el.id)) continue;
    el.inert = on;
  }
}

export function closeDetail() {
  const drawer = document.getElementById("drawer");
  drawer.classList.remove("open");
  drawer.hidden = true;
  document.getElementById("backdrop").hidden = true;
  setPageInert(false);
  // Link próprio (/e/<id>) volta para a raiz ao fechar: o filtro compartilhado
  // depois não pode reabrir este rolê.
  if (
    location.pathname.startsWith("/e/") ||
    location.pathname.startsWith("/l/") ||
    location.pathname.startsWith("/local/")
  )
    history.replaceState(null, "", `/${location.hash}`);
  const id = current?.id;
  current = null;
  // Favoritar refaz a lista e tira o card de origem do DOM: foca o card novo.
  const alvo = lastFocus?.isConnected
    ? lastFocus
    : id && document.querySelector(`[data-id="${CSS.escape(id)}"]`);
  alvo?.focus?.();
}

export function initDetail() {
  document.getElementById("backdrop").addEventListener("click", closeDetail);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && current) closeDetail();
    // Foco preso no diálogo enquanto aberto.
    if (e.key === "Tab" && current) {
      const nodes = [
        ...document.getElementById("drawer").querySelectorAll("a[href],button"),
      ];
      const first = nodes[0];
      const last = nodes.at(-1);
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });
}
