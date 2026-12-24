import { norm } from "./config/region.ts";
import { db, type Event } from "./db.ts";
import { type Category, categorize } from "./web/classify.ts";
import { resolveCity } from "./web/places.ts";

// "Me avisa quando tiver": busca salva por chat. A cada digest, evento novo
// que bate com a busca vira mensagem; alert_hits impede o aviso repetido.
db.exec(`
  CREATE TABLE IF NOT EXISTS alerts (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id    TEXT NOT NULL,
    term       TEXT NOT NULL DEFAULT '',
    city       TEXT,
    category   TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_alerts_chat ON alerts(chat_id);
  CREATE TABLE IF NOT EXISTS alert_hits (
    alert_id INTEGER NOT NULL,
    event_id TEXT NOT NULL,
    PRIMARY KEY (alert_id, event_id)
  );
`);

/** Teto por chat: alerta é barato, mas lista sem fim vira spam. */
export const MAX_ALERTS_PER_CHAT = 20;
const MAX_TERM = 60;

export interface AlertQuery {
  term: string;
  city: string | null;
  category: Category | null;
}

export interface Alert extends AlertQuery {
  id: number;
  chat_id: string;
}

/** Jeito de escrever (sem acento) → categoria; vale para /alerta e /categoria. */
export const CATEGORY_ALIASES: Record<string, Category> = {
  show: "show",
  shows: "show",
  festa: "festa",
  festas: "festa",
  teatro: "teatro",
  danca: "teatro",
  comedia: "comedia",
  "stand up": "comedia",
  standup: "comedia",
  cinema: "cinema",
  filme: "cinema",
  infantil: "infantil",
  esporte: "esporte",
  gastronomia: "gastronomia",
  cultura: "cultura",
};

/**
 * "/alerta comédia em Franca" → categoria + cidade; "/alerta Theatro Pedro II"
 * → termo livre. Cidade só vale se for uma das cidades do radar.
 */
export function parseAlert(text: string): AlertQuery | null {
  let rest = text.trim().replace(/\s+/g, " ");
  let city: string | null = null;
  const em = /^(.*?)\s*\bem\s+(.+)$/i.exec(rest);
  if (em) {
    const c = resolveCity(em[2]);
    if (c) {
      city = c;
      rest = em[1].trim();
    }
  } else if (
    resolveCity(rest) &&
    norm(rest) === norm(resolveCity(rest) ?? "")
  ) {
    // "/alerta Ribeirão Preto" = tudo na cidade.
    city = resolveCity(rest);
    rest = "";
  }
  const key = norm(rest).replace(/[-_]/g, " ").trim();
  const category = CATEGORY_ALIASES[key] ?? null;
  const term = category ? "" : Array.from(rest).slice(0, MAX_TERM).join("");
  if (!term && !city && !category) return null;
  return { term, city, category };
}

/** "Theatro Pedro II · Ribeirão Preto · comedia" — para mensagens. */
export const describeAlert = (a: AlertQuery) =>
  [a.term && `“${a.term}”`, a.category, a.city && `em ${a.city}`]
    .filter(Boolean)
    .join(" ");

export function matchesAlert(ev: Event, a: AlertQuery): boolean {
  if (a.city && resolveCity(ev.city) !== a.city) return false;
  if (a.category && categorize(ev.title, ev.venue) !== a.category) return false;
  if (a.term) {
    const hay = norm(`${ev.title} ${ev.venue ?? ""}`).replace(/[-_]/g, " ");
    const words = norm(a.term).replace(/[-_]/g, " ").split(/\s+/);
    if (!words.every((w) => hay.includes(w))) return false;
  }
  return true;
}

// ---- Link do site: /start alerta_<base64url> ----

/** Telegram aceita até 64 caracteres [A-Za-z0-9_-] no parâmetro do /start. */
export function encodeAlertPayload(a: AlertQuery): string | null {
  const raw = (term: string) =>
    Buffer.from(
      [term, a.city ?? "", a.category ?? ""].join("\t"),
      "utf8",
    ).toString("base64url");
  let term = a.term;
  let out = raw(term);
  // Corta o termo por ponto de código até caber (nunca deixa surrogate solto).
  while (`alerta_${out}`.length > 64 && term) {
    term = Array.from(term).slice(0, -1).join("");
    out = raw(term);
  }
  return `alerta_${out}`.length <= 64 ? `alerta_${out}` : null;
}

export function decodeAlertPayload(payload: string): AlertQuery | null {
  const m = /^alerta_([A-Za-z0-9_-]{1,57})$/.exec(payload);
  if (!m) return null;
  const parts = Buffer.from(m[1], "base64url").toString("utf8").split("\t");
  if (parts.length !== 3) return null;
  const [termRaw, cityRaw, catRaw] = parts;
  const city = cityRaw ? resolveCity(cityRaw) : null;
  const category = (Object.values(CATEGORY_ALIASES) as string[]).includes(
    catRaw,
  )
    ? (catRaw as Category)
    : null;
  const term = Array.from(termRaw.replace(/[\r\n\t]/g, " ").trim())
    .slice(0, MAX_TERM)
    .join("");
  if (!term && !city && !category) return null;
  return { term, city, category };
}

// ---- Banco ----

export function alertsFor(chatId: string): Alert[] {
  return db
    .query<Alert, [string]>(
      "SELECT id, chat_id, term, city, category FROM alerts WHERE chat_id = ? ORDER BY id",
    )
    .all(chatId);
}

export function allAlerts(): Alert[] {
  return db
    .query<Alert, []>(
      "SELECT id, chat_id, term, city, category FROM alerts ORDER BY id",
    )
    .all();
}

/** Cria o alerta; devolve o existente se a mesma busca já estava salva. */
export function addAlert(
  chatId: string,
  q: AlertQuery,
): { alert: Alert; created: boolean } | null {
  const same = alertsFor(chatId).find(
    (a) =>
      norm(a.term) === norm(q.term) &&
      a.city === q.city &&
      a.category === q.category,
  );
  if (same) return { alert: same, created: false };
  if (alertsFor(chatId).length >= MAX_ALERTS_PER_CHAT) return null;
  const { lastInsertRowid } = db
    .prepare(
      "INSERT INTO alerts (chat_id, term, city, category, created_at) VALUES (?, ?, ?, ?, ?)",
    )
    .run(chatId, q.term, q.city, q.category, new Date().toISOString());
  return {
    alert: { id: Number(lastInsertRowid), chat_id: chatId, ...q },
    created: true,
  };
}

export function removeAlert(chatId: string, id: number): boolean {
  const ok =
    db
      .prepare("DELETE FROM alerts WHERE chat_id = ? AND id = ?")
      .run(chatId, id).changes > 0;
  if (ok) db.prepare("DELETE FROM alert_hits WHERE alert_id = ?").run(id);
  return ok;
}

export function markAlertHits(alertId: number, eventIds: string[]): void {
  const stmt = db.prepare<unknown, [number, string]>(
    "INSERT OR IGNORE INTO alert_hits (alert_id, event_id) VALUES (?, ?)",
  );
  db.transaction(() => {
    for (const id of eventIds) stmt.run(alertId, id);
  })();
}

/** Eventos que batem com o alerta e ainda não foram avisados. */
export function pendingAlertMatches(a: Alert, events: Event[]): Event[] {
  const seen = new Set(
    db
      .query<{ event_id: string }, [number]>(
        "SELECT event_id FROM alert_hits WHERE alert_id = ?",
      )
      .all(a.id)
      .map((r) => r.event_id),
  );
  return events.filter((ev) => !seen.has(ev.id) && matchesAlert(ev, a));
}

/** Evento que saiu do banco (passou) não precisa mais do registro de aviso. */
export function pruneAlertHits(): void {
  db.exec(
    "DELETE FROM alert_hits WHERE event_id NOT IN (SELECT id FROM events) OR alert_id NOT IN (SELECT id FROM alerts)",
  );
}
