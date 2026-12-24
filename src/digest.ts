import {
  allAlerts,
  describeAlert,
  markAlertHits,
  pendingAlertMatches,
  pruneAlertHits,
} from "./alerts.ts";
import { cityRank, norm, REGION_CITIES } from "./config/region.ts";
import { topic } from "./config/topic.ts";
import {
  AVISA_STATUS,
  blockSent,
  brokenSources,
  clearPriceChange,
  clearStatusChange,
  type Event,
  enrichEvent,
  eventsBetween,
  eventsOn,
  markBlockSent,
  markEventsLaunched,
  markEventsPosted,
  offersFor,
  pendingPriceChanges,
  pendingStatusChanges,
  pruneDigestRunsBefore,
  pruneDisallowedCities,
  pruneEventsBefore,
  pruneItemsBefore,
  pruneNonLeisure,
  pruneOffers,
  pruneOnlineEvents,
  pruneOrphanReminders,
  pruneSourceRunsBefore,
  pruneStatusChanges,
  recordSourceRun,
  remindedEvents,
  reminderChats,
  remindersOn,
  removeReminder,
  unannouncedFutureEvents,
} from "./db.ts";
import { extractEvents } from "./extract.ts";
import { ehDiaDoPostFds, fdsMessage, weekendDays } from "./fds.ts";
import { pruneLists } from "./lists.ts";
import { pool } from "./pool.ts";
import { syncArticket } from "./sources/articket.ts";
import { syncBasquete } from "./sources/basquete.ts";
import { syncBilheteriaDigital } from "./sources/bilheteriadigital.ts";
import { syncBilheteriaExpress } from "./sources/bilheteriaexpress.ts";
import { syncBlueticket } from "./sources/blueticket.ts";
import { syncBolaShow } from "./sources/bolashow.ts";
import { nowPlaying, splitPresale } from "./sources/cinema.ts";
import { climaDoEvento, previsoes } from "./sources/clima.ts";
import { syncClubeDoIngresso } from "./sources/clubedoingresso.ts";
import { syncCorridasBr } from "./sources/corridasbr.ts";
import { syncDuoticket } from "./sources/duoticket.ts";
import { syncEventoon } from "./sources/eventoon.ts";
import { syncFever } from "./sources/fever.ts";
import { syncFrancaShopping } from "./sources/francashopping.ts";
import { syncGuicheWeb } from "./sources/guicheweb.ts";
import { syncIngresso } from "./sources/ingresso.ts";
import { syncIngressoDigital } from "./sources/ingressodigital.ts";
import { syncIngressoNacional } from "./sources/ingressonacional.ts";
import { syncMegabilheteria } from "./sources/megabilheteria.ts";
import { syncMinhaEntrada } from "./sources/minhaentrada.ts";
import { syncMultiplanHall } from "./sources/multiplanhall.ts";
import { fetchDetails, fetchPageMeta } from "./sources/ogimage.ts";
import { syncOticket } from "./sources/oticket.ts";
import { syncQ2Ingressos } from "./sources/q2ingressos.ts";
import { syncSesc } from "./sources/sesc.ts";
import { syncSesiSp } from "./sources/sesisp.ts";
import { getDailySpot } from "./sources/spots.ts";
import { syncSympla } from "./sources/sympla.ts";
import { syncTheatroPedro2 } from "./sources/theatropedro2.ts";
import { syncTicket360 } from "./sources/ticket360.ts";
import { syncTicketFacil } from "./sources/ticketfacil.ts";
import { syncTurismo } from "./sources/turismo.ts";
import { syncUhuu } from "./sources/uhuu.ts";
import { syncZigTickets } from "./sources/zigtickets.ts";
import {
  sendTelegram,
  sendTelegramAlbum,
  sendTelegramPhoto,
  sendTelegramTo,
  type TelegramButton,
} from "./telegram.ts";
import type { WeatherMap } from "./web/catalog.ts";
import { safeUrl, spotPlaces } from "./web/catalog.ts";
import { type Category, categorize, parsePrice } from "./web/classify.ts";
import { geocodePlaces } from "./web/geocode.ts";
import { durationMs } from "./web/ics.ts";
import { CITY_COORDS, distanceKm, resolveCity } from "./web/places.ts";
import { loadSnapshot, saveSnapshot } from "./web/store.ts";
import { vendaEm } from "./web/vendas.ts";

export { vendaEm };

const TZ = "America/Sao_Paulo";

const isoDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export const humanDay = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("pt-BR", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    timeZone: "UTC",
  });

/**
 * No Markdown legado do Telegram um `_` solto abre itálico e nunca fecha, e a
 * mensagem inteira volta como 400 — foi o que derrubou a foto dos eventos da
 * Prefeitura, cujo link tem "detalhe_evento". Texto vindo de fonte externa
 * precisa passar por aqui; URL vai sempre dentro de [rótulo](url).
 */
export const mdSafe = (s: string) => s.replace(/([_*[\]`])/g, "\\$1");

/** Dentro de `(url)` só `(`, `)` e espaço fecham o link antes da hora; URL que não é http(s) não entra. */
const mdUrl = (u: string | null): string | null =>
  safeUrl(u)?.replace(
    /[()\s]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`,
  ) ?? null;

/** Linha de estreia, trailer e ingressos de um filme; links de API externa passam por mdUrl. */
/** Tag do cartaz ("Ação_Ficção · 14 · 2h"): escapada, senão o Telegram recusa a mensagem. */
export const movieTag = (m: {
  genre?: string | null;
  rating?: string | null;
  duration?: string | null;
}) =>
  [m.genre, m.rating, m.duration]
    .filter(Boolean)
    .map((s) => mdSafe(String(s)))
    .join(" · ");

/** Título com link: URL que não passa em mdUrl vira só o título, sem link quebrado. */
export const agendaTitle = (ev: { title: string; link?: string | null }) => {
  const url = mdUrl(ev.link ?? null);
  return url ? `[${mdSafe(ev.title)}](${url})` : `*${mdSafe(ev.title)}*`;
};

export function movieBits(
  m: { premiere: string | null; trailer: string | null; link: string },
  today: string,
): string {
  const trailer = mdUrl(m.trailer);
  const link = mdUrl(m.link);
  return [
    m.premiere
      ? `${m.premiere >= today ? "🗓️ estreia" : "🗓️ estreou"} ${humanDay(m.premiere)}`
      : null,
    trailer ? `▶️ [trailer](${trailer})` : null,
    link ? `🎟️ [ingressos](${link})` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

const EMOJI: Record<Category, string> = {
  cinema: "🎬",
  show: "🎤",
  teatro: "🎭",
  comedia: "😂",
  infantil: "🧸",
  esporte: "🏅",
  festa: "🪩",
  gastronomia: "🍻",
  cultura: "🖼️",
  outros: "🎟️",
};

const STATUS_LINHA: Record<string, string> = {
  esgotado: "🚫 *ESGOTADO*",
  ultimos: "🔥 *Últimos ingressos*",
  cancelado: "❌ *CANCELADO*",
  adiado: "⏸️ *ADIADO* — confira a nova data",
};

/** "hoje", "amanhã", "sáb., 01/11 (em 3 dias)" — o dia sozinho obrigava a fazer conta. */
export function quando(iso: string, today?: string): string {
  if (!today) return humanDay(iso);
  if (iso === today) return `hoje (${humanDay(iso)})`;
  if (iso === addDays(today, 1)) return `amanhã (${humanDay(iso)})`;
  const dias = Math.round(
    (Date.parse(`${iso}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) /
      86_400_000,
  );
  return dias > 1 && dias <= 30
    ? `${humanDay(iso)} (em ${dias} dias)`
    : humanDay(iso);
}

/** Hora local "20261030T210000" (o fuso vai no ctz); sem hora, só o dia. */
const gcalStamp = (date: string, time: string | null, plusMs = 0) => {
  if (!time) return date.replace(/-/g, "");
  const d = new Date(Date.parse(`${date}T${time}:00Z`) + plusMs);
  return `${d.toISOString().slice(0, 19).replace(/[-:]/g, "")}`;
};

/**
 * Link "adicionar ao Google Agenda" (action=TEMPLATE): abre o evento já
 * preenchido. Sem horário vira evento de dia inteiro; com horário, vai até o
 * término informado, ou 3h depois.
 */
export function calendarUrl(ev: Event): string {
  const ini = gcalStamp(ev.date, ev.time);
  // Evento com horário e vários dias: o fim cai no último dia, não no primeiro.
  const fim = ev.time
    ? gcalStamp(
        ev.end_date && ev.end_date > ev.date ? ev.end_date : ev.date,
        ev.time,
        durationMs({
          time: ev.time,
          endTime: ev.end_time,
          endDate: ev.end_date,
        }),
      )
    : addDays(ev.end_date ?? ev.date, 1).replace(/-/g, "");
  const q = new URLSearchParams({
    action: "TEMPLATE",
    text: ev.title,
    dates: `${ini}/${fim}`,
    ctz: TZ,
  });
  const local = [ev.venue, ev.address, ev.city].filter(Boolean).join(", ");
  if (local) q.set("location", local);
  if (ev.link) q.set("details", ev.link);
  return `https://calendar.google.com/calendar/render?${q}`;
}

/** "🚗 83 km de Franca" para rolê de outra cidade (linha reta entre os centros). */
export function distanciaDeFranca(city: string | null): string | null {
  const cidade = resolveCity(city);
  if (!cidade || cidade === "Franca" || !CITY_COORDS[cidade]) return null;
  const km = Math.round(distanceKm(CITY_COORDS.Franca, CITY_COORDS[cidade]));
  return `🚗 ~${km} km de Franca`;
}

/** "Livre" vira aviso de família; 18+ ganha o selo que todo mundo reconhece. */
const linhaIdade = (age: string) =>
  age === "Livre"
    ? "👨‍👩‍👧 Livre para todas as idades"
    : age === "18+"
      ? "🔞 Proibido para menores de 18"
      : `🪪 Classificação ${age}`;

export function eventButtons(ev: Event): TelegramButton[][] {
  const row: TelegramButton[] = [];
  if (ev.link && /^https?:\/\//i.test(ev.link)) {
    row.push({ text: "🎟️ Ingressos e Detalhes", url: ev.link });
  }
  if (ev.venue) {
    // Com rua e número o Maps acerta o lugar; só o nome do local às vezes não.
    const query = encodeURIComponent(
      [ev.venue, ev.address, ev.city ?? "Franca", "SP"]
        .filter(Boolean)
        .join(", "),
    );
    row.push({
      text: "📍 Como Chegar",
      url: `https://www.google.com/maps/search/?api=1&query=${query}`,
    });
  }
  const rows: TelegramButton[][] = [];
  if (row.length) rows.push(row);
  const extra: TelegramButton[] = [];
  if (ev.trailer && /^https?:\/\//i.test(ev.trailer)) {
    extra.push({ text: "▶️ Ver Trailer", url: ev.trailer });
  }
  if (ev.status !== "cancelado")
    extra.push({ text: "📅 Salvar na agenda", url: calendarUrl(ev) });
  // Linha vazia no inline_keyboard faz o Telegram recusar a mensagem.
  if (extra.length) rows.push(extra);
  return rows;
}

export interface CardExtras {
  /** Linha de previsão do tempo já formatada ("🌦️ 18–29°C · 60% de chuva"). */
  clima?: string | null;
}

export function eventLines(
  ev: Event,
  today?: string,
  extras: CardExtras = {},
): string {
  const emoji = EMOJI[categorize(ev.title, ev.venue)];
  const lines = [`${emoji} *${mdSafe(ev.title)}*`];
  const status = ev.status ? STATUS_LINHA[ev.status] : null;
  if (status) lines.push(status);
  // "Franca, Franca": local que é só o nome da cidade não se repete.
  const cidade =
    ev.city && norm(ev.city) !== norm(ev.venue ?? "")
      ? `, ${mdSafe(ev.city)}`
      : "";
  const where = ev.venue
    ? `${mdSafe(ev.venue)}${cidade}`
    : ev.city
      ? mdSafe(ev.city)
      : "";
  if (where) lines.push(`📍 ${where}`);
  if (ev.address) lines.push(`🗺️ ${mdSafe(ev.address)}`);
  const longe = distanciaDeFranca(ev.city);
  if (longe) lines.push(longe);
  const dias = ev.end_date
    ? `${humanDay(ev.date)} a ${humanDay(ev.end_date)}`
    : quando(ev.date, today);
  // Término só em evento de um dia: em festival, "até 05:00" seria de qual dia?
  const ate =
    ev.time && ev.end_time && !ev.end_date && ev.end_time !== "00:00"
      ? ` até ${ev.end_time}`
      : "";
  lines.push(`📆 ${dias}${ev.time ? ` às ${ev.time}${ate}` : ""}`);
  if (ev.price)
    lines.push(
      `${parsePrice(ev.price) === 0 ? "🆓" : "💰"} ${mdSafe(ev.price)}`,
    );
  if (ev.age_rating) lines.push(linhaIdade(ev.age_rating));
  if (extras.clima) lines.push(`${extras.clima} (previsão)`);
  const venda = vendaEm(ev.link);
  if (venda) lines.push(`🎫 Vendas: ${mdSafe(venda)}`);

  if (ev.description) {
    // Corte por ponto de código: slice() partia emoji e deixava surrogate solto.
    const chars = Array.from(ev.description.trim());
    const descClean = mdSafe(chars.slice(0, 280).join(""));
    // Markdown legado não tem citação: "> " saía literal no card.
    lines.push(`\n💡 ${descClean}${chars.length > 280 ? "..." : ""}`);
  }

  // Se não houver botões interativos (ex.: link inválido ou inexistente), mantém link no texto
  const hasInteractiveButtons =
    Boolean(ev.link && /^https?:\/\//i.test(ev.link)) ||
    Boolean(ev.venue) ||
    Boolean(ev.trailer && /^https?:\/\//i.test(ev.trailer));

  if (!hasInteractiveButtons) {
    const trailerMd = mdUrl(ev.trailer);
    if (trailerMd) lines.push(`▶️ [Ver trailer](${trailerMd})`);
    const linkMd = mdUrl(ev.link);
    if (linkMd) lines.push(`🔗 [Ingressos e detalhes](${linkMd})`);
  }
  return lines.join("\n");
}

/** Envia um bloco no máximo uma vez por dia; só registra se `send` entregar. */
async function oncePerDay(
  today: string,
  block: string,
  send: () => Promise<boolean>,
): Promise<void> {
  if (blockSent(today, block)) return;
  if (await send()) markBlockSent(today, block);
}

/** Conta e registra as fontes que falharam na rodada; devolve quantas falharam. */
export function falhasDaRodada(
  resultados: PromiseSettledResult<unknown>[],
): number {
  const falhas = resultados.filter((r) => r.status === "rejected");
  for (const f of falhas) console.error(`[digest] fonte falhou: ${f.reason}`);
  return falhas.length;
}

/**
 * Fonte que zerou dois dias seguidos (depois de já ter trazido evento) vira
 * aviso no Telegram, uma vez por dia: scraper quebrado não some em silêncio.
 */
export async function alertaFontes(today: string): Promise<void> {
  const quebradas = brokenSources(today);
  if (!quebradas.length) return;
  const linhas = quebradas.map(
    (f) =>
      `• ${mdSafe(f.name)}${f.lastOk ? ` (último evento em ${humanDay(f.lastOk)})` : ""}`,
  );
  await oncePerDay(today, "saude:fontes", () =>
    sendTelegram(
      `🩺 *Fonte(s) sem eventos há 2 dias*\n\nPode ser scraper quebrado ou site fora do ar:\n${linhas.join("\n")}`,
    ),
  );
}

/**
 * Relê a página de cada rolê com lembrete: é o único jeito de saber que ele
 * esgotou, foi adiado ou cancelado entre o pedido e a véspera.
 */
export async function checaLembrados(today: string): Promise<void> {
  const alvos = remindedEvents(today).filter((ev) => ev.link);
  await pool(alvos, 4, async (ev) => {
    const { image: _, ...campos } = await fetchPageMeta(ev.link as string);
    if (Object.values(campos).some(Boolean)) enrichEvent(ev.id, campos);
  });
}

const MUDANCA: Record<string, (ev: Event) => string> = {
  ultimos: () => "🔥 *Últimos ingressos* para um rolê do seu lembrete",
  esgotado: () => "🚫 *Esgotou* um rolê do seu lembrete",
  adiado: () =>
    "⏸️ *Adiado*: um rolê do seu lembrete mudou de data. Confira a nova no site de venda.",
  cancelado: () =>
    "❌ *Cancelado*: um rolê do seu lembrete não vai mais acontecer. Tirei dos seus lembretes.",
};

/**
 * Quem tem lembrete de um rolê fica sabendo quando ele muda de status. Só
 * apaga a mudança quando todos os chats confirmaram; `blockSent` impede o
 * aviso duplo para quem já recebeu.
 */
export async function avisaMudancas(today: string): Promise<void> {
  pruneStatusChanges(new Date(Date.now() - 7 * 86_400_000).toISOString());
  for (const { status, event } of pendingStatusChanges()) {
    // O status voltou atrás (lote extra) antes do aviso: nada a dizer.
    if (event.status !== status || !AVISA_STATUS.includes(status)) {
      clearStatusChange(event.id, status);
      continue;
    }
    let todos = true;
    for (const chat of reminderChats(event.id)) {
      const bloco = `mudanca:${chat}:${event.id}:${status}`;
      if (blockSent(today, bloco)) continue;
      const ok = await sendTelegramTo(
        chat,
        `${MUDANCA[status](event)}\n\n${eventLines(event, today)}`,
        status === "cancelado" ? [] : eventButtons(event),
      );
      if (!ok) {
        todos = false;
        continue;
      }
      markBlockSent(today, bloco);
      if (status === "cancelado") removeReminder(chat, event.id);
    }
    if (todos) clearStatusChange(event.id, status);
  }
}

const reais = (n: number) =>
  `R$ ${Number.isInteger(n) ? n : n.toFixed(2).replace(".", ",")}`;

/**
 * Virada de lote: quem tem lembrete fica sabendo que o ingresso subiu na
 * mesma bilheteria, e onde ainda está mais barato. Troca de bilheteria nunca
 * chega aqui (a alta só conta dentro da mesma oferta).
 */
export async function avisaLotes(today: string): Promise<void> {
  pruneOffers(new Date(Date.now() - 7 * 86_400_000).toISOString());
  for (const { host, oldMin, newMin, event } of pendingPriceChanges()) {
    const ofertas = offersFor(event.id);
    const atual = ofertas.find((o) => o.host === host);
    // Voltou ao preço de antes (lote extra, correção da fonte) ou cancelou: nada a dizer.
    if (
      !atual?.price_min ||
      atual.price_min <= oldMin ||
      event.status === "cancelado"
    ) {
      clearPriceChange(event.id, host);
      continue;
    }
    const loja = vendaEm(atual.link) ?? host;
    const outra = ofertas.find(
      (o) => o.host !== host && o.price_min != null && o.price_min < newMin,
    );
    const linhas = [
      "💸 *Subiu o preço* de um rolê do seu lembrete",
      `${reais(oldMin)} → *${reais(newMin)}* em ${mdSafe(loja)}.`,
      outra?.price_min != null
        ? `Ainda tem por ${reais(outra.price_min)} em ${mdSafe(vendaEm(outra.link) ?? outra.host)}.`
        : null,
    ].filter(Boolean);
    let todos = true;
    for (const chat of reminderChats(event.id)) {
      const bloco = `lote:${chat}:${event.id}:${host}:${newMin}`;
      if (blockSent(today, bloco)) continue;
      const ok = await sendTelegramTo(
        chat,
        `${linhas.join("\n")}\n\n${eventLines(event, today)}`,
        eventButtons(event),
      );
      if (!ok) {
        todos = false;
        continue;
      }
      markBlockSent(today, bloco);
    }
    if (todos) clearPriceChange(event.id, host);
  }
}

/**
 * Quinta-feira: o fim de semana inteiro num post só, com o tempo de cada dia.
 * A agenda de 7 dias mistura terça com sábado; este é o recorte que o grupo usa.
 */
export async function postaFds(today: string): Promise<void> {
  if (!ehDiaDoPostFds(today)) return;
  const dias = weekendDays(today);
  const msg = fdsMessage(eventsBetween(dias[0], dias.at(-1) as string), today, {
    clima: loadSnapshot<WeatherMap>("clima")?.value ?? null,
  });
  if (!msg) return;
  await oncePerDay(today, "fds", () => sendTelegram(msg.text, msg.buttons));
}

/** Avisa, na véspera, cada chat que pediu lembrete de um rolê. */
export async function lembraFavoritos(today: string): Promise<void> {
  const amanha = addDays(today, 1);
  for (const { chat_id, event } of remindersOn(amanha)) {
    const bloco = `lembrete:${chat_id}:${event.id}`;
    if (blockSent(today, bloco)) continue;
    const ok = await sendTelegramTo(
      chat_id,
      `🔔 *É AMANHÃ!*\n\n${eventLines(event, today)}`,
      eventButtons(event),
    );
    if (ok) markBlockSent(today, bloco);
  }
}

/**
 * Busca salva ("/alerta …") que ganhou evento novo vira uma mensagem por
 * alerta. Só marca como avisado o que o Telegram confirmou.
 */
export async function avisaAlertas(today: string): Promise<void> {
  const futuros = eventsBetween(today, "9999-12-31");
  for (const alerta of allAlerts()) {
    const novos = pendingAlertMatches(alerta, futuros);
    if (!novos.length) continue;
    const rows = novos.slice(0, 8).map((ev) => {
      const bits = [quando(ev.date, today), ev.time, ev.venue, ev.city]
        .filter(Boolean)
        .map((s) => mdSafe(String(s)))
        .join(" · ");
      return `• ${agendaTitle(ev)}\n  ${bits}`;
    });
    const mais =
      novos.length > 8 ? `\n\n…e mais ${novos.length - 8} no site.` : "";
    const ok = await sendTelegramTo(
      alerta.chat_id,
      `🔔 *Rolê novo no seu alerta* ${mdSafe(describeAlert(alerta))}\n\n${rows.join("\n\n")}${mais}\n\n/desalertar ${alerta.id} para parar`,
      novos.length === 1 ? eventButtons(novos[0]) : undefined,
    );
    if (ok)
      markAlertHits(
        alerta.id,
        novos.map((ev) => ev.id),
      );
  }
}

/** Extract events from pending items, post today's events + 7-day agenda + sightseeing spots. */
export async function digest(): Promise<void> {
  const today = isoDay(new Date());
  const fontes: [string, () => Promise<number>][] = [
    ["noticias(IA)", () => extractEvents(today)],
    ["Sympla", () => syncSympla(today)],
    ["Ingresso", () => syncIngresso(today)],
    ["Sesc", () => syncSesc(today)],
    ["Turismo", () => syncTurismo(today)],
    ["Duoticket", () => syncDuoticket(today)],
    ["Eventoon", () => syncEventoon(today)],
    ["Basquete", () => syncBasquete(today)],
    ["FrancaShopping", () => syncFrancaShopping(today)],
    ["Megabilheteria", () => syncMegabilheteria(today)],
    ["Oticket", () => syncOticket(today)],
    ["Blueticket", () => syncBlueticket(today)],
    ["IngressoDigital", () => syncIngressoDigital(today)],
    ["Uhuu", () => syncUhuu(today)],
    ["BilheteriaExpress", () => syncBilheteriaExpress(today)],
    ["BilheteriaDigital", () => syncBilheteriaDigital(today)],
    ["Ticket360", () => syncTicket360(today)],
    ["TicketFacil", () => syncTicketFacil(today)],
    ["IngressoNacional", () => syncIngressoNacional(today)],
    ["MultiplanHall", () => syncMultiplanHall(today)],
    ["TheatroPedro2", () => syncTheatroPedro2(today)],
    ["MinhaEntrada", () => syncMinhaEntrada(today)],
    ["Q2Ingressos", () => syncQ2Ingressos(today)],
    ["GuicheWeb", () => syncGuicheWeb(today)],
    ["ZigTickets", () => syncZigTickets(today)],
    ["Articket", () => syncArticket(today)],
    ["BolaShow", () => syncBolaShow(today)],
    ["Fever", () => syncFever(today)],
    ["SesiSp", () => syncSesiSp(today)],
    ["ClubeDoIngresso", () => syncClubeDoIngresso(today)],
    ["CorridasBr", () => syncCorridasBr(today)],
  ];
  const resultados = await Promise.allSettled(fontes.map(([, run]) => run()));
  resultados.forEach((r, i) => {
    const ok = r.status === "fulfilled";
    recordSourceRun(fontes[i][0], today, ok ? r.value : 0, ok);
  });
  // Fonte que quebra não pode sumir em silêncio: cada falha vira log e tudo falhando sai com erro.
  if (falhasDaRodada(resultados) === resultados.length) process.exitCode = 1;
  pruneEventsBefore(today);
  pruneDigestRunsBefore(today);
  pruneSourceRunsBefore(addDays(today, -30));
  pruneOrphanReminders();
  pruneLists();
  await alertaFontes(today);
  await checaLembrados(today);
  await avisaMudancas(today);
  await avisaLotes(today);
  await lembraFavoritos(today);
  await avisaAlertas(today);
  pruneAlertHits();
  pruneItemsBefore(new Date(Date.now() - 60 * 86_400_000).toISOString());
  // Foco exclusivo em Franca e microregião imediata.
  pruneDisallowedCities(REGION_CITIES.map(norm));
  pruneOnlineEvents();
  pruneNonLeisure();

  // O digest sai em dois blocos: tudo de Franca primeiro, depois as outras
  // cidades. Misturar fazia rolê de Ribeirão parecer coisa daqui.
  const todays = eventsOn(today).filter((ev) => !ev.posted_today);
  const todaysFranca = todays.filter((ev) => cityRank(ev.city) === 0);
  const todaysFora = todays.filter((ev) => cityRank(ev.city) !== 0);

  // Eventos futuros recém-lançados: avisados imediatamente para não perder shows e lotes.
  const novos = unannouncedFutureEvents(today, 20);
  const novosFranca = novos.filter((ev) => cityRank(ev.city) === 0);
  const novosFora = novos.filter((ev) => cityRank(ev.city) !== 0);

  // Página de cada evento em lote limitado (capa, preço, horário, esgotado);
  // o envio é que precisa ser serial (Telegram).
  const detalhes = await fetchDetails([...todays, ...novos]);
  const capa = new Map<string, string | null>();
  for (const ev of [...todays, ...novos]) {
    const d = detalhes.get(ev.id);
    if (!d) continue;
    capa.set(ev.id, d.image);
    const { image: _, ...campos } = d;
    if (!Object.values(campos).some(Boolean)) continue;
    enrichEvent(ev.id, campos);
    ev.price ??= d.price;
    // Horário de página externa só entra se for HH:MM válido ("25:00" quebrava o calendário).
    if (!ev.time && d.time && /^([01]\d|2[0-3]):[0-5]\d$/.test(d.time))
      ev.time = d.time;
    ev.description ??= d.description;
    ev.end_time ??= d.end_time;
    ev.age_rating ??= d.age_rating;
    ev.address ??= d.address;
    if (d.status || d.statusLido) ev.status = d.status;
  }
  // Uma consulta por cidade; previsão que falha só tira a linha do card.
  // Vai para todas as cidades com rolê nos 16 dias da previsão (e Franca,
  // que abre o dashboard): o snapshot alimenta o clima do site.
  const tempo = await previsoes([
    "Franca",
    ...[...todays, ...novos, ...eventsBetween(today, addDays(today, 15))].map(
      (ev) => ev.city,
    ),
  ]);
  if (tempo.size)
    saveSnapshot(
      "clima",
      Object.fromEntries(
        [...tempo].map(([cidade, dias]) => [cidade, Object.fromEntries(dias)]),
      ),
    );
  const card = (ev: Event) =>
    eventLines(ev, today, { clima: climaDoEvento(tempo, ev, today) });

  // Só o que o Telegram confirmou vira "postado", e na hora: o resto tenta de
  // novo numa próxima rodada do dia.
  let posted = 0;
  const postaEventos = async (
    lista: Event[],
    selo: string,
    onSuccess: (id: string) => void,
  ) => {
    for (const ev of lista) {
      const body = `${selo}\n\n${card(ev)}`;
      const image = capa.get(ev.id);
      const buttons = eventButtons(ev);
      const category = categorize(ev.title, ev.venue);
      const opts = { city: ev.city, category };
      const ok = image
        ? await sendTelegramPhoto(body, image, buttons, opts)
        : await sendTelegram(body, buttons, opts);
      if (!ok) continue;
      onSuccess(ev.id);
    }
  };

  const postaDia = (lista: Event[], selo: string) =>
    postaEventos(lista, selo, (id) => {
      markEventsPosted([id]);
      posted++;
    });

  const postaLancamento = (lista: Event[], selo: string) =>
    postaEventos(lista, selo, (id) => {
      markEventsLaunched([id]);
    });

  await postaDia(todaysFranca, "⚡ *É HOJE EM FRANCA!*");
  if (todaysFranca.length)
    console.log(`[digest] ${todaysFranca.length} evento(s) de hoje em Franca`);

  await postaLancamento(novosFranca, "🚀 *NOVO ROLÊ EM FRANCA!*");
  if (novosFranca.length)
    console.log(
      `[digest] ${novosFranca.length} novo(s) evento(s) anunciado(s) em Franca`,
    );

  // Filmes em cartaz HOJE — um post por cidade.
  const cinema = await nowPlaying();
  // Dashboard web lê daqui — não bate na Ingresso.com a cada visita.
  if (cinema.length) saveSnapshot("cinema", cinema);
  for (const day of cinema) {
    const header = `🎬 *Em cartaz hoje — ${mdSafe(day.cinema)}*`;
    // Pré-venda vem na mesma lista da Ingresso.com, mas não passa hoje.
    const { playing, presale } = splitPresale(day.movies, today);
    const posters = playing
      .map((m) => m.poster)
      .filter((p): p is string => Boolean(p));
    const line = (m: (typeof day.movies)[number]) => {
      const tag = movieTag(m);
      return `• *${mdSafe(m.title)}*${tag ? ` — ${tag}` : ""}\n  ${movieBits(m, today)}`;
    };
    const ficha = [
      playing.length ? playing.map(line).join("\n\n") : null,
      presale.length
        ? `🎟️ *Pré-venda (ainda não estreou)*\n\n${presale.map(line).join("\n\n")}`
        : null,
    ]
      .filter(Boolean)
      .join("\n\n");
    await oncePerDay(today, `cinema:${day.cinema}`, async () => {
      // Legenda de álbum é cortada em ~1000 chars: os pôsteres levam só o
      // título e a ficha completa (estreia, trailer) vai na mensagem seguinte.
      const album = posters.length
        ? await sendTelegramAlbum(header, posters)
        : true;
      const sent = await sendTelegram(`${header}\n\n${ficha}`);
      return album && sent;
    });
  }

  // Dica de Passeio Permanente em Franca - SP (Surpresa diária com imagem e localização)
  const spot = getDailySpot(today);
  const spotBody = `✨ *Dica de Passeio em Franca!* ✨\n\n*${spot.name}*\n${spot.description}`;
  const spotButtons: TelegramButton[][] = [
    [{ text: `📍 Ver ${spot.venue} no Maps`, url: spot.mapsUrl }],
  ];
  await oncePerDay(today, "spot", () =>
    spot.image
      ? sendTelegramPhoto(spotBody, spot.image, spotButtons)
      : sendTelegram(spotBody, spotButtons),
  );

  // Agenda dos próximos 7 dias — um post agrupado por dia, também separada.
  const week = eventsBetween(addDays(today, 1), addDays(today, 7));
  const agenda = async (
    lista: Event[],
    titulo: string,
    comCidade: boolean,
  ): Promise<boolean> => {
    if (!lista.length) return true;
    const byDay = new Map<string, Event[]>();
    for (const ev of lista) {
      // Festival já em andamento aparece no 1º dia da agenda, não no passado.
      const inicio = addDays(today, 1);
      const dia = ev.date < inicio ? inicio : ev.date;
      byDay.set(dia, [...(byDay.get(dia) ?? []), ev]);
    }
    const blocks = [...byDay.entries()].map(([date, evs]) => {
      const rows = evs.map((ev) => {
        const where = comCidade
          ? [ev.venue, ev.city].filter(Boolean).join(", ")
          : ev.venue;
        const bits = [ev.time, where, ev.price]
          .filter(Boolean)
          .map((s) => mdSafe(String(s)))
          .join(" · ");
        const title = agendaTitle(ev);
        return `• ${title}${bits ? `\n  ${bits}` : ""}`;
      });
      return `📆 *${humanDay(date)}*\n${rows.join("\n")}`;
    });
    return sendTelegram(`${titulo}\n\n${blocks.join("\n\n")}`);
  };

  const weekFranca = week.filter((ev) => cityRank(ev.city) === 0);
  const weekFora = week.filter((ev) => cityRank(ev.city) !== 0);
  await oncePerDay(today, "agenda:franca", () =>
    agenda(
      weekFranca,
      `${topic.emoji} *Agenda — próximos 7 dias em Franca*`,
      false,
    ),
  );

  // ---- daqui pra baixo, só o que NÃO é de Franca ----
  if (todaysFora.length || weekFora.length || novosFora.length) {
    const cabecalho = () =>
      sendTelegram(
        "🗺️ *Fora de Franca — região e Ribeirão Preto*\n\nO que rola nas cidades vizinhas se você topar pegar a estrada.",
      );
    // Evento de fora reenviado sem o cabeçalho pareceria rolê de Franca.
    // Cabeçalho que não saiu deixa os eventos pendentes para a próxima rodada.
    // Se o cabeçalho já foi entregue hoje (blockSent), não reenvia.
    let cabecalhoOk = true;
    if (todaysFora.length || novosFora.length) {
      if (!blockSent(today, "fora:cabecalho")) {
        cabecalhoOk = await cabecalho();
        // Não marca markBlockSent aqui imediatamente se algum evento ainda pode falhar
      }
    } else {
      await oncePerDay(today, "fora:cabecalho", cabecalho);
    }
    if (cabecalhoOk) {
      const antesPosted = posted;
      await postaDia(todaysFora, "⚡ *É HOJE (fora de Franca)*");
      await postaLancamento(novosFora, "🚀 *NOVO ROLÊ NA REGIÃO!*");
      // Se todos os eventos de fora pendentes foram postados com sucesso, marca o bloco como enviado
      const todosHojeOk = posted - antesPosted === todaysFora.length;
      if (todosHojeOk) {
        markBlockSent(today, "fora:cabecalho");
      }
      if (novosFora.length)
        console.log(
          `[digest] ${novosFora.length} novo(s) evento(s) anunciado(s) na região`,
        );
    }
    await oncePerDay(today, "agenda:fora", () =>
      agenda(
        weekFora,
        `${topic.emoji} *Agenda — próximos 7 dias na região*`,
        true,
      ),
    );
  }

  // Depois do clima de hoje (gravado acima): o post de quinta mostra o tempo.
  await postaFds(today);

  // Por último: são ~1s por local (limite do Nominatim) e o Telegram não espera.
  const places = eventsBetween(today, "9999-12-31")
    .filter((ev) => ev.venue)
    .map((ev) => ({ venue: ev.venue as string, city: ev.city }));
  const cinemas = cinema.map((d) => ({ venue: d.cinema, city: d.city }));
  await geocodePlaces([...places, ...cinemas, ...spotPlaces()]);

  if (posted < todays.length)
    console.warn(
      `[digest] ${todays.length - posted} evento(s) de hoje não entregue(s) — ficam para a próxima rodada`,
    );
  console.log(
    `[digest] hoje: ${todaysFranca.length} em Franca + ${todaysFora.length} fora | novos: ${novosFranca.length} + ${novosFora.length} | semana: ${weekFranca.length} + ${weekFora.length}`,
  );
}
