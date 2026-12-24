import { expect, test } from "bun:test";
import type { Event } from "../src/db.ts";
import {
  fdsMessage,
  porDiaDoFds,
  resumoDoFds,
  situacaoDoEvento,
  weekendDays,
} from "../src/fds.ts";

const QUINTA = "2026-12-24";
const [SEX, SAB, DOM] = weekendDays(QUINTA);
let n = 0;
const ev = (over: Partial<Event> = {}): Event =>
  ({
    id: `fds-${++n}`,
    title: `Rolê ${n}`,
    date: SAB,
    time: "20:00",
    venue: "Teatro Exemplo",
    city: "Franca",
    price: "R$ 30",
    link: null,
    image: null,
    trailer: null,
    end_date: null,
    posted_today: 0,
    posted_launch: 0,
    created_at: "2026-12-01T00:00:00Z",
    ...over,
  }) as Event;

test("evento de vários dias ganha selo conforme o dia listado", () => {
  const feira = ev({ date: SEX, end_date: DOM });
  expect(situacaoDoEvento(feira, SEX)).toBe("🎪 começa hoje");
  expect(situacaoDoEvento(feira, SAB)).toBe("🎪 em cartaz");
  expect(situacaoDoEvento(feira, DOM)).toBe("🏁 último dia");
  const show = ev({ date: SAB });
  expect(situacaoDoEvento(show, SAB)).toBeNull();
  // Fim no mesmo dia não vira "último dia".
  expect(situacaoDoEvento(ev({ date: SAB, end_date: SAB }), SAB)).toBeNull();
});

test("post do fds mostra o selo no dia certo, inclusive festival em andamento", () => {
  const feira = ev({ title: "Feira de Artes", date: SEX, end_date: DOM });
  const msg = fdsMessage([feira], QUINTA, { site: "https://radar.test" });
  const linhas = msg?.text.split("\n") ?? [];
  expect(linhas.filter((l) => l.includes("🎪 começa hoje"))).toHaveLength(1);
  expect(linhas.filter((l) => l.includes("🎪 em cartaz"))).toHaveLength(1);
  expect(linhas.filter((l) => l.includes("🏁 último dia"))).toHaveLength(1);
  const i = linhas.findIndex((l) => l.includes("Feira de Artes"));
  expect(linhas[i + 1]).toContain("🎪 começa hoje");
});

test("resumo conta rolês únicos e destaca grátis e último dia", () => {
  const feira = ev({ title: "Festival", date: SEX, end_date: DOM });
  const gratis = ev({ title: "Oficina grátis", date: SAB, price: "Grátis" });
  const esgotadoGratis = ev({
    title: "Já esgotou",
    date: SAB,
    price: "Entrada franca",
    status: "esgotado",
  });
  const pago = ev({ title: "Show pago", date: DOM, price: "R$ 40" });
  const depois = ev({ date: SAB, end_date: "2026-12-29" });
  const eventos = [feira, gratis, esgotadoGratis, pago, depois];
  const grupos = porDiaDoFds(eventos, [SEX, SAB, DOM]);
  const msg = fdsMessage(eventos, QUINTA);
  expect(msg?.text).toContain("_5 rolês · 1 grátis · 1 no último dia_");
  // O resumo fica logo abaixo do título, antes dos dias.
  expect(msg?.text.split("\n").slice(0, 2)).toEqual([
    "🎉 *Seu fim de semana*",
    "_5 rolês · 1 grátis · 1 no último dia_",
  ]);
  expect(resumoDoFds(grupos, [SEX, SAB, DOM])).toBe(
    "5 rolês · 1 grátis · 1 no último dia",
  );
});

test("resumo usa singular e omite selos zerados", () => {
  const livre = ev({ date: SEX, price: "Grátis" });
  const msg = fdsMessage([livre], QUINTA);
  expect(msg?.text.split("\n")[1]).toBe("_1 rolê · 1 grátis_");
  const pago = ev({ date: SEX, price: "R$ 20" });
  expect(fdsMessage([pago], QUINTA)?.text.split("\n")[1]).toBe("_1 rolê_");
});
