import { env } from "./config/env.ts";
import type { Event } from "./db.ts";
import { agendaTitle, humanDay, mdSafe } from "./digest.ts";
import { linhaClima, type Previsao } from "./sources/clima.ts";
import type { TelegramButton } from "./telegram.ts";
import type { WeatherMap } from "./web/catalog.ts";
import { parsePrice } from "./web/classify.ts";

/** Até quantos rolês por dia no post do fim de semana. */
export const FDS_POR_DIA = 5;

const weekday = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay();

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * Sexta, sábado e domingo do fim de semana mais próximo, contando hoje: o
 * mesmo recorte do filtro "fds" do site (`weekendDays` em public/js/data.js).
 */
export function weekendDays(today: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(today, i);
    const wd = weekday(d);
    if (wd === 5 || wd === 6 || wd === 0) out.push(d);
    if (wd === 0) break;
  }
  return out;
}

/** Quinta: o dia em que o grupo começa a decidir o fim de semana. */
export const ehDiaDoPostFds = (today: string) => weekday(today) === 4;

/** À venda primeiro; esgotado no fim; cancelado não entra. */
const ordem = (ev: Event) =>
  ev.status === "esgotado" ? 2 : ev.status === "ultimos" ? 0 : 1;

/**
 * Agrupa os rolês por dia do fim de semana. Festival que já começou aparece
 * em cada dia em que está acontecendo, não só no primeiro.
 */
export function porDiaDoFds(
  events: Event[],
  dias: string[],
): Map<string, Event[]> {
  const out = new Map<string, Event[]>();
  for (const dia of dias) {
    const doDia = events
      .filter(
        (ev) =>
          ev.status !== "cancelado" &&
          ev.date <= dia &&
          (ev.end_date ?? ev.date) >= dia,
      )
      .sort(
        (a, b) =>
          ordem(a) - ordem(b) ||
          // Começa nesse dia vale mais que festival em andamento.
          Number(a.date !== dia) - Number(b.date !== dia) ||
          (a.time ?? "99").localeCompare(b.time ?? "99"),
      );
    if (doDia.length) out.set(dia, doDia);
  }
  return out;
}

export interface FdsOptions {
  /** Previsão por cidade e dia (snapshot "clima"); o tempo é o de Franca. */
  clima?: WeatherMap | null;
  /** Rolês por dia; o resto vira "e mais N no site". */
  limite?: number;
  /** Origem pública do site, para o botão "Ver no site". */
  site?: string;
}

/** Selo de evento de vários dias no dia que está sendo listado. */
export function situacaoDoEvento(ev: Event, dia: string): string | null {
  if (!ev.end_date || ev.end_date <= ev.date) return null;
  if (dia === ev.end_date) return "🏁 último dia";
  if (dia === ev.date) return "🎪 começa hoje";
  return "🎪 em cartaz";
}

const linha = (ev: Event, dia: string) => {
  const where = [ev.venue, ev.city].filter(Boolean).join(", ");
  const preco = ev.status === "esgotado" ? "esgotado" : ev.price;
  const bits = [situacaoDoEvento(ev, dia), ev.time, where, preco]
    .filter(Boolean)
    .map((s) => mdSafe(String(s)))
    .join(" · ");
  return `• ${agendaTitle(ev)}${bits ? `\n  ${bits}` : ""}`;
};

/** Resumo do fim de semana: rolês únicos, grátis disponíveis e últimos dias. */
export function resumoDoFds(
  grupos: Map<string, Event[]>,
  dias: string[],
): string | null {
  const unicos = new Map<string, Event>();
  for (const evs of grupos.values())
    for (const ev of evs) unicos.set(ev.id, ev);
  if (!unicos.size) return null;
  const evs = [...unicos.values()];
  const gratis = evs.filter(
    (ev) => ev.status !== "esgotado" && parsePrice(ev.price) === 0,
  ).length;
  const fechando = evs.filter(
    (ev) => ev.end_date && ev.end_date > ev.date && dias.includes(ev.end_date),
  ).length;
  const partes = [`${evs.length} ${evs.length === 1 ? "rolê" : "rolês"}`];
  if (gratis) partes.push(`${gratis} grátis`);
  if (fechando) partes.push(`${fechando} no último dia`);
  return partes.join(" · ");
}

/**
 * O post "Seu fim de semana": sexta, sábado e domingo separados, com o tempo
 * de cada dia, até 5 rolês por dia e um botão para o site com o filtro "fds".
 * null = nada no fim de semana.
 */
export function fdsMessage(
  events: Event[],
  today: string,
  opts: FdsOptions = {},
): { text: string; buttons: TelegramButton[][] } | null {
  const dias = weekendDays(today);
  const grupos = porDiaDoFds(events, dias);
  if (!grupos.size) return null;
  const limite = opts.limite ?? FDS_POR_DIA;
  const blocos = [...grupos.entries()].map(([dia, evs]) => {
    const p: Previsao | undefined = opts.clima?.Franca?.[dia];
    const tempo = p ? ` · ${linhaClima(p)}` : "";
    const resto =
      evs.length > limite ? `\n  _e mais ${evs.length - limite} no site_` : "";
    return `📆 *${humanDay(dia)}*${tempo}\n${evs
      .slice(0, limite)
      .map((ev) => linha(ev, dia))
      .join("\n")}${resto}`;
  });
  const site = (opts.site ?? env.publicUrl).replace(/\/$/, "");
  const buttons: TelegramButton[][] = /^https?:\/\//.test(site)
    ? [
        [
          { text: "🌐 Ver no site", url: `${site}/#when=fds` },
          { text: "🆓 Só os grátis", url: `${site}/#when=fds&price=gratis` },
        ],
        [
          {
            text: "🗓️ Montar meu fim de semana",
            url: `${site}/#v=decide&m=fds`,
          },
        ],
      ]
    : [];
  const resumo = resumoDoFds(grupos, dias);
  return {
    text: `🎉 *Seu fim de semana*${resumo ? `\n_${resumo}_` : ""}\n\n${blocos.join("\n\n")}`,
    buttons,
  };
}
