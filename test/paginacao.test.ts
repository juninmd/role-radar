import { beforeEach, expect, test } from "bun:test";
import { db } from "../src/db.ts";
import { PAGINAS_SEGURANCA, todasAsPaginas } from "../src/sources/comum.ts";
import { syncMegabilheteria } from "../src/sources/megabilheteria.ts";
import { syncSesc } from "../src/sources/sesc.ts";
import { json, stubFetch } from "./fetch.ts";

const TODAY = "2026-12-14";

beforeEach(() => db.exec("DELETE FROM events;"));

test("todasAsPaginas lê até a página vazia", async () => {
  const pedidas: number[] = [];
  const itens = await todasAsPaginas(
    "t",
    async (p) => {
      pedidas.push(p);
      return { itens: p <= 3 ? [`${p}a`, `${p}b`] : [] };
    },
    (x) => x,
  );
  expect(itens).toHaveLength(6);
  expect(pedidas).toEqual([1, 2, 3, 4]);
});

test("todasAsPaginas para quando a página só repete", async () => {
  const pedidas: number[] = [];
  await todasAsPaginas(
    "t",
    async (p) => {
      pedidas.push(p);
      return { itens: ["x", "y"] };
    },
    (x) => x,
  );
  expect(pedidas).toEqual([1, 2]);
});

test("todasAsPaginas respeita fim e a trava de segurança", async () => {
  let n = 0;
  await todasAsPaginas(
    "t",
    async (p) => ({ itens: [String(p)], fim: p === 2 }),
    (x) => x,
  );
  const sem = await todasAsPaginas(
    "t",
    async (p) => {
      n = p;
      return { itens: [String(p)] };
    },
    (x) => x,
  );
  expect(sem).toHaveLength(PAGINAS_SEGURANCA);
  expect(n).toBe(PAGINAS_SEGURANCA);
});

test("todasAsPaginas guarda o que veio se uma página do meio falhar", async () => {
  const itens = await todasAsPaginas(
    "t",
    async (p) => {
      if (p === 2) throw new Error("HTTP 500");
      return { itens: [String(p)] };
    },
    (x) => x,
  );
  expect(itens).toEqual(["1"]);
});

test("Mega Bilheteria lê todas as páginas de last_page, além das 10 antigas", async () => {
  const calls = stubFetch(async (url) => {
    const p = Number(new URL(url).searchParams.get("page"));
    return json({
      last_page: 12,
      data: [
        {
          code: p,
          name: `Show ${p}`,
          date: "2026-12-31T21:00:00",
          city: "Franca",
          local: "Teatro",
        },
      ],
    });
  });
  const n = await syncMegabilheteria(TODAY);
  expect(calls).toHaveLength(12);
  expect(n).toBe(12);
});

test("SESC segue as páginas enquanto vierem cheias", async () => {
  const atividade = (u: number, p: number, i: number) => ({
    titulo: `Atividade ${u}-${p}-${i}`,
    link: `/atividade/${u}-${p}-${i}`,
    dataProxSessao: "2027-01-10T20:00:00",
  });
  const calls = stubFetch(async (url) => {
    const u = new URL(url);
    const p = Number(u.searchParams.get("page"));
    const local = Number(u.searchParams.get("local"));
    const n = p === 1 ? 40 : p === 2 ? 7 : 0;
    return json({
      atividade: Array.from({ length: n }, (_, i) => atividade(local, p, i)),
    });
  });
  const n = await syncSesc(TODAY);
  // Duas unidades × (página cheia + página incompleta).
  expect(calls).toHaveLength(4);
  expect(n).toBe(2 * 47);
});
