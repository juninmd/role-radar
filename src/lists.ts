import { randomBytes } from "node:crypto";
import { db } from "./db.ts";

// "Mandar para a galera": uma lista de rolês com link próprio (/l/<código>),
// em que cada amigo marca o que topa. Sem login: o voto é de um id anônimo
// que o aparelho guarda no localStorage.
db.exec(`
  CREATE TABLE IF NOT EXISTS lists (
    code       TEXT PRIMARY KEY,
    ids        TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS list_votes (
    code     TEXT NOT NULL,
    event_id TEXT NOT NULL,
    voter    TEXT NOT NULL,
    at       TEXT NOT NULL,
    PRIMARY KEY (code, event_id, voter)
  );
`);

/** Lista com mais que isso deixa de ser escolha e vira agenda. */
export const MAX_LIST_ITEMS = 12;
/** Grupo grande o bastante; mais votantes que isso numa lista é abuso. */
export const MAX_VOTERS = 60;
// Sem letras que se confundem (0/O, 1/l/I) num link ditado em voz alta.
const ALFABETO = "23456789abcdefghjkmnpqrstuvwxyz";
const CODE_LEN = 8;

export const isEventId = (id: unknown): id is string =>
  typeof id === "string" && /^[a-f0-9]{8,64}$/i.test(id);
export const isListCode = (c: unknown): c is string =>
  typeof c === "string" && new RegExp(`^[${ALFABETO}]{${CODE_LEN}}$`).test(c);
export const isVoter = (v: unknown): v is string =>
  typeof v === "string" && /^[a-z0-9]{16,40}$/i.test(v);

function novoCodigo(): string {
  const bytes = randomBytes(CODE_LEN);
  return Array.from(bytes, (b) => ALFABETO[b % ALFABETO.length]).join("");
}

/** Cria a lista com os ids válidos e sem repetição; null se não sobrar nenhum. */
export function createList(ids: unknown[]): string | null {
  const limpos = [...new Set(ids.filter(isEventId))].slice(0, MAX_LIST_ITEMS);
  if (!limpos.length) return null;
  for (let tentativa = 0; tentativa < 5; tentativa++) {
    const code = novoCodigo();
    const { changes } = db
      .prepare(
        "INSERT OR IGNORE INTO lists (code, ids, created_at) VALUES (?, ?, ?)",
      )
      .run(code, limpos.join(","), new Date().toISOString());
    if (changes) return code;
  }
  return null;
}

export interface ListView {
  code: string;
  ids: string[];
  /** Quantas pessoas topam cada rolê. */
  votes: Record<string, number>;
  /** Pessoas diferentes que marcaram alguma coisa. */
  people: number;
  /** O que quem pediu (voter) marcou. */
  mine: string[];
}

export function getList(code: string, voter?: string | null): ListView | null {
  if (!isListCode(code)) return null;
  const row = db
    .query<{ ids: string }, [string]>("SELECT ids FROM lists WHERE code = ?")
    .get(code);
  if (!row) return null;
  const ids = row.ids.split(",").filter(Boolean);
  const votes: Record<string, number> = Object.fromEntries(
    ids.map((id) => [id, 0]),
  );
  for (const r of db
    .query<{ event_id: string; n: number }, [string]>(
      "SELECT event_id, COUNT(*) AS n FROM list_votes WHERE code = ? GROUP BY event_id",
    )
    .all(code))
    if (r.event_id in votes) votes[r.event_id] = r.n;
  const people =
    db
      .query<{ n: number }, [string]>(
        "SELECT COUNT(DISTINCT voter) AS n FROM list_votes WHERE code = ?",
      )
      .get(code)?.n ?? 0;
  const mine = isVoter(voter)
    ? db
        .query<{ event_id: string }, [string, string]>(
          "SELECT event_id FROM list_votes WHERE code = ? AND voter = ?",
        )
        .all(code, voter)
        .map((r) => r.event_id)
    : [];
  return { code, ids, votes, people, mine };
}

/**
 * Marca ou desmarca "topo" num rolê da lista. Devolve a lista atualizada, ou
 * null se a lista, o rolê ou o votante não valem.
 */
export function vote(
  code: string,
  eventId: unknown,
  voter: unknown,
  on: boolean,
): ListView | null {
  const atual = getList(code, isVoter(voter) ? voter : null);
  if (!atual || !isEventId(eventId) || !isVoter(voter)) return null;
  if (!atual.ids.includes(eventId)) return null;
  if (on) {
    const jaVotou = atual.mine.length > 0;
    if (!jaVotou && atual.people >= MAX_VOTERS) return null;
    db.prepare(
      "INSERT OR IGNORE INTO list_votes (code, event_id, voter, at) VALUES (?, ?, ?, ?)",
    ).run(code, eventId, voter, new Date().toISOString());
  } else
    db.prepare(
      "DELETE FROM list_votes WHERE code = ? AND event_id = ? AND voter = ?",
    ).run(code, eventId, voter);
  return getList(code, voter);
}

/**
 * Lista vale até o último rolê dela passar: sem nenhum evento ainda no banco
 * (a poda tira os que passaram), sai com os votos. Teto de 120 dias para
 * temporada longa.
 */
export function pruneLists(): void {
  const limite = new Date(Date.now() - 120 * 86_400_000).toISOString();
  const vivas = new Set(
    db
      .query<{ id: string }, []>("SELECT id FROM events")
      .all()
      .map((r) => r.id),
  );
  for (const { code, ids, created_at } of db
    .query<{ code: string; ids: string; created_at: string }, []>(
      "SELECT code, ids, created_at FROM lists",
    )
    .all()) {
    if (created_at >= limite && ids.split(",").some((id) => vivas.has(id)))
      continue;
    db.prepare("DELETE FROM list_votes WHERE code = ?").run(code);
    db.prepare("DELETE FROM lists WHERE code = ?").run(code);
  }
}
