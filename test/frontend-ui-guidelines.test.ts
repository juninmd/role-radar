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

// Drawer de detalhe: a faixa fixa de 220px deixava metade da barra lateral
// vazia e cortava pôster alto. Hero em 4:3 com a imagem inteira (contain)
// sobre cópia desfocada de fundo.
test("imagem do detalhe ocupa a barra lateral sem corte", () => {
  const shell = readFileSync(
    join(import.meta.dir, "..", "public/css/shell.css"),
    "utf8",
  );
  expect(shell).toContain("aspect-ratio: 4 / 3");
  expect(shell).toContain(".drawer-hero .hero-bg");
  expect(shell).toContain("object-fit: contain");
  expect(shell).not.toContain("height: 220px");
  const detail = readFileSync(
    join(import.meta.dir, "..", "public/js/detail.js"),
    "utf8",
  );
  expect(detail).toContain("hero-bg");
  expect(detail).not.toContain('loading: "lazy"');
});

// Em 390px os quatro botões da topbar não cabiam e "Filtros" saía da tela.
// Abaixo de 480px o texto longo some, e o botão só de ícone mantém o nome.
test("topbar cabe no celular estreito sem perder o nome dos botões", () => {
  const html = readFileSync(
    join(import.meta.dir, "..", "public/index.html"),
    "utf8",
  );
  expect(css).toMatch(/@media \(max-width: 480px\)\s*\{\s*\.hide-xs/);
  expect(html).toContain(
    'id="share" type="button" aria-label="Compartilhar filtros"',
  );
  expect(html).toContain('<span class="hide-xs"> de mim</span>');
});
