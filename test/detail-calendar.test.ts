// @ts-nocheck: o frontend é JS sem tipos e tsc não resolve esses imports.
import { expect, test } from "bun:test";
import { calendarUrl } from "../public/js/detail.js";
import { calendarUrl as calendarUrlTelegram } from "../src/digest.ts";

const dates = (it) => new URL(calendarUrl(it)).searchParams.get("dates");

// Festival de três dias precisa aparecer como intervalo. No Google Agenda o
// fim de dia inteiro é exclusivo, então o último dia entra com +1.
test("evento de vários dias sai como intervalo completo", () => {
  expect(
    dates({
      title: "Festival",
      date: "2026-10-25",
      endDate: "2026-10-27",
      time: null,
    }),
  ).toBe("20261025/20261028");
});

test("evento de um dia continua de um dia só", () => {
  expect(
    dates({ title: "Show", date: "2026-10-25", endDate: null, time: null }),
  ).toBe("20261025/20261025");
});

test("evento de vários dias com horário termina no último dia", () => {
  expect(
    dates({
      title: "Festival",
      date: "2026-10-25",
      endDate: "2026-10-27",
      time: "20:00",
    }),
  ).toBe("20261025T200000/20261027T230000");
});

// O link cortava às 23:59 o show que passa da meia-noite, e o botão do Telegram
// ignorava o término: site, bot e .ics precisam marcar o mesmo horário.
test.each([
  ["22:00", "04:00", "20261108T040000"],
  ["22:30", null, "20261108T013000"],
  ["20:00", "21:30", "20261107T213000"],
  ["09:00", "22:00", "20261107T220000"],
  ["20:00", "00:00", "20261107T230000"],
  ["20:00", "19:00", "20261107T230000"],
])(
  "rolê das %s às %s termina em %s, no site e no Telegram",
  (time, endTime, fim) => {
    const ev = { title: "Baile", date: "2026-11-07", time };
    expect(dates({ ...ev, endTime, endDate: null })).toEndWith(`/${fim}`);
    const bot = calendarUrlTelegram({
      ...ev,
      end_time: endTime,
      end_date: null,
    });
    expect(new URL(bot).searchParams.get("dates")).toEndWith(`/${fim}`);
  },
);

test("horário que não existe vira evento de dia inteiro", () => {
  expect(dates({ title: "Show", date: "2026-10-25", time: "25:00" })).toBe(
    "20261025/20261025",
  );
});
