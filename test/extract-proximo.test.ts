import { expect, test } from "bun:test";
import type { Item } from "../src/db.ts";
import { hasDateHint } from "../src/extract.ts";

const item = (title: string) =>
  ({ title, summary: null, body: null }) as unknown as Item;

// "próxim" tinha \b depois: "próximo sábado" não casava e o item era descartado sem IA.
test("'próximo' e 'próxima' contam como pista de data", () => {
  expect(hasDateHint(item("Show no próximo fim de semana"))).toBe(true);
  expect(hasDateHint(item("Festa de aniversário da escola"))).toBe(false);
  expect(hasDateHint(item("Sarau na proxima terça"))).toBe(true);
  expect(hasDateHint(item("Sarau proximo"))).toBe(true);
});
