// @ts-nocheck: o frontend é JS sem tipos e tsc não resolve esses imports.
import { expect, test } from "bun:test";
import { fmtPrice } from "../public/js/util.js";

// toLocaleString sem casas fixas mostrava "R$ 19,9" para 19,90.
test("preço mínimo sempre com centavos", () => {
  expect(fmtPrice({ priceMin: 19.9 })).toBe("a partir de R$ 19,90");
  expect(fmtPrice({ priceMin: 1200.5 })).toBe("a partir de R$ 1.200,50");
  expect(fmtPrice({ priceMin: 0 })).toBe("Grátis");
});
