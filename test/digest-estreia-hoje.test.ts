import { expect, test } from "bun:test";
import { movieBits } from "../src/digest.ts";

// Estreia no próprio dia saía como "estreou", porque a comparação era só ">".
test("estreia de hoje sai como estreia, não como já estreou", () => {
  const link = "https://example.com/filme";
  const bits = movieBits(
    { premiere: "2026-12-04", trailer: null, link },
    "2026-12-04",
  );
  expect(bits).toContain("estreia");
  expect(bits).not.toContain("estreou");
});
