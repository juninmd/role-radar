import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { env } from "../src/config/env.ts";
import { db, insertItem } from "../src/db.ts";
import { extractEvents } from "../src/extract.ts";
import { json, stubFetch } from "./fetch.ts";

const TODAY = "2026-09-26";

const item = (n: number, title: string) => ({
  id: `i${n}`,
  title,
  link: `https://news.test/${n}`,
  source: "teste",
  summary: null,
  published: null,
  image: null,
  fetched_at: `2026-09-26T00:00:${String(50 - n).padStart(2, "0")}Z`,
});

const completion = (events: unknown[]) =>
  json({ choices: [{ message: { content: JSON.stringify(events) } }] });

// O "item" da IA é a posição no lote, que segue o ranking — não o id do teste.
// A resposta acha a posição pelo título que foi de fato enviado.
const byTitle =
  (events: { title: string; date: string; from: string }[]) =>
  async (_url: string | URL | Request, init?: RequestInit) => {
    const body = String(init?.body ?? "");
    const msg = body ? (JSON.parse(body).messages?.at(-1)?.content ?? "") : "";
    const pos = (t: string) =>
      Number(new RegExp(`(\\d+)\\. \\[teste\\] ${t}`).exec(msg)?.[1]);
    return completion(
      events
        .filter((e) => pos(e.from))
        .map(({ from, ...e }) => ({ ...e, item: pos(from) })),
    );
  };

const reasonOf = (id: string) =>
  db
    .query<{ skip_reason: string | null }, [string]>(
      "SELECT skip_reason FROM items WHERE id = ?",
    )
    .get(id)?.skip_reason;

let logs: string[] = [];
let spies: { mockRestore: () => void }[] = [];

beforeEach(() => {
  db.exec("DELETE FROM items; DELETE FROM events;");
  logs = [];
  const capture = (...args: unknown[]) => {
    logs.push(args.join(" "));
  };
  spies = [
    spyOn(console, "log").mockImplementation(capture),
    spyOn(console, "warn").mockImplementation(capture),
  ];
});

afterEach(() => {
  for (const s of spies) s.mockRestore();
});

// Descarte em silêncio era o problema: cada item que sai da fila sem virar
// evento agora diz por quê, no banco e no log da rodada.
test("grava o motivo de cada descarte em items.skip_reason", async () => {
  insertItem(item(1, "Show do Fulano dia 30"));
  insertItem(item(2, "Prefeitura anuncia obra dia 30"));
  insertItem(item(3, "Banda Tal no sábado"));
  insertItem(item(4, "Câmara aprova orçamento"));
  insertItem(item(5, "Festa antiga dia 20"));
  stubFetch(
    byTitle([
      { title: "Show do Fulano", date: "2026-09-30", from: "Show do Fulano" },
      {
        title: "Prefeitura anuncia obra nova no centro",
        date: "2026-09-30",
        from: "Prefeitura anuncia",
      },
      { title: "Festa Antiga", date: "2026-09-20", from: "Festa antiga" },
    ]),
  );
  await extractEvents(TODAY);
  expect(reasonOf("i1")).toBeNull();
  expect(reasonOf("i2")).toBe("manchete");
  expect(reasonOf("i3")).toBe("ia_sem_evento");
  expect(reasonOf("i4")).toBe("sem_data");
  expect(reasonOf("i5")).toBe("ja_passou");

  const out = logs.join("\n");
  expect(out).toContain(
    "descartes: ia_sem_evento=1, ja_passou=1, manchete=1, sem_data=1",
  );
  expect(out).toContain(
    '1 evento(s) recusado(s) (manchete): "Prefeitura anuncia obra nova no centro"',
  );
});

// Um item com dois eventos, um válido e outro recusado, virou evento: o
// motivo do recusado não pode marcar o item como descartado.
test("item com um evento válido não fica marcado como descartado", async () => {
  insertItem(item(1, "Festival dia 30"));
  stubFetch(async () =>
    completion([
      { title: "Festival de Inverno", date: "2026-09-30", item: 1 },
      { title: "Festa velha", date: "2026-09-01", item: 1 },
    ]),
  );
  await extractEvents(TODAY);
  expect(reasonOf("i1")).toBeNull();
});

test("avisa quando a fila passa do teto lido", async () => {
  const original = env.digestMaxItems;
  (env as { digestMaxItems: number }).digestMaxItems = 1;
  try {
    for (let n = 1; n <= 12; n++) insertItem(item(n, `Câmara sessão ${n}`));
    stubFetch(async () => completion([]));
    await extractEvents(TODAY);
    expect(logs.join("\n")).toContain(
      "fila com 12 itens; só os 10 mais recentes foram avaliados",
    );
  } finally {
    (env as { digestMaxItems: number }).digestMaxItems = original;
  }
});
