import { applyFilters } from "../data.js";
import { setPlay, state } from "../state.js";
import { h } from "../util.js";
import { renderDecide } from "./decide.js";
import { renderDuel } from "./duel.js";
import { renderPlan } from "./plan.js";

/**
 * O plano já escolhe os dias: "hoje" ou uma data marcada na faixa deixaria o
 * fim de semana vazio. Os outros filtros (cidade, busca, preço) valem.
 */
const planItems = () =>
  applyFilters(
    state.items,
    { ...state.filters, kinds: ["evento"], when: "tudo", day: "" },
    state.catalog.today,
    state.favs,
  );

/** "Me decide" tem três modos: sorteio ponderado, duelo e o fim de semana montado. */
export function renderPlay(root, items) {
  const btn = (id, label) =>
    h(
      "button",
      {
        type: "button",
        id: `play-${id}`,
        "aria-pressed": state.play === id ? "true" : "false",
        onclick: () => setPlay(id),
      },
      label,
    );
  const stage = h("div", {});
  root.replaceChildren(
    h(
      "div",
      { class: "play-view" },
      h(
        "div",
        { class: "seg", role: "group", "aria-label": "Modo" },
        btn("sorteio", "🎲 Sorteio"),
        btn("duelo", "⚔️ Duelo"),
        btn("fds", "🗓️ Fim de semana"),
      ),
      stage,
    ),
  );
  if (state.play === "fds") renderPlan(stage, planItems());
  else (state.play === "duelo" ? renderDuel : renderDecide)(stage, items);
}
