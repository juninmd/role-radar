import { expect, test } from "bun:test";
import type { Event } from "../src/db.ts";
import { calendarUrl } from "../src/digest.ts";

// Festival com horário: o "Salvar na agenda" acabava no 1º dia, não no último.
test("evento com horário e vários dias termina no último dia", () => {
  const url = calendarUrl({
    title: "Festival",
    date: "2026-11-01",
    end_date: "2026-11-03",
    time: "19:00",
    venue: null,
    city: "Franca",
  } as Event);
  expect(decodeURIComponent(url)).toContain("20261103T220000");
});
