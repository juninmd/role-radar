import { beforeEach, expect, test } from "bun:test";
import { topic } from "../src/config/topic.ts";
import {
  db,
  eventsOn,
  type Item,
  insertItem,
  pendingItems,
} from "../src/db.ts";
import {
  extractEvents,
  publishedStale,
  rankCandidates,
} from "../src/extract.ts";
import { json, stubFetch } from "./fetch.ts";

const TODAY = "2026-12-03";

const item = (over: Partial<Item> & { id: string }): Item => ({
  title: `Show ${over.id} dia 4 de dezembro`,
  link: `https://news.test/${over.id}`,
  source: "teste",
  summary: "show nesta sexta (4)",
  published: "2026-12-03T18:00:00.000Z",
  image: null,
  fetched_at: "2026-12-04T11:00:00.000Z",
  digested: 0,
  ...over,
});

beforeEach(() => {
  db.exec("DELETE FROM items; DELETE FROM events;");
});

// Manchete de rolê fura a fila na frente de notícia com "dia" no texto, mesmo
// buscada antes: dentro do teto diário é ela que precisa ser lida primeiro.
test("rankCandidates põe rolê antes de notícia com data, mesmo mais antigo", () => {
  const noticia = item({
    id: "n1",
    title: "Homem é preso na madrugada deste sábado em Sertãozinho",
    summary: "prisão na madrugada deste sábado dia 3",
    fetched_at: "2026-12-05T11:00:00.000Z",
  });
  const show = item({
    id: "s1",
    title: "Gusttavo Lima em Sertãozinho: show gratuito do embaixador",
    summary: "faz show nesta sexta-feira (4) em Sertãozinho",
    fetched_at: "2026-12-04T11:00:00.000Z",
  });
  const { keep, dupes } = rankCandidates([noticia, show]);
  expect(keep.map((i) => i.id)).toEqual(["s1", "n1"]);
  expect(dupes).toEqual([]);
});

// A mesma matéria entra por dois feeds (link direto + redirect do Google):
// título canônico e dia de publicação iguais = uma leitura só.
test("rankCandidates tira duplicata da mesma matéria do lote", () => {
  const direto = item({ id: "d1", title: "Show em Sertãozinho dia 4" });
  const gnews = item({
    id: "d2",
    title: "Show em Sertãozinho dia 4 - G1",
    link: "https://news.google.com/rss/articles/x",
    source: "Shows em Sertãozinho",
  });
  const outroDia = item({
    id: "d3",
    title: "Show em Sertãozinho dia 4",
    published: "2026-12-04T10:00:00.000Z",
  });
  const { keep, dupes } = rankCandidates([direto, gnews, outroDia]);
  expect(keep.map((i) => i.id).sort()).toEqual(["d1", "d3"]);
  expect(dupes.map((i) => i.id)).toEqual(["d2"]);
});

test("publishedStale: artigo de 2012 buscado em 2026 não gasta IA", () => {
  expect(
    publishedStale(
      item({
        id: "old",
        published: "2012-07-12T07:00:00.000Z",
        fetched_at: "2026-11-13T11:00:00.000Z",
      }),
    ),
  ).toBe(true);
  expect(publishedStale(item({ id: "new" }))).toBe(false);
  expect(publishedStale(item({ id: "np", published: null }))).toBe(false);
});

// Com o item velho e o show na mesma fila, só o show vai pra IA e os dois
// saem da fila: o teto não é gasto com matéria republicada.
test("extract descarta publicação antiga sem chamar a IA com ela", async () => {
  insertItem(
    item({
      id: "old",
      title: "Rodeio de Sertãozinho tem Gusttavo Lima dia 4",
      published: "2012-07-12T07:00:00.000Z",
      fetched_at: "2026-12-03T11:00:00.000Z",
    }),
  );
  insertItem(
    item({
      id: "show",
      fetched_at: "2026-12-03T12:00:00.000Z",
    }),
  );
  const bodies: string[] = [];
  stubFetch(async (_url, init) => {
    bodies.push(String(init?.body ?? ""));
    return json({
      choices: [
        {
          message: {
            content: JSON.stringify([
              {
                title: "Show em Sertãozinho",
                date: "2026-12-04",
                time: "23:00",
                venue: "Parque Ecológico",
                city: "Sertãozinho",
                price: "grátis",
                item: 1,
              },
            ]),
          },
        },
      ],
    });
  });
  await extractEvents(TODAY);
  // A IA só recebe o item fresco (o velho nem é enriquecido).
  expect(bodies.join("")).toContain("Show show dia 4 de dezembro");
  expect(bodies.join("")).not.toContain("Rodeio de Sertãozinho tem Gusttavo");
  expect(pendingItems(10)).toEqual([]);
  expect(eventsOn("2026-12-04")[0]?.city).toBe("Sertãozinho");
});

test("feed dedicado de shows em Sertãozinho na lista de fontes", () => {
  const feed = topic.feeds.find((f) => f.name === "Shows em Sertãozinho");
  expect(feed).toBeDefined();
  expect(decodeURIComponent(feed?.url ?? "")).toContain("Sertãozinho");
});
