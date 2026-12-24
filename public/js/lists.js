import { openDetail, openSheet } from "./detail.js";
import { state } from "./state.js";
import { h, humanDay, store, toast } from "./util.js";

// "Mandar para a galera": os favoritos viram uma lista com link próprio
// (/l/<código>), em que cada amigo marca o que topa. Sem conta: o voto é de
// um id aleatório guardado neste aparelho.

/** Id anônimo deste aparelho, criado no primeiro voto. */
export function voterId() {
  let id = store.get("rr:eu", "");
  if (typeof id !== "string" || !/^[a-z0-9]{16,40}$/i.test(id)) {
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    id = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    store.set("rr:eu", id);
  }
  return id;
}

/** Agenda .ics só com os rolês da lista (para o grupo combinar no calendário). */
export const listIcsUrl = (code) => `/l/${encodeURIComponent(code)}/agenda.ics`;

/** Só eventos com id de banco entram numa lista (filme e lugar fixo não). */
export const listable = (items) =>
  items.filter((it) => it.kind === "evento" && /^[a-f0-9]{8,64}$/i.test(it.id));

/** Texto que vai para o grupo: uma linha por rolê e o link no fim. */
export function listMessage(items, url, today) {
  const linhas = items.map(
    (it, i) =>
      `${i + 1}. ${it.title}${it.date ? ` (${humanDay(it.date, today).toLowerCase()})` : ""}`,
  );
  return `Bora decidir o rolê? Marca o que você topa 👇\n${linhas.join("\n")}\n${url}`;
}

async function api(path, body) {
  const res = await fetch(path, {
    method: body ? "POST" : "GET",
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Cria a lista com os favoritos e abre o compartilhar (ou copia o texto). */
export async function sendList(items) {
  const evs = listable(items).slice(0, 12);
  if (!evs.length) return toast("Favorite um rolê para mandar a lista.");
  let code;
  try {
    ({ code } = await api("/api/listas", { ids: evs.map((it) => it.id) }));
  } catch {
    return toast("Não consegui criar a lista agora. Tente de novo.");
  }
  const url = `${location.origin}/l/${code}`;
  const text = listMessage(evs, url, state.catalog.today);
  try {
    if (navigator.share)
      await navigator.share({ title: "Rolês para a galera", text });
    else {
      await navigator.clipboard.writeText(text);
      toast("Lista copiada! Cole no grupo.");
    }
  } catch {
    // Cancelou o compartilhar nativo: o link continua valendo.
  }
  openList(code);
}

function render(list) {
  const today = state.catalog.today;
  const porId = new Map(state.items.map((it) => [it.id, it]));
  const evs = list.ids.map((id) => porId.get(id)).filter(Boolean);
  const mine = new Set(list.mine);
  const max = Math.max(1, ...Object.values(list.votes));
  const url = `${location.origin}/l/${list.code}`;
  const toggle = async (id) => {
    try {
      const novo = await api(`/api/listas/${list.code}/voto`, {
        id,
        eu: voterId(),
        topa: !mine.has(id),
      });
      render(novo);
      document.querySelector(`[data-vote="${CSS.escape(id)}"]`)?.focus();
    } catch {
      toast("Não consegui marcar agora. Tente de novo.");
    }
  };
  openSheet([
    h(
      "h2",
      { id: "drawer-title" },
      `${evs.length} ${evs.length === 1 ? "rolê" : "rolês"} para a galera`,
    ),
    h(
      "p",
      { class: "muted small" },
      "Toque no que você topa (pode marcar mais de um). Todo mundo com o link vê a contagem.",
    ),
    evs.length
      ? h(
          "ul",
          { class: "vote-list" },
          evs.map((it) => {
            const n = list.votes[it.id] ?? 0;
            const on = mine.has(it.id);
            return h(
              "li",
              {},
              h(
                "button",
                {
                  type: "button",
                  class: "vote-btn",
                  "data-vote": it.id,
                  "aria-pressed": on ? "true" : "false",
                  onclick: () => toggle(it.id),
                },
                h(
                  "span",
                  { class: "vote-txt" },
                  h("b", {}, it.title),
                  h(
                    "small",
                    { class: "muted" },
                    [
                      it.date && humanDay(it.date, today),
                      it.time,
                      it.venue,
                      it.city,
                    ]
                      .filter(Boolean)
                      .join(" · "),
                  ),
                ),
                h(
                  "span",
                  { class: "vote-mark", "aria-hidden": "true" },
                  on ? "✅" : "＋",
                ),
              ),
              h(
                "div",
                { class: "vote-bar" },
                h("meter", { min: 0, max, value: n, "aria-hidden": "true" }),
                h(
                  "span",
                  { class: "small" },
                  `${n} ${n === 1 ? "pessoa topa" : "pessoas topam"}`,
                ),
                h(
                  "button",
                  {
                    type: "button",
                    class: "link-btn small",
                    onclick: () => openDetail(it),
                  },
                  "ver detalhes",
                ),
              ),
            );
          }),
        )
      : h("p", {}, "Os rolês desta lista já passaram."),
    h(
      "p",
      { class: "muted small", role: "status" },
      `${list.people} ${list.people === 1 ? "pessoa marcou" : "pessoas marcaram"} até agora.`,
    ),
    h(
      "div",
      { class: "actions" },
      evs.length
        ? h(
            "a",
            {
              class: "btn",
              href: listIcsUrl(list.code),
              title: "Baixa um .ics só com os rolês desta lista",
            },
            "📅 Pôr a lista na agenda",
          )
        : null,
      h(
        "button",
        {
          type: "button",
          class: "btn primary",
          onclick: async () => {
            const text = listMessage(evs, url, today);
            try {
              if (navigator.share)
                await navigator.share({ title: "Rolês para a galera", text });
              else {
                await navigator.clipboard.writeText(text);
                toast("Lista copiada! Cole no grupo.");
              }
            } catch {}
          },
        },
        "📤 Mandar de novo",
      ),
    ),
  ]);
}

/** Abre a lista /l/<código> no painel lateral. */
export async function openList(code) {
  try {
    render(
      await api(
        `/api/listas/${encodeURIComponent(code)}?eu=${encodeURIComponent(voterId())}`,
      ),
    );
    // A barra de endereço mostra o link da lista: dá para copiar dali também.
    if (location.pathname !== `/l/${code}`)
      history.replaceState(null, "", `/l/${code}${location.hash}`);
  } catch {
    toast("Essa lista não existe mais.");
    history.replaceState(null, "", `/${location.hash}`);
  }
}
