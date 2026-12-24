// @ts-nocheck: o frontend é JS sem tipos e tsc não resolve esses imports.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { planIcs, planKey, planSummary } from "../public/js/views/plan.js";
import { planAnswers } from "../public/js/views/plan-quiz.js";
import {
  planWeekend,
  slotOf,
  swapPick,
  travelMin,
} from "../public/js/views/plan-score.js";
import { fdsMessage } from "../src/fds.ts";
import { planIcsEvents } from "../src/web/server.ts";

const QUA = "2026-12-23";
const [SEX, SAB, DOM] = ["2026-12-25", "2026-12-26", "2026-12-27"];
const pin = (lat, lng = -47.4) => ({ lat, lng, approx: false });
let n = 0;
const ev = (over = {}) => ({
  id: `e${String(++n).padStart(3, "0")}`,
  kind: "evento",
  title: `Show Exemplo ${n}`,
  category: "show",
  date: SAB,
  time: "20:00",
  endTime: null,
  endDate: null,
  venue: "Teatro Exemplo",
  city: "Franca",
  priceMin: 30,
  km: 1,
  daysAhead: 3,
  pin: pin(-20.53),
  status: null,
  image: null,
  weather: null,
  ...over,
});
const pedido = (over = {}) => ({
  company: "amigos",
  vibe: "agitar",
  budget: "qualquer",
  pace: "cheio",
  reach: "20",
  ...over,
});
const ids = (plan) => plan.days.map((d) => d.picks.map((p) => p.it.id));

test("um rolê por dia no ritmo leve, sexta a domingo, na ordem", () => {
  const evs = [ev({ date: SEX }), ev({ date: SAB }), ev({ date: DOM })];
  const plan = planWeekend(evs, pedido({ pace: "leve" }), QUA);
  expect(plan.days.map((d) => d.day)).toEqual([SEX, SAB, DOM]);
  expect(ids(plan)).toEqual(evs.map((e) => [e.id]));
  expect(plan.total).toBe(90);
});

test("horários que batem nunca entram juntos; com folga, entram", () => {
  const a = ev({ time: "19:00", endTime: "21:00" });
  const bate = ev({ time: "20:30", category: "festa" });
  expect(ids(planWeekend([a, bate], pedido(), QUA))[1]).toHaveLength(1);
  const cabe = ev({ time: "21:30", category: "festa" });
  expect(ids(planWeekend([a, cabe], pedido(), QUA))[1]).toEqual([
    a.id,
    cabe.id,
  ]);
});

test("conta o caminho: 21:30 do outro lado da região não dá tempo", () => {
  const a = ev({ time: "19:00", endTime: "21:00" });
  const longe = ev({
    time: "21:30",
    category: "festa",
    city: "Ribeirão Preto",
    pin: pin(-21.17, -47.81),
    km: 83,
  });
  expect(travelMin(a, longe)).toBeGreaterThan(60);
  const plan = planWeekend([a, longe], pedido({ reach: "120" }), QUA);
  expect(plan.days[1].picks).toHaveLength(1);
  // Pino no centro da cidade: não estima dentro dela, mas entre cidades sim.
  const semEndereco = { ...pin(-20.54), approx: true };
  expect(travelMin(a, ev({ pin: semEndereco }))).toBeNull();
  const longeSemEndereco = { ...longe, pin: { ...longe.pin, approx: true } };
  const p2 = planWeekend([a, longeSemEndereco], pedido({ reach: "120" }), QUA);
  expect(p2.count).toBe(1);
});

test("festival até as 3h não emenda com corrida às 7h30", () => {
  const rock = ev({ time: "22:00", endTime: "03:00" });
  const corrida = ev({ date: DOM, time: "07:30", category: "esporte" });
  const plan = planWeekend([rock, corrida], pedido(), QUA);
  expect(plan.count).toBe(1);
  const tarde = ev({ date: DOM, time: "16:00", category: "esporte" });
  expect(planWeekend([rock, tarde], pedido(), QUA).count).toBe(2);
});

test("orçamento vale para o fim de semana inteiro", () => {
  const evs = [
    ev({ date: SEX, priceMin: 70 }),
    ev({ date: SAB, priceMin: 60 }),
    ev({ date: DOM, priceMin: 40 }),
  ];
  const plan = planWeekend(evs, pedido({ budget: "100" }), QUA);
  expect(plan.total).toBeLessThanOrEqual(100);
  expect(plan.count).toBe(2);
  // "Nada": só o que é grátis de verdade, não o que está sem preço.
  const livre = ev({ date: SEX, priceMin: 0 });
  const semPreco = ev({ date: SAB, priceMin: null });
  expect(
    ids(planWeekend([...evs, livre, semPreco], pedido({ budget: "0" }), QUA)),
  ).toEqual([[livre.id], [], []]);
});

test("esgotado, cancelado, adiado, filme e o que já começou ficam de fora", () => {
  const fora = [
    ev({ status: "esgotado" }),
    ev({ status: "cancelado" }),
    ev({ status: "adiado" }),
    ev({ kind: "filme" }),
  ];
  expect(planWeekend(fora, pedido(), QUA).count).toBe(0);
  const tarde = ev({ date: SAB, time: "15:00" });
  expect(planWeekend([tarde], pedido(), SAB, 14 * 60).count).toBe(1);
  expect(planWeekend([tarde], pedido(), SAB, 16 * 60).count).toBe(0);
});

test("feira de dois dias entra uma vez só", () => {
  const feira = ev({ date: SAB, endDate: DOM, time: "11:00" });
  expect(planWeekend([feira], pedido(), QUA).count).toBe(1);
});

test("com chuva prevista, o lugar fechado passa na frente do parque", () => {
  const chuva = { min: 18, max: 25, chuva: 80, code: 61 };
  const parque = ev({ venue: "Parque Modelo", weather: chuva, km: 0.5 });
  const fechado = ev({ weather: chuva, km: 0.9, time: "20:30" });
  const leve = pedido({ pace: "leve" });
  expect(ids(planWeekend([parque, fechado], leve, QUA))[1]).toEqual([
    fechado.id,
  ]);
  const seco = [parque, fechado].map((e) => ({ ...e, weather: null }));
  expect(ids(planWeekend(seco, leve, QUA))[1]).toEqual([parque.id]);
});

test("trocar mantém os outros, respeita o orçamento e não repete a oferta", () => {
  const sexta = ev({ date: SEX, priceMin: 50 });
  const a = ev({ priceMin: 20, km: 0.5 });
  const caro = ev({ priceMin: 90, time: "20:10" });
  const b = ev({ priceMin: 40, time: "20:20" });
  const evs = [sexta, a, caro, b];
  const req = pedido({ budget: "100", pace: "leve" });
  const plan = planWeekend(evs, req, QUA);
  expect(ids(plan)[1]).toEqual([a.id]);
  const seen = new Set([a.id]);
  const troca = swapPick(plan, SAB, a.id, evs, req, QUA, 0, seen);
  expect(ids(troca)).toEqual([[sexta.id], [b.id], []]);
  expect(troca.total).toBe(90);
  seen.add(b.id);
  expect(swapPick(troca, SAB, b.id, evs, req, QUA, 0, seen)).toBeNull();
});

// Força bruta de invariantes: catálogos aleatórios nunca quebram as regras.
test("plano aleatório nunca estoura orçamento, repete rolê ou cruza horário", () => {
  let semente = 7;
  const rnd = (k) => {
    semente = (semente * 48271) % 2147483647;
    return semente % k;
  };
  const cats = ["show", "festa", "comedia", "teatro", "cultura", "esporte"];
  for (let rodada = 0; rodada < 60; rodada++) {
    const evs = Array.from({ length: 5 + rnd(30) }, () =>
      ev({
        date: [SEX, SAB, DOM][rnd(3)],
        time: rnd(8) ? `${String(7 + rnd(16)).padStart(2, "0")}:30` : null,
        endTime: rnd(2) ? `${String(rnd(24)).padStart(2, "0")}:00` : null,
        priceMin: rnd(5) ? rnd(120) : null,
        category: cats[rnd(cats.length)],
        pin: pin(-20.53 + rnd(60) / 1000),
      }),
    );
    const plan = planWeekend(evs, pedido({ budget: "100" }), QUA);
    const picks = plan.days.flatMap((d) => d.picks);
    expect(plan.total).toBeLessThanOrEqual(100);
    expect(new Set(picks.map((p) => p.it.id)).size).toBe(picks.length);
    for (const d of plan.days) {
      const slots = d.picks.map((p) => slotOf(p.it)).filter(Boolean);
      if (slots.length === 2) expect(slots[0][1]).toBeLessThan(slots[1][0]);
    }
  }
});

test("catálogo grande monta o plano rápido (roda a cada toque)", () => {
  const evs = Array.from({ length: 2000 }, (_, i) =>
    ev({
      date: [SEX, SAB, DOM][i % 3],
      time: `${String(8 + (i % 15)).padStart(2, "0")}:00`,
      endTime: `${String(9 + (i % 15)).padStart(2, "0")}:00`,
      priceMin: i % 90,
    }),
  );
  const t = performance.now();
  planWeekend(evs, pedido({ budget: "200" }), QUA);
  expect(performance.now() - t).toBeLessThan(1000);
});

test("resposta salva inválida volta ao padrão só no campo errado", () => {
  expect(planAnswers({ vibe: "rir", budget: "999" })).toMatchObject({
    vibe: "rir",
    budget: "200",
  });
  expect(planAnswers("null").pace).toBe("cheio");
});

test("resumo diz o custo e avisa quando falta preço", () => {
  expect(planSummary({ total: 110, unknown: 1, count: 3 })).toBe(
    "R$ 110 por pessoa · 3 rolês · 1 sem preço informado",
  );
  expect(planSummary({ total: 0, unknown: 0, count: 1 })).toBe(
    "tudo de graça · 1 rolê",
  );
  expect(planSummary({ total: 0, unknown: 1, count: 1 })).toBe(
    "1 rolê · 1 sem preço informado",
  );
});

test("o post de quinta leva ao plano, e o app offline tem os módulos novos", () => {
  const msg = fdsMessage(
    [{ ...ev({ date: SEX }), end_date: null, price: null, link: null }],
    "2026-12-24",
    { site: "https://radar.test" },
  );
  expect(msg?.buttons.flat().map((b) => b.url)).toContain(
    "https://radar.test/#v=decide&m=fds",
  );
  const sw = readFileSync(join(import.meta.dir, "..", "public/sw.js"), "utf8");
  expect(sw).toContain("/js/views/plan.js");
  expect(sw).toContain("/js/views/plan-day.js");
  expect(sw).toContain("/js/views/plan-quiz.js");
  expect(sw).toContain("/js/views/plan-score.js");
});

test("show de um dia sem horário não divide o dia; exposição divide", () => {
  const show = ev({ time: "20:00" });
  const semHora = ev({ time: null, category: "festa" });
  expect(planWeekend([show, semHora], pedido(), QUA).count).toBe(1);
  const expo = { ...semHora, endDate: DOM };
  expect(planWeekend([show, expo], pedido(), QUA).count).toBe(2);
});

test("a agenda do plano põe a exposição só no dia escolhido", () => {
  const expo = ev({ date: QUA, endDate: "2027-01-10", time: null });
  const show = ev({ date: SEX });
  const plan = {
    days: [
      { day: SEX, picks: [{ it: show }] },
      { day: SAB, picks: [{ it: expo }] },
    ],
  };
  const plano = new URL(planIcs(plan), "http://x").searchParams.get("plano");
  const out = planIcsEvents([expo, show], plano);
  expect(out.map((e) => [e.id, e.date, e.endDate])).toEqual([
    [show.id, SEX, null],
    [expo.id, SAB, null],
  ]);
  // Dia em que o rolê não acontece, id inventado e lixo não viram evento.
  expect(
    planIcsEvents([show], `${show.id}.${DOM},x.${SEX},${show.id}.2026-13,,`),
  ).toEqual([]);
});

const muitos = (k, over) => Array.from({ length: k }, () => ev(over));

test("rolê caro demais não esconde o que cabe no orçamento", () => {
  const evs = [SEX, SAB, DOM].flatMap((date) => [
    ...muitos(12, { date, priceMin: 150, km: 0.1 }),
    ev({ date, priceMin: 20, km: 9 }),
  ]);
  const plan = planWeekend(evs, pedido({ budget: "100", pace: "leve" }), QUA);
  expect([plan.count, plan.total]).toEqual([3, 60]);
  // Caro, mas dentro do teto: um de R$ 90 não pode levar o fim de semana todo.
  const teto = evs.map((e) =>
    e.priceMin === 150 ? { ...e, priceMin: 90 } : e,
  );
  const p2 = planWeekend(teto, pedido({ budget: "100", pace: "leve" }), QUA);
  expect(p2.count).toBe(3);
});

test("noite cheia não esconde a feira da tarde que cabe junto", () => {
  const evs = [
    ...muitos(12, { time: "21:00", km: 0.1 }),
    ev({ time: "14:00", category: "gastronomia", km: 9 }),
  ];
  expect(planWeekend(evs, pedido(), QUA).days[1].picks).toHaveLength(2);
});

test("espalha pelos dias em vez de deixar sexta vazia", () => {
  const evs = [SEX, SAB, DOM].flatMap((date) => [
    ev({ date, time: "14:00", priceMin: 50 }),
    ev({ date, time: "20:00", priceMin: 50 }),
  ]);
  const apertado = planWeekend(evs, pedido({ budget: "100" }), QUA);
  expect(apertado.days.filter((d) => d.picks.length)).toHaveLength(2);
  const esporte = [SEX, SAB, DOM].map((date) =>
    ev({ date, category: "esporte" }),
  );
  expect(
    planWeekend(esporte, pedido({ company: "sozinho", pace: "leve" }), QUA)
      .count,
  ).toBe(3);
});

test("a mesma peça em duas sessões entra uma vez só, também na troca", () => {
  const s1 = ev({ title: "Espetáculo Exemplo", date: SAB });
  const s2 = ev({ title: "Espetaculo  Exemplo", date: DOM });
  const outro = ev({ date: DOM, km: 5 });
  const req = pedido({ pace: "leve" });
  expect(planWeekend([s1, s2], req, QUA).count).toBe(1);
  const plan = planWeekend([s1, outro], req, QUA);
  const troca = swapPick(
    plan,
    DOM,
    outro.id,
    [s1, s2, outro],
    req,
    QUA,
    0,
    new Set(),
  );
  expect(troca).toBeNull();
});

test("a chuva que conta é a da cidade do rolê", () => {
  const w = (chuva) => ({ min: 18, max: 25, chuva, code: 61 });
  const rp = { city: "Ribeirão Preto", weather: w(0), km: 80 };
  const evs = [
    ev({ weather: w(90), category: "cultura" }),
    ev({ ...rp, venue: "Parque Modelo", category: "festa", image: "x" }),
    ev({ ...rp, category: "festa" }),
  ];
  const [, sab] = planWeekend(
    evs,
    pedido({ reach: "120", pace: "leve" }),
    QUA,
  ).days;
  expect(sab.picks[0].it.venue).toBe("Parque Modelo");
  expect([sab.city, sab.weather.chuva]).toEqual(["Ribeirão Preto", 0]);
});

test("recarga com os mesmos rolês mantém o plano; mudança de status refaz", () => {
  const evs = [ev(), ev()];
  const k = (l) => planKey(pedido(), l, { name: "Centro" }, QUA);
  expect(k(evs.map((e) => ({ ...e, isNew: false })))).toBe(k(evs));
  expect(k([{ ...evs[0], status: "esgotado" }, evs[1]])).not.toBe(k(evs));
  // Desfavoritar com "só favoritos" tira o item da lista que chega aqui.
  expect(k([evs[0]])).not.toBe(k(evs));
});
