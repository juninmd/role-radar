import { expect, test } from "bun:test";
import { pareceNoticia } from "../src/extract.ts";

// \b não reconhece "á"/"ã" como letra: "está" e "será" não eram verbos de manchete.
test("verbos acentuados marcam manchete", () => {
  expect(pareceNoticia("Banda está no palco")).toBe(true);
  expect(pareceNoticia("Show será dia 10")).toBe(true);
  expect(pareceNoticia("Festival de Jazz")).toBe(false);
  // Palavra que só contém o verbo não conta.
  expect(pareceNoticia("Festival Contem Samba")).toBe(false);
});
