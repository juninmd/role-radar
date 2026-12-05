import { expect, test } from "bun:test";
import { eventsOn } from "../src/db.ts";
import { syncMegabilheteria } from "../src/sources/megabilheteria.ts";
import { json, stubFetch } from "./fetch.ts";

// Data sem hora chega como "T00:00:00" e o evento era gravado às 00:00.
test("data sem horário não grava 00:00 como horário", async () => {
  stubFetch(async () =>
    json({
      data: [
        {
          name: "Show Sem Hora Meia Noite",
          date: "2026-09-19T00:00:00",
          city: "Franca",
          local: "Teatro",
        },
      ],
      last_page: 1,
    }),
  );
  await syncMegabilheteria("2026-09-01");
  const ev = eventsOn("2026-09-19").find(
    (e) => e.title === "Show Sem Hora Meia Noite",
  );
  expect(ev).toBeDefined();
  expect(ev?.time).toBeNull();
});
