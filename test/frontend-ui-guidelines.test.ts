import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Diretrizes de interface web (vercel-labs/web-interface-guidelines): estes
// pontos já voltaram como regressão uma vez — alvo de toque e zoom do iOS.
const css = [
  "base.css",
  "controls.css",
  "shell.css",
  "lists.css",
  "play.css",
  "map.css",
]
  .map((f) =>
    readFileSync(join(import.meta.dir, "..", "public/css", f), "utf8"),
  )
  .join("\n");

test("alvo de toque de 44px no ponteiro coarse, sem botão de 32px", () => {
  expect(css).toContain("min-height: 44px");
  // No mobile os botões da topbar tinham 32px: a regressão era no shell.css.
  const shell = readFileSync(
    join(import.meta.dir, "..", "public/css/shell.css"),
    "utf8",
  );
  expect(shell).not.toContain("min-height: 32px");
});

test("input de 16px no mobile para o iOS não dar zoom no foco", () => {
  expect(css).toContain("font-size: 16px");
});

test("safe-area, overscroll e toque sem zoom/duplo-toque", () => {
  expect(css).toContain("env(safe-area-inset-bottom");
  expect(css).toContain("overscroll-behavior: contain");
  expect(css).toContain("overscroll-behavior: none");
  expect(css).toContain("touch-action: manipulation");
  expect(css).toContain("scroll-margin-top");
});

test("números tabulares em preço, hora e contadores", () => {
  expect(
    css.match(/font-variant-numeric: tabular-nums/g)?.length,
  ).toBeGreaterThanOrEqual(4);
});

test("nenhuma transição genérica anima layout sem querer", () => {
  expect(css).not.toMatch(/transition:\s*all\b/);
});
