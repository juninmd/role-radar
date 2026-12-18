import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { env } from "./config/env.ts";
import { norm, REGION_CITIES } from "./config/region.ts";
import { parsePrice } from "./web/classify.ts";
import { offerHost, vendaEm } from "./web/vendas.ts";

export { offerHost };

// Sem permissão no diretório o import quebrava com um EACCES genérico.
try {
  mkdirSync(dirname(env.dbPath), { recursive: true });
} catch (err) {
  throw new Error(
    `não consegui criar ${dirname(env.dbPath)} para o banco (uid ${process.getuid?.() ?? "?"}): ${err}. Ajuste DB_PATH ou monte um volume gravável.`,
  );
}

export const db = new Database(env.dbPath, { create: true });
db.exec("PRAGMA journal_mode = WAL;");
// Dashboard (serve) e CronJob abrem o mesmo arquivo: escrita concorrente espera
// em vez de estourar SQLITE_BUSY. Em WAL, NORMAL não perde commit em crash do app.
db.exec("PRAGMA busy_timeout = 5000;");
db.exec("PRAGMA synchronous = NORMAL;");

db.exec(`
  CREATE TABLE IF NOT EXISTS items (
    id          TEXT PRIMARY KEY,
    title       TEXT NOT NULL,
    link        TEXT NOT NULL,
    source      TEXT NOT NULL,
    summary     TEXT,
    published   TEXT,
    fetched_at  TEXT NOT NULL,
    digested    INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_items_digested ON items(digested, fetched_at);
  CREATE TABLE IF NOT EXISTS events (
    id           TEXT PRIMARY KEY,
    title        TEXT NOT NULL,
    date         TEXT NOT NULL,
    time         TEXT,
    venue        TEXT,
    city         TEXT,
    price        TEXT,
    link         TEXT,
    image        TEXT,
    posted_today INTEGER NOT NULL DEFAULT 0,
    posted_launch INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_events_date ON events(date);
  CREATE TABLE IF NOT EXISTS digest_runs (
    date  TEXT NOT NULL,
    block TEXT NOT NULL,
    PRIMARY KEY (date, block)
  );
  CREATE TABLE IF NOT EXISTS source_runs (
    name   TEXT NOT NULL,
    date   TEXT NOT NULL,
    count  INTEGER NOT NULL,
    ok     INTEGER NOT NULL,
    PRIMARY KEY (name, date)
  );
  CREATE TABLE IF NOT EXISTS reminders (
    chat_id   TEXT NOT NULL,
    event_id  TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (chat_id, event_id)
  );
  CREATE INDEX IF NOT EXISTS idx_reminders_event ON reminders(event_id);
  CREATE TABLE IF NOT EXISTS chat_preferences (
    chat_id            TEXT PRIMARY KEY,
    silenced_cities    TEXT NOT NULL DEFAULT '',
    filter_categories  TEXT NOT NULL DEFAULT ''
  );
`);

// Migrações: colunas adicionadas depois que bancos já existiam.
/** Coluna que já existe é o caso esperado; outro erro não pode sumir. */
export function runMigrations(statements: string[]): void {
  for (const sql of statements) {
    try {
      db.exec(sql);
    } catch (err) {
      if (!/duplicate column name/.test(String(err))) throw err;
    }
  }
}

runMigrations([
  "ALTER TABLE items ADD COLUMN image TEXT",
  "ALTER TABLE events ADD COLUMN trailer TEXT",
  "ALTER TABLE events ADD COLUMN end_date TEXT",
  "ALTER TABLE items ADD COLUMN body TEXT",
  "ALTER TABLE events ADD COLUMN posted_launch INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE events ADD COLUMN description TEXT",
  "ALTER TABLE items ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE events ADD COLUMN status TEXT",
  "ALTER TABLE events ADD COLUMN end_time TEXT",
  "ALTER TABLE events ADD COLUMN age_rating TEXT",
  "ALTER TABLE events ADD COLUMN address TEXT",
  "ALTER TABLE items ADD COLUMN skip_reason TEXT",
  "ALTER TABLE items ADD COLUMN rescued INTEGER NOT NULL DEFAULT 0",
]);

// Item cuja resposta da IA não parseia de novo e de novo sai da fila; uma
// falha de rede não conta (não é culpa do item).
export const MAX_ITEM_ATTEMPTS = 3;

export interface Item {
  id: string;
  title: string;
  link: string;
  source: string;
  summary: string | null;
  published: string | null;
  image: string | null;
  fetched_at: string;
  digested: number;
  /** Texto da matéria original, buscado só para itens candidatos a evento. */
  body?: string | null;
}

const insertStmt = db.prepare(`
  INSERT OR IGNORE INTO items (id, title, link, source, summary, published, image, fetched_at, digested)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
`);

export function insertItem(row: Omit<Item, "digested" | "body">): boolean {
  const { changes } = insertStmt.run(
    row.id,
    row.title,
    row.link,
    row.source,
    row.summary,
    row.published,
    row.image,
    row.fetched_at,
  );
  return changes > 0;
}

/**
 * Título reduzido à sua forma canônica: sem acento, sem pontuação, sem a data
 * embutida ("Livre - 26/07") e sem o sufixo de cidade ("em Franca/SP"). É o que
 * faz o mesmo rolê vindo de Sympla, Duoticket, Evento ON e notícia virar UM
 * evento só, em vez de quatro posts quase idênticos.
 */
export const canonicalTitle = (title: string) =>
  // norm() tira o acento ANTES do strip geral: sem isso "Família" viraria
  // "fam lia" (o combinante vira espaço) e não casaria com "Familia".
  norm(title)
    .replace(/\d{1,2}\s*[/-]\s*\d{1,2}(\s*[/-]\s*\d{2,4})?/g, " ")
    .replace(/\b(em|na|no)\s+franca\b|\bfranca\b|\bsp\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Identidade de um evento: título canônico + data. Só upsertEvent/rekey usam. */
export const eventId = (title: string, date: string) =>
  createHash("sha1")
    .update(`${canonicalTitle(title)}|${date}`)
    .digest("hex");

export interface Event {
  id: string;
  title: string;
  date: string;
  time: string | null;
  venue: string | null;
  city: string | null;
  price: string | null;
  link: string | null;
  image: string | null;
  description?: string | null;
  /** Só estreias de cinema têm — vem do Ingresso.com. */
  trailer: string | null;
  /** Último dia de evento de vários dias (festival, feira); null = um dia só. */
  end_date: string | null;
  /** "esgotado", "cancelado", "adiado" — lido da página do evento; null = normal. */
  status?: string | null;
  /** Hora de término ("05:00"), quando a fonte informa. */
  end_time?: string | null;
  /** Classificação indicativa: "Livre", "14", "18+". */
  age_rating?: string | null;
  /** Endereço com rua e número — o "Como chegar" acerta o lugar, não só a cidade. */
  address?: string | null;
  posted_today: number;
  posted_launch: number;
  created_at: string;
}

/*
 * Uma oferta por bilheteria (domínio do link): o mesmo show vendido por dois
 * sites guarda o preço e o link de cada um. Antes a tabela de eventos tinha um
 * link só e o preço da última fonte, então o preço de um site ia com o link de
 * outro. `price_changes` é a fila do aviso de virada de lote (lembretes).
 */
db.exec(`
  CREATE TABLE IF NOT EXISTS event_offers (
    event_id  TEXT NOT NULL,
    host      TEXT NOT NULL,
    link      TEXT NOT NULL,
    price     TEXT,
    price_min REAL,
    prev_min  REAL,
    raised_at TEXT,
    seen_at   TEXT NOT NULL,
    PRIMARY KEY (event_id, host)
  );
  CREATE TABLE IF NOT EXISTS price_changes (
    event_id TEXT NOT NULL,
    host     TEXT NOT NULL,
    old_min  REAL NOT NULL,
    new_min  REAL NOT NULL,
    at       TEXT NOT NULL,
    PRIMARY KEY (event_id, host)
  );
`);

export interface Offer {
  event_id: string;
  host: string;
  link: string;
  price: string | null;
  price_min: number | null;
  /** Preço mínimo antes da última alta (virada de lote). */
  prev_min: number | null;
  raised_at: string | null;
  seen_at: string;
}

/** Alta menor que isso é ruído (taxa, arredondamento), não virada de lote. */
export const ALTA_MINIMA = 0.1;

/**
 * Grava a oferta desta fonte e alinha preço e link do evento com a oferta mais
 * barata. Alta de mais de 10% na MESMA bilheteria vira virada de lote; preço
 * diferente entre bilheterias nunca conta como alta.
 */
function registraOferta(
  eventId: string,
  link: string | null,
  price: string | null,
): void {
  const host = offerHost(link);
  if (!host) return;
  const preco = semVazio(price);
  const min = parsePrice(preco);
  const agora = new Date().toISOString();
  const antes = db
    .query<{ price_min: number | null }, [string, string]>(
      "SELECT price_min FROM event_offers WHERE event_id = ? AND host = ?",
    )
    .get(eventId, host);
  const subiu =
    antes?.price_min != null &&
    antes.price_min > 0 &&
    min != null &&
    min > antes.price_min * (1 + ALTA_MINIMA);
  db.prepare(
    `INSERT INTO event_offers (event_id, host, link, price, price_min, seen_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT(event_id, host) DO UPDATE SET
       link = excluded.link,
       price = COALESCE(excluded.price, price),
       price_min = COALESCE(excluded.price_min, price_min),
       prev_min = CASE WHEN ?7 THEN price_min ELSE prev_min END,
       raised_at = CASE WHEN ?7 THEN ?6 ELSE raised_at END,
       seen_at = excluded.seen_at`,
  ).run(
    eventId,
    host,
    (link as string).trim(),
    preco,
    min,
    agora,
    subiu ? 1 : 0,
  );
  if (subiu)
    // Duas altas antes do aviso: fica o preço de antes da primeira.
    db.prepare(
      `INSERT INTO price_changes (event_id, host, old_min, new_min, at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(event_id, host) DO UPDATE SET new_min = excluded.new_min, at = excluded.at`,
    ).run(eventId, host, antes?.price_min as number, min as number, agora);
  // Bilheteria conhecida vale mais que notícia: o botão leva a quem vende.
  const precos = db
    .query<{ link: string; price: string }, [string]>(
      `SELECT link, price FROM event_offers
       WHERE event_id = ? AND price_min IS NOT NULL
       ORDER BY price_min, host`,
    )
    .all(eventId);
  const barata = precos.find((o) => vendaEm(o.link)) ?? precos[0];
  if (barata)
    db.prepare("UPDATE events SET price = ?, link = ? WHERE id = ?").run(
      barata.price,
      barata.link,
      eventId,
    );
}

/** Ofertas de todos os eventos, mais barata primeiro (sem preço no fim). */
export function offersByEvent(): Map<string, Offer[]> {
  const rows = db
    .query<Offer, []>(
      `SELECT * FROM event_offers
       ORDER BY event_id, price_min IS NULL, price_min, host`,
    )
    .all();
  const out = new Map<string, Offer[]>();
  for (const r of rows)
    out.set(r.event_id, [...(out.get(r.event_id) ?? []), r]);
  return out;
}

export function offersFor(eventId: string): Offer[] {
  return db
    .query<Offer, [string]>(
      `SELECT * FROM event_offers WHERE event_id = ?
       ORDER BY price_min IS NULL, price_min, host`,
    )
    .all(eventId);
}

/** Viradas de lote ainda não avisadas, com o evento e a oferta atuais. */
export function pendingPriceChanges(): {
  host: string;
  oldMin: number;
  newMin: number;
  event: Event;
}[] {
  return db
    .query<Event & { c_host: string; c_old: number; c_new: number }, []>(
      `SELECT c.host AS c_host, c.old_min AS c_old, c.new_min AS c_new, e.*
       FROM price_changes c JOIN events e ON e.id = c.event_id ORDER BY c.at`,
    )
    .all()
    .map(({ c_host, c_old, c_new, ...event }) => ({
      host: c_host,
      oldMin: c_old,
      newMin: c_new,
      event: event as Event,
    }));
}

export function clearPriceChange(eventId: string, host: string): void {
  db.prepare("DELETE FROM price_changes WHERE event_id = ? AND host = ?").run(
    eventId,
    host,
  );
}

/** Ofertas e viradas de evento que saiu do banco; virada velha não vira aviso. */
export function pruneOffers(beforeIso: string): void {
  db.exec(
    "DELETE FROM event_offers WHERE event_id NOT IN (SELECT id FROM events)",
  );
  db.prepare(
    "DELETE FROM price_changes WHERE at < ? OR event_id NOT IN (SELECT id FROM events)",
  ).run(beforeIso);
}

const upsertEventStmt = db.prepare(`
  INSERT INTO events (id, title, date, time, venue, city, price, link, image, description, trailer, end_date, end_time, age_rating, address, posted_today, posted_launch, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)
  ON CONFLICT(id) DO UPDATE SET
    time = COALESCE(excluded.time, time),
    venue = COALESCE(excluded.venue, venue),
    price = COALESCE(excluded.price, price),
    image = COALESCE(excluded.image, image),
    description = COALESCE(excluded.description, description),
    trailer = COALESCE(excluded.trailer, trailer),
    end_date = COALESCE(excluded.end_date, end_date),
    end_time = COALESCE(excluded.end_time, end_time),
    age_rating = COALESCE(excluded.age_rating, age_rating),
    address = COALESCE(excluded.address, address)
`);

// Hora fora de 00:00–23:59 é lixo da fonte ("25h", "19:99"): sem horário.
const horaValida = (h?: string | null) =>
  h && /^([01]\d|2[0-3]):[0-5]\d$/.test(h) ? h : null;

/**
 * Grava/atualiza um evento. O id é derivado aqui de propósito: quando a fonte
 * o calculava por fora, bastava usar uma string diferente da que ia em `title`
 * pra o mesmo evento renascer com outra chave a cada rodada.
 */
const CIDADE_CANONICA = new Map(REGION_CITIES.map((c) => [norm(c), c]));

/**
 * Cada fonte escreve a cidade do seu jeito ("Ribeirao Preto", "ribeirao preto",
 * "RIBEIRÃO PRETO"). Sem isto viram cidades diferentes na agenda.
 */
const cidadeCanonica = (city: string | null) =>
  city
    ? (CIDADE_CANONICA.get(norm(city).replace(/[^a-z0-9]+sp$/, "")) ?? city)
    : null;

// Dia que existe no calendário: 2026-02-31 é recusado antes de virar linha.
// "" ou só espaços não é valor: COALESCE só cai no antigo com NULL, e "" o apagaria.
const semVazio = (s?: string | null) => (s?.trim() ? s : null);

const dataValida = (iso: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [ano, mes, dia] = iso.split("-").map(Number);
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  return d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia;
};

/**
 * Temporada (exposição, mostra) já gravada que cobre o mesmo período. A fonte
 * só lista as sessões de hoje em diante, então o "início" anda um dia a cada
 * rodada: sem isto, cada dia nascia uma linha nova com o mesmo título e fim.
 */
function temporadaExistente(
  title: string,
  city: string | null,
  from: string,
  to: string,
): string | null {
  const canon = canonicalTitle(title);
  const rows = db
    .query<{ id: string; title: string }, [string, string, string]>(
      `SELECT id, title FROM events
       WHERE end_date IS NOT NULL AND COALESCE(city, '') = ?1
         AND date <= ?3 AND end_date >= ?2
       ORDER BY date`,
    )
    .all(city ?? "", from, to);
  return rows.find((r) => canonicalTitle(r.title) === canon)?.id ?? null;
}

export function upsertEvent(
  // trailer é opcional: só a fonte de estreias de cinema tem o que informar.
  ev: Omit<
    Event,
    | "id"
    | "posted_today"
    | "posted_launch"
    | "created_at"
    | "trailer"
    | "end_date"
    | "description"
  > & {
    trailer?: string | null;
    end_date?: string | null;
    description?: string | null;
    end_time?: string | null;
    age_rating?: string | null;
    address?: string | null;
  },
): void {
  if (!dataValida(ev.date)) {
    console.warn(
      `[db] "${ev.title}" com data inválida (${ev.date}), descartado`,
    );
    return;
  }
  const fim =
    ev.end_date && dataValida(ev.end_date) && ev.end_date > ev.date
      ? ev.end_date
      : null;
  const id =
    (fim &&
      temporadaExistente(ev.title, cidadeCanonica(ev.city), ev.date, fim)) ||
    eventId(ev.title, ev.date);
  upsertEventStmt.run(
    id,
    ev.title,
    ev.date,
    horaValida(ev.time),
    semVazio(ev.venue),
    cidadeCanonica(ev.city),
    semVazio(ev.price),
    semVazio(ev.link),
    semVazio(ev.image),
    semVazio(ev.description),
    semVazio(ev.trailer),
    // Fim antes do início, ou que não é data, é lixo da fonte: evento de um dia.
    fim,
    horaValida(ev.end_time),
    semVazio(ev.age_rating),
    semVazio(ev.address),
    new Date().toISOString(),
  );
  registraOferta(id, ev.link, ev.price);
}

/**
 * Migração idempotente: reescreve os ids antigos (sha1 do título cru) para a
 * chave canônica, fundindo duplicatas. `posted_today` e `posted_launch` do grupo
 * são preservados como OR — evento já anunciado não volta pro Telegram.
 */
function rekeyEvents(): void {
  const rows = db
    .query<
      {
        id: string;
        title: string;
        date: string;
        posted_today: number;
        posted_launch: number;
      },
      []
    >("SELECT id, title, date, posted_today, posted_launch FROM events")
    .all();
  if (!rows.length) return;
  const del = db.prepare<unknown, [string]>("DELETE FROM events WHERE id = ?");
  const upd = db.prepare<unknown, [string, number, number, string]>(
    "UPDATE events SET id = ?, posted_today = ?, posted_launch = ? WHERE id = ?",
  );
  const keep = new Map<
    string,
    { id: string; posted_today: number; posted_launch: number }
  >();
  const tx = db.transaction(() => {
    for (const r of rows) {
      const nid = eventId(r.title, r.date);
      const cur = keep.get(nid);
      if (!cur) {
        keep.set(nid, {
          id: r.id,
          posted_today: r.posted_today,
          posted_launch: r.posted_launch,
        });
        continue;
      }
      // Duplicata: fica a linha já escolhida, o flag de postado é o OR das duas.
      cur.posted_today = Math.max(cur.posted_today, r.posted_today);
      cur.posted_launch = Math.max(cur.posted_launch, r.posted_launch);
      del.run(r.id);
    }
    // Sempre grava: o id pode não ter mudado, mas o flag fundido, sim.
    for (const [nid, k] of keep) {
      upd.run(nid, k.posted_today, k.posted_launch, k.id);
    }
  });
  tx();
  const merged = rows.length - keep.size;
  if (merged) console.log(`[db] ${merged} evento(s) duplicado(s) fundido(s)`);
}

rekeyEvents();

/**
 * Migração idempotente: funde as temporadas que já nasceram repetidas (uma
 * linha por dia, mesmo título, cidade e fim). Fica a de início mais antigo.
 */
export function mergeSeasonDuplicates(): number {
  const rows = db
    .query<
      {
        id: string;
        title: string;
        city: string | null;
        end_date: string;
        posted_today: number;
        posted_launch: number;
      },
      []
    >(
      `SELECT id, title, city, end_date, posted_today, posted_launch FROM events
       WHERE end_date IS NOT NULL ORDER BY date, id`,
    )
    .all();
  const keep = new Map<string, (typeof rows)[number]>();
  const drop: string[] = [];
  for (const r of rows) {
    const k = `${canonicalTitle(r.title)}|${r.city ?? ""}|${r.end_date}`;
    const cur = keep.get(k);
    if (!cur) {
      keep.set(k, { ...r });
      continue;
    }
    cur.posted_today = Math.max(cur.posted_today, r.posted_today);
    cur.posted_launch = Math.max(cur.posted_launch, r.posted_launch);
    drop.push(r.id);
  }
  if (!drop.length) return 0;
  const del = db.prepare<unknown, [string]>("DELETE FROM events WHERE id = ?");
  const upd = db.prepare<unknown, [number, number, string]>(
    "UPDATE events SET posted_today = ?, posted_launch = ? WHERE id = ?",
  );
  db.transaction(() => {
    for (const id of drop) del.run(id);
    for (const k of keep.values())
      upd.run(k.posted_today, k.posted_launch, k.id);
  })();
  console.log(`[db] ${drop.length} temporada(s) repetida(s) fundida(s)`);
  return drop.length;
}

mergeSeasonDuplicates();

/** Mudança de status que vale aviso para quem pediu lembrete. */
export const AVISA_STATUS = ["esgotado", "ultimos", "cancelado", "adiado"];

db.exec(`
  CREATE TABLE IF NOT EXISTS status_changes (
    event_id TEXT NOT NULL,
    status   TEXT NOT NULL,
    at       TEXT NOT NULL,
    PRIMARY KEY (event_id, status)
  );
`);

/**
 * Completa o evento com o que a página de detalhe trouxe. Preço, horário e
 * descrição só preenchem o que está vazio (o catálogo da fonte manda); o
 * status sempre vale, porque é o que muda: o show esgota, o evento é adiado.
 *
 * `statusLido`: a página foi lida e disse o status (null = à venda). Só então
 * um null apaga o esgotado; sem isso, detalhe que não informou não mexe.
 * Status novo que vale aviso vai para `status_changes` (lembretes no bot).
 */
export function enrichEvent(
  id: string,
  extra: {
    price?: string | null;
    time?: string | null;
    description?: string | null;
    status?: string | null;
    statusLido?: boolean;
    end_time?: string | null;
    age_rating?: string | null;
    address?: string | null;
  },
): void {
  const antes = db
    .query<{ status: string | null }, [string]>(
      "SELECT status FROM events WHERE id = ?",
    )
    .get(id);
  const novo = semVazio(extra.status);
  db.prepare(
    `UPDATE events SET
       price = COALESCE(price, ?2),
       time = COALESCE(time, ?3),
       description = COALESCE(description, ?4),
       status = CASE WHEN ?9 THEN ?5 ELSE COALESCE(?5, status) END,
       end_time = COALESCE(end_time, ?6),
       age_rating = COALESCE(age_rating, ?7),
       address = COALESCE(address, ?8)
     WHERE id = ?1`,
  ).run(
    id,
    semVazio(extra.price),
    horaValida(extra.time),
    semVazio(extra.description),
    novo,
    horaValida(extra.end_time),
    semVazio(extra.age_rating),
    semVazio(extra.address),
    extra.statusLido ? 1 : 0,
  );
  if (antes && novo && novo !== antes.status && AVISA_STATUS.includes(novo))
    db.prepare(
      "INSERT OR REPLACE INTO status_changes (event_id, status, at) VALUES (?, ?, ?)",
    ).run(id, novo, new Date().toISOString());
}

/** Mudanças de status ainda não avisadas, com o evento já atualizado. */
export function pendingStatusChanges(): {
  status: string;
  at: string;
  event: Event;
}[] {
  return db
    .query<Event & { change: string; change_at: string }, []>(
      `SELECT c.status AS change, c.at AS change_at, e.* FROM status_changes c
       JOIN events e ON e.id = c.event_id ORDER BY c.at`,
    )
    .all()
    .map(({ change, change_at, ...event }) => ({
      status: change,
      at: change_at,
      event: event as Event,
    }));
}

export function clearStatusChange(eventId: string, status: string): void {
  db.prepare(
    "DELETE FROM status_changes WHERE event_id = ? AND status = ?",
  ).run(eventId, status);
}

/** Mudança de evento que saiu do banco, ou velha demais, não vira aviso. */
export function pruneStatusChanges(beforeIso: string): void {
  db.prepare(
    "DELETE FROM status_changes WHERE at < ? OR event_id NOT IN (SELECT id FROM events)",
  ).run(beforeIso);
}

export function eventsOn(date: string): Event[] {
  return db
    .query<Event, [string]>(
      // Festival que começou antes e ainda não acabou também é "hoje".
      "SELECT * FROM events WHERE date <= ?1 AND COALESCE(end_date, date) >= ?1 ORDER BY time, title",
    )
    .all(date);
}

export function eventsBetween(from: string, to: string): Event[] {
  return db
    .query<Event, [string, string]>(
      "SELECT * FROM events WHERE date <= ?2 AND COALESCE(end_date, date) >= ?1 ORDER BY date, time, title",
    )
    .all(from, to);
}

export function unannouncedFutureEvents(today: string, limit = 20): Event[] {
  return db
    .query<Event, [string, number]>(
      `SELECT * FROM events
       WHERE posted_launch = 0
         AND date > ?1
       ORDER BY date, time, title
       LIMIT ?2`,
    )
    .all(today, limit);
}

export function markEventsLaunched(ids: string[]): void {
  if (!ids.length) return;
  const stmt = db.prepare<unknown, [string]>(
    "UPDATE events SET posted_launch = 1 WHERE id = ?",
  );
  const tx = db.transaction((list: string[]) => {
    for (const id of list) stmt.run(id);
  });
  tx(ids);
}

export interface ChatPreferences {
  chat_id: string;
  silenced_cities: string[];
  filter_categories: string[];
}

export function getChatPreferences(chatId: string): ChatPreferences {
  const row = db
    .query<
      { chat_id: string; silenced_cities: string; filter_categories: string },
      [string]
    >(
      "SELECT chat_id, silenced_cities, filter_categories FROM chat_preferences WHERE chat_id = ?",
    )
    .get(chatId);
  return {
    chat_id: chatId,
    silenced_cities: row?.silenced_cities
      ? row.silenced_cities
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [],
    filter_categories: row?.filter_categories
      ? row.filter_categories
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [],
  };
}

export function setChatPreferences(prefs: ChatPreferences): void {
  const cities = prefs.silenced_cities.join(",");
  const cats = prefs.filter_categories.join(",");
  db.prepare(
    `INSERT INTO chat_preferences (chat_id, silenced_cities, filter_categories)
     VALUES (?1, ?2, ?3)
     ON CONFLICT(chat_id) DO UPDATE SET
       silenced_cities = excluded.silenced_cities,
       filter_categories = excluded.filter_categories`,
  ).run(prefs.chat_id, cities, cats);
}

export function markEventsPosted(ids: string[]): void {
  if (!ids.length) return;
  const stmt = db.prepare<unknown, [string]>(
    "UPDATE events SET posted_today = 1, posted_launch = 1 WHERE id = ?",
  );
  const tx = db.transaction((list: string[]) => {
    for (const id of list) stmt.run(id);
  });
  tx(ids);
}

export function pruneEventsBefore(date: string): void {
  db.prepare("DELETE FROM events WHERE COALESCE(end_date, date) < ?").run(date);
}

/**
 * Remove eventos de cidades fora da lista pedida. Preserva city nula,
 * rótulos de cinema/streaming e notícias multi-cidade (ex.: "Ribeirão e Franca")
 * — filtra só quando a cidade é claramente uma cidade de fora.
 */
export function pruneDisallowedCities(allowedNormalized: string[]): void {
  const rows = db
    .query<{ id: string; city: string | null }, []>(
      "SELECT id, city FROM events",
    )
    .all();
  const del = db.prepare<unknown, [string]>("DELETE FROM events WHERE id = ?");
  const tx = db.transaction(() => {
    for (const r of rows) {
      if (!r.city) continue;
      const c = norm(r.city);
      // Rótulos genéricos de estreia. "Cinemas de Ribeirão Preto" NÃO é
      // genérico — cai na checagem de cidade abaixo e é podado.
      if (c === "cinema" || c === "cinemas" || c.startsWith("streaming"))
        continue;
      // Palavra inteira: "francavilla" não é "franca".
      // Pontuação separa palavras: "Franca, SP" tem de casar "franca".
      const palavras = ` ${c.replace(/[^a-z0-9]+/g, " ").trim()} `;
      if (allowedNormalized.some((a) => palavras.includes(` ${a} `))) continue;
      del.run(r.id);
    }
  });
  tx();
}

/** Webinar/curso/live não é rolê — o local delata ("O evento será online"). */
export function pruneOnlineEvents(): void {
  // LIKE do SQLite já é case-insensitive em ASCII.
  db.prepare("DELETE FROM events WHERE venue LIKE '%online%'").run();
}

// Agenda acadêmica/profissional que as bilheterias (sobretudo o Sympla)
// misturam com show: medido em 2026-10-29, 17 de 281 eventos (PAMV, "Visita
// Técnica", "Semana Jurídica", "Escola Bíblica") — e evento de teste do
// operador da bilheteria ("Teste stress 30/10" na Q2). Palestra e oficina ficam —
// são programação cultural de Sesc e afins.
const NAO_E_ROLE =
  /\b(visita tecnica|escola biblica|semana (juridica|academica)|jornada de [a-z]+ia\b|pamv|congresso|simposio|capacitacao|pos.?graduacao|curso de|mentoria|webinar|evento (de )?teste)\b|^teste\b/;

/** Remove o que é curso, congresso ou evento acadêmico, não rolê. */
export function pruneNonLeisure(): void {
  const rows = db
    .query<{ id: string; title: string }, []>("SELECT id, title FROM events")
    .all();
  const del = db.prepare<unknown, [string]>("DELETE FROM events WHERE id = ?");
  db.transaction(() => {
    for (const r of rows) {
      const t = norm(r.title);
      // "Festa da Pós-Graduação" é festa: o nome do rolê vence o do curso.
      if (NAO_E_ROLE.test(t) && !/\b(festa|show|baile|balada)\b/.test(t))
        del.run(r.id);
    }
  })();
}

/**
 * Bloco do digest (cinema, dica, agenda) já entregue no dia: um retry do
 * CronJob ou disparo manual não repete no grupo o que já saiu.
 */
export function blockSent(date: string, block: string): boolean {
  return !!db
    .query<unknown, [string, string]>(
      "SELECT 1 FROM digest_runs WHERE date = ? AND block = ?",
    )
    .get(date, block);
}

export function markBlockSent(date: string, block: string): void {
  db.prepare(
    "INSERT OR IGNORE INTO digest_runs (date, block) VALUES (?, ?)",
  ).run(date, block);
}

export function pruneDigestRunsBefore(date: string): void {
  db.prepare("DELETE FROM digest_runs WHERE date < ?").run(date);
}

/**
 * Item já processado sai depois de um tempo: a tabela só crescia. O id
 * continua barrando reentrada enquanto o feed ainda o lista; passado o prazo,
 * a notícia não está mais em nenhum RSS.
 */
export function pruneItemsBefore(iso: string): void {
  db.prepare("DELETE FROM items WHERE digested = 1 AND fetched_at < ?").run(
    iso,
  );
}

export function pendingItems(limit: number): Item[] {
  return db
    .query<Item, [number, number]>(
      "SELECT * FROM items WHERE digested = 0 AND attempts < ? ORDER BY fetched_at DESC LIMIT ?",
    )
    .all(MAX_ITEM_ATTEMPTS, limit);
}

export function markAttempt(ids: string[]): void {
  if (!ids.length) return;
  const stmt = db.prepare<unknown, [string]>(
    "UPDATE items SET attempts = attempts + 1 WHERE id = ?",
  );
  const tx = db.transaction((list: string[]) => {
    for (const id of list) stmt.run(id);
  });
  tx(ids);
}

/**
 * Tira itens da fila. O motivo (ex.: "sem_data", "manchete") fica gravado em
 * skip_reason para auditar descarte depois; null = virou evento.
 */
export function markDigested(
  ids: string[],
  reason: (id: string) => string | null = () => null,
): void {
  if (!ids.length) return;
  const stmt = db.prepare<unknown, [string | null, string]>(
    "UPDATE items SET digested = 1, skip_reason = ? WHERE id = ?",
  );
  const tx = db.transaction((list: string[]) => {
    for (const id of list) stmt.run(reason(id), id);
  });
  tx(ids);
}

/** Item que só virou evento na segunda chance (manchete renomeada). */
export function markRescued(ids: string[]): void {
  const stmt = db.prepare("UPDATE items SET rescued = 1 WHERE id = ?");
  db.transaction((list: string[]) => {
    for (const id of list) stmt.run(id);
  })(ids);
}

/**
 * Item que esgotou as tentativas da IA ficava com digested = 0 para sempre:
 * fora da fila, mas também fora da poda. Agora sai com motivo próprio.
 */
export function retireExhaustedItems(): number {
  return db
    .prepare(
      "UPDATE items SET digested = 1, skip_reason = 'tentativas_esgotadas' WHERE digested = 0 AND attempts >= ?",
    )
    .run(MAX_ITEM_ATTEMPTS).changes;
}

/** Quantos itens esperam extração — para avisar quando a fila passa do teto lido. */
export function pendingCount(): number {
  return (
    db
      .query<{ n: number }, [number]>(
        "SELECT COUNT(*) AS n FROM items WHERE digested = 0 AND attempts < ?",
      )
      .get(MAX_ITEM_ATTEMPTS)?.n ?? 0
  );
}

// ---- Saúde das fontes ----

/** Resultado de uma fonte no dia; a última rodada do dia vale. */
export function recordSourceRun(
  name: string,
  date: string,
  count: number,
  ok: boolean,
): void {
  db.prepare(
    `INSERT INTO source_runs (name, date, count, ok) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(name, date) DO UPDATE SET
       count = excluded.count, ok = excluded.ok`,
  ).run(name, date, count, ok ? 1 : 0);
}

/**
 * Fontes que trouxeram algo antes, mas zeraram (ou falharam) nos últimos
 * `dias` dias registrados. Fonte que sempre volta vazia não é "quebrada".
 */
export function brokenSources(
  today: string,
  dias = 2,
): { name: string; lastOk: string | null }[] {
  const rows = db
    .query<{ name: string; date: string; count: number; ok: number }, [string]>(
      "SELECT name, date, count, ok FROM source_runs WHERE date <= ?1 ORDER BY name, date DESC",
    )
    .all(today);
  const porFonte = new Map<string, typeof rows>();
  for (const r of rows)
    porFonte.set(r.name, [...(porFonte.get(r.name) ?? []), r]);
  const out: { name: string; lastOk: string | null }[] = [];
  for (const [name, runs] of porFonte) {
    const recentes = runs.slice(0, dias);
    if (recentes.length < dias || recentes[0].date !== today) continue;
    if (recentes.some((r) => r.ok && r.count > 0)) continue;
    const bom = runs.find((r) => r.ok && r.count > 0);
    if (!bom) continue;
    out.push({ name, lastOk: bom.date });
  }
  return out;
}

export function pruneSourceRunsBefore(date: string): void {
  db.prepare("DELETE FROM source_runs WHERE date < ?").run(date);
}

// ---- Lembretes de favoritos (bot) ----

export function addReminder(chatId: string, eventId: string): boolean {
  const { changes } = db
    .prepare(
      "INSERT OR IGNORE INTO reminders (chat_id, event_id, created_at) VALUES (?, ?, ?)",
    )
    .run(chatId, eventId, new Date().toISOString());
  return changes > 0;
}

export function removeReminder(chatId: string, eventId: string): boolean {
  return (
    db
      .prepare("DELETE FROM reminders WHERE chat_id = ? AND event_id = ?")
      .run(chatId, eventId).changes > 0
  );
}

export function getEvent(id: string): Event | null {
  return (
    db.query<Event, [string]>("SELECT * FROM events WHERE id = ?").get(id) ??
    null
  );
}

/** Lembretes de um chat com o evento ainda no banco, por data. */
export function remindersFor(chatId: string): Event[] {
  return db
    .query<Event, [string]>(
      `SELECT e.* FROM reminders r JOIN events e ON e.id = r.event_id
       WHERE r.chat_id = ? ORDER BY e.date, e.time, e.title`,
    )
    .all(chatId);
}

/**
 * Pares (chat, evento) cujo evento começa em `date`. Cancelado fica de fora:
 * "É amanhã!" de um show que não vai acontecer manda a pessoa à toa.
 */
export function remindersOn(date: string): { chat_id: string; event: Event }[] {
  return db
    .query<Event & { chat_id: string }, [string]>(
      `SELECT r.chat_id AS chat_id, e.* FROM reminders r
       JOIN events e ON e.id = r.event_id
       WHERE e.date = ? AND COALESCE(e.status, '') <> 'cancelado'`,
    )
    .all(date)
    .map(({ chat_id, ...event }) => ({ chat_id, event: event as Event }));
}

/** Chats com lembrete de um evento. */
export function reminderChats(eventId: string): string[] {
  return db
    .query<{ chat_id: string }, [string]>(
      "SELECT chat_id FROM reminders WHERE event_id = ?",
    )
    .all(eventId)
    .map((r) => r.chat_id);
}

/** Eventos de hoje em diante com algum lembrete: o status deles é rechecado. */
export function remindedEvents(today: string): Event[] {
  return db
    .query<Event, [string]>(
      `SELECT DISTINCT e.* FROM events e JOIN reminders r ON r.event_id = e.id
       WHERE COALESCE(e.end_date, e.date) >= ? ORDER BY e.date`,
    )
    .all(today);
}

/** Lembrete de evento que já saiu do banco (passou) não serve mais. */
export function pruneOrphanReminders(): void {
  db.exec(
    "DELETE FROM reminders WHERE event_id NOT IN (SELECT id FROM events)",
  );
}
