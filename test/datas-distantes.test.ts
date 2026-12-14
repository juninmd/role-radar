import { beforeEach, expect, test } from "bun:test";
// @ts-expect-error módulo JS do frontend, sem declaração de tipos
import { applyFilters, dayRange, monthsAhead } from "../public/js/data.js";
import { handleCommand, parseDiaArg } from "../src/bot.ts";
import { db, eventsOn, upsertEvent } from "../src/db.ts";
import { syncSympla } from "../src/sources/sympla.ts";
import { stubFetch } from "./fetch.ts";

const TODAY = "2026-12-14";

beforeEach(() => db.exec("DELETE FROM events; DELETE FROM chat_preferences;"));

// ── Sympla: o réveillon de Ribeirão estava na página 3 ──

const listing = (evs: object[]) =>
  new Response(
    evs
      .map((e) =>
        JSON.stringify({ end_date: null, ...e, event_type: "NORMAL" }),
      )
      .join(",")
      .replaceAll('"', '\\"'),
  );

const card = (name: string, start: string, city: string) => ({
  name,
  url: `https://www.sympla.com.br/evento/${encodeURIComponent(name)}`,
  start_date: start,
  location: { name: "Casa", city },
});

const page = (prefix: string, city: string, n = 24) =>
  Array.from({ length: n }, (_, i) =>
    card(`${prefix} ${i}`, "2026-12-20T23:00:00+00:00", city),
  );

test("Sympla segue as páginas de Ribeirão até achar o réveillon", async () => {
  const calls = stubFetch(async (url) => {
    if (!url.includes("ribeirao-preto-sp")) return listing([]);
    const p = Number(new URL(url).searchParams.get("page") ?? "1");
    if (p === 1) return listing(page("rp1", "Ribeirão Preto"));
    if (p === 2) return listing(page("rp2", "Ribeirão Preto"));
    if (p === 3)
      return listing([
        card(
          "Réveillon 2027 Hard Rock",
          "2027-01-01T00:00:00+00:00",
          "Ribeirão Preto",
        ),
        ...page("rp3", "Ribeirão Preto", 5),
      ]);
    return listing(page("nunca", "Ribeirão Preto"));
  });
  await syncSympla(TODAY);
  expect(eventsOn("2026-12-31").map((e) => e.title)).toContain(
    "Réveillon 2027 Hard Rock",
  );
  // Página 3 veio com 6 cards (não cheia): a 4 não é pedida.
  expect(calls.some((u) => u.includes("ribeirao-preto-sp?page=4"))).toBe(false);
});

test("Sympla para quando a página só traz evento de fora da região", async () => {
  const calls = stubFetch(async (url) => {
    if (!url.includes("franca-sp")) return listing([]);
    const p = Number(new URL(url).searchParams.get("page") ?? "1");
    return p === 1
      ? listing(page("franca", "Franca"))
      : listing(page(`sp${p}`, "São Paulo"));
  });
  await syncSympla(TODAY);
  const franca = calls.filter((u) => u.includes("/eventos/franca-sp"));
  // Página 1 cheia e da região → pede a 2; a 2 é toda de fora → para.
  expect(franca).toHaveLength(2);
});

test("cidade vizinha também segue as páginas enquanto tiver evento dela", async () => {
  const calls = stubFetch(async (url) => {
    if (!url.includes("batatais-sp")) return listing([]);
    const p = Number(new URL(url).searchParams.get("page") ?? "1");
    return p === 1
      ? listing(page("bat1", "Batatais"))
      : listing(page(`bat${p}`, "Batatais", 3));
  });
  await syncSympla(TODAY);
  // Página 2 veio incompleta: é a última.
  expect(calls.filter((u) => u.includes("batatais-sp"))).toHaveLength(2);
});

test("Sympla para se o site ignorar ?page e repetir a mesma lista", async () => {
  const mesma = page("rep", "Franca");
  const calls = stubFetch(async (url) =>
    url.includes("franca-sp") ? listing(mesma) : listing([]),
  );
  await syncSympla(TODAY);
  expect(calls.filter((u) => u.includes("/eventos/franca-sp"))).toHaveLength(2);
});

// ── Telegram: /dia para qualquer data ──

const evento = (title: string, date: string) =>
  upsertEvent({
    title,
    date,
    time: "22:00",
    venue: "Art House",
    city: "Ribeirão Preto",
    price: null,
    link: "https://ev.test/1",
    image: null,
  });

test("parseDiaArg entende dia/mês, ISO, por extenso e nome da data", () => {
  expect(parseDiaArg("31/12", TODAY)).toBe("2026-12-31");
  expect(parseDiaArg("réveillon", TODAY)).toBe("2026-12-31");
  expect(parseDiaArg("Ano Novo", TODAY)).toBe("2026-12-31");
  expect(parseDiaArg("25 de janeiro", TODAY)).toBe("2027-01-25");
  expect(parseDiaArg("2027-02-13", TODAY)).toBe("2027-02-13");
  // Dia/mês que já passou neste ano é o do ano que vem.
  expect(parseDiaArg("10/12", TODAY)).toBe("2027-12-10");
  expect(parseDiaArg("2026-12-01", TODAY)).toBeNull();
  expect(parseDiaArg("", TODAY)).toBeNull();
  expect(parseDiaArg("qualquer coisa", TODAY)).toBeNull();
});

test("/dia réveillon lista o que cai em 31/12", () => {
  evento("Art House Réveillon 2027", "2026-12-31");
  evento("Show de janeiro", "2027-01-10");
  const res = handleCommand(
    { command: "dia", args: ["réveillon"] },
    "100",
    TODAY,
  );
  expect(res).toHaveLength(1);
  expect(res[0].text).toContain("Art House Réveillon 2027");
  expect(res[0].text).not.toContain("Show de janeiro");
});

test("/dia sem data ou sem evento explica o que fazer", () => {
  expect(
    handleCommand({ command: "dia", args: [] }, "100", TODAY)[0].text,
  ).toContain("/dia 31/12");
  expect(
    handleCommand({ command: "dia", args: ["20/03"] }, "100", TODAY)[0].text,
  ).toContain("Nenhum evento");
});

// ── Dashboard: dia ou mês distante no filtro ──

test("dayRange aceita dia e mês inteiro", () => {
  expect(dayRange("2026-12-31")).toEqual(["2026-12-31", "2026-12-31"]);
  expect(dayRange("2027-02")).toEqual(["2027-02-01", "2027-02-28"]);
  expect(dayRange("2028-02")).toEqual(["2028-02-01", "2028-02-29"]);
  expect(dayRange("2027-13")).toBeNull();
  expect(dayRange("lixo")).toBeNull();
});

const item = (id: string, date: string, endDate: string | null = null) => ({
  id,
  kind: "evento",
  title: id,
  date,
  endDate,
  city: "Franca",
  category: "show",
  priceMin: null,
  km: null,
  period: "noite",
});

const filtros = (day: string) => ({
  q: "",
  kinds: ["evento"],
  when: "tudo",
  day,
  periods: [],
  cities: [],
  cats: [],
  price: "qualquer",
  unknownPrice: true,
  maxKm: 0,
  sort: "data",
  onlyFav: false,
  onlyNew: false,
});

test("filtro de dia distante e de mês acham o réveillon e o carnaval", () => {
  const items = [
    item("reveillon", "2026-12-31"),
    item("carnaval", "2027-02-06", "2027-02-10"),
    item("hoje", TODAY),
  ];
  const ids = (day: string) =>
    applyFilters(items, filtros(day), TODAY, new Set()).map(
      (it: { id: string }) => it.id,
    );
  expect(ids("2026-12-31")).toEqual(["reveillon"]);
  expect(ids("2027-02")).toEqual(["carnaval"]);
  expect(ids("2026-12")).toEqual(["hoje", "reveillon"]);
});

test("monthsAhead conta por mês e não cria mês para curso longo", () => {
  const items = [
    item("reveillon", "2026-12-31"),
    item("hoje", TODAY),
    item("carnaval", "2027-02-06"),
    // Curso de dois anos: conta em dezembro, mas não cria 2027-03…2028-12.
    item("curso", "2026-02-02", "2028-12-31"),
  ];
  expect(monthsAhead(items, TODAY)).toEqual([
    { month: "2026-12", n: 3 },
    { month: "2027-02", n: 2 },
  ]);
});
