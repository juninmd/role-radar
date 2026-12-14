import { beforeEach, expect, test } from "bun:test";
// @ts-expect-error módulo JS do frontend, sem declaração de tipos
import { toItems } from "../public/js/data.js";
import { env } from "../src/config/env.ts";
import { db } from "../src/db.ts";
import { digest } from "../src/digest.ts";
import { splitPresale } from "../src/sources/cinema.ts";
import { json, stubFetch } from "./fetch.ts";

// A lista "nowplaying" da Ingresso.com traz filmes em pré-venda (ex.:
// Vingadores: Doutor Destino) misturados ao cartaz. O painel punha todos na
// data de hoje e o digest os anunciava "em cartaz hoje" antes da estreia.

const TZ = "America/Sao_Paulo";
const inDays = (n: number) =>
  new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA", {
    timeZone: TZ,
  });

const filme = (title: string, premiere: string | null) => ({
  title,
  rating: null,
  genre: null,
  link: "https://www.ingresso.com/filme/x",
  poster: null,
  trailer: null,
  premiere,
  duration: null,
});

test("splitPresale separa estreia futura do que passa hoje", () => {
  const { playing, presale } = splitPresale(
    [
      filme("Já Estreou", "2026-11-20"),
      filme("Estreia Hoje", "2026-12-14"),
      filme("Sem Data", null),
      filme("Doutor Destino", "2026-12-18"),
      filme("Mais Longe", "2027-01-08"),
    ],
    "2026-12-14",
  );
  expect(playing.map((m) => m.title)).toEqual([
    "Já Estreou",
    "Estreia Hoje",
    "Sem Data",
  ]);
  expect(presale.map((m) => m.title)).toEqual(["Doutor Destino", "Mais Longe"]);
});

const catalogo = (events: unknown[] = []) => ({
  today: "2026-12-14",
  generatedAt: "2026-12-14T12:00:00.000Z",
  events,
  spots: [],
  cinema: {
    at: "2026-12-14T09:00:00.000Z",
    days: [
      {
        city: "Franca",
        cinema: "Moviecom Franca",
        pin: null,
        movies: [
          filme("Avatar", "2026-12-04"),
          filme("Vingadores: Doutor Destino", "2026-12-18"),
        ],
      },
    ],
  },
});

test("painel: filme em pré-venda fica no dia da estreia, não hoje", () => {
  const films = toItems(catalogo()).filter(
    (i: { kind: string }) => i.kind === "filme",
  );
  const byTitle = Object.fromEntries(
    films.map((f: { title: string }) => [f.title, f]),
  );
  expect(byTitle.Avatar.date).toBe("2026-12-14");
  expect(byTitle.Avatar.presale).toBe(false);
  const destino = byTitle["Vingadores: Doutor Destino"];
  expect(destino.date).toBe("2026-12-18");
  expect(destino.presale).toBe(true);
  expect(destino.description).toContain("pré-venda · estreia 18/12/2026");
});

test("painel: pré-venda não duplica o evento 'Estreia:' do mesmo dia", () => {
  const items = toItems(
    catalogo([
      {
        id: "e1",
        title: "Estreia: Vingadores: Doutor Destino",
        date: "2026-12-18",
        createdAt: "2026-12-10T00:00:00.000Z",
      },
    ]),
  );
  const titles = items.map((i: { title: string }) => i.title);
  expect(titles).toContain("Estreia: Vingadores: Doutor Destino");
  expect(titles).not.toContain("Vingadores: Doutor Destino");
  expect(titles).toContain("Avatar");
});

beforeEach(() => {
  env.telegramToken = "t";
  env.telegramChatIds = ["1"];
  db.exec(
    "DELETE FROM items; DELETE FROM events; DELETE FROM digest_runs; DELETE FROM snapshots;",
  );
});

test("digest: pré-venda não sai como em cartaz hoje", async () => {
  const bodies: string[] = [];
  stubFetch(async (url, init) => {
    if (url.includes("api-content.ingresso.com/v0/templates/nowplaying"))
      return json([
        {
          title: "Filme Em Cartaz",
          isPlaying: true,
          premiereDate: { localDate: `${inDays(-10)}T00:00:00+00:00` },
        },
        {
          title: "Filme Pre Venda",
          isPlaying: true,
          premiereDate: { localDate: `${inDays(4)}T00:00:00+00:00` },
        },
      ]);
    if (!url.startsWith("https://api.telegram.org/"))
      return new Response("", { status: 404 });
    bodies.push(String(init?.body));
    return json({ ok: true });
  });
  await digest();
  const ficha = bodies.find((b) => b.includes("Em cartaz hoje")) ?? "";
  expect(ficha).toContain("Filme Em Cartaz");
  const [hoje, preVenda] = ficha.split("Pré-venda");
  expect(hoje).not.toContain("Filme Pre Venda");
  expect(preVenda).toContain("Filme Pre Venda");
  expect(preVenda).toContain("estreia");
});
