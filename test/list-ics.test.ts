import { beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error módulo JS do frontend, sem declaração de tipos
import { listIcsUrl } from "../public/js/lists.js";
import { db } from "../src/db.ts";
import { createList } from "../src/lists.ts";
import type { Catalog, CatalogEvent } from "../src/web/catalog.ts";
import { createHandler } from "../src/web/server.ts";

const dir = mkdtempSync(join(tmpdir(), "rr-list-ics-"));
mkdirSync(join(dir, "js"));
writeFileSync(join(dir, "index.html"), "<h1>ok</h1>");
writeFileSync(join(dir, "js", "main.js"), "export {}");

const ev = (over: Partial<CatalogEvent>): CatalogEvent =>
  ({
    id: "aaaaaaaa",
    title: "Show",
    date: "2099-03-13",
    time: "20:00",
    venue: null,
    city: null,
    price: null,
    priceMin: null,
    description: null,
    category: "show",
    pin: null,
    link: null,
    image: null,
    trailer: null,
    endDate: null,
    createdAt: "2099-03-01T00:00:00.000Z",
    weather: null,
    status: null,
    endTime: null,
    ageRating: null,
    address: null,
    offers: [],
    priceUpFrom: null,
    ...over,
  }) as CatalogEvent;

beforeEach(() => {
  db.exec("DELETE FROM lists; DELETE FROM list_votes;");
});

test("agenda da lista traz só os rolês dela, em ordem e sem cancelado", async () => {
  const events = [
    ev({ id: "cccccccc", title: "Teatro", date: "2099-03-15" }),
    ev({ id: "aaaaaaaa", title: "Show", date: "2099-03-13" }),
    ev({
      id: "bbbbbbbb",
      title: "Cancelado",
      date: "2099-03-14",
      status: "cancelado",
    }),
    ev({ id: "dddddddd", title: "Fora da lista", date: "2099-03-12" }),
    ev({ id: "eeeeeeee", title: "Festa", date: "2099-03-14", time: "22:00" }),
  ];
  const code = createList([
    "cccccccc",
    "aaaaaaaa",
    "bbbbbbbb",
    "eeeeeeee",
  ]) as string;
  const handler = createHandler(
    dir,
    () => ({ today: "2099-03-10", events }) as unknown as Catalog,
  );
  const res = await handler(new Request(`http://x.test/l/${code}/agenda.ics`));
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toContain("text/calendar");
  expect(res.headers.get("content-disposition")).toContain(
    "role-radar-lista.ics",
  );
  expect(res.headers.get("cache-control")).toBe("no-store");
  const body = await res.text();
  const pos = (t: string) => body.indexOf(t);
  expect(body.match(/BEGIN:VEVENT/g)?.length).toBe(3);
  expect(pos("SUMMARY:Show")).toBeLessThan(pos("SUMMARY:Festa"));
  expect(pos("SUMMARY:Festa")).toBeLessThan(pos("SUMMARY:Teatro"));
  expect(body).not.toContain("Cancelado");
  expect(body).not.toContain("Fora da lista");
});

test("código inválido ou lista inexistente devolve 404", async () => {
  const handler = createHandler(
    dir,
    () => ({ today: "2099-03-10", events: [] }) as unknown as Catalog,
  );
  for (const p of [
    "/l/zzzzzzzz/agenda.ics",
    "/l/../../etc/agenda.ics",
    "/l/abcdefgh/agenda.ics",
  ])
    expect((await handler(new Request(`http://x.test${p}`))).status).toBe(404);
});

test("lista sem eventos vivos devolve calendário vazio", async () => {
  const code = createList(["aaaaaaaa"]) as string;
  const handler = createHandler(
    dir,
    () => ({ today: "2099-03-10", events: [] }) as unknown as Catalog,
  );
  const res = await handler(new Request(`http://x.test/l/${code}/agenda.ics`));
  expect(res.status).toBe(200);
  const body = await res.text();
  expect(body).toContain("BEGIN:VCALENDAR");
  expect(body).not.toContain("BEGIN:VEVENT");
});

test("URL do botão da lista aponta para a agenda .ics", () => {
  expect(listIcsUrl("abcdefgh")).toBe("/l/abcdefgh/agenda.ics");
});
