import { isOff, weekendDays } from "../data.js";
import { distanceKm } from "../util.js";
import { score } from "./decide-score.js";

// Mesma suposição do "Pôr na agenda" quando a página não diz o término.
const DEFAULT_MIN = 180;
const MARGIN_MIN = 15;
/** Trajeto suposto quando falta endereço para estimar. */
const UNKNOWN_TRAVEL_MIN = 15;
/** Descanso mínimo entre o último rolê de um dia e o primeiro do outro. */
const REST_MIN = 8 * 60;
const MIN_PTS = 1;
const REPEAT_PENALTY = 0.8;
/** Vale mais ter um rolê em cada dia do que dois num só e outro dia vazio. */
const DAY_BONUS = 2;
// Os melhores de cada faixa do dia: dez shows às 21h não podem esconder a
// feira das 14h que caberia junto.
const BANDS = [
  { until: 12 * 60, top: 2 },
  { until: 17 * 60, top: 3 },
  { until: 20 * 60, top: 3 },
  { until: Infinity, top: 5 },
];
const TOP_NO_TIME = 2;
const TOP_CHEAP = 2;
const RAIN = 60;
const OUTDOOR = /praca|parque|ar livre|feira|quintal|corrida|trilha|pedal/;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

/** [início, fim] em minutos do dia; o fim passa de 1440 quando vira a noite. */
export function slotOf(it) {
  if (!HHMM.test(it.time ?? "")) return null;
  const start = minutes(it.time);
  let dur = DEFAULT_MIN;
  if (HHMM.test(it.endTime ?? "") && it.endTime !== "00:00") {
    const d = (minutes(it.endTime) - start + 1440) % 1440;
    // Mais de 12 h é dado trocado da fonte.
    if (d > 0 && d <= 720) dur = d;
  }
  return [start, start + dur];
}

/**
 * Minutos de carro (estimativa: linha reta com folga). Sem endereço certo, o
 * pino é o centro da cidade: serve entre cidades, não dentro da mesma (null).
 */
export function travelMin(a, b) {
  if (!a?.pin || !b?.pin) return null;
  if ((a.pin.approx || b.pin.approx) && a.city === b.city) return null;
  const km = distanceKm(a.pin, b.pin) * 1.3;
  if (km < 0.4) return 0;
  return Math.ceil((km / (km > 20 ? 70 : 25)) * 12) * 5;
}

// Exposição em cartaz por vários dias encaixa em qualquer folga. Show de um dia
// sem horário informado, não: ele pode bater com o outro.
const flexible = (p) => !p.slot && Boolean(p.it.endDate);

/** Dá para ir de um ao outro sem sair no meio? */
function compatible(a, b) {
  if (flexible(a) || flexible(b)) return true;
  if (!a.slot || !b.slot) return false;
  const [x, y] = a.slot[0] <= b.slot[0] ? [a, b] : [b, a];
  return (
    x.slot[1] + (travelMin(x.it, y.it) ?? UNKNOWN_TRAVEL_MIN) + MARGIN_MIN <=
    y.slot[0]
  );
}

const norm = (t) =>
  (t ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** Previsão do dia numa cidade, lida de qualquer rolê de lá. */
export const cityWeather = (items, day, city) =>
  items.find((it) => it.date === day && it.city === city && it.weather)
    ?.weather ?? null;

/** O mesmo espetáculo em duas sessões vem como dois eventos: conta como um. */
const sameShow = (it) =>
  `${norm(it.title)
    .replace(/[^a-z0-9]+/g, " ")
    .trim()}|${norm(it.city)}`;

/** Rolês possíveis num dia, do melhor para o pior. `nowMin` só vale para hoje. */
function candidates(items, a, day, today, nowMin) {
  const limit = limitOf(a);
  const out = [];
  for (const it of items) {
    if (it.kind !== "evento" || !it.date || isOff(it)) continue;
    // Adiado ainda não tem data nova confirmada: não entra em plano.
    if (it.status === "adiado") continue;
    if (it.date > day || (it.endDate ?? it.date) < day) continue;
    if (a.budget === "0" && it.priceMin !== 0) continue;
    if ((it.priceMin ?? 0) > limit) continue;
    const slot = slotOf(it);
    if (day === today && slot && slot[0] < nowMin) continue;
    const r = score(it, { ...a, when: "qualquer", budget: "qualquer" }, today);
    if (!r) continue;
    let { pts } = r;
    const reasons = r.reasons.filter((x) => x !== "é hoje");
    const outdoor = OUTDOOR.test(norm(`${it.title} ${it.venue ?? ""}`));
    if (outdoor && (cityWeather(items, day, it.city)?.chuva ?? 0) >= RAIN)
      pts -= 1.5;
    if (it.priceMin === 0) reasons.push("grátis");
    if (pts >= MIN_PTS) out.push({ it, slot, pts, reasons });
  }
  // Empate resolvido por horário e id: o mesmo pedido monta sempre o mesmo plano.
  return out.sort(
    (x, y) =>
      y.pts - x.pts ||
      (x.it.time ?? "99").localeCompare(y.it.time ?? "99") ||
      x.it.id.localeCompare(y.it.id),
  );
}

const byTime = (x, y) => (x.slot?.[0] ?? -1) - (y.slot?.[0] ?? -1);
const sumCost = (picks) => picks.reduce((n, p) => n + (p.it.priceMin ?? 0), 0);

/** Descanso entre dois dias seguidos: festival até as 3h não emenda com corrida às 7h. */
function rested(prev, next) {
  const ends = prev.map((p) => p.slot?.[1]).filter((n) => n !== undefined);
  const starts = next.map((p) => p.slot?.[0]).filter((n) => n !== undefined);
  if (!ends.length || !starts.length) return true;
  return Math.min(...starts) + 1440 - Math.max(...ends) >= REST_MIN;
}

const limitOf = (a) => (a.budget === "qualquer" ? Infinity : Number(a.budget));

/** Nota do plano: soma dos rolês, bônus por dia ocupado, desconto por repetir o tipo. */
function value(chosen) {
  const seen = new Set();
  let v = 0;
  for (const picks of chosen) {
    if (picks.length) v += DAY_BONUS;
    for (const p of picks) {
      v += p.pts - (seen.has(p.it.category) ? REPEAT_PENALTY : 0);
      seen.add(p.it.category);
    }
  }
  return v;
}

/** `list` já vem do melhor para o pior. */
function shortlist(list, a) {
  const out = new Set(list.filter((p) => !p.slot).slice(0, TOP_NO_TIME));
  let from = 0;
  for (const { until, top } of BANDS) {
    const lo = from;
    const band = list.filter(
      (p) => p.slot && p.slot[0] >= lo && p.slot[0] < until,
    );
    for (const p of band.slice(0, top)) out.add(p);
    from = until;
  }
  // Com teto de gasto, os mais baratos também concorrem: três de R$ 20 podem
  // valer mais que um de R$ 90.
  if (limitOf(a) < Infinity) {
    const cheap = [...list].sort(
      (x, y) => (x.it.priceMin ?? Infinity) - (y.it.priceMin ?? Infinity),
    );
    for (const p of cheap.slice(0, TOP_CHEAP)) out.add(p);
  }
  return [...out];
}

function summary(items, chosen) {
  const days = chosen.map(({ day, picks }) => {
    const city = picks[0]?.it.city ?? "Franca";
    return { day, picks, city, weather: cityWeather(items, day, city) };
  });
  const picks = days.flatMap((d) => d.picks);
  return {
    days,
    total: sumCost(picks),
    unknown: picks.filter((p) => p.it.priceMin === null).length,
    count: picks.length,
  };
}

/**
 * Monta sexta, sábado e domingo de uma vez: testa as combinações dos melhores
 * de cada dia e fica com a de maior nota que cabe no orçamento, sem horários
 * que batem, sem repetir rolê e com 8 h de descanso entre os dias.
 */
export function planWeekend(items, a, today, nowMin = 0) {
  const limit = limitOf(a);
  const days = weekendDays(today);
  const options = days.map((day) => {
    const top = shortlist(candidates(items, a, day, today, nowMin), a);
    const opts = [[], ...top.map((p) => [p])];
    if (a.pace === "cheio")
      for (let i = 0; i < top.length; i++)
        for (let j = i + 1; j < top.length; j++)
          if (
            compatible(top[i], top[j]) &&
            sameShow(top[i].it) !== sameShow(top[j].it)
          )
            opts.push([top[i], top[j]].sort(byTime));
    return opts
      .map((picks) => ({
        picks,
        cost: sumCost(picks),
        keys: picks.map((p) => sameShow(p.it)),
        v: value([picks]),
      }))
      .sort((x, y) => y.v - x.v);
  });
  // O melhor que os dias seguintes ainda podem somar: corta cedo o que já perdeu.
  const ahead = options.map((_, i) =>
    options.slice(i + 1).reduce((n, o) => n + (o[0]?.v ?? 0), 0),
  );
  let best = { v: -1, chosen: days.map(() => []) };
  const chosen = [];
  const used = new Set();
  const walk = (i, cost) => {
    if (i === days.length) {
      const v = value(chosen);
      if (v > best.v) best = { v, chosen: [...chosen] };
      return;
    }
    const sofar = value(chosen);
    for (const opt of options[i]) {
      if (sofar + opt.v + ahead[i] <= best.v) break;
      if (cost + opt.cost > limit || opt.keys.some((k) => used.has(k)))
        continue;
      if (i > 0 && !rested(chosen[i - 1], opt.picks)) continue;
      chosen.push(opt.picks);
      for (const k of opt.keys) used.add(k);
      walk(i + 1, cost + opt.cost);
      for (const k of opt.keys) used.delete(k);
      chosen.pop();
    }
  };
  walk(0, 0);
  return summary(
    items,
    days.map((day, i) => ({ day, picks: best.chosen[i] })),
  );
}

/**
 * Troca um rolê do plano pelo melhor que ainda cabe no lugar dele, mantendo
 * os outros. `seen` guarda o que já foi oferecido. null = não sobrou nenhum.
 */
export function swapPick(plan, day, id, items, a, today, nowMin, seen) {
  const limit = limitOf(a);
  const i = plan.days.findIndex((d) => d.day === day);
  if (i < 0) return null;
  const rest = plan.days[i].picks.filter((p) => p.it.id !== id);
  const outros = plan.days.flatMap((d, k) => (k === i ? rest : d.picks));
  const used = new Set(outros.map((p) => sameShow(p.it)));
  const cost = sumCost(outros);
  const next = candidates(items, a, day, today, nowMin).find((p) => {
    if (p.it.id === id || seen.has(p.it.id)) return false;
    if (used.has(sameShow(p.it))) return false;
    if (cost + (p.it.priceMin ?? 0) > limit) return false;
    if (!rest.every((x) => compatible(x, p))) return false;
    const picks = [...rest, p];
    const antes = plan.days[i - 1]?.picks;
    const depois = plan.days[i + 1]?.picks;
    return (
      (!antes || rested(antes, picks)) && (!depois || rested(picks, depois))
    );
  });
  if (!next) return null;
  return summary(
    items,
    plan.days.map((d, k) =>
      k === i ? { ...d, picks: [...rest, next].sort(byTime) } : d,
    ),
  );
}
