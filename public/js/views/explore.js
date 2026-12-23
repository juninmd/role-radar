import {
  alertPayload,
  icsQuery,
  monthsAhead,
  todayPicks,
  weekendDays,
} from "../data.js";
import { openDetail } from "../detail.js";
import { setFilters, setLayout, setPlay, state, toggleFav } from "../state.js";
import {
  addDays,
  CATS,
  fmtKm,
  fmtPrice,
  fmtWeather,
  h,
  humanDay,
  safeUrl,
  weekday,
} from "../util.js";
import { card } from "./card.js";

const WD = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const MES = [
  "jan",
  "fev",
  "mar",
  "abr",
  "mai",
  "jun",
  "jul",
  "ago",
  "set",
  "out",
  "nov",
  "dez",
];
const STRIP_DAYS = 14;
const PAGE = 48;
let shown = PAGE;
let lastKey = "";

/** Miniatura da linha: foto do evento ou o degradê da categoria com o emoji. */
function thumb(it, cat) {
  const img = safeUrl(it.image);
  return h(
    "span",
    { class: "row-thumb", "aria-hidden": "true" },
    h("span", { class: "row-emoji" }, cat.emoji),
    img
      ? h("img", {
          src: img,
          alt: "",
          width: 152,
          height: 108,
          loading: "lazy",
          decoding: "async",
          referrerpolicy: "no-referrer",
          onerror: (e) => e.target.remove(),
        })
      : null,
  );
}

export function row(it) {
  const cat = CATS[it.category] ?? CATS.outros;
  const fav = state.favs.has(it.id);
  return h(
    "li",
    { class: "row", style: { "--cat": cat.color } },
    h(
      "span",
      { class: "row-time" },
      it.time ?? (it.kind === "filme" ? "🍿" : "—"),
    ),
    h(
      "button",
      {
        type: "button",
        class: "row-main",
        "data-id": it.id,
        onclick: () => openDetail(it),
      },
      thumb(it, cat),
      h(
        "span",
        { class: "row-text" },
        h(
          "span",
          { class: "row-title" },
          it.isNew ? h("span", { class: "badge new" }, "NOVO") : null,
          it.isNew ? " " : null,
          it.title,
        ),
        h(
          "span",
          { class: "row-meta muted" },
          [`${cat.emoji} ${cat.label}`, it.venue, it.city, fmtKm(it.km)]
            .filter(Boolean)
            .join(" · "),
        ),
      ),
    ),
    fmtPrice(it)
      ? h(
          "span",
          { class: `row-price${it.priceMin === 0 ? " free" : ""}` },
          fmtPrice(it),
        )
      : null,
    h(
      "button",
      {
        type: "button",
        class: "icon-btn",
        "data-focus": `fav:${it.id}`,
        "aria-pressed": fav ? "true" : "false",
        // Rótulo fixo: o estado já vai em aria-pressed (botão de alternância).
        "aria-label": `Favoritar ${it.title}`,
        onclick: () => toggleFav(it.id),
      },
      fav ? "⭐" : "☆",
    ),
  );
}

/**
 * Faixa de dias: o único controle de data. Calor = quantos rolês cada dia tem
 * com os outros filtros aplicados; tocar fixa o dia, tocar de novo solta.
 * `items` chega já filtrado por tudo, menos a data.
 */
export function dayStrip(items, today) {
  const f = state.filters;
  const days = Array.from({ length: STRIP_DAYS }, (_, i) => addDays(today, i));
  const count = (d) =>
    items.filter(
      (it) => it.date && it.date <= d && (it.endDate ?? it.date) >= d,
    ).length;
  const counts = days.map(count);
  const max = Math.max(1, ...counts);
  const tomorrow = addDays(today, 1);
  const wk = weekendDays(today);
  const nWk = items.filter(
    (it) => it.date && it.date <= wk.at(-1) && (it.endDate ?? it.date) >= wk[0],
  ).length;
  const isOn = (d) =>
    f.day === d ||
    (!f.day && f.when === "hoje" && d === today) ||
    (!f.day && f.when === "amanha" && d === tomorrow);
  const pill = (id, top, mid, bottom, pressed, onclick, extra = {}) =>
    h(
      "button",
      {
        type: "button",
        id,
        class: `daypill${extra.wknd ? " wknd" : ""}${extra.small ? " word" : ""}`,
        style: { "--heat": (extra.heat ?? 0).toFixed(2) },
        "aria-pressed": pressed ? "true" : "false",
        "aria-label": extra.label,
        onclick,
      },
      h("small", { "aria-hidden": "true" }, top),
      h("b", { "aria-hidden": "true" }, mid),
      h("i", { "aria-hidden": "true" }, bottom),
    );
  return h(
    "div",
    { class: "days glass", role: "group", "aria-label": "Escolher dia" },
    pill(
      "dia-todos",
      "todos",
      String(items.length),
      "rolês",
      !f.day && ["tudo", "7d", "30d"].includes(f.when),
      () => setFilters({ day: "", when: "tudo" }),
      { label: `Todos os dias: ${items.length} rolês` },
    ),
    pill(
      "dia-fds",
      "fim de",
      "semana",
      String(nWk),
      !f.day && f.when === "fds",
      () => setFilters({ day: "", when: f.when === "fds" ? "tudo" : "fds" }),
      { label: `Fim de semana: ${nWk} rolês`, wknd: true, small: true },
    ),
    days.map((d, i) => {
      const wd = weekday(d);
      const n = counts[i];
      return pill(
        `dia-${d}`,
        i === 0 ? "hoje" : WD[wd],
        d.slice(8),
        n ? String(n) : "–",
        isOn(d),
        () =>
          setFilters(
            isOn(d) ? { day: "", when: "tudo" } : { day: d, when: "tudo" },
          ),
        {
          heat: n / max,
          wknd: wd === 0 || wd === 5 || wd === 6,
          label: `${humanDay(d, today)}: ${n} rolê${n === 1 ? "" : "s"}`,
        },
      );
    }),
    // Dia escolhido no calendário, além da faixa: fica visível e marcado.
    f.day.length === 10 && !days.includes(f.day)
      ? (() => {
          const n = count(f.day);
          return pill(
            `dia-${f.day}`,
            WD[weekday(f.day)],
            f.day.slice(8),
            `${MES[+f.day.slice(5, 7) - 1]}${f.day.slice(0, 4) !== today.slice(0, 4) ? ` ${f.day.slice(2, 4)}` : ""}`,
            true,
            () => setFilters({ day: "", when: "tudo" }),
            {
              heat: Math.min(1, n / max),
              label: `${humanDay(f.day, today)}: ${n} rolê${n === 1 ? "" : "s"} (tocar solta o dia)`,
            },
          );
        })()
      : null,
    datePicker(today),
    // Meses à frente: navegar para o réveillon, o carnaval ou as férias sem
    // rolar a lista inteira.
    monthsAhead(items, today).map(({ month, n }) => {
      const nome = MES[+month.slice(5) - 1];
      const ano = month.slice(0, 4);
      const outroAno = ano !== today.slice(0, 4);
      return pill(
        `mes-${month}`,
        outroAno ? ano : "mês",
        nome,
        String(n),
        f.day === month,
        () =>
          setFilters(
            f.day === month
              ? { day: "", when: "tudo" }
              : { day: month, when: "tudo" },
          ),
        {
          small: true,
          label: `${nome}${outroAno ? ` de ${ano}` : ""}: ${n} rolê${n === 1 ? "" : "s"}`,
        },
      );
    }),
  );
}

/** "Outra data": calendário nativo para pular para qualquer dia futuro. */
function datePicker(today) {
  return h(
    "label",
    {
      class: "daypill word pick",
      title: "Escolher qualquer data futura",
    },
    h("small", { "aria-hidden": "true" }, "outra"),
    h("b", { "aria-hidden": "true" }, "📅"),
    h("i", { "aria-hidden": "true" }, "data"),
    h("input", {
      id: "dia-outro",
      type: "date",
      min: today,
      "aria-label": "Escolher outra data",
      // O input cobre o botão inteiro; no desktop o clique só abre o
      // calendário no ícone, então pede para abrir de qualquer ponto.
      onclick: (e) => {
        try {
          e.target.showPicker?.();
        } catch {}
      },
      onchange: (e) => {
        const v = e.target.value;
        if (/^\d{4}-\d{2}-\d{2}$/.test(v)) setFilters({ day: v, when: "tudo" });
      },
    }),
  );
}

function layoutBtn(id, label) {
  return h(
    "button",
    {
      type: "button",
      id: `fmt-${id}`,
      "aria-pressed": state.layout === id ? "true" : "false",
      onclick: () => setLayout(id),
    },
    label,
  );
}

function block(list) {
  return state.layout === "lista"
    ? h(
        "ul",
        { class: "rows" },
        list.map((it) => row(it)),
      )
    : h(
        "div",
        { class: "grid" },
        list.map((it) => card(it)),
      );
}

function icsLinks() {
  const q = icsQuery(state.filters, state.favs);
  const path = `/agenda.ics${q ? `?${q}` : ""}`;
  return [
    h(
      "a",
      { class: "btn small ghost", href: path, download: "role-radar.ics" },
      q ? "📅 Agenda do filtro (.ics)" : "📅 Baixar agenda (.ics)",
    ),
    // webcal:// abre o "assinar calendário": o app busca de novo sozinho.
    h(
      "a",
      {
        class: "btn small ghost",
        href: `webcal://${location.host}${path}`,
        title: "Assinar: o calendário atualiza sozinho",
      },
      "🔁 Assinar",
    ),
  ];
}

const NIGHT_FROM = 17;
const nowHour = () =>
  Number(
    new Date().toLocaleTimeString("en-GB", {
      hour: "2-digit",
      hour12: false,
      timeZone: "America/Sao_Paulo",
    }),
  );

/**
 * Primeira coisa da tela: os rolês de hoje num carrossel, com o tempo em
 * Franca. Só aparece na visão "todos os dias" ordenada por data, em cards:
 * com dia, busca ou lista escolhidos, a pessoa já sabe o que quer.
 */
function todayHero(items, today) {
  const f = state.filters;
  if (
    f.day ||
    f.when !== "tudo" ||
    f.q.trim() ||
    f.sort !== "data" ||
    state.layout !== "cards"
  )
    return null;
  const picks = todayPicks(items, today, state.favs, nowHour());
  if (!picks.length) return null;
  const night = nowHour() >= NIGHT_FROM;
  const tempo = fmtWeather(state.catalog.weatherToday);
  const sub = [
    tempo && `${tempo} em Franca`,
    `${picks.length} ${picks.length === 1 ? "rolê" : "rolês"}`,
  ]
    .filter(Boolean)
    .join(" · ");
  const el = h(
    "section",
    { class: "today-hero glass", "aria-labelledby": "today-title" },
    h(
      "div",
      { class: "today-head" },
      h("h2", { id: "today-title" }, night ? "Hoje à noite" : "Hoje"),
      h("p", { class: "muted small" }, sub),
    ),
    h(
      "div",
      { class: "rail", role: "list" },
      picks.map((it) => h("div", { role: "listitem" }, card(it))),
    ),
  );
  return { el, ids: new Set(picks.map((it) => it.id)) };
}

function alertLink() {
  const bot = state.catalog.botUsername;
  const payload = alertPayload(state.filters);
  if (!bot || !payload) return null;
  return h(
    "a",
    {
      class: "btn small",
      href: `https://t.me/${encodeURIComponent(bot)}?start=${payload}`,
      target: "_blank",
      rel: "noopener noreferrer",
      title: "O bot avisa quando aparecer rolê novo com esta busca",
    },
    "🔔 Me avisa quando tiver",
  );
}

export function renderExplore(root, items) {
  const today = state.catalog.today;
  // Filtro novo volta à primeira página; trocar de formato mantém.
  const key = JSON.stringify(state.filters);
  if (key !== lastKey) shown = PAGE;
  lastKey = key;
  const hero = todayHero(items, today);
  // O bloco "Hoje" já mostra todos os rolês do dia: a lista começa amanhã.
  const listed = hero ? items.filter((it) => !hero.ids.has(it.id)) : items;
  const page = listed.slice(0, shown);
  // Agrupar por dia só faz sentido ordenando por data.
  const byDate = state.filters.sort === "data";
  let body;
  if (!items.length) {
    body = h(
      "p",
      { class: "glass pad muted center" },
      "Nenhum rolê com esses filtros. Toque em “todos” na faixa de dias ou afrouxe o preço.",
    );
  } else if (!page.length) {
    body = null;
  } else if (!byDate) {
    body = block(page);
  } else {
    const groups = new Map();
    for (const it of page) {
      // Evento que já começou entra no dia de hoje, não num dia passado.
      const k = it.date ? (it.date < today ? today : it.date) : "sempre";
      groups.set(k, [...(groups.get(k) ?? []), it]);
    }
    const keys = [...groups.keys()].sort((a, b) =>
      a === "sempre" ? 1 : b === "sempre" ? -1 : a.localeCompare(b),
    );
    body = keys.map((k) =>
      h(
        "section",
        { class: "day" },
        h(
          "h3",
          { class: "day-title" },
          k === "sempre" ? "📌 Sempre aberto" : humanDay(k, today),
          k !== "sempre" && k !== today
            ? h(
                "small",
                { class: "muted" },
                k.split("-").reverse().slice(0, 2).join("/"),
              )
            : null,
          h("span", { class: "pill" }, groups.get(k).length),
        ),
        block(groups.get(k)),
      ),
    );
  }

  root.replaceChildren(
    h(
      "div",
      { class: "explore-view" },
      hero?.el ?? null,
      h(
        "div",
        { class: "explore-bar" },
        h(
          "div",
          { class: "seg", role: "group", "aria-label": "Formato da lista" },
          layoutBtn("cards", "▦ Cards"),
          layoutBtn("lista", "☰ Lista"),
        ),
        h(
          "p",
          { class: "muted small" },
          `${items.length} ${items.length === 1 ? "rolê" : "rolês"}`,
        ),
        state.filters.when === "fds"
          ? h(
              "button",
              {
                type: "button",
                class: "btn small primary",
                id: "montar-fds",
                onclick: () => {
                  state.view = "decide";
                  setPlay("fds");
                },
              },
              "🗓️ Montar meu fim de semana",
            )
          : null,
        alertLink(),
      ),
      body,
      listed.length > shown
        ? h(
            "div",
            { class: "center pad" },
            h(
              "button",
              {
                type: "button",
                class: "btn",
                "data-focus": "mais",
                onclick: () => {
                  shown += PAGE;
                  renderExplore(root, items);
                  root.querySelector('[data-focus="mais"]')?.focus();
                },
              },
              `Mostrar mais (${listed.length - shown})`,
            ),
          )
        : null,
      // Agenda num arquivo (Google, Apple, Outlook), recortada pelo filtro.
      // Fica no fim: no celular, em cima, empurrava o primeiro rolê para baixo.
      h("div", { class: "explore-foot" }, ...icsLinks()),
    ),
  );
}
