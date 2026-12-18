import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error módulo JS do frontend, sem declaração de tipos
import { applyFilters, todayPicks } from "../public/js/data.js";
// @ts-expect-error módulo JS do frontend, sem declaração de tipos
import { listable, listMessage } from "../public/js/lists.js";
// @ts-expect-error módulo JS do frontend, sem declaração de tipos
import { fmtAge } from "../public/js/util.js";
import { env } from "../src/config/env.ts";
import {
  addReminder,
  db,
  enrichEvent,
  eventsOn,
  getEvent,
  insertItem,
  pendingStatusChanges,
  remindersOn,
  upsertEvent,
} from "../src/db.ts";
import { avisaMudancas, lembraFavoritos } from "../src/digest.ts";
import { extractEvents, renameHeadlines } from "../src/extract.ts";
import {
  createList,
  getList,
  isListCode,
  MAX_LIST_ITEMS,
  pruneLists,
  vote,
} from "../src/lists.ts";
import { parseEventLd } from "../src/sources/ogimage.ts";
import {
  buildCatalog,
  type Catalog,
  type CatalogEvent,
  eventStatus,
} from "../src/web/catalog.ts";
import { createHandler, createListApi, listPage } from "../src/web/server.ts";
import { buildStatus } from "../src/web/status.ts";
import { json, stubFetch } from "./fetch.ts";

const TODAY = "2099-03-10";

beforeEach(() => {
  db.exec(
    "DELETE FROM events; DELETE FROM items; DELETE FROM reminders; DELETE FROM status_changes; DELETE FROM digest_runs; DELETE FROM lists; DELETE FROM list_votes;",
  );
});

const evento = (
  title: string,
  date = "2099-03-14",
  link = "https://ev.test/x",
) => {
  upsertEvent({
    title,
    date,
    time: "21:00",
    venue: "Teatro Exemplo",
    city: "Franca",
    price: "R$ 40",
    link,
    image: null,
  });
  return eventsOn(date).find((e) => e.title === title) as NonNullable<
    ReturnType<typeof getEvent>
  >;
};

// ---- 1 · status no site ----

test("catálogo leva status, término, idade e endereço; status desconhecido vira null", () => {
  const ev = evento("Peça Exemplo");
  enrichEvent(ev.id, {
    status: "esgotado",
    end_time: "23:30",
    age_rating: "16+",
    address: "Rua Exemplo, 100",
  });
  const c = buildCatalog(TODAY).events.find((e) => e.id === ev.id);
  expect(c).toMatchObject({
    status: "esgotado",
    endTime: "23:30",
    ageRating: "16+",
    address: "Rua Exemplo, 100",
  });
  expect(eventStatus("qualquer")).toBeNull();
  expect(eventStatus("cancelado")).toBe("cancelado");
});

const item = (over: Record<string, unknown>) => ({
  id: "x",
  kind: "evento",
  title: "Show",
  venue: null,
  city: "Franca",
  description: null,
  date: TODAY,
  time: "20:00",
  category: "show",
  km: 1,
  priceMin: 10,
  status: null,
  ...over,
});
const filtros = {
  q: "",
  kinds: ["evento"],
  onlyFav: false,
  onlyNew: false,
  onlySale: false,
  cats: [],
  cities: [],
  periods: [],
  maxKm: 0,
  when: "tudo",
  day: "",
  price: "qualquer",
  unknownPrice: true,
  sort: "data",
};

test("só o que está à venda esconde esgotado e cancelado; no mesmo dia eles descem", () => {
  const items = [
    item({ id: "a", time: "19:00", status: "cancelado" }),
    item({ id: "b", time: "20:00", status: "esgotado" }),
    item({ id: "c", time: "22:00", status: "ultimos" }),
    item({ id: "d", time: "23:00" }),
  ];
  const ids = (f: object) =>
    applyFilters(items, { ...filtros, ...f }, TODAY, new Set()).map(
      (x: { id: string }) => x.id,
    );
  expect(ids({})).toEqual(["c", "d", "a", "b"]);
  expect(ids({ onlySale: true })).toEqual(["c", "d"]);
});

test("bloco Hoje tira o cancelado e manda o esgotado para o fim", () => {
  const items = [
    item({ id: "canc", time: "21:00", status: "cancelado" }),
    item({ id: "esg", time: "22:00", status: "esgotado" }),
    item({ id: "ok", time: "20:00" }),
  ];
  const ids = todayPicks(items, TODAY, new Set(), 18).map(
    (x: { id: string }) => x.id,
  );
  expect(ids).toEqual(["ok", "esg"]);
});

test("idade aparece em linguagem de gente", () => {
  expect(fmtAge("16+")).toBe("16 anos");
  expect(fmtAge("Livre")).toBe("Livre para todas as idades");
  expect(fmtAge(null)).toBeNull();
});

test("agenda .ics não leva evento cancelado", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rr-ics2-"));
  writeFileSync(join(dir, "index.html"), "<html></html>");
  const ev = (id: string, status: string | null) =>
    ({
      id,
      title: `Evento ${id}`,
      date: "2099-03-14",
      time: "20:00",
      venue: null,
      city: "Franca",
      link: null,
      endDate: null,
      endTime: null,
      status,
    }) as unknown as CatalogEvent;
  const handler = createHandler(
    dir,
    (day) =>
      ({
        today: day,
        events: [ev("vivo", null), ev("morto", "cancelado")],
      }) as unknown as Catalog,
  );
  const ics = await handler(new Request("http://x.test/agenda.ics")).text();
  expect(ics).toContain("Evento vivo");
  expect(ics).not.toContain("Evento morto");
});

// ---- correções rápidas ----

test("lembrete de rolê cancelado não manda 'É amanhã'", async () => {
  const ev = evento("Show Cancelado Exemplo", "2099-03-11");
  addReminder("100", ev.id);
  expect(remindersOn("2099-03-11")).toHaveLength(1);
  enrichEvent(ev.id, { status: "cancelado" });
  expect(remindersOn("2099-03-11")).toHaveLength(0);
  env.telegramToken = "t";
  const sent: string[] = [];
  stubFetch(async (_u, init) => {
    sent.push(String(init?.body));
    return Response.json({ ok: true, result: { message_id: 1 } });
  });
  await lembraFavoritos(TODAY);
  expect(sent).toHaveLength(0);
});

test("esgotado volta a 'à venda' só quando a página foi lida", () => {
  const ev = evento("Show Lote Extra");
  enrichEvent(ev.id, { status: "esgotado" });
  // Detalhe que não leu nada (status null sem statusLido) não apaga.
  enrichEvent(ev.id, { status: null });
  expect(getEvent(ev.id)?.status).toBe("esgotado");
  enrichEvent(ev.id, { status: null, statusLido: true });
  expect(getEvent(ev.id)?.status).toBeNull();
});

test("schema.org/Event à venda marca statusLido; página sem Event não", () => {
  const html = `<script type="application/ld+json">${JSON.stringify({
    "@type": "Event",
    startDate: "2099-03-14T21:00:00-03:00",
    offers: { availability: "InStock", price: 40 },
  })}</script>`;
  expect(parseEventLd(html)).toMatchObject({ status: null, statusLido: true });
  expect(parseEventLd("<p>nada</p>").statusLido).toBe(false);
});

// ---- 2 · aviso de mudança ----

test("mudança de status vira aviso para quem tem lembrete, uma vez só", async () => {
  const ev = evento("Peça Mudou Exemplo");
  addReminder("100", ev.id);
  addReminder("200", ev.id);
  enrichEvent(ev.id, { status: "ultimos" });
  expect(pendingStatusChanges().map((c) => c.status)).toEqual(["ultimos"]);
  // Mesmo status de novo não é mudança.
  enrichEvent(ev.id, { status: "ultimos" });
  expect(pendingStatusChanges()).toHaveLength(1);

  env.telegramToken = "t";
  const sent: { chat: string; text: string }[] = [];
  stubFetch(async (_u, init) => {
    const body = JSON.parse(String(init?.body));
    sent.push({ chat: String(body.chat_id), text: body.text });
    return Response.json({ ok: true, result: { message_id: 1 } });
  });
  await avisaMudancas(TODAY);
  expect(sent.map((s) => s.chat).sort()).toEqual(["100", "200"]);
  expect(sent[0].text).toContain("Últimos ingressos");
  expect(sent[0].text).toContain("Peça Mudou Exemplo");
  expect(pendingStatusChanges()).toHaveLength(0);
  await avisaMudancas(TODAY);
  expect(sent).toHaveLength(2);
});

test("cancelado avisa e tira o lembrete; falha de envio mantém a mudança", async () => {
  const ev = evento("Show Some Exemplo");
  addReminder("100", ev.id);
  enrichEvent(ev.id, { status: "cancelado" });
  env.telegramToken = "t";
  stubFetch(async () => new Response("erro", { status: 500 }));
  const err = spyOn(console, "error").mockImplementation(() => {});
  await avisaMudancas(TODAY);
  err.mockRestore();
  expect(pendingStatusChanges()).toHaveLength(1);

  const sent: string[] = [];
  stubFetch(async (_u, init) => {
    sent.push(JSON.parse(String(init?.body)).text);
    return Response.json({ ok: true, result: { message_id: 1 } });
  });
  await avisaMudancas(TODAY);
  expect(sent[0]).toContain("Cancelado");
  expect(pendingStatusChanges()).toHaveLength(0);
  const lembretes = db
    .query("SELECT * FROM reminders WHERE event_id = ?")
    .all(ev.id);
  expect(lembretes).toHaveLength(0);
});

test("status que voltou atrás antes do aviso não manda nada", async () => {
  const ev = evento("Show Ida e Volta");
  addReminder("100", ev.id);
  enrichEvent(ev.id, { status: "esgotado" });
  enrichEvent(ev.id, { status: null, statusLido: true });
  env.telegramToken = "t";
  const sent: string[] = [];
  stubFetch(async (_u, init) => {
    sent.push(String(init?.body));
    return Response.json({ ok: true, result: { message_id: 1 } });
  });
  await avisaMudancas(TODAY);
  expect(sent).toHaveLength(0);
  expect(pendingStatusChanges()).toHaveLength(0);
});

// ---- 3 · lista para a galera ----

test("lista: cria, vota, desvota e conta pessoas", () => {
  const a = evento("Rolê A", "2099-03-13").id;
  const b = evento("Rolê B", "2099-03-14").id;
  const code = createList([a, b, a, "nao-e-id", 42]) as string;
  expect(isListCode(code)).toBe(true);
  expect(getList(code)?.ids).toEqual([a, b]);
  const eu = "a".repeat(24);
  const amigo = "b".repeat(24);
  vote(code, a, eu, true);
  vote(code, b, eu, true);
  const v = vote(code, a, amigo, true);
  expect(v?.votes).toEqual({ [a]: 2, [b]: 1 });
  expect(v?.people).toBe(2);
  expect(v?.mine).toEqual([a]);
  expect(vote(code, b, eu, false)?.votes[b]).toBe(0);
  // Rolê fora da lista e votante inválido não contam.
  expect(vote(code, "ffffffffffff", eu, true)).toBeNull();
  expect(vote(code, a, "x", true)).toBeNull();
  expect(createList([])).toBeNull();
  const muitos = Array.from({ length: 20 }, (_, i) =>
    String(i).padStart(12, "0"),
  );
  expect(getList(createList(muitos) as string)?.ids).toHaveLength(
    MAX_LIST_ITEMS,
  );
});

test("lista sai quando nenhum rolê dela existe mais", () => {
  const a = evento("Rolê Passa", "2099-03-13").id;
  const code = createList([a]) as string;
  pruneLists();
  expect(getList(code)).not.toBeNull();
  db.prepare("DELETE FROM events WHERE id = ?").run(a);
  pruneLists();
  expect(getList(code)).toBeNull();
});

test("API das listas: cria com POST JSON, recusa formulário e id inventado", async () => {
  const a = evento("Rolê API", "2099-03-13").id;
  const api = createListApi();
  const post = (path: string, body: unknown, ct = "application/json") =>
    api(
      new Request(`http://x.test${path}`, {
        method: "POST",
        headers: { "content-type": ct },
        body: JSON.stringify(body),
      }),
      "1.2.3.4",
    );
  expect((await post("/api/listas", { ids: [a] }, "text/plain")).status).toBe(
    415,
  );
  expect((await post("/api/listas", { ids: ["ffffffffffff"] })).status).toBe(
    400,
  );
  const res = await post("/api/listas", { ids: [a] });
  expect(res.status).toBe(201);
  const { code } = (await res.json()) as { code: string };
  const voto = await post(`/api/listas/${code}/voto`, {
    id: a,
    eu: "c".repeat(24),
    topa: true,
  });
  expect(
    ((await voto.json()) as { votes: Record<string, number> }).votes[a],
  ).toBe(1);
  const get = await api(
    new Request(`http://x.test/api/listas/${code}?eu=${"c".repeat(24)}`),
  );
  expect(((await get.json()) as { mine: string[] }).mine).toEqual([a]);
  expect(
    (await api(new Request("http://x.test/api/listas/zzzzzzzz"))).status,
  ).toBe(404);
});

test("corpo grande sem content-length é cortado no teto sem ler tudo", async () => {
  const api = createListApi();
  let pulls = 0;
  let cancelled = false;
  const chunk = new Uint8Array(1024).fill(0x20);
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls++;
      if (pulls > 100) return controller.close();
      controller.enqueue(chunk);
    },
    cancel() {
      cancelled = true;
    },
  });
  const req = new Request("http://x.test/api/listas", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
    duplex: "half",
  } as RequestInit);
  const res = await api(req, "1.2.3.5");
  expect(res.status).toBe(400);
  expect(cancelled).toBe(true);
  expect(pulls).toBeLessThan(20);
});

test("/l/<código> tem prévia com a quantidade, as datas e os títulos", () => {
  const html =
    '<title>Rolê Radar</title><meta name="description" content=""><meta property="og:title" content=""><meta property="og:description" content=""><meta property="og:url" content=""><meta property="og:image:alt" content="">';
  const ev = (id: string, title: string, date: string) =>
    ({ id, title, date, time: null, image: null }) as unknown as CatalogEvent;
  const out = listPage(
    html,
    { code: "abcdefgh", ids: ["1", "2"], votes: {}, people: 0, mine: [] },
    [
      ev("2", "Festa Exemplo", "2099-03-15"),
      ev("1", "Show Exemplo", "2099-03-13"),
    ],
    "https://radar.test",
  );
  expect(out).toContain("2 rolês de sex 13/03 a dom 15/03");
  expect(out).toContain("Show Exemplo, Festa Exemplo. Marque o que você topa");
  expect(out).toContain("https://radar.test/l/abcdefgh");
});

test("mensagem para o grupo numera os rolês e termina com o link", () => {
  const evs = listable([
    { id: "aaaaaaaaaaaa", kind: "evento", title: "Show A", date: "2099-03-13" },
    { id: "film-x", kind: "filme", title: "Filme" },
  ]);
  expect(evs).toHaveLength(1);
  const txt = listMessage(evs, "https://radar.test/l/abcdefgh", TODAY);
  expect(txt).toContain("1. Show A");
  expect(txt.endsWith("https://radar.test/l/abcdefgh")).toBe(true);
});

// ---- 4 · segunda chance para manchete ----

const completion = (content: unknown) =>
  json({ choices: [{ message: { content: JSON.stringify(content) } }] });

test("segunda chance aceita nome de cartaz e recusa o que ainda é manchete", async () => {
  stubFetch(async () =>
    completion([
      { n: 1, title: "Banda Exemplo na Praça" },
      { n: 2, title: "Secretaria divulga balanço do festival" },
      { n: 3, title: null },
      { n: 9, title: "Fora da lista" },
    ]),
  );
  const nomes = await renameHeadlines([
    { headline: "Prefeitura anuncia show da Banda Exemplo na praça", text: "" },
    { headline: "Secretaria divulga balanço", text: "" },
    { headline: "Outra", text: "" },
  ]);
  expect([...nomes]).toEqual([[0, "Banda Exemplo na Praça"]]);
});

test("extract recupera o evento recusado como manchete e conta no painel", async () => {
  const log = spyOn(console, "log").mockImplementation(() => {});
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  insertItem({
    id: "m1",
    title: "Prefeitura anuncia show da Banda Exemplo na praça dia 14",
    link: "https://news.test/m1",
    source: "teste",
    summary: null,
    published: null,
    image: null,
    fetched_at: new Date().toISOString(),
  });
  let call = 0;
  stubFetch(async (url) => {
    // A matéria original também é buscada: só as chamadas da IA contam.
    if (!url.includes("llm.test")) return new Response("", { status: 404 });
    call++;
    return call === 1
      ? completion([
          {
            title: "Prefeitura anuncia show da Banda Exemplo na praça",
            date: "2099-03-14",
            venue: "Praça Exemplo",
            city: "Franca",
            item: 1,
          },
        ])
      : completion([{ n: 1, title: "Banda Exemplo na Praça" }]);
  });
  const n = await extractEvents(TODAY);
  log.mockRestore();
  warn.mockRestore();
  expect(n).toBe(1);
  expect(eventsOn("2099-03-14").map((e) => e.title)).toEqual([
    "Banda Exemplo na Praça",
  ]);
  const row = db
    .query<{ skip_reason: string | null; rescued: number }, []>(
      "SELECT skip_reason, rescued FROM items WHERE id = 'm1'",
    )
    .get();
  expect(row).toEqual({ skip_reason: null, rescued: 1 });
  const feed = buildStatus(new Date().toISOString().slice(0, 10)).feeds.find(
    (f) => f.name === "teste",
  );
  expect(feed?.rescued).toBe(1);
});

afterEach(() => {
  env.telegramToken = "";
});
