import { expect, test } from "bun:test";
import { vendaEm } from "../src/digest.ts";

// "https://" passa no safeUrl mas não é URL: new URL lançava e derrubava o digest.
test("link http(s) inválido não quebra a linha de vendas", () => {
  expect(vendaEm("https://")).toBeNull();
  expect(vendaEm("https://Sesi Franca.com")).toBeNull();
});
