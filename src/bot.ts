import {
  type AlertQuery,
  addAlert,
  alertsFor,
  CATEGORY_ALIASES,
  decodeAlertPayload,
  describeAlert,
  MAX_ALERTS_PER_CHAT,
  markAlertHits,
  matchesAlert,
  parseAlert,
  removeAlert,
} from "./alerts.ts";
import { env } from "./config/env.ts";
import { norm } from "./config/region.ts";
import { topic } from "./config/topic.ts";
import {
  addReminder,
  type ChatPreferences,
  type Event,
  eventsBetween,
  eventsOn,
  getChatPreferences,
  getEvent,
  remindersFor,
  removeReminder,
  setChatPreferences,
} from "./db.ts";
import {
  agendaTitle,
  eventButtons,
  eventLines,
  humanDay,
  mdSafe,
} from "./digest.ts";
import { fdsMessage, weekendDays } from "./fds.ts";
import { parseDataBr } from "./sources/comum.ts";
import { sendTelegramTo } from "./telegram.ts";
import type { WeatherMap } from "./web/catalog.ts";
import { CATEGORIES, type Category, categorize } from "./web/classify.ts";
import { resolveCities, resolveCity } from "./web/places.ts";
import { loadSnapshot } from "./web/store.ts";

const TZ = "America/Sao_Paulo";

const isoDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export interface ParsedCommand {
  command: string;
  args: string[];
}

export function parseCommand(text: string): ParsedCommand | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) return null;
  const parts = trimmed.slice(1).split(/\s+/);
  const rawCmd = parts[0] || "";
  // /cmd@botname -> cmd
  const command = rawCmd.split("@")[0].toLowerCase();
  const args = parts.slice(1);
  return { command, args };
}

export function filterEventForChat(ev: Event, prefs: ChatPreferences): boolean {
  if (prefs.silenced_cities.length && ev.city) {
    const cityN = norm(ev.city);
    if (prefs.silenced_cities.some((c) => norm(c) === cityN)) return false;
  }
  if (prefs.filter_categories.length) {
    const cat = categorize(ev.title, ev.venue);
    if (!prefs.filter_categories.includes(cat)) return false;
  }
  return true;
}

export interface BotResponse {
  text: string;
  buttons?: { text: string; url: string }[][];
}

/**
 * Data pedida no /dia: "31/12", "31/12/2026", "2026-12-31", "25 de janeiro"
 * ou o nome da data ("réveillon", "ano novo", "natal"). Sem ano, a próxima
 * ocorrência a partir de hoje. null = não entendeu.
 */
export function parseDiaArg(arg: string, today: string): string | null {
  const t = norm(arg).trim();
  if (!t) return null;
  const nomes: Record<string, string> = {
    reveillon: "31/12",
    "ano novo": "31/12",
    virada: "31/12",
    "virada do ano": "31/12",
    natal: "25/12",
    "vespera de natal": "24/12",
  };
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : null;
  if (iso) return iso >= today ? iso : null;
  const quando = parseDataBr(nomes[t] ?? arg, today);
  return quando && quando.date >= today ? quando.date : null;
}

/**
 * "Comédia, shows" ou "show|teatro" → categorias. O que não existe volta em
 * `unknown`, para a resposta dizer o que ficou de fora.
 */
export function parseCategories(text: string): {
  found: Category[];
  unknown: string[];
} {
  const words = norm(text)
    .replace(/stand[\s-]*up/g, "comedia")
    .split(/[\s|,;/]+/)
    .filter((w) => w && w !== "e");
  const found = new Set<Category>();
  const unknown: string[] = [];
  for (const w of words) {
    const cat =
      CATEGORIES.find((c) => c === w || `${c}s` === w) ??
      // Object.hasOwn: "constructor" não é categoria.
      (Object.hasOwn(CATEGORY_ALIASES, w) ? CATEGORY_ALIASES[w] : null);
    if (cat) found.add(cat);
    else unknown.push(w);
  }
  return { found: [...found], unknown };
}

/** Bloco "📆 dia + uma linha por rolê", o mesmo do /semana. */
function agendaBlock(date: string, evs: Event[]): string {
  const rows = evs.map((ev) => {
    const where = [ev.venue, ev.city].filter(Boolean).join(", ");
    const bits = [ev.time, where, ev.price]
      .filter(Boolean)
      .map((s) => mdSafe(String(s)))
      .join(" · ");
    return `• ${agendaTitle(ev)}${bits ? `\n  ${bits}` : ""}`;
  });
  return `📆 *${humanDay(date)}*\n${rows.join("\n")}`;
}

export function handleCommand(
  cmd: ParsedCommand,
  chatId: string,
  nowIso = isoDay(new Date()),
): BotResponse[] {
  const prefs = getChatPreferences(chatId);

  // Link "Lembrar no Telegram" do site abre o bot com /start lembrar_<id>.
  const deepLink = /^lembrar_([a-f0-9]{8,64})$/i.exec(cmd.args[0] ?? "");
  if (cmd.command === "start" && deepLink)
    return handleCommand(
      { command: "lembrar", args: [deepLink[1]] },
      chatId,
      nowIso,
    );

  // Botão "Me avisa" do site: /start alerta_<base64url da busca>.
  const alertLink = decodeAlertPayload(cmd.args[0] ?? "");
  if (cmd.command === "start" && alertLink)
    return createAlert(chatId, alertLink, nowIso);

  switch (cmd.command) {
    case "alerta": {
      const q = parseAlert(cmd.args.join(" "));
      if (!q)
        return [
          {
            text: "🔔 Diga o que procurar. Exemplos:\n`/alerta Theatro Pedro II`\n`/alerta comedia em Franca`\n`/alerta Banda Tal em Ribeirão Preto`",
          },
        ];
      return createAlert(chatId, q, nowIso);
    }

    case "alertas": {
      const list = alertsFor(chatId);
      if (!list.length)
        return [
          {
            text: "🔔 Nenhum alerta. Crie com `/alerta <artista, local ou tipo>` ou pelo botão 🔔 Me avisa do site.",
          },
        ];
      return [
        {
          text: `🔔 *Seus alertas*\n\n${list.map((a) => `• ${mdSafe(describeAlert(a))}\n  /desalertar ${a.id}`).join("\n")}`,
        },
      ];
    }

    case "desalertar": {
      const id = Number(cmd.args[0]);
      return [
        {
          text:
            Number.isInteger(id) && removeAlert(chatId, id)
              ? "🔕 Alerta apagado."
              : "⚠️ Não achei esse alerta. Veja /alertas.",
        },
      ];
    }

    case "lembrar": {
      const id = cmd.args[0]?.toLowerCase();
      const ev = id ? getEvent(id) : null;
      if (!ev)
        return [{ text: "⚠️ Rolê não encontrado. Use o botão 🔔 no site." }];
      const novo = addReminder(chatId, ev.id);
      return [
        {
          text: `🔔 ${novo ? "Combinado" : "Já estava anotado"}: aviso na véspera de *${mdSafe(ev.title)}* (${humanDay(ev.date)}).\nPara cancelar: /esquecer ${ev.id}`,
        },
      ];
    }

    case "esquecer": {
      const id = cmd.args[0]?.toLowerCase() ?? "";
      return [
        {
          text: removeReminder(chatId, id)
            ? "🔕 Lembrete cancelado."
            : "⚠️ Não havia lembrete com esse código. Veja /lembretes.",
        },
      ];
    }

    case "lembretes": {
      const evs = remindersFor(chatId);
      if (!evs.length)
        return [
          {
            text: "🔔 Nenhum lembrete. No site, abra um rolê e toque em 🔔 Lembrar no Telegram.",
          },
        ];
      const rows = evs.map(
        (ev) =>
          `• ${mdSafe(ev.title)} — ${humanDay(ev.date)}\n  /esquecer ${ev.id}`,
      );
      return [{ text: `🔔 *Seus lembretes*\n\n${rows.join("\n")}` }];
    }

    case "start":
    case "ajuda":
    case "help": {
      const msg = [
        "👋 *Comandos do Rolê Radar*",
        "",
        "/hoje — Lista os rolês confirmados de hoje",
        "/semana — Agenda dos próximos 7 dias",
        "/fds — Sexta, sábado e domingo, com o tempo de cada dia",
        "/dia 31/12 — Rolês de qualquer data futura (também /dia réveillon)",
        "/categoria show|teatro|cinema|comedia|infantil|esporte|festa|gastronomia|cultura|outros|todas — Filtra por categoria",
        "/silenciar <cidade> — Liga/desliga cidades (aceita várias, separadas por vírgula)",
        "/lembretes — Rolês que vou te lembrar na véspera",
        "/alerta <artista, local ou tipo> [em <cidade>] — Aviso quando aparecer rolê assim",
        "/alertas — Suas buscas salvas (/desalertar <n> apaga)",
        "",
        `📍 Cidades silenciadas: ${prefs.silenced_cities.length ? prefs.silenced_cities.map(mdSafe).join(", ") : "nenhuma"}`,
        `🎭 Categorias filtradas: ${prefs.filter_categories.length ? prefs.filter_categories.join(", ") : "todas"}`,
      ].join("\n");
      return [{ text: msg }];
    }

    case "hoje": {
      const allToday = eventsOn(nowIso);
      const filtered = allToday.filter((ev) => filterEventForChat(ev, prefs));
      if (!filtered.length) {
        return [
          {
            text: `🎈 *Nenhum evento encontrado para hoje* (${humanDay(nowIso)})${prefs.silenced_cities.length || prefs.filter_categories.length ? " com seus filtros ativos." : "."}`,
          },
        ];
      }
      return filtered.map((ev) => ({
        text: `⚡ *ROLÊ DE HOJE*\n\n${eventLines(ev, nowIso)}`,
        buttons: eventButtons(ev),
      }));
    }

    case "semana": {
      const from = addDays(nowIso, 1);
      const to = addDays(nowIso, 7);
      const allWeek = eventsBetween(from, to);
      const filtered = allWeek.filter((ev) => filterEventForChat(ev, prefs));
      if (!filtered.length) {
        return [
          {
            text: `📆 *Nenhum evento nos próximos 7 dias*${prefs.silenced_cities.length || prefs.filter_categories.length ? " com seus filtros ativos." : "."}`,
          },
        ];
      }
      const byDay = new Map<string, Event[]>();
      for (const ev of filtered) {
        const dia = ev.date < from ? from : ev.date;
        byDay.set(dia, [...(byDay.get(dia) ?? []), ev]);
      }
      const blocks = [...byDay.entries()].map(([date, evs]) =>
        agendaBlock(date, evs),
      );
      return [
        {
          text: `${topic.emoji} *Agenda — próximos 7 dias*\n\n${blocks.join("\n\n")}`,
        },
      ];
    }

    case "fds":
    case "fimdesemana": {
      const dias = weekendDays(nowIso);
      const filtered = eventsBetween(dias[0], dias.at(-1) as string).filter(
        (ev) => filterEventForChat(ev, prefs),
      );
      const msg = fdsMessage(filtered, nowIso, {
        clima: loadSnapshot<WeatherMap>("clima")?.value ?? null,
      });
      if (!msg)
        return [
          {
            text: `🎉 *Nada no fim de semana por enquanto*${prefs.silenced_cities.length || prefs.filter_categories.length ? " com seus filtros ativos." : "."} Vale olhar /semana ou criar um /alerta.`,
          },
        ];
      return [msg.buttons.length ? msg : { text: msg.text }];
    }

    case "dia":
    case "data": {
      // Qualquer data futura: /semana só olha 7 dias e o réveillon ficava de fora.
      const dia = parseDiaArg(cmd.args.join(" "), nowIso);
      if (!dia)
        return [
          {
            text: "📅 Diga a data: /dia 31/12, /dia 25 de janeiro ou /dia réveillon (só datas de hoje em diante).",
          },
        ];
      const filtered = eventsOn(dia).filter((ev) =>
        filterEventForChat(ev, prefs),
      );
      if (!filtered.length)
        return [
          {
            text: `📆 *Nenhum evento em ${humanDay(dia)} por enquanto*${prefs.silenced_cities.length || prefs.filter_categories.length ? " com seus filtros ativos." : "."} Rolê de data distante costuma ser anunciado aos poucos: /alerta avisa quando aparecer.`,
          },
        ];
      return [
        {
          text: `${topic.emoji} *Agenda — ${humanDay(dia)}*\n\n${agendaBlock(dia, filtered)}`,
        },
      ];
    }

    case "categoria": {
      const catArg = cmd.args[0]?.toLowerCase().trim();
      if (!catArg || catArg === "todas" || catArg === "limpar") {
        prefs.filter_categories = [];
        setChatPreferences(prefs);
        return [
          {
            text: "✅ Filtro de categorias limpo! Você receberá eventos de todas as categorias.",
          },
        ];
      }
      const { found, unknown } = parseCategories(cmd.args.join(" "));
      if (!found.length) {
        return [
          {
            text: `⚠️ Categoria inválida. Opções: ${CATEGORIES.join(", ")} ou 'todas'`,
          },
        ];
      }
      prefs.filter_categories = found;
      setChatPreferences(prefs);
      const fora = unknown.length
        ? `\nNão conheço: ${unknown.map(mdSafe).join(", ")}.`
        : "";
      return [
        {
          text: `✅ Filtro atualizado! Apenas eventos das categorias: *${found.join(", ")}* serão exibidos.${fora}`,
        },
      ];
    }

    case "silenciar": {
      const cidade = cmd.args.join(" ").trim();
      if (!cidade) {
        return [
          {
            text: "⚠️ Informe a cidade a ser silenciada/reativada. Exemplo: `/silenciar Ribeirão Preto`",
          },
        ];
      }
      // Nome antigo já salvo sai pelo texto inteiro; o resto pode trazer várias
      // cidades de uma vez ("Franca, Batatais e Ribeirão Preto"). O filtro
      // compara com o nome do radar: "ribeirao preto/SP" vira "Ribeirão Preto".
      const salva = (nome: string) =>
        prefs.silenced_cities.findIndex(
          (c) => norm(resolveCity(c) ?? c) === norm(nome),
        );
      const pedidas = resolveCities(cidade);
      const alvos = pedidas.length || salva(cidade) < 0 ? pedidas : [cidade];
      const naoConheco = cidade
        .split(/[,;\n]|\s+e\s+/i)
        .map((t) => t.trim())
        .filter((t) => t && !resolveCity(t) && !alvos.includes(t));
      // Só pontuação: nada a silenciar, mas a resposta não pode sair vazia.
      if (!alvos.length && !naoConheco.length) naoConheco.push(cidade);
      const silenciadas: string[] = [];
      const reativadas: string[] = [];
      for (const alvo of alvos) {
        const idx = salva(alvo);
        if (idx >= 0) reativadas.push(...prefs.silenced_cities.splice(idx, 1));
        else {
          prefs.silenced_cities.push(alvo);
          silenciadas.push(alvo);
        }
      }
      if (alvos.length) setChatPreferences(prefs);
      const negrito = (cs: string[]) =>
        cs.map((c) => `*${mdSafe(c)}*`).join(", ");
      const linhas: string[] = [];
      if (silenciadas.length)
        linhas.push(
          silenciadas.length > 1
            ? `🔕 Cidades ${negrito(silenciadas)} silenciadas! Eventos de lá não serão exibidos.`
            : `🔕 Cidade ${negrito(silenciadas)} silenciada! Eventos de lá não serão exibidos.`,
        );
      if (reativadas.length)
        linhas.push(
          reativadas.length > 1
            ? `🔔 Cidades ${negrito(reativadas)} reativadas! Seus eventos voltarão a aparecer.`
            : `🔔 Cidade ${negrito(reativadas)} reativada! Seus eventos voltarão a aparecer.`,
        );
      if (naoConheco.length)
        linhas.push(
          `⚠️ Não conheço a cidade ${negrito(naoConheco)}${alvos.length ? "" : ", então nada mudou"}. Escreva o nome completo, como \`/silenciar Ribeirão Preto\`.`,
        );
      return [{ text: linhas.join("\n") }];
    }

    default:
      return [
        {
          text: "Comando não reconhecido. Digite /ajuda para ver os comandos disponíveis.",
        },
      ];
  }
}

/**
 * Salva a busca e já mostra o que bate hoje: o que foi mostrado aqui não
 * volta como "novo" no próximo digest.
 */
function createAlert(
  chatId: string,
  q: AlertQuery,
  nowIso: string,
): BotResponse[] {
  const saved = addAlert(chatId, q);
  if (!saved)
    return [
      {
        text: `⚠️ Você já tem ${MAX_ALERTS_PER_CHAT} alertas. Apague algum em /alertas.`,
      },
    ];
  const { alert, created } = saved;
  const agora = eventsBetween(nowIso, "9999-12-31").filter((ev) =>
    matchesAlert(ev, alert),
  );
  markAlertHits(
    alert.id,
    agora.map((ev) => ev.id),
  );
  const head = `🔔 ${created ? "Alerta criado" : "Esse alerta já existia"}: ${mdSafe(describeAlert(alert))}. Aviso aqui quando aparecer rolê novo assim.\nPara apagar: /desalertar ${alert.id}`;
  if (!agora.length) return [{ text: head }];
  const rows = agora
    .slice(0, 8)
    .map((ev) => `• ${agendaTitle(ev)} — ${humanDay(ev.date)}`);
  const mais = agora.length > 8 ? `\n…e mais ${agora.length - 8} no site.` : "";
  return [
    {
      text: `${head}\n\n*Já no radar:*\n${rows.join("\n")}${mais}`,
    },
  ];
}

/**
 * Executa uma rodada de polling getUpdates.
 * Retorna o maior update_id processado (+ 1) para o offset seguinte.
 */
export async function pollTelegramUpdates(offset = 0): Promise<number> {
  if (!env.telegramToken) return offset;
  let nextOffset = offset;
  try {
    const res = await fetch(
      `https://api.telegram.org/bot${env.telegramToken}/getUpdates`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          offset,
          timeout: 10,
          allowed_updates: ["message"],
        }),
        signal: AbortSignal.timeout(15000),
      },
    );
    if (!res.ok) {
      // 409 (outra instância) ou 429: sem pausa, o laço chamava o Telegram sem parar.
      await Bun.sleep(5000);
      return offset;
    }
    const body = (await res.json()) as {
      ok: boolean;
      result?: Array<{
        update_id: number;
        message?: {
          chat?: { id: number | string };
          text?: string;
        };
      }>;
    };
    if (!body.ok || !Array.isArray(body.result)) return offset;

    for (const update of body.result) {
      nextOffset = Math.max(nextOffset, update.update_id + 1);
      const msg = update.message;
      if (!msg?.chat?.id || !msg.text) continue;
      const chatId = String(msg.chat.id);
      // Chat não listado em telegramChatIds é ignorado
      if (!env.telegramChatIds.includes(chatId)) {
        continue;
      }
      const cmd = parseCommand(msg.text);
      if (!cmd) continue;
      const responses = handleCommand(cmd, chatId);
      for (const r of responses) {
        await sendTelegramTo(chatId, r.text, r.buttons);
      }
    }
  } catch (err) {
    console.warn(`[telegram-bot] erro no polling getUpdates: ${err}`);
  }
  return nextOffset;
}

let botPollingActive = false;

/**
 * Inicia loop de long polling em segundo plano (usado no modo --loop).
 */
export async function startBotPolling(): Promise<void> {
  if (botPollingActive || !env.telegramToken) return;
  botPollingActive = true;
  let offset = 0;
  console.log("[telegram-bot] long polling iniciado");
  while (botPollingActive) {
    try {
      offset = await pollTelegramUpdates(offset);
    } catch {
      await Bun.sleep(5000);
    }
  }
}

export function stopBotPolling(): void {
  botPollingActive = false;
}
