import {
  applyFilters,
  covers,
  enrich,
  fetchCatalog,
  toItems,
  weekendDays,
} from "./data.js";
import { initDetail, openDetail } from "./detail.js";
import { renderFilters } from "./filters.js";
import { listable, openList, sendList } from "./lists.js";
import {
  emit,
  readHash,
  setPlay,
  setView,
  state,
  subscribe,
  VIEWS,
} from "./state.js";
import { h, store, toast } from "./util.js";
import { openVenue } from "./venue.js";
import { resetDuel } from "./views/duel.js";
import { dayStrip, renderExplore } from "./views/explore.js";
import { renderMap } from "./views/map.js";
import { renderPlay } from "./views/play.js";

const RENDER = {
  explorar: renderExplore,
  mapa: renderMap,
  decide: renderPlay,
};
const REFRESH_MS = 30 * 60 * 1000;
const $ = (id) => document.getElementById(id);

// Mostra o fade só enquanto ainda há aba além da borda direita.
function markTabsScroll() {
  const t = $("tabs");
  t.classList.toggle(
    "more-right",
    t.scrollLeft + t.clientWidth < t.scrollWidth - 4,
  );
}
$("tabs").addEventListener("scroll", markTabsScroll, { passive: true });
// Girar o celular pode caber todas as abas: sem overflow, a pista some.
window.addEventListener("resize", markTabsScroll);

function renderTabs() {
  $("tabs").replaceChildren(
    ...VIEWS.map((v) =>
      h(
        "button",
        {
          type: "button",
          role: "tab",
          id: `tab-${v.id}`,
          class: "tab",
          "aria-selected": state.view === v.id ? "true" : "false",
          "aria-controls": "view",
          tabindex: state.view === v.id ? 0 : -1,
          onclick: () => setView(v.id),
        },
        h("span", { "aria-hidden": "true" }, v.emoji),
        ` ${v.label}`,
      ),
    ),
  );
  markTabsScroll();
  $("view").setAttribute("aria-labelledby", `tab-${state.view}`);
  // Título da aba acompanha a tela aberta (histórico e compartilhamento).
  document.title = `Rolê Radar — ${VIEWS.find((v) => v.id === state.view)?.label ?? "Explorar"}`;
}

// Setas trocam de aba (padrão WAI-ARIA de tablist).
$("tabs").addEventListener("keydown", (e) => {
  if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
  const i = VIEWS.findIndex((v) => v.id === state.view);
  const next =
    VIEWS[(i + (e.key === "ArrowRight" ? 1 : VIEWS.length - 1)) % VIEWS.length];
  setView(next.id);
  $(`tab-${next.id}`).focus();
});

function renderStats(visible) {
  const today = state.catalog.today;
  const ev = state.items.filter((it) => it.kind === "evento");
  const wknd = weekendDays(today);
  const stat = (n, label) =>
    h("li", { class: "stat" }, h("b", {}, n), h("span", {}, label));
  $("stats").replaceChildren(
    stat(ev.length, ev.length === 1 ? "rolê" : "rolês"),
    stat(ev.filter((it) => it.date === today).length, "hoje"),
    // Mesmo recorte do filtro "fds": exposição em cartaz desde segunda também conta.
    stat(ev.filter((it) => covers(it, wknd[0], wknd.at(-1))).length, "no fds"),
    stat(ev.filter((it) => it.priceMin === 0).length, "grátis"),
    stat(ev.filter((it) => it.isNew).length, "novos"),
    stat(visible, "no filtro"),
  );
  // Horário da coleta é de Franca: sem timeZone, quem está fora de UTC-3 lia outra hora.
  const at = new Date(state.catalog.generatedAt).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Sao_Paulo",
  });
  const nHoje = ev.filter((it) => it.date === today).length;
  const nGratis = ev.filter((it) => it.priceMin === 0).length;
  $("updated").replaceChildren(
    `atualizado às ${at}`,
    h(
      "span",
      { class: "region-label" },
      " · Franca, Ribeirão e região (até 100 km)",
    ),
    // No celular os contadores saem da topbar e viram esta linha: o primeiro
    // rolê sobe para a primeira tela.
    h(
      "span",
      { class: "mobile-sum" },
      ` · ${ev.length} ${ev.length === 1 ? "rolê" : "rolês"} · ${nHoje} hoje · ${nGratis} grátis`,
    ),
  );
  // Região viva só com a contagem: anunciar a página inteira a cada render era ruído.
  $("count").textContent =
    `${visible} ${visible === 1 ? "rolê" : "rolês"} no filtro`;
}

function renderDock() {
  const favs = state.items.filter((it) => state.favs.has(it.id));
  const dock = $("dock");
  dock.hidden = !favs.length;
  if (!favs.length) return;
  dock.replaceChildren(
    h("span", { class: "dock-label" }, `⭐ ${favs.length}`),
    h(
      "div",
      { class: "dock-list" },
      favs
        .slice(0, 12)
        .map((it) =>
          h(
            "button",
            { type: "button", class: "chip", onclick: () => openDetail(it) },
            it.title,
          ),
        ),
    ),
    // replaceChildren(null) vira o texto "null": o botão entra como lista, vazia se não couber.
    ...(listable(favs).length
      ? [
          h(
            "button",
            {
              type: "button",
              class: "btn small",
              onclick: () => sendList(favs),
            },
            "📨 Mandar para a galera",
          ),
        ]
      : []),
    ...(favs.length >= 2
      ? [
          h(
            "button",
            {
              type: "button",
              class: "btn primary small",
              onclick: () => {
                resetDuel();
                state.view = "decide";
                setPlay("duelo");
              },
            },
            "⚔️ Duelar favoritos",
          ),
        ]
      : []),
  );
}

let lastFilters = "";
function render() {
  if (!state.catalog) return;
  const focusId = document.activeElement?.id;
  const focusKey = document.activeElement?.dataset?.focus;
  const caret = document.activeElement?.selectionStart;
  const visible = applyFilters(
    state.items,
    state.filters,
    state.catalog.today,
    state.favs,
  );
  const key = JSON.stringify(state.filters);
  if (key !== lastFilters) resetDuel();
  lastFilters = key;
  renderTabs();
  renderStats(visible.length);
  renderFilters($("filters"), visible.length);
  // A faixa conta com todos os filtros menos a data: mostra o que cada dia tem.
  $("days").replaceChildren(
    dayStrip(
      applyFilters(
        state.items,
        { ...state.filters, day: "", when: "tudo" },
        state.catalog.today,
        state.favs,
      ),
      state.catalog.today,
    ),
  );
  RENDER[state.view]($("view"), visible);
  renderDock();
  // Painéis são redesenhados inteiros: devolve o foco (e o cursor da busca).
  // Botão sem id volta pela chave data-focus, que é estável entre renders.
  const el =
    (focusId && $(focusId)) ||
    (focusKey &&
      document.querySelector(`[data-focus="${CSS.escape(focusKey)}"]`));
  if (el && el !== document.activeElement) {
    el.focus({ preventScroll: true });
    if (typeof caret === "number" && el.setSelectionRange)
      el.setSelectionRange(caret, caret);
  }
}

async function load() {
  try {
    state.catalog = await fetchCatalog();
    state.origin ??= state.catalog.origin;
    state.items = enrich(
      toItems(state.catalog),
      state.origin,
      state.catalog.today,
    );
    render();
  } catch (err) {
    if (!state.catalog)
      $("view").replaceChildren(
        h(
          "p",
          { class: "glass pad center" },
          "Não consegui carregar os rolês agora. ",
          h(
            "button",
            { type: "button", class: "btn", onclick: load },
            "Tentar de novo",
          ),
        ),
      );
    if (!state.catalog) $("updated").textContent = "não foi possível carregar";
    console.error(err);
  }
}

$("locate").addEventListener("click", () => {
  const btn = $("locate");
  if (btn.getAttribute("aria-pressed") === "true") {
    state.origin = state.catalog.origin;
    btn.setAttribute("aria-pressed", "false");
    enrich(state.items, state.origin, state.catalog.today);
    return emit();
  }
  if (!navigator.geolocation)
    return toast("Seu navegador não passa localização.");
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      state.origin = {
        name: "Você",
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
      };
      btn.setAttribute("aria-pressed", "true");
      enrich(state.items, state.origin, state.catalog.today);
      emit();
      toast("Radar centrado em você 📍");
    },
    () => toast("Sem permissão de localização — seguimos do centro de Franca."),
    { timeout: 10000 },
  );
});

$("share").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    toast("Link com seus filtros copiado!");
  } catch {
    toast(location.href);
  }
});

// Tema: theme.js já aplicou o salvo (ou o do sistema); o botão alterna e grava.
function paintThemeBtn() {
  const light = document.documentElement.dataset.theme === "light";
  $("theme").textContent = light ? "☀️" : "🌙";
  $("theme").setAttribute("aria-label", light ? "Tema escuro" : "Tema claro");
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", light ? "#f4f5fb" : "#070914");
}
$("theme").addEventListener("click", () => {
  const next =
    document.documentElement.dataset.theme === "light" ? "dark" : "light";
  document.documentElement.dataset.theme = next;
  store.set("rr:theme", next);
  paintThemeBtn();
});
paintThemeBtn();

// PWA: instala na tela inicial e abre a última lista sem internet.
if ("serviceWorker" in navigator)
  navigator.serviceWorker
    .register("/sw.js")
    .catch((err) => console.warn("service worker:", err));

$("toggle-filters").addEventListener("click", () => {
  const open = $("filters").classList.toggle("open");
  $("toggle-filters").setAttribute("aria-expanded", String(open));
});

// /e/<id> é o link próprio do evento (prévia com pôster no WhatsApp); #item= é o formato antigo.
const itemFromPath = /^\/e\/([a-f0-9]{8,64})\/?$/i.exec(location.pathname)?.[1];
// /l/<código> é a lista que alguém mandou para o grupo: abre para votar.
const listFromPath = /^\/l\/([a-z0-9]{8})\/?$/.exec(location.pathname)?.[1];
// /local/<slug> é a página de um lugar: todos os rolês marcados lá.
const venueFromPath = /^\/local\/([a-z0-9-]{1,80})\/?$/.exec(
  location.pathname,
)?.[1];
const itemFromHash =
  itemFromPath ?? new URLSearchParams(location.hash.slice(1)).get("item");
readHash();
initDetail();
subscribe(render);
await load();
if (itemFromHash) {
  const it = state.items.find((x) => x.id === itemFromHash);
  if (it) openDetail(it);
  // Rolê que já passou: o link abre o app normal, na raiz.
  else if (itemFromPath) history.replaceState(null, "", `/${location.hash}`);
}
if (listFromPath) openList(listFromPath);
if (venueFromPath) openVenue(venueFromPath);
// O CronJob atualiza o banco 1x/dia; aba aberta pega a novidade sozinha.
setInterval(() => {
  if (document.visibilityState === "visible") load();
}, REFRESH_MS);
