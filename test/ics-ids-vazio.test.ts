import { expect, test } from "bun:test";
import { filterIcsEvents } from "../src/web/server.ts";

// ?ids= vazio (favoritos sem nada salvo) devolvia a agenda inteira.
test("ids vazio devolve agenda vazia", () => {
  const events = [{ id: "a", city: "Franca", category: "show", priceMin: 0 }];
  expect(filterIcsEvents(events as any, new URLSearchParams("ids="))).toEqual(
    [],
  );
  expect(filterIcsEvents(events as any, new URLSearchParams("")).length).toBe(
    1,
  );
});
