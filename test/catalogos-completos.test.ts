import { beforeEach, expect, test } from "bun:test";
import { db, eventsOn } from "../src/db.ts";
import {
  cityPages,
  eventosEmbutidos,
  syncTicket360,
} from "../src/sources/ticket360.ts";
import { syncUhuu } from "../src/sources/uhuu.ts";
import { syncZigTickets } from "../src/sources/zigtickets.ts";
import { json, stubFetch } from "./fetch.ts";

const TODAY = "2026-12-14";
beforeEach(() => db.exec("DELETE FROM events;"));

// ── Zig: API pública paginada até meta.last_page ──

const zig = (id: number, name: string, city: string) => ({
  id,
  slug: `ev-${id}`,
  name,
  status: "ativo",
  starts_at: "2026-12-31T22:00:00.000-03:00",
  ends_at: "2027-01-01T08:00:00.000-03:00",
  is_closed: false,
  url: `https://zig.tickets/evento/ev-${id}`,
  images: { banner: "https://img.test/b.png", thumbnail: "" },
  location: {
    name: "Art House",
    city,
    formatted_address: `R. Eliseu Guilherme, 354 - Jardim Sumaré, ${city}, SP`,
  },
});

test("Zig lê todas as páginas da API, mesmo com página incompleta no meio", async () => {
  const pedidas: number[] = [];
  stubFetch(async (url) => {
    if (!url.includes("/api/public/v1/events")) return new Response("<html>");
    const p = Number(new URL(url).searchParams.get("page"));
    pedidas.push(p);
    // Página 1 com 48 (menos de 50) não pode encerrar: last_page é 3.
    const data =
      p === 3
        ? [zig(999, "Art House Réveillon 2027", "Ribeirão Preto")]
        : Array.from({ length: 48 }, (_, i) =>
            zig(p * 100 + i, `Show ${p}-${i}`, "São Paulo"),
          );
    return json({ data, meta: { total: 97, per_page: 50, last_page: 3 } });
  });
  await syncZigTickets(TODAY);
  expect(pedidas).toEqual([1, 2, 3]);
  const ev = eventsOn("2026-12-31");
  expect(ev.map((e) => e.title)).toEqual(["Art House Réveillon 2027"]);
  expect(ev[0].link).toBe("https://zig.tickets/evento/ev-999");
  expect(ev[0].time).toBe("22:00");
});

// ── Uhuu: catálogo da home, sem a busca ──

const uhuuCard = (id: number, nome: string, cidade: string, data: string) => `
<div class="item card-evento" id="portal-card-event-${id}">
  <a href="https://uhuu.com/evento/sp/x/${id}"></a>
  <script>gtag("event","select_item",{items: [{item_name: '${nome}', event_date: '${data}', event_hour: '21:00', local_nome: 'Teatro', local_cidade: '${cidade}', local_uf: 'SP', price: '80,00'}]})</script>
</div>`;

test("Uhuu lê a home inteira, tira repetidos e não usa a busca", async () => {
  const urls: string[] = [];
  stubFetch(async (url) => {
    urls.push(url);
    return new Response(
      [
        uhuuCard(1, "Stand-up em Franca", "Franca", "15/01/2027"),
        uhuuCard(1, "Stand-up em Franca", "Franca", "15/01/2027"),
        uhuuCard(2, "Musical em Natal", "Natal", "16/01/2027"),
        uhuuCard(3, "Orquestra Ribeirão", "Ribeirão Preto", "20/10/2027"),
      ].join("\n"),
    );
  });
  expect(await syncUhuu(TODAY)).toBe(2);
  expect(urls).toEqual(["https://uhuu.com/"]);
  expect(eventsOn("2027-10-20").map((e) => e.title)).toEqual([
    "Orquestra Ribeirão",
  ]);
});

// ── Ticket360: páginas de cidade com o JSON embutido ──

test("cityPages pega as cidades da região do sitemap e as de busca", () => {
  const sitemap = `<urlset>
<url><loc>https://www.ticket360.com.br/cidade/sp/sao-paulo</loc></url>
<url><loc>https://www.ticket360.com.br/cidade/sp/sertaozinho</loc></url>
<url><loc>https://www.ticket360.com.br/cidade/mg/uberaba</loc></url>
</urlset>`;
  const p = cityPages(sitemap);
  expect(p).toContain("https://www.ticket360.com.br/cidade/mg/uberaba");
  expect(p).toContain("https://www.ticket360.com.br/cidade/sp/sertaozinho");
  expect(p).toContain("https://www.ticket360.com.br/cidade/sp/ribeirao-preto");
  expect(p).not.toContain("https://www.ticket360.com.br/cidade/sp/sao-paulo");
});

const rsc = (events: object[]) =>
  `<script>self.__next_f.push([1,"${JSON.stringify({ events, outro: "[x]" }).replaceAll('"', '\\"')}"])</script>`;

test("eventosEmbutidos lê o array inteiro, além dos 24 cards visíveis", () => {
  const evs = Array.from({ length: 111 }, (_, i) => ({
    id: String(i),
    slug: `s-${i}`,
    title: `Ev "${i}" [x]`,
    city: "São Paulo",
    date: "2026-12-20",
  }));
  expect(eventosEmbutidos(rsc(evs))).toHaveLength(111);
});

test("Ticket360 grava eventos da região das páginas de cidade", async () => {
  stubFetch(async (url) => {
    if (url.includes("sitemap"))
      return new Response(
        "<urlset><url><loc>https://www.ticket360.com.br/cidade/sp/sertaozinho</loc></url></urlset>",
      );
    if (url.endsWith("/cidade/sp/sertaozinho"))
      return new Response(
        rsc([
          {
            id: "34643",
            slug: "ingressos-para-show",
            title: "Show no Teatro",
            venue: "Teatro Municipal",
            city: "Sertãozinho",
            uf: "SP",
            date: "2027-01-23",
            time: "20h30",
            image: "https://img.test/a.jpg",
          },
          {
            id: "1",
            slug: "fora",
            title: "Show em Campinas",
            city: "Campinas",
            date: "2027-01-23",
          },
        ]),
        { headers: { "content-type": "text/html; charset=utf-8" } },
      );
    return new Response("<html>Cidade não encontrada</html>");
  });
  expect(await syncTicket360(TODAY)).toBe(1);
  const [ev] = eventsOn("2027-01-23");
  expect(ev.title).toBe("Show no Teatro");
  expect(ev.time).toBe("20:30");
  expect(ev.link).toBe(
    "https://www.ticket360.com.br/evento/34643/ingressos-para-show",
  );
});
