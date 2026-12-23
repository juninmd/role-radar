// @ts-nocheck: o frontend é JS sem tipos e tsc não resolve esses imports.
import { expect, test } from "bun:test";
import { covers } from "../public/js/data.js";
import { score } from "../public/js/views/decide-score.js";

const show = {
  id: "s1",
  category: "show",
  priceMin: 0,
  km: 1,
  daysAhead: 0,
  image: null,
};
const pedido = {
  company: "amigos",
  vibe: "agitar",
  when: "qualquer",
  budget: "qualquer",
  reach: "20",
};

// A roleta sorteava rolê esgotado e até cancelado como "Bora!".
test("Me decide não sorteia esgotado nem cancelado", () => {
  for (const status of ["esgotado", "cancelado"])
    expect(score({ ...show, status }, pedido, "2026-12-20")).toBeNull();
  // Últimos ingressos e adiado ainda valem: dá para ir.
  for (const status of [null, "ultimos", "adiado"])
    expect(score({ ...show, status }, pedido, "2026-12-20")).not.toBeNull();
});

// O contador "no fds" só via quem começa no fim de semana; o filtro via todos.
test("exposição em cartaz desde segunda conta no fim de semana", () => {
  const expo = { date: "2026-12-21", endDate: "2027-01-10" };
  expect(covers(expo, "2026-12-25", "2026-12-27")).toBe(true);
  expect(covers({ date: "2026-12-21" }, "2026-12-25", "2026-12-27")).toBe(
    false,
  );
  expect(covers({ date: null }, "2026-12-25", "2026-12-27")).toBe(false);
});
