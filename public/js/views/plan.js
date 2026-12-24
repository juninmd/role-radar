import { sendList } from "../lists.js";
import { state } from "../state.js";
import { h, store, toast } from "../util.js";
import { dayColumn, reais } from "./plan-day.js";
import { PLAN_Q, planAnswers } from "./plan-quiz.js";
import { planWeekend, swapPick } from "./plan-score.js";

let answers = planAnswers(store.get("rr:plano", null));
// Plano na tela, com as trocas feitas. Vale enquanto o pedido e os rolês não mudam.
let current = null; // { key, plan, seen: Map<dia, Set<id>> }

/**
 * Só o que muda o plano: a recarga de meia em meia hora com os mesmos rolês
 * não pode desfazer as trocas da pessoa.
 */
export const planKey = (answers, items, origin, today) =>
  JSON.stringify([
    answers,
    origin,
    today,
    items.map((it) => [
      it.id,
      it.date,
      it.endDate,
      it.time,
      it.endTime,
      it.status,
      it.priceMin,
      it.weather?.chuva,
    ]),
  ]);

const nowMin = () => {
  const [hh, mm] = new Date()
    .toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "America/Sao_Paulo",
    })
    .split(":")
    .map(Number);
  return hh * 60 + mm;
};

/** Cada rolê no dia escolhido: exposição de um mês entra só no sábado do plano. */
export const planIcs = (plan) =>
  `/agenda.ics?${new URLSearchParams({
    plano: plan.days
      .flatMap((d) => d.picks.map((p) => `${p.it.id}.${d.day}`))
      .join(","),
  })}`;

/** "R$ 110 por pessoa · 5 rolês · 1 sem preço informado" */
export function planSummary(plan) {
  const semPreco = plan.unknown ? `${plan.unknown} sem preço informado` : null;
  const custo = plan.total
    ? `${reais(plan.total)} por pessoa`
    : plan.unknown
      ? null
      : "tudo de graça";
  return [
    custo,
    `${plan.count} ${plan.count === 1 ? "rolê" : "rolês"}`,
    semPreco,
  ]
    .filter(Boolean)
    .join(" · ");
}

function swap(root, items, day, id) {
  const seen = current.seen.get(day) ?? new Set();
  current.seen.set(day, seen.add(id));
  const novo = swapPick(
    current.plan,
    day,
    id,
    items,
    answers,
    state.catalog.today,
    nowMin(),
    seen,
  );
  if (!novo) {
    // Deu a volta: o próximo toque pode oferecer de novo os que já saíram.
    const deuVolta = seen.size > 1;
    current.seen.delete(day);
    return toast(
      deuVolta
        ? "Essas eram as opções. Toque de novo para recomeçar."
        : "Nenhum outro cabe nesse horário e no orçamento.",
    );
  }
  const antes = new Set(
    current.plan.days.flatMap((d) => d.picks.map((p) => p.it.id)),
  );
  current.plan = novo;
  renderPlan(root, items);
  const entrou = novo.days
    .flatMap((d) => d.picks)
    .find((p) => !antes.has(p.it.id));
  document.getElementById(`plan-swap-${day}-${entrou.it.id}`)?.focus();
  root.querySelector("[data-plan-live]").textContent =
    `Entrou no plano: ${entrou.it.title}`;
}

export function renderPlan(root, items) {
  const today = state.catalog.today;
  const key = planKey(answers, items, state.origin, today);
  if (current?.key !== key)
    current = {
      key,
      plan: planWeekend(items, answers, today, nowMin()),
      seen: new Map(),
    };
  const { plan } = current;
  const events = plan.days.flatMap((d) => d.picks.map((p) => p.it));
  const usedFood = new Set();
  const set = (k, v) => {
    answers = { ...answers, [k]: v };
    store.set("rr:plano", answers);
    renderPlan(root, items);
    document.getElementById(`pq-${k}-${v}`)?.focus();
  };

  root.replaceChildren(
    h(
      "div",
      { class: "plan-view" },
      h(
        "div",
        { class: "glass pad plan-quiz" },
        h("h2", {}, "🗓️ Monta meu fim de semana"),
        PLAN_Q.map(([k, label, opts]) =>
          h(
            "fieldset",
            { class: "fgroup" },
            h("legend", {}, label),
            h(
              "div",
              { class: "chips" },
              opts.map(([v, l]) =>
                h(
                  "button",
                  {
                    type: "button",
                    class: "chip",
                    id: `pq-${k}-${v}`,
                    "aria-pressed": answers[k] === v ? "true" : "false",
                    onclick: () => set(k, v),
                  },
                  l,
                ),
              ),
            ),
          ),
        ),
      ),
      h(
        "div",
        { class: "glass pad plan-sum" },
        h(
          "p",
          { role: "status" },
          h(
            "b",
            {},
            events.length ? planSummary(plan) : "Nenhum rolê combinou",
          ),
          h(
            "small",
            { class: "muted" },
            events.length
              ? "Horários que não batem, com tempo de chegar e de descansar."
              : "Aumente o orçamento ou a distância, ou troque a vibe.",
          ),
        ),
        events.length
          ? h(
              "div",
              { class: "actions" },
              h(
                "button",
                {
                  type: "button",
                  class: "btn primary",
                  id: "plan-send",
                  onclick: () => sendList(events),
                },
                "📨 Mandar para a galera",
              ),
              h(
                "a",
                {
                  class: "btn",
                  href: planIcs(plan),
                  download: "meu-fim-de-semana.ics",
                },
                "📅 Pôr tudo na agenda",
              ),
            )
          : null,
      ),
      h(
        "div",
        { class: "plan-days" },
        plan.days.map((d) =>
          dayColumn(d, usedFood, (day, id) => swap(root, items, day, id)),
        ),
      ),
      h("p", { class: "sr-only", "aria-live": "polite", "data-plan-live": "" }),
    ),
  );
}
