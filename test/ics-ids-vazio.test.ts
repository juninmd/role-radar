import { expect, test } from "bun:test";
import type { CatalogEvent } from "../src/web/catalog.ts";
import { filterIcsEvents } from "../src/web/server.ts";

// ?ids= vazio (favoritos sem nada salvo) devolvia a agenda inteira.
test("ids vazio devolve agenda vazia", () => {
  const events = [
    { id: "a", city: "Franca", category: "show", priceMin: 0 },
  ] as unknown as CatalogEvent[];
  expect(filterIcsEvents(events, new URLSearchParams("ids="))).toEqual([]);
  expect(filterIcsEvents(events, new URLSearchParams("")).length).toBe(1);
});
