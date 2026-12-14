import { db, MAX_ITEM_ATTEMPTS, pendingCount } from "../db.ts";

/** Dias mostrados no painel (a poda de source_runs guarda 30). */
export const STATUS_DAYS = 14;

export type SourceState = "ok" | "secou" | "instavel" | "vazia";

export interface SourceHealth {
  name: string;
  /** Uma posição por dia, do mais antigo para hoje; null = não rodou. */
  days: ({ count: number; ok: boolean } | null)[];
  lastEvent: string | null;
  state: SourceState;
}

export interface FeedHealth {
  name: string;
  total: number;
  events: number;
  pending: number;
  /** Viraram evento só na segunda chance (manchete renomeada). */
  rescued: number;
  /** Motivo de descarte → quantos itens, do maior para o menor. */
  reasons: [string, number][];
}

export interface StatusReport {
  today: string;
  dates: string[];
  sources: SourceHealth[];
  feeds: FeedHealth[];
  queue: { pending: number; exhausted: number };
}

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * Estado de uma fonte pelos últimos dias: "secou" = já trouxe evento e os
 * dois últimos dias que rodou vieram vazios ou com erro (mesma regra do
 * aviso no Telegram); "instavel" = algum erro na janela; "vazia" = nunca
 * trouxe nada na janela.
 */
export function sourceState(
  days: SourceHealth["days"],
  lastEvent: string | null,
): SourceState {
  const ran = days.filter((d) => d !== null);
  if (!lastEvent) return "vazia";
  const last2 = ran.slice(-2);
  if (last2.length === 2 && last2.every((d) => !d.ok || d.count === 0))
    return "secou";
  if (ran.some((d) => !d.ok)) return "instavel";
  return "ok";
}

export function buildStatus(today: string): StatusReport {
  const dates = Array.from({ length: STATUS_DAYS }, (_, i) =>
    addDays(today, i - STATUS_DAYS + 1),
  );
  const from = dates[0];
  const runs = db
    .query<
      { name: string; date: string; count: number; ok: number },
      [string, string]
    >(
      "SELECT name, date, count, ok FROM source_runs WHERE date >= ?1 AND date <= ?2",
    )
    .all(from, today);
  const lastRows = db
    .query<{ name: string; last: string }, []>(
      "SELECT name, MAX(date) AS last FROM source_runs WHERE ok = 1 AND count > 0 GROUP BY name",
    )
    .all();
  const last = new Map(lastRows.map((r) => [r.name, r.last]));
  const byName = new Map<string, Map<string, { count: number; ok: boolean }>>();
  for (const r of runs) {
    const m = byName.get(r.name) ?? new Map();
    m.set(r.date, { count: r.count, ok: r.ok === 1 });
    byName.set(r.name, m);
  }
  const order: Record<SourceState, number> = {
    secou: 0,
    instavel: 1,
    vazia: 2,
    ok: 3,
  };
  const sources = [...byName]
    .map(([name, m]): SourceHealth => {
      const days = dates.map((d) => m.get(d) ?? null);
      const lastEvent = last.get(name) ?? null;
      return { name, days, lastEvent, state: sourceState(days, lastEvent) };
    })
    .sort(
      (a, b) =>
        order[a.state] - order[b.state] || a.name.localeCompare(b.name, "pt"),
    );

  // Itens de feed (notícia, RSS, perfil) coletados na janela, por origem.
  const rows = db
    .query<
      {
        source: string;
        digested: number;
        skip_reason: string | null;
        rescued: number;
        n: number;
      },
      [string]
    >(
      `SELECT source, digested, skip_reason, rescued, COUNT(*) AS n FROM items
       WHERE fetched_at >= ?1 GROUP BY source, digested, skip_reason, rescued`,
    )
    .all(`${from}T00:00:00`);
  const feeds = new Map<string, FeedHealth & { r: Map<string, number> }>();
  for (const r of rows) {
    const f = feeds.get(r.source) ?? {
      name: r.source,
      total: 0,
      events: 0,
      pending: 0,
      rescued: 0,
      reasons: [],
      r: new Map(),
    };
    f.total += r.n;
    if (!r.digested) f.pending += r.n;
    else if (r.skip_reason === null) {
      f.events += r.n;
      if (r.rescued) f.rescued += r.n;
    } else f.r.set(r.skip_reason, (f.r.get(r.skip_reason) ?? 0) + r.n);
    feeds.set(r.source, f);
  }
  const exhausted =
    db
      .query<{ n: number }, [number]>(
        "SELECT COUNT(*) AS n FROM items WHERE digested = 0 AND attempts >= ?",
      )
      .get(MAX_ITEM_ATTEMPTS)?.n ?? 0;
  return {
    today,
    dates,
    sources,
    feeds: [...feeds.values()]
      .map(({ r, ...f }) => ({
        ...f,
        reasons: [...r].sort((a, b) => b[1] - a[1]),
      }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, "pt")),
    queue: { pending: pendingCount(), exhausted },
  };
}

const esc = (s: string) =>
  s.replace(
    /[&"<>']/g,
    (c) =>
      ({ "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;", "'": "&#39;" })[
        c
      ] as string,
  );

const LABEL: Record<SourceState, string> = {
  ok: "OK",
  secou: "Secou",
  instavel: "Instável",
  vazia: "Sem eventos",
};

const br = (iso: string) => iso.split("-").reverse().slice(0, 2).join("/");

/** Barras dos dias em SVG: atributo de geometria não esbarra no CSP (sem style inline). */
function spark(days: SourceHealth["days"]): string {
  const max = Math.max(1, ...days.map((d) => d?.count ?? 0));
  const w = 8;
  const bars = days
    .map((d, i) => {
      const x = i * (w + 2);
      if (!d)
        return `<rect class="none" x="${x}" y="22" width="${w}" height="2"/>`;
      if (!d.ok || !d.count)
        return `<rect class="${d.ok ? "zero" : "fail"}" x="${x}" y="20" width="${w}" height="4"/>`;
      const h = Math.max(3, Math.round((d.count / max) * 24));
      return `<rect x="${x}" y="${24 - h}" width="${w}" height="${h}"><title>${d.count}</title></rect>`;
    })
    .join("");
  return `<svg class="spark" viewBox="0 0 ${days.length * (w + 2)} 24" role="img" aria-label="${days.map((d) => d?.count ?? "–").join(", ")}">${bars}</svg>`;
}

/** Página HTML do painel, sem script: lê direto do banco a cada visita. */
export function renderStatus(s: StatusReport): string {
  const sources = s.sources
    .map(
      (f) => `<tr class="${f.state}">
  <th scope="row">${esc(f.name)}</th>
  <td>${spark(f.days)}</td>
  <td class="num">${f.days.at(-1)?.count ?? "–"}</td>
  <td>${f.lastEvent ? br(f.lastEvent) : "–"}</td>
  <td><span class="tag ${f.state}">${LABEL[f.state]}</span></td>
</tr>`,
    )
    .join("\n");
  const feeds = s.feeds
    .map((f) => {
      const max = Math.max(1, ...f.reasons.map(([, n]) => n));
      const motivos = f.reasons.length
        ? `<ul class="reasons">${f.reasons
            .map(
              ([k, n]) =>
                `<li><code>${esc(k)}</code><meter min="0" max="${max}" value="${n}"></meter><span class="num">${n}</span></li>`,
            )
            .join("")}</ul>`
        : "<p>Nenhum descarte.</p>";
      return `<details>
  <summary><b>${esc(f.name)}</b><span class="num">${f.total} itens · ${f.events} viraram evento${f.rescued ? ` (${f.rescued} na segunda chance)` : ""}${f.pending ? ` · ${f.pending} na fila` : ""}</span></summary>
  ${motivos}
</details>`;
    })
    .join("\n");
  const secas = s.sources.filter((f) => f.state === "secou").length;
  const rescued = s.feeds.reduce((n, f) => n + f.rescued, 0);
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Saúde das fontes — Rolê Radar</title>
<link rel="stylesheet" href="/css/status.css">
</head>
<body>
<main>
<h1>Saúde das fontes</h1>
<p class="muted">Últimos ${STATUS_DAYS} dias (${br(s.dates[0])} a ${br(s.today)}). ${secas ? `<b>${secas} fonte(s) secaram.</b>` : "Nenhuma fonte secou."} Fila da IA: ${s.queue.pending} item(ns)${s.queue.exhausted ? `, ${s.queue.exhausted} esgotado(s)` : ""}.${rescued ? ` ♻️ ${rescued} rolê(s) recuperado(s) na segunda chance (manchete renomeada).` : ""}</p>
<h2>Raspadores e bilheterias</h2>
<div class="scroll"><table>
<thead><tr><th>Fonte</th><th>Eventos por dia</th><th>Hoje</th><th>Último evento</th><th>Estado</th></tr></thead>
<tbody>
${sources || '<tr><td colspan="5">Nenhuma rodada registrada ainda.</td></tr>'}
</tbody>
</table></div>
<h2>Feeds e notícias</h2>
<p class="muted">Itens coletados na janela e por que não viraram evento (<code>items.skip_reason</code>).</p>
${feeds || "<p>Nenhum item coletado na janela.</p>"}
</main>
</body>
</html>`;
}
