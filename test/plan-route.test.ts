// @ts-nocheck: o frontend é JS sem tipos e tsc não resolve esses imports.
import { expect, test } from "bun:test";
import { dayRouteUrl } from "../public/js/views/plan-day.js";

const pick = (it) => ({ it: { ...it } });
const base = {
  address: "Rua do Teatro, 100",
  venue: "Teatro Municipal",
  city: "Franca",
  pin: { lat: -20.538, lng: -47.401, approx: false },
};
const params = (url) => new URL(url).searchParams;

test("uma parada usa o endereço completo como destino", () => {
  const url = dayRouteUrl([pick(base)]);
  const p = params(url);
  expect(url.startsWith("https://www.google.com/maps/dir/?")).toBe(true);
  expect(p.get("api")).toBe("1");
  expect(p.get("travelmode")).toBe("driving");
  expect(p.get("destination")).toBe("Rua do Teatro, 100, Franca");
  expect(p.get("origin")).toBeNull();
  expect(p.get("waypoints")).toBeNull();
});

test("duas paradas viram origem e destino na ordem do plano", () => {
  const p = params(
    dayRouteUrl([
      pick(base),
      pick({ ...base, address: "Rua das Palmeiras, 500", venue: "Sesc" }),
    ]),
  );
  expect(p.get("origin")).toBe("Rua do Teatro, 100, Franca");
  expect(p.get("destination")).toBe("Rua das Palmeiras, 500, Franca");
  expect(p.get("waypoints")).toBeNull();
});

test("três paradas põem a do meio nos waypoints", () => {
  const p = params(
    dayRouteUrl([
      pick(base),
      pick({ ...base, address: "Praça Central, s/n" }),
      pick({ ...base, address: "Av. das Nações, 1000" }),
    ]),
  );
  expect(p.get("origin")).toBe("Rua do Teatro, 100, Franca");
  expect(p.get("waypoints")).toBe("Praça Central, s/n, Franca");
  expect(p.get("destination")).toBe("Av. das Nações, 1000, Franca");
});

test("sem endereço cai no local + cidade; pino aproximado não vira coordenada", () => {
  expect(
    params(dayRouteUrl([pick({ venue: "Sesc Franca", city: "Franca" })])).get(
      "destination",
    ),
  ).toBe("Sesc Franca, Franca, SP");
  expect(
    params(
      dayRouteUrl([
        pick({ city: "Franca", pin: { lat: -20.5, lng: -47.4, approx: true } }),
      ]),
    ).get("destination"),
  ).toBe("Franca, SP");
  expect(
    params(
      dayRouteUrl([
        pick({ pin: { lat: -20.538, lng: -47.401, approx: false } }),
      ]),
    ).get("destination"),
  ).toBe("-20.538,-47.401");
});

test("dia sem nenhuma localização não gera rota", () => {
  expect(dayRouteUrl([])).toBeNull();
  expect(dayRouteUrl([pick({ title: "Sem local" })])).toBeNull();
  expect(
    dayRouteUrl([pick({ pin: { lat: -20.5, lng: -47.4, approx: true } })]),
  ).toBeNull();
});

test("a rota é limitada a dez paradas", () => {
  const picks = Array.from({ length: 12 }, (_, i) =>
    pick({ ...base, address: `Rua ${i}` }),
  );
  const p = params(dayRouteUrl(picks));
  expect(p.get("origin")).toBe("Rua 0, Franca");
  expect(p.get("destination")).toBe("Rua 9, Franca");
  expect(p.get("waypoints").split("|")).toHaveLength(8);
});
