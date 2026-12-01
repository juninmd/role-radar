import { beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error módulo JS do frontend, sem declaração de tipos
import { applyFilters, icsQuery, isFresh, toItems } from "../public/js/data.js";
import { handleCommand } from "../src/bot.ts";
import { env } from "../src/config/env.ts";
import {
  brokenSources,
  db,
  eventId,
  recordSourceRun,
  remindersFor,
  remindersOn,
  upsertEvent,
} from "../src/db.ts";
import { alertaFontes, lembraFavoritos } from "../src/digest.ts";
import type { Catalog, CatalogEvent } from "../src/web/catalog.ts";
import {
  createHandler,
  filterIcsEvents,
  publicOrigin,
} from "../src/web/server.ts";
import { stubFetch } from "./fetch.ts";

beforeEach(() => {
  db.exec(
    "DELETE FROM events; DELETE FROM source_runs; DELETE FROM reminders; DELETE FROM digest_runs;",
  );
});

// ---- saúde das fontes ----

test("fonte que trazia evento e zerou 2 dias seguidos é quebrada", () => {
  recordSourceRun("Sympla", "2026-11-28", 12, true);
  recordSourceRun("Sympla", "2026-11-29", 0, true);
  recordSourceRun("Sympla", "2026-11-30", 0, false);
  // Sempre vazia: não alerta.
  recordSourceRun("Vazia", "2026-11-29", 0, true);
  recordSourceRun("Vazia", "2026-11-30", 0, true);
  // Zerou só hoje: ainda não.
  recordSourceRun("Uhuu", "2026-11-29", 3, true);
  recordSourceRun("Uhuu", "2026-11-30", 0, true);
  expect(brokenSources("2026-11-30")).toEqual([
    { name: "Sympla", lastOk: "2026-11-28" },
  ]);
});

test("rodada repetida no dia guarda o melhor resultado", () => {
  recordSourceRun("Sympla", "2026-11-29", 4, true);
  recordSourceRun("Sympla", "2026-11-30", 2, true);
  recordSourceRun("Sympla", "2026-11-30", 0, false);
  expect(brokenSources("2026-11-30")).toEqual([]);
});

test("alerta de fonte quebrada sai uma vez por dia", async () => {
  env.telegramToken = "t";
  env.telegramChatIds = ["100"];
  const calls = stubFetch(async () => Response.json({ ok: true }));
  recordSourceRun("Sympla", "2026-11-28", 5, true);
  recordSourceRun("Sympla", "2026-11-29", 0, true);
  recordSourceRun("Sympla", "2026-11-30", 0, true);
  await alertaFontes("2026-11-30");
  await alertaFontes("2026-11-30");
  expect(calls.length).toBe(1);
});

// ---- lembretes ----

const evento = (title: string, date: string) => {
  upsertEvent({
    title,
    date,
    time: "20:00",
    venue: "Teatro",
    city: "Franca",
    price: null,
    link: "https://ev.test/1",
    image: null,
  });
  return eventId(title, date);
};

test("/start lembrar_<id> anota; /lembretes lista; /esquecer cancela", () => {
  const id = evento("Show da Banda", "2026-12-05");
  const [r] = handleCommand(
    { command: "start", args: [`lembrar_${id}`] },
    "100",
    "2026-12-01",
  );
  expect(r.text).toContain("Combinado");
  expect(remindersFor("100").map((e) => e.id)).toEqual([id]);
  expect(
    handleCommand({ command: "lembretes", args: [] }, "100")[0].text,
  ).toContain("Show da Banda");
  expect(
    handleCommand({ command: "esquecer", args: [id] }, "100")[0].text,
  ).toContain("cancelado");
  expect(remindersFor("100")).toEqual([]);
});

test("lembrar evento inexistente avisa sem gravar", () => {
  const [r] = handleCommand({ command: "lembrar", args: ["abc12345"] }, "100");
  expect(r.text).toContain("não encontrado");
  expect(remindersFor("100")).toEqual([]);
});

test("véspera: lembrete vai para o chat certo uma vez só", async () => {
  env.telegramToken = "t";
  const id = evento("Peça Boa", "2026-12-02");
  handleCommand({ command: "lembrar", args: [id] }, "100");
  expect(remindersOn("2026-12-02").length).toBe(1);
  const bodies: string[] = [];
  stubFetch(async (_u, init) => {
    bodies.push(String(init?.body));
    return Response.json({ ok: true });
  });
  await lembraFavoritos("2026-12-01");
  await lembraFavoritos("2026-12-01");
  expect(bodies.length).toBe(1);
  expect(bodies[0]).toContain('"chat_id":"100"');
  expect(bodies[0]).toContain("AMANH");
});

// ---- .ics recortado ----

const cev = (over: Partial<CatalogEvent>): CatalogEvent =>
  ({
    id: "a",
    title: "x",
    date: "2026-12-01",
    city: "Franca",
    category: "show",
    priceMin: 20,
    ...over,
  }) as CatalogEvent;

test("filterIcsEvents recorta por ids, cidade, vibe e preço", () => {
  const evs = [
    cev({ id: "a" }),
    cev({ id: "b", city: "Ribeirão Preto" }),
    cev({ id: "c", category: "teatro", priceMin: 0 }),
    cev({ id: "d", priceMin: null }),
  ];
  const ids = (q: string) =>
    filterIcsEvents(evs, new URLSearchParams(q)).map((e) => e.id);
  expect(ids("")).toEqual(["a", "b", "c", "d"]);
  expect(ids("ids=a,c")).toEqual(["a", "c"]);
  expect(ids("cidade=Ribeirão Preto")).toEqual(["b"]);
  expect(ids("cat=teatro")).toEqual(["c"]);
  expect(ids("preco=gratis")).toEqual(["c"]);
  expect(ids("preco=50&semPreco=1")).toEqual(["a", "b", "c", "d"]);
  expect(ids("preco=50")).toEqual(["a", "b", "c"]);
});

test("icsQuery leva só filtros que valem numa agenda assinada", () => {
  const f = {
    onlyFav: false,
    cities: ["Franca"],
    cats: [],
    price: "gratis",
    unknownPrice: false,
    when: "hoje",
  };
  expect(icsQuery(f, new Set())).toBe("cidade=Franca&preco=gratis");
  expect(
    icsQuery(
      { ...f, cities: [], price: "qualquer", onlyFav: true },
      new Set(["x", "y"]),
    ),
  ).toBe("ids=x%2Cy");
});

test("/agenda.ics com query devolve só o recorte", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rr-ics-"));
  writeFileSync(join(dir, "index.html"), "x");
  const handler = createHandler(dir, (day) => {
    return {
      today: day,
      events: [
        cev({ id: "a", title: "Show A", date: day }),
        cev({ id: "b", title: "Show B", date: day, city: "Batatais" }),
      ],
    } as unknown as Catalog;
  });
  const ics = await handler(
    new Request("http://x.test/agenda.ics?cidade=Batatais"),
  ).text();
  expect(ics).toContain("SUMMARY:Show B");
  expect(ics).not.toContain("SUMMARY:Show A");
});

// ---- og: ----

test("index.html recebe a origem pública nas metas og:", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rr-og-"));
  mkdirSync(join(dir, "js"));
  writeFileSync(
    join(dir, "index.html"),
    '<meta property="og:image" content="{{origin}}/og.png">',
  );
  const handler = createHandler(
    dir,
    () => ({ events: [] }) as unknown as Catalog,
  );
  const html = await handler(
    new Request("http://interno:3000/", {
      headers: {
        "x-forwarded-host": "radar.exemplo.com",
        "x-forwarded-proto": "https",
      },
    }),
  ).text();
  expect(html).toContain('content="https://radar.exemplo.com/og.png"');
});

test("publicOrigin recusa Host malformado e respeita PUBLIC_URL", () => {
  const req = (h: Record<string, string>) =>
    new Request("http://local:3000/", { headers: h });
  expect(publicOrigin(req({ "x-forwarded-host": 'x"><script>' }), "")).toBe(
    "http://local:3000",
  );
  expect(publicOrigin(req({}), "https://radar.app/")).toBe("https://radar.app");
});

// ---- selo "novo" ----

test("isFresh: só o que entrou nas últimas 24h", () => {
  const now = "2026-12-01T12:00:00.000Z";
  expect(isFresh("2026-12-01T00:00:00.000Z", now)).toBe(true);
  expect(isFresh("2026-11-30T11:00:00.000Z", now)).toBe(false);
  expect(isFresh(undefined, now)).toBe(false);
});

test("filtro só novidades deixa apenas eventos novos", () => {
  const items = toItems({
    today: "2026-12-01",
    generatedAt: "2026-12-01T12:00:00.000Z",
    events: [
      {
        id: "n",
        title: "Novo",
        date: "2026-12-02",
        createdAt: "2026-12-01T10:00:00.000Z",
      },
      {
        id: "v",
        title: "Velho",
        date: "2026-12-02",
        createdAt: "2026-11-20T10:00:00.000Z",
      },
    ],
    spots: [],
    cinema: null,
  });
  const f = {
    q: "",
    kinds: ["evento"],
    onlyFav: false,
    onlyNew: true,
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
  expect(
    applyFilters(items, f, "2026-12-01", new Set()).map(
      (i: { id: string }) => i.id,
    ),
  ).toEqual(["n"]);
});
