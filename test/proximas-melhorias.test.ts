import { beforeEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error módulo JS do frontend, sem declaração de tipos
import { alertPayload, todayPicks } from "../public/js/data.js";
import {
  addAlert,
  alertsFor,
  decodeAlertPayload,
  encodeAlertPayload,
  matchesAlert,
  parseAlert,
} from "../src/alerts.ts";
import { handleCommand } from "../src/bot.ts";
import { env } from "../src/config/env.ts";
import {
  db,
  type Event,
  getEvent,
  insertItem,
  MAX_ITEM_ATTEMPTS,
  retireExhaustedItems,
  upsertEvent,
} from "../src/db.ts";
import { avisaAlertas } from "../src/digest.ts";
import type { Catalog, CatalogEvent } from "../src/web/catalog.ts";
import { weatherFor } from "../src/web/catalog.ts";
import { createHandler, eventPage, shortWhen } from "../src/web/server.ts";
import { buildStatus, sourceState } from "../src/web/status.ts";
import { stubFetch } from "./fetch.ts";

const TODAY = "2026-12-19";

const ev = (over: Partial<CatalogEvent> = {}): CatalogEvent => ({
  id: "abcdef0123456789",
  title: "Banda Exemplo ao vivo",
  date: TODAY,
  time: "21:00",
  venue: "Espaço Exemplo",
  city: "Franca",
  price: "R$ 60",
  priceMin: 60,
  description: null,
  category: "show",
  pin: null,
  link: null,
  image: "https://img.test/capa.jpg",
  trailer: null,
  endDate: null,
  createdAt: "2026-12-10T00:00:00Z",
  weather: null,
  status: null,
  endTime: null,
  ageRating: null,
  address: null,
  offers: [],
  priceUpFrom: null,
  ...over,
});

beforeEach(() => {
  db.exec(
    "DELETE FROM events; DELETE FROM items; DELETE FROM source_runs; DELETE FROM alerts; DELETE FROM alert_hits;",
  );
});

// ---- Link próprio do evento ----

const HTML = `<!doctype html><html><head>
<title>Rolê Radar</title>
<meta name="description" content="geral">
<meta property="og:title" content="Rolê Radar: o que fazer">
<meta property="og:description" content="geral">
<meta property="og:url" content="{{origin}}/">
<meta property="og:image" content="{{origin}}/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="geral">
</head><body></body></html>`;

test("prévia do evento leva título, data, local e capa", () => {
  const out = eventPage(HTML, ev(), "https://radar.test");
  expect(out).toContain(
    '<meta property="og:title" content="Banda Exemplo ao vivo · sáb 19/12 às 21:00">',
  );
  expect(out).toContain("Espaço Exemplo, Franca · R$ 60 · no Rolê Radar");
  expect(out).toContain(
    '<meta property="og:url" content="https://radar.test/e/abcdef0123456789">',
  );
  expect(out).toContain(
    '<meta property="og:image" content="https://img.test/capa.jpg">',
  );
  // Capa de tamanho desconhecido não herda as dimensões do og.png.
  expect(out).not.toContain("og:image:width");
  expect(out).toContain(
    "<title>Banda Exemplo ao vivo · sáb 19/12 às 21:00 — Rolê Radar</title>",
  );
});

test("prévia escapa HTML e não interpreta $& do título", () => {
  const out = eventPage(
    HTML,
    ev({ title: 'Show "<b>" $& $1', image: null }),
    "https://radar.test",
  );
  expect(out).toContain("Show &quot;&lt;b&gt;&quot; $&amp; $1");
  expect(out).not.toContain("<b>");
  // Sem capa fica o og.png com as dimensões.
  expect(out).toContain('content="{{origin}}/og.png"');
  expect(out).toContain("og:image:width");
});

test("shortWhen sem horário mostra só o dia", () => {
  expect(shortWhen({ date: "2026-12-20", time: null })).toBe("dom 20/12");
});

test("/e/<id> serve o app com as metas do evento; id desconhecido abre o app", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rr-e-"));
  writeFileSync(join(dir, "index.html"), HTML);
  const handler = createHandler(
    dir,
    (day) =>
      ({
        today: day,
        events: [ev()],
      }) as unknown as Catalog,
  );
  const res = handler(new Request("http://x.test/e/abcdef0123456789"));
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toContain("text/html");
  expect(await res.text()).toContain("Banda Exemplo ao vivo · sáb 19/12");
  const outro = handler(new Request("http://x.test/e/ffff0000ffff"));
  expect(outro.status).toBe(200);
  expect(await outro.text()).toContain("Rolê Radar: o que fazer");
});

// ---- Painel /status ----

test("/status só existe com STATUS_KEY e a chave certa", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rr-s-"));
  writeFileSync(join(dir, "index.html"), HTML);
  const build = (day: string) =>
    ({ today: day, events: [] }) as unknown as Catalog;
  const off = createHandler(dir, build, "");
  expect(off(new Request("http://x.test/status?chave=")).status).toBe(404);
  const on = createHandler(dir, build, "segredo");
  expect(on(new Request("http://x.test/status")).status).toBe(404);
  expect(on(new Request("http://x.test/status?chave=errada")).status).toBe(404);
  const ok = on(new Request("http://x.test/status?chave=segredo"));
  expect(ok.status).toBe(200);
  expect(ok.headers.get("cache-control")).toBe("no-store");
  expect(await ok.text()).toContain("Saúde das fontes");
  const api = on(new Request("http://x.test/api/status?chave=segredo"));
  expect(Array.isArray((await api.json()).sources)).toBe(true);
});

test("estado da fonte: secou, instável, sem eventos e ok", () => {
  const d = (count: number, ok = true) => ({ count, ok });
  expect(sourceState([d(3), d(0), d(0)], "2026-12-17")).toBe("secou");
  expect(sourceState([d(3), d(0, false), d(2)], "2026-12-19")).toBe("instavel");
  expect(sourceState([d(0), d(0)], null)).toBe("vazia");
  expect(sourceState([d(3), null, d(2)], "2026-12-19")).toBe("ok");
});

test("buildStatus junta rodadas das fontes e motivos de descarte dos feeds", () => {
  const ins = db.prepare(
    "INSERT INTO source_runs (name, date, count, ok) VALUES (?, ?, ?, ?)",
  );
  ins.run("Sympla", "2026-12-17", 4, 1);
  ins.run("Sympla", "2026-12-18", 0, 1);
  ins.run("Sympla", "2026-12-19", 0, 1);
  ins.run("Fever", "2026-12-19", 2, 1);
  for (const [i, reason] of [
    "sem_data",
    "sem_data",
    "manchete",
    null,
  ].entries()) {
    insertItem({
      id: `i${i}`,
      title: `t${i}`,
      link: `https://n.test/${i}`,
      source: "Google News",
      summary: null,
      published: null,
      image: null,
      fetched_at: "2026-12-18T10:00:00.000Z",
    });
    db.prepare(
      "UPDATE items SET digested = 1, skip_reason = ? WHERE id = ?",
    ).run(reason, `i${i}`);
  }
  const s = buildStatus(TODAY);
  expect(s.dates).toHaveLength(14);
  expect(s.dates.at(-1)).toBe(TODAY);
  expect(s.sources[0]).toMatchObject({ name: "Sympla", state: "secou" });
  expect(s.sources[0].lastEvent).toBe("2026-12-17");
  expect(s.sources[1]).toMatchObject({ name: "Fever", state: "ok" });
  expect(s.feeds[0]).toMatchObject({
    name: "Google News",
    total: 4,
    events: 1,
    reasons: [
      ["sem_data", 2],
      ["manchete", 1],
    ],
  });
});

// ---- Fila velha ----

test("item que esgotou as tentativas sai da fila com motivo", () => {
  insertItem({
    id: "velho",
    title: "Matéria que a IA não lê",
    link: "https://n.test/velho",
    source: "RSS",
    summary: null,
    published: null,
    image: null,
    fetched_at: "2026-12-01T10:00:00.000Z",
  });
  db.prepare("UPDATE items SET attempts = ? WHERE id = 'velho'").run(
    MAX_ITEM_ATTEMPTS,
  );
  expect(retireExhaustedItems()).toBe(1);
  const row = db
    .query<{ digested: number; skip_reason: string }, []>(
      "SELECT digested, skip_reason FROM items WHERE id = 'velho'",
    )
    .get();
  expect(row).toEqual({ digested: 1, skip_reason: "tentativas_esgotadas" });
  expect(retireExhaustedItems()).toBe(0);
});

// ---- Clima ----

test("clima do evento vem do snapshot pela cidade canônica", () => {
  const map = {
    Franca: { [TODAY]: { min: 18, max: 29, chuva: 70, code: 61 } },
  };
  expect(weatherFor(map, "Franca - SP", TODAY)?.chuva).toBe(70);
  expect(weatherFor(map, "Franca", "2026-12-20")).toBeNull();
  expect(weatherFor(null, "Franca", TODAY)).toBeNull();
});

// ---- Alertas ----

const evento = (title: string, city = "Franca", venue = "Teatro Municipal") => {
  upsertEvent({
    title,
    date: "2099-01-10",
    time: "20:00",
    venue,
    city,
    price: "R$ 50",
    link: "https://ev.test/1",
    image: null,
  });
  return db
    .query<Event, [string]>("SELECT * FROM events WHERE title = ?")
    .get(title) as Event;
};

test("parseAlert entende termo, categoria e cidade", () => {
  expect(parseAlert("comédia em Franca")).toEqual({
    term: "",
    city: "Franca",
    category: "comedia",
  });
  expect(parseAlert("Theatro Pedro II")).toEqual({
    term: "Theatro Pedro II",
    city: null,
    category: null,
  });
  expect(parseAlert("Festa em Família")).toEqual({
    term: "Festa em Família",
    city: null,
    category: null,
  });
  expect(parseAlert("Ribeirão Preto")?.city).toBe("Ribeirão Preto");
  expect(parseAlert("   ")).toBeNull();
});

test("matchesAlert compara palavras sem acento, cidade e categoria", () => {
  const e = evento("Stand-up: Noite da Comédia", "Ribeirão Preto");
  expect(
    matchesAlert(e, { term: "noite comedia", city: null, category: null }),
  ).toBe(true);
  expect(matchesAlert(e, { term: "", city: "Franca", category: null })).toBe(
    false,
  );
  expect(
    matchesAlert(e, { term: "", city: "Ribeirão Preto", category: "comedia" }),
  ).toBe(true);
});

test("payload do site cabe no /start e volta igual no bot", () => {
  const q = { term: "Banda Exemplo", city: "Ribeirão Preto", category: null };
  const p = encodeAlertPayload(q) as string;
  expect(p.length).toBeLessThanOrEqual(64);
  expect(/^[A-Za-z0-9_-]+$/.test(p)).toBe(true);
  expect(decodeAlertPayload(p)).toEqual(q);
  // O frontend gera o mesmo formato.
  const f = {
    q: "Banda Exemplo",
    cities: ["Ribeirão Preto"],
    cats: [],
  };
  expect(decodeAlertPayload(alertPayload(f))).toEqual(q);
  // Termo longo é cortado até caber.
  const longo = alertPayload({ q: "ç".repeat(80), cities: [], cats: [] });
  expect(longo.length).toBeLessThanOrEqual(64);
  expect(decodeAlertPayload(longo)?.term.startsWith("ççç")).toBe(true);
  expect(alertPayload({ q: " ", cities: [], cats: [] })).toBeNull();
  expect(decodeAlertPayload("alerta_!!")).toBeNull();
});

test("/alerta salva a busca e lista o que já está no radar", () => {
  evento("Show da Banda Exemplo");
  const [r] = handleCommand(
    { command: "alerta", args: ["Banda", "Exemplo"] },
    "100",
    "2099-01-01",
  );
  expect(r.text).toContain("Alerta criado");
  expect(r.text).toContain("Show da Banda Exemplo");
  expect(alertsFor("100")).toHaveLength(1);
  const [de_novo] = handleCommand(
    { command: "alerta", args: ["banda", "exemplo"] },
    "100",
    "2099-01-01",
  );
  expect(de_novo.text).toContain("já existia");
  const [lista] = handleCommand({ command: "alertas", args: [] }, "100");
  expect(lista.text).toContain("/desalertar");
  const id = alertsFor("100")[0].id;
  const [apaga] = handleCommand(
    { command: "desalertar", args: [String(id)] },
    "100",
  );
  expect(apaga.text).toContain("apagado");
  expect(alertsFor("100")).toHaveLength(0);
});

test("/start alerta_<payload> do site cria o alerta", () => {
  const p = encodeAlertPayload({ term: "", city: "Franca", category: "show" });
  const [r] = handleCommand({ command: "start", args: [p as string] }, "100");
  expect(r.text).toContain("Alerta criado");
  expect(alertsFor("100")[0]).toMatchObject({
    city: "Franca",
    category: "show",
  });
});

test("digest avisa só evento novo do alerta, uma vez", async () => {
  env.telegramToken = "t";
  env.telegramChatIds = ["100"];
  evento("Show antigo da Banda Exemplo");
  addAlert("100", { term: "Banda Exemplo", city: null, category: null });
  // O que já existia na criação foi mostrado na resposta do bot: marca visto.
  handleCommand(
    { command: "alerta", args: ["Banda", "Exemplo"] },
    "100",
    "2099-01-01",
  );
  const novo = evento("Banda Exemplo volta a Franca");
  const sent: string[] = [];
  stubFetch(async (_url, init) => {
    sent.push(String(init?.body));
    return Response.json({ ok: true, result: { message_id: 1 } });
  });
  await avisaAlertas("2099-01-01");
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain("Banda Exemplo volta a Franca");
  expect(sent[0]).not.toContain("Show antigo");
  await avisaAlertas("2099-01-01");
  expect(sent).toHaveLength(1);
  expect(getEvent(novo.id)).not.toBeNull();
});

// ---- Bloco "Hoje" ----

test("todayPicks: só eventos de hoje, favorito e noite primeiro", () => {
  const items = [
    { ...ev({ id: "a", time: "10:00", image: null }), kind: "evento" },
    { ...ev({ id: "b", time: "21:00" }), kind: "evento" },
    { ...ev({ id: "c", time: "09:00", image: null }), kind: "evento" },
    { ...ev({ id: "d", date: "2026-12-20" }), kind: "evento" },
    {
      ...ev({ id: "e", date: "2026-12-18", endDate: "2026-12-21" }),
      kind: "evento",
    },
    { ...ev({ id: "f" }), kind: "lugar", date: null },
  ];
  const ids = todayPicks(items, TODAY, new Set(["c"]), 12).map(
    (x: { id: string }) => x.id,
  );
  expect(ids[0]).toBe("c");
  expect(ids).toContain("e");
  expect(ids).not.toContain("d");
  expect(ids).not.toContain("f");
  expect(ids.indexOf("b")).toBeLessThan(ids.indexOf("a"));
});
