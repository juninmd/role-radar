import { openDetail } from "../detail.js";
import { state, toggleFav } from "../state.js";
import {
  CATS,
  fmtKm,
  fmtPrice,
  h,
  humanDay,
  RAIN_ALERT,
  STATUS,
  safeUrl,
} from "../util.js";

export function card(it, { compact = false, onPick = null } = {}) {
  const cat = CATS[it.category] ?? CATS.outros;
  const img = safeUrl(it.image);
  const fav = state.favs.has(it.id);
  const today = state.catalog.today;
  const st = STATUS[it.status];
  const off = it.status === "esgotado" || it.status === "cancelado";
  return h(
    "article",
    {
      class: `card glass${compact ? " compact" : ""}${off ? " off" : ""}`,
      style: { "--cat": cat.color },
    },
    h(
      "button",
      {
        type: "button",
        class: "card-hit",
        // Acha o card de volta ao fechar o drawer, mesmo após o re-render.
        "data-id": it.id,
        onclick: () => (onPick ? onPick(it) : openDetail(it)),
        // O rótulo substitui o conteúdo: sem data, cidade e preço, quem usa leitor de tela não os ouve.
        "aria-label": `${onPick ? "Escolher" : "Detalhes de"} ${it.title}, ${[
          st?.badge.replace(/^\S+ /, "").toLowerCase(),
          it.isNew && "novo no radar",
          it.priceUpFrom && "preço subiu nos últimos dias",
          it.date ? humanDay(it.date, today) : "sempre aberto",
          it.time,
          it.city,
          fmtPrice(it),
          it.weather?.chuva >= RAIN_ALERT &&
            `${it.weather.chuva}% de chance de chuva`,
        ]
          .filter(Boolean)
          .join(", ")}`,
      },
      h(
        "div",
        { class: "card-img" },
        img
          ? h("img", {
              src: img,
              alt: "",
              // Dimensão declarada + decoding async: espaço reservado, sem CLS.
              width: 640,
              height: 400,
              loading: "lazy",
              decoding: "async",
              referrerpolicy: "no-referrer",
              onerror: (e) => e.target.remove(),
            })
          : null,
        h("span", { class: "card-emoji", "aria-hidden": "true" }, cat.emoji),
        h(
          "div",
          { class: "badges" },
          st ? h("span", { class: `badge ${st.cls}` }, st.badge) : null,
          it.priceUpFrom && !st
            ? h(
                "span",
                {
                  class: "badge last",
                  title: "O preço subiu nos últimos dias",
                },
                "↑ PREÇO SUBIU",
              )
            : null,
          it.daysAhead === 0 ? h("span", { class: "badge hot" }, "HOJE") : null,
          it.isNew ? h("span", { class: "badge new" }, "NOVO") : null,
          it.priceMin === 0
            ? h("span", { class: "badge free" }, "GRÁTIS")
            : null,
          it.daily ? h("span", { class: "badge" }, "✨ dica do dia") : null,
          it.weather?.chuva >= RAIN_ALERT
            ? h(
                "span",
                {
                  class: "badge rain",
                  title: "Chance de chuva no dia",
                },
                `☔ ${it.weather.chuva}%`,
              )
            : null,
        ),
      ),
      h(
        "div",
        { class: "card-body" },
        h("span", { class: "card-cat" }, `${cat.emoji} ${cat.label}`),
        h("h3", { class: "card-title" }, it.title),
        h(
          "p",
          { class: "card-meta muted" },
          [
            it.date ? humanDay(it.date, today) : "sempre aberto",
            it.endDate && `até ${humanDay(it.endDate, today)}`,
            it.time,
          ]
            .filter(Boolean)
            .join(" · "),
        ),
        h(
          "p",
          { class: "card-meta muted" },
          [it.city, fmtKm(it.km), fmtPrice(it)].filter(Boolean).join(" · "),
        ),
      ),
    ),
    onPick
      ? null
      : h(
          "button",
          {
            type: "button",
            class: "icon-btn card-fav",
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
