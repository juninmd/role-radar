import { afterEach, beforeEach, expect, test } from "bun:test";
// @ts-expect-error módulo JS do frontend, sem declaração de tipos
import { similarItems, venueItems, venueSlug } from "../public/js/data.js";
import { handleCommand } from "../src/bot.ts";
import { env } from "../src/config/env.ts";
import {
  addReminder,
  db,
  type Event,
  eventsOn,
  offerHost,
  offersFor,
  pendingPriceChanges,
  upsertEvent,
} from "../src/db.ts";
import { avisaLotes, postaFds } from "../src/digest.ts";
import { fdsMessage, weekendDays } from "../src/fds.ts";
import {
  buildCatalog,
  type Catalog,
  type CatalogEvent,
  mergeOffers,
  venueSlug as venueSlugServer,
} from "../src/web/catalog.ts";
import { createHandler, venuePage } from "../src/web/server.ts";
import { stubFetch } from "./fetch.ts";

// 2027-01-21 é quinta; o fim de semana é 22, 23 e 24.
const QUINTA = "2027-01-21";
const SHOW = "2027-01-23";

beforeEach(() => {
  db.exec(
    "DELETE FROM events; DELETE FROM event_offers; DELETE FROM price_changes; DELETE FROM reminders; DELETE FROM digest_runs; DELETE FROM chat_preferences;",
  );
});

afterEach(() => {
  env.telegramToken = "";
  env.telegramChatIds = [];
  env.publicUrl = "";
});

const grava = (
  over: Partial<Parameters<typeof upsertEvent>[0]> = {},
): Event => {
  const ev = {
    title: "Banda Exemplo",
    date: SHOW,
    time: "21:00",
    venue: "Arena Exemplo",
    city: "Franca",
    price: "R$ 80",
    link: "https://site-a.example/e/1",
    image: null,
    ...over,
  };
  upsertEvent(ev);
  return eventsOn(ev.date).find((e) => e.title === ev.title) as Event;
};

const telegram = () => {
  env.telegramToken = "t";
  const sent: { chat: string; text: string; markup: unknown }[] = [];
  stubFetch(async (_u, init) => {
    const body = JSON.parse(String(init?.body));
    sent.push({
      chat: String(body.chat_id),
      text: body.text,
      markup: body.reply_markup,
    });
    return Response.json({ ok: true, result: { message_id: 1 } });
  });
  return sent;
};

// ---- correção rápida + 1 · onde comprar ----

test("preço e link do evento vêm sempre da mesma bilheteria, a mais barata", () => {
  grava();
  const ev = grava({ price: "R$ 60", link: "https://www.site-b.example/e/9" });
  expect(ev.price).toBe("R$ 60");
  expect(ev.link).toBe("https://www.site-b.example/e/9");
  // Uma terceira, mais cara, não rouba o link.
  const depois = grava({ price: "R$ 95", link: "https://site-c.example/x" });
  expect(depois.price).toBe("R$ 60");
  expect(depois.link).toBe("https://www.site-b.example/e/9");
  expect(offersFor(ev.id).map((o) => [o.host, o.price_min])).toEqual([
    ["site-b.example", 60],
    ["site-a.example", 80],
    ["site-c.example", 95],
  ]);
});

test("notícia mais barata não rouba o link da bilheteria nem entra em Onde comprar", () => {
  const ev = grava({ link: "https://www.sympla.com.br/e/1", price: "R$ 80" });
  grava({ link: "https://noticias.example/materia", price: "R$ 50" });
  grava({ link: "https://zig.tickets/e/2", price: "R$ 90" });
  const depois = eventsOn(SHOW).find((e) => e.id === ev.id);
  expect(depois?.link).toBe("https://www.sympla.com.br/e/1");
  const cat = buildCatalog(QUINTA).events.find((e) => e.id === ev.id);
  expect(cat?.offers.map((o) => o.store)).toEqual(["Sympla", "Zig"]);
});

test("fonte sem preço não apaga o preço da oferta nem vira oferta sem link", () => {
  const ev = grava();
  grava({ price: null });
  grava({ link: null, price: "R$ 10" });
  expect(offersFor(ev.id).map((o) => [o.host, o.price])).toEqual([
    ["site-a.example", "R$ 80"],
  ]);
  expect(offerHost("javascript:alert(1)")).toBeNull();
  expect(offerHost("https://")).toBeNull();
});

test("catálogo leva as ofertas por bilheteria quando há mais de uma", () => {
  grava({ link: "https://www.sympla.com.br/e/1" });
  grava({ price: "R$ 60", link: "https://zig.tickets/e/9" });
  grava({ title: "Peça Exemplo", link: "https://site-a.example/p" });
  const cat = buildCatalog(QUINTA);
  const banda = cat.events.find((e) => e.title === "Banda Exemplo");
  expect(banda?.offers.map((o) => [o.store, o.priceMin])).toEqual([
    ["Zig", 60],
    ["Sympla", 80],
  ]);
  expect(banda?.link).toBe("https://zig.tickets/e/9");
  // Uma bilheteria só: o link do evento basta.
  expect(cat.events.find((e) => e.title === "Peça Exemplo")?.offers).toEqual(
    [],
  );
});

test("dedupe junta as ofertas das duas cópias do mesmo show", () => {
  const base = {
    price: "R$ 50",
    priceMin: 50,
    offers: [],
  } as unknown as CatalogEvent;
  const a = { ...base, link: "https://www.sympla.com.br/e/1" };
  const b = {
    ...base,
    link: "https://zig.tickets/2",
    price: "R$ 45",
    priceMin: 45,
  };
  expect(mergeOffers(a, b).map((o) => [o.store, o.priceMin])).toEqual([
    ["Zig", 45],
    ["Sympla", 50],
  ]);
});

// ---- 5 · virada de lote ----

test("alta de mais de 10% na mesma bilheteria vira virada de lote; troca de bilheteria não", () => {
  const ev = grava({ price: "R$ 60" });
  grava({ price: "R$ 64" }); // 6,7%: ruído
  expect(pendingPriceChanges()).toHaveLength(0);
  grava({ price: "R$ 50", link: "https://site-b.example/e" }); // outra bilheteria, mais barata
  expect(pendingPriceChanges()).toHaveLength(0);
  grava({ price: "R$ 80" });
  expect(
    pendingPriceChanges().map((c) => [c.host, c.oldMin, c.newMin]),
  ).toEqual([["site-a.example", 64, 80]]);
  // A alta foi na bilheteria A, mas o site mostra o preço da B: sem selo.
  expect(
    buildCatalog(QUINTA).events.find((e) => e.id === ev.id)?.priceUpFrom,
  ).toBeNull();
  const so = grava({ title: "Peça Exemplo", price: "R$ 40" });
  grava({ title: "Peça Exemplo", price: "R$ 55" });
  expect(
    buildCatalog(QUINTA).events.find((e) => e.id === so.id)?.priceUpFrom,
  ).toBe(40);
});

test("virada de lote avisa quem tem lembrete, com a bilheteria mais barata, uma vez só", async () => {
  const ev = grava({ price: "R$ 60", link: "https://www.sympla.com.br/e/1" });
  grava({ price: "R$ 70", link: "https://zig.tickets/e/2" });
  addReminder("100", ev.id);
  grava({ price: "R$ 90", link: "https://www.sympla.com.br/e/1" });
  const sent = telegram();
  await avisaLotes(QUINTA);
  expect(sent).toHaveLength(1);
  expect(sent[0].chat).toBe("100");
  expect(sent[0].text).toContain("Subiu o preço");
  expect(sent[0].text).toContain("R$ 60 → *R$ 90* em Sympla");
  expect(sent[0].text).toContain("R$ 70 em Zig");
  expect(pendingPriceChanges()).toHaveLength(0);
  await avisaLotes(QUINTA);
  expect(sent).toHaveLength(1);
});

test("preço que voltou antes do aviso não avisa", async () => {
  const ev = grava({ price: "R$ 60" });
  addReminder("100", ev.id);
  grava({ price: "R$ 90" });
  grava({ price: "R$ 60" });
  const sent = telegram();
  await avisaLotes(QUINTA);
  expect(sent).toHaveLength(0);
  expect(pendingPriceChanges()).toHaveLength(0);
});

// ---- 2 · fim de semana ----

test("fim de semana: sexta a domingo, contando hoje", () => {
  expect(weekendDays(QUINTA)).toEqual([
    "2027-01-22",
    "2027-01-23",
    "2027-01-24",
  ]);
  expect(weekendDays("2027-01-23")).toEqual(["2027-01-23", "2027-01-24"]);
  expect(weekendDays("2027-01-25")).toEqual([
    "2027-01-29",
    "2027-01-30",
    "2027-01-31",
  ]);
});

test("post do fds separa os dias, limita por dia, tira cancelado e põe esgotado no fim", () => {
  const ev = (title: string, date: string, extra: Partial<Event> = {}) =>
    ({
      id: title,
      title,
      date,
      time: "20:00",
      venue: "Bar Exemplo",
      city: "Franca",
      price: "R$ 20",
      link: null,
      image: null,
      trailer: null,
      end_date: null,
      ...extra,
    }) as Event;
  const msg = fdsMessage(
    [
      ev("Esgotado Exemplo", "2027-01-22", { status: "esgotado" }),
      ev("Samba Exemplo", "2027-01-22"),
      ev("Cancelado Exemplo", "2027-01-23", { status: "cancelado" }),
      ev("Feira Exemplo", "2027-01-20", { end_date: "2027-01-24" }),
      ...[1, 2, 3, 4, 5, 6].map((n) => ev(`Show ${n}`, "2027-01-24")),
    ],
    QUINTA,
    {
      site: "https://radar.test",
      clima: {
        Franca: { "2027-01-23": { min: 18, max: 29, chuva: 70, code: 61 } },
      },
    },
  );
  expect(msg).not.toBeNull();
  const text = msg?.text ?? "";
  expect(text).toStartWith("🎉 *Seu fim de semana*");
  expect(text.indexOf("Samba Exemplo")).toBeLessThan(
    text.indexOf("Esgotado Exemplo"),
  );
  expect(text).not.toContain("Cancelado Exemplo");
  // Festival em andamento aparece em cada dia dele; no domingo cheio, o que
  // começa no dia vem antes e a feira fica no "e mais".
  expect(text.match(/Feira Exemplo/g)).toHaveLength(2);
  expect(text).toContain("70% de chuva");
  expect(text).toContain("e mais 2 no site");
  expect(msg?.buttons[0].map((b) => b.url)).toEqual([
    "https://radar.test/#when=fds",
    "https://radar.test/#when=fds&price=gratis",
  ]);
  expect(fdsMessage([], QUINTA)).toBeNull();
});

test("/fds no bot respeita os filtros do chat", () => {
  grava({ title: "Show Franca", date: "2027-01-22" });
  grava({ title: "Show Ribeirão", date: "2027-01-23", city: "Ribeirão Preto" });
  const [all] = handleCommand({ command: "fds", args: [] }, "1", QUINTA);
  expect(all.text).toContain("Show Franca");
  expect(all.text).toContain("Show Ribeirão");
  handleCommand(
    { command: "silenciar", args: ["Ribeirão", "Preto"] },
    "1",
    QUINTA,
  );
  const [filtrado] = handleCommand({ command: "fds", args: [] }, "1", QUINTA);
  expect(filtrado.text).not.toContain("Show Ribeirão");
  const [vazio] = handleCommand(
    { command: "fds", args: [] },
    "2",
    "2027-02-01",
  );
  expect(vazio.text).toContain("Nada no fim de semana");
});

test("o post do fds sai só na quinta, uma vez", async () => {
  grava({ date: "2027-01-22" });
  env.telegramChatIds = ["100"];
  const sent = telegram();
  await postaFds("2027-01-20");
  expect(sent).toHaveLength(0);
  await postaFds(QUINTA);
  await postaFds(QUINTA);
  expect(sent).toHaveLength(1);
  expect(sent[0].text).toContain("Seu fim de semana");
});

// ---- 3 · página do local ----

test("slug do local é o mesmo no servidor e no navegador", () => {
  for (const [v, c] of [
    ["Teatro Exemplo", "Ribeirão Preto"],
    ["Espaço Cultural São José!", "Franca"],
    ["Arena", null],
  ])
    expect(venueSlug(v, c)).toBe(venueSlugServer(v, c));
  expect(venueSlug("Teatro Exemplo", "Ribeirão Preto")).toBe(
    "teatro-exemplo-ribeirao-preto",
  );
});

test("/local/<slug> põe nome, contagem e títulos na prévia do link", async () => {
  const html =
    '<title>Rolê Radar</title><meta name="description" content=""><meta property="og:title" content=""><meta property="og:description" content=""><meta property="og:url" content=""><meta property="og:image:alt" content="">';
  const ev = (
    id: string,
    title: string,
    date: string,
    venue = "Teatro Exemplo",
  ) =>
    ({
      id,
      title,
      date,
      time: null,
      image: null,
      venue,
      city: "Franca",
    }) as unknown as CatalogEvent;
  const evs = [
    ev("1", "Peça Exemplo", "2099-03-15"),
    ev("2", "Stand-up Exemplo", "2099-03-13"),
    ev("3", "Outro Lugar", "2099-03-13", "Bar Exemplo"),
  ];
  const out = venuePage(
    html,
    "teatro-exemplo-franca",
    evs,
    "https://radar.test",
  );
  expect(out).toContain('og:title" content="Teatro Exemplo · Franca"');
  expect(out).toContain("2 rolês marcados: Stand-up Exemplo");
  expect(out).toContain(
    'og:url" content="https://radar.test/local/teatro-exemplo-franca"',
  );
  expect(out).not.toContain("Outro Lugar");
  expect(venuePage(html, "nao-existe", evs, "https://radar.test")).toBe(html);
});

// ---- 4 · parecidos ----

test("parecidos: mesma categoria, à venda, 14 dias, mesmo local primeiro", () => {
  const today = "2099-03-10";
  const it = (
    id: string,
    over: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    id,
    kind: "evento",
    title: `Comédia ${id}`,
    category: "comedia",
    date: "2099-03-12",
    time: "21:00",
    venue: "Bar Exemplo",
    city: "Franca",
    status: null,
    ...over,
  });
  const base = it("base", { status: "esgotado" });
  const items = [
    base,
    it("longe", {
      city: "Ribeirão Preto",
      venue: "Teatro X",
      date: "2099-03-11",
    }),
    it("cidade", { venue: "Outro Bar", date: "2099-03-13" }),
    it("local", { date: "2099-03-20" }),
    it("esgotado", { status: "esgotado" }),
    it("show", { category: "show" }),
    it("tarde", { date: "2099-04-30" }),
    it("lugar", { kind: "lugar" }),
  ];
  expect(
    similarItems(base, items, today).map(
      (x: { it: { id: string } }) => x.it.id,
    ),
  ).toEqual(["local", "cidade", "longe"]);
  expect(
    venueItems(items, venueSlug("Bar Exemplo", "Franca")).map(
      (x: { id: string }) => x.id,
    ),
  ).toEqual(["base", "esgotado", "show", "local", "tarde"]);
});

test("rota /local/ serve o app e recusa slug estranho sem quebrar", async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "rr-"));
  writeFileSync(
    join(dir, "index.html"),
    '<title>Rolê Radar</title><meta property="og:title" content="">',
  );
  const handler = createHandler(
    dir,
    (day) =>
      ({
        today: day,
        events: [
          {
            id: "1",
            title: "Peça",
            date: "2099-03-15",
            time: null,
            venue: "Teatro Exemplo",
            city: "Franca",
            image: null,
          },
        ],
      }) as unknown as Catalog,
  );
  const ok = await handler(
    new Request("http://x.test/local/teatro-exemplo-franca"),
  ).text();
  expect(ok).toContain("Teatro Exemplo · Franca");
  const res = handler(new Request("http://x.test/local/%3Cscript%3E"));
  expect(res.status).toBe(200);
  expect(await res.text()).not.toContain("<script>");
});
