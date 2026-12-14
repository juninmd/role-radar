import { chat } from "./ai.ts";
import { env } from "./config/env.ts";
import {
  canonicalTitle,
  type Item,
  MAX_ITEM_ATTEMPTS,
  markAttempt,
  markDigested,
  markRescued,
  pendingCount,
  pendingItems,
  retireExhaustedItems,
  upsertEvent,
} from "./db.ts";
import { pool } from "./pool.ts";
import { enrichItems } from "./sources/article.ts";

const EXTRACT_PROMPT = `Você extrai eventos de entretenimento de notícias de Franca-SP e região.

Responda APENAS com um array JSON válido (sem markdown, sem comentários). Cada evento:
{"title": "nome curto e limpo do evento (sem frase de manchete)", "date": "YYYY-MM-DD", "end_date": "YYYY-MM-DD" ou null, "time": "HH:MM" ou null, "venue": "local" ou null, "city": "cidade", "price": "R$ 60" | "grátis" | null, "item": <número do item de origem>}

Regras:
- SÓ inclua eventos cuja data do EVENTO esteja escrita no título, resumo ou texto da matéria (ex.: "dia 24", "nesta sexta (18)", "24 de julho", "de 25 a 27 de setembro").
- A data de publicação NÃO é a data do evento. Mas expressão relativa ("neste fim de semana", "nesta sexta", "até este domingo, 27") se resolve a partir da data de publicação do item: publicado numa quinta, "neste fim de semana" = sexta a domingo seguintes.
- Texto sem nenhuma data do evento (nem relativa) → NÃO inclua.
- Evento de vários dias (festival, feira, exposição): "date" = primeiro dia, "end_date" = último dia. Um dia só → end_date null.
- Leia o texto da matéria: o nome do evento, o local, o horário e a gratuidade costumam estar lá, não na manchete.
- SÓ eventos em Franca-SP (prioridade), nas cidades vizinhas diretas (Restinga, Itirapuã, Ribeirão Corrente, Claraval, Batatais, Orlândia, etc.), em Ribeirão Preto ou em Barretos/Sertãozinho/Bebedouro/Cajuru/Uberaba-MG (raio ~100km). Estreias de cinema/série nacionais valem (city: "Cinemas" ou "Streaming") se tiverem data.
- Vale qualquer tipo de rolê com data: shows, teatro, stand-up, festivais, feiras/exposições, jogos de basquete (Sesi Franca) e futebol da região, passeios e eventos gratuitos.
- Para JOGO, o título é só o confronto: "Francana x Ponte Preta" ou "Sesi Franca x Flamengo" — nunca a manchete ("Molecada em campo: times sub-13...").
- O título é o NOME do evento, curto, como estaria no cartaz. Se a manchete não permitir extrair um nome de evento curto, NÃO inclua o item.
- price só se o texto mencionar valor ou gratuidade.
- Eventos que já TERMINARAM em relação à data de hoje → NÃO inclua (festival em andamento vale).
- NUNCA invente eventos: cada evento precisa vir de um item da lista e "item" deve ser o número dele.
- Se não houver nenhum evento válido, responda [].`;

const RENAME_PROMPT = `Cada linha abaixo é uma manchete de notícia que fala de um evento, com um trecho da matéria.
Devolva o NOME do evento como estaria no cartaz: curto (até 8 palavras), sem verbo de notícia ("anuncia", "terá", "acontece"), sem data e sem cidade.
Se a manchete não fala de um evento com nome, devolva null.

Responda APENAS com um array JSON: [{"n": <número da linha>, "title": "nome" ou null}]`;

/** Até onde o nome do cartaz pode ir na segunda chance. */
const MAX_PALAVRAS_CARTAZ = 8;

export interface Extracted {
  title: string;
  date: string;
  end_date?: string | null;
  time: string | null;
  venue: string | null;
  city: string | null;
  price: string | null;
  item: number;
}

// Lote enviado por chamada de IA: listas longas fazem o modelo pular itens.
// Com o texto das matérias, 20 itens passavam do AI_TIMEOUT_MS (homologação).
const BATCH = 10;
// Chamadas simultâneas ao provider — teto p/ não estourar rate limit do LiteLLM.
const CONCURRENCY = 4;
const RETRY_UNREAD_MS = 48 * 3600_000;

/**
 * A regra nº 1 do prompt é "só extraia se a data do EVENTO estiver no texto".
 * Item sem nenhum sinal de data nunca vira evento — então nem vai pra IA.
 * Descarta ~70% da fila de graça — é o que permite varrê-la inteira, não só 40.
 */
// "amanhã" fica fora do grupo com \b final: \b não reconhece "ã" como letra.
const DATE_HINT =
  /\b\d{1,2}\s*[/-]\s*\d{1,2}\b|\b\d{1,2}\s*de\s*(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)|\bdia\s+\d{1,2}\b|\b(segunda|terca|terça|quarta|quinta|sexta|sabado|sábado|domingo)\b|\b(hoje|amanha|fim de semana|feriado|neste|nesta)\b|\bpróxim|\bproxim|\bamanhã|\d{4}-\d{2}-\d{2}|\b\d{1,2}\s*h(oras|\d{2})?\b/i;

export const hasDateHint = (it: Item) =>
  DATE_HINT.test(`${it.title} ${it.summary ?? ""} ${it.body ?? ""}`);

/**
 * Manchete de rolê sem data ("Festival coreano reúne 600 pratos em Franca"):
 * a data costuma estar no corpo, então vale abrir a matéria antes de descartar.
 */
const EVENT_HINT =
  /festival|festa|\bshow|feira|evento|espet[áa]culo|teatro|exposi[çc][ãa]o|atra[çc][õo]es|programa[çc][ãa]o|gratuit|ingresso|stand.?up|apresenta[çc][ãa]o|celebra/i;

const looksLikeEvent = (it: Item) =>
  EVENT_HINT.test(`${it.title} ${it.summary ?? ""}`);

// O Google News devolve artigo velho como resultado de busca atual (um rodeio
// de 2012 reaparece numa consulta de 2026). Artigo publicado bem antes de ser
// buscado não anuncia evento futuro — mandar pra IA só gasta o teto do lote.
// 45 dias separa "matéria republicada" de uma agenda mensal de verdade.
const STALE_PUBLISHED_MS = 45 * 86_400_000;

export const publishedStale = (it: Item) => {
  if (!it.published || !it.fetched_at) return false;
  const pub = Date.parse(it.published);
  const fetched = Date.parse(it.fetched_at);
  return (
    Number.isFinite(pub) &&
    Number.isFinite(fetched) &&
    fetched - pub > STALE_PUBLISHED_MS
  );
};

/**
 * Ordem dentro do teto diário de candidatos: manchete com cara de rolê
 * primeiro, depois o mais recente. Sem isto, notícia policial com "dia" no
 * texto e item velho republicado furavam a fila na frente do show — foi o
 * que deixou a matéria do Gusttavo Lima em Sertãozinho (03/12) sem leitura
 * na manhã do próprio show (04/12). Duplicata de mesmo título canônico e
 * mesmo dia de publicação (G1 direto + Google News, por exemplo) sai do
 * lote: a mesma matéria não precisa de duas chamadas de IA.
 */
export function rankCandidates(candidates: Item[]): {
  keep: Item[];
  dupes: Item[];
} {
  const sorted = [...candidates].sort((a, b) => {
    const evento = Number(looksLikeEvent(b)) - Number(looksLikeEvent(a));
    if (evento) return evento;
    if (a.fetched_at !== b.fetched_at)
      return a.fetched_at < b.fetched_at ? 1 : -1;
    const pa = a.published ?? "";
    const pb = b.published ?? "";
    return pb < pa ? -1 : pb > pa ? 1 : 0;
  });
  const seen = new Set<string>();
  const keep: Item[] = [];
  const dupes: Item[] = [];
  for (const it of sorted) {
    // Título do Google News vem com sufixo " - Fonte"; sem tirar, a mesma
    // matéria do link direto nunca casa com a do redirect.
    const titulo = it.title.replace(/\s+-\s+[^-]+$/, "");
    const key = `${canonicalTitle(titulo)}|${it.published?.slice(0, 10) ?? ""}`;
    if (seen.has(key)) dupes.push(it);
    else {
      seen.add(key);
      keep.push(it);
    }
  }
  return { keep, dupes };
}

// Verbo conjugado é o que separa manchete de nome de evento: "a Molecada
// ENTRA em campo" é notícia; "Festival Cada Um na Sua" é evento.
const VERBO_DE_MANCHETE =
  /(?<!\p{L})(t[êe]m|tem|entra[mr]?|acontece[rm]?|ser[áã]o?|vai|v[ãa]o|abre[mr]?|fecha[mr]?|recebe[mr]?|confira|veja|saiba|anuncia|divulga|come[çc]a[mr]?|termina[mr]?|est[áã]o?|faz|fazem|busca[mr]?|leva[mr]?|traz(em)?|pode[mr]?)(?!\p{L})/iu;

/**
 * A IA às vezes devolve a manchete inteira como "evento". Rejeita título com
 * cara de notícia — exceto confronto esportivo ("Francana x Ponte Preta"),
 * que é nome de evento legítimo mesmo com poucas palavras.
 */
export function pareceNoticia(title: string): boolean {
  const t = title.trim();
  if (/\s+x\s+/i.test(t) && t.split(/\s+/).length <= 8) return false;
  return t.split(/\s+/).length > 10 || VERBO_DE_MANCHETE.test(t);
}

const chunk = <T>(list: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

function parseJson(raw: string): Extracted[] {
  const text = raw
    .replace(/^```(?:json)?/m, "")
    .replace(/```\s*$/m, "")
    .trim();
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start < 0 || end < 0) throw new Error("sem array JSON na resposta");
  const json = text.slice(start, end + 1);
  try {
    return JSON.parse(json) as Extracted[];
  } catch {
    // A IA às vezes emite \u inválido (ex.: "\uls"); a correção só entra se o
    // original não parseia, porque "\\u" válido ela quebraria.
    return JSON.parse(
      json.replace(/\\u(?![0-9a-fA-F]{4})/g, "u"),
    ) as Extracted[];
  }
}

/** Motivo de descarte por item, gravado em items.skip_reason. */
export type SkipReason =
  | "publicacao_antiga"
  | "sem_data"
  | "duplicata"
  | "ia_sem_evento"
  | "data_invalida"
  | "ja_passou"
  | "manchete"
  | "tentativas_esgotadas";

interface BatchResult {
  stored: number;
  /** Item do lote que não virou evento → por quê. Ausente = virou evento. */
  reasons: Map<string, SkipReason>;
  /** Títulos recusados por motivo, para o log de produção. */
  rejected: Map<SkipReason | "item_inexistente", string[]>;
  /** Itens que viraram evento na segunda chance (título de manchete renomeado). */
  rescued: string[];
}

/**
 * Segunda chance para o evento que a IA devolveu com a manchete como nome:
 * uma chamada curta pede só o nome do cartaz. Devolve, por índice da lista,
 * o título aprovado. Falha da IA não derruba o lote: o item fica como manchete.
 */
export async function renameHeadlines(
  list: { headline: string; text: string }[],
): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!list.length) return out;
  let raw: string;
  try {
    raw = await chat(
      RENAME_PROMPT,
      list
        .map(
          (x, i) =>
            `${i + 1}. ${x.headline}${x.text ? `\n   trecho: ${x.text.slice(0, 400)}` : ""}`,
        )
        .join("\n\n"),
    );
  } catch (err) {
    console.warn(`[extract] segunda chance falhou (${err})`);
    return out;
  }
  let rows: unknown;
  try {
    const text = raw.slice(raw.indexOf("["), raw.lastIndexOf("]") + 1);
    rows = JSON.parse(text);
  } catch {
    return out;
  }
  if (!Array.isArray(rows)) return out;
  for (const r of rows as { n?: unknown; title?: unknown }[]) {
    const n = Number(r?.n);
    const t = typeof r?.title === "string" ? r.title.trim() : "";
    if (!Number.isInteger(n) || n < 1 || n > list.length || !t) continue;
    if (t.split(/\s+/).length > MAX_PALAVRAS_CARTAZ || pareceNoticia(t))
      continue;
    out.set(n - 1, t);
  }
  return out;
}

const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};

/**
 * Manda um lote pra IA e grava os eventos válidos. Devolve o que gravou e por
 * que o resto ficou de fora, ou null se a IA/parse falhou — aí o lote fica na
 * fila para a próxima rodada.
 */
async function runBatch(
  today: string,
  batch: Item[],
): Promise<BatchResult | null> {
  const list = batch
    .map(
      (it, i) =>
        `${i + 1}. [${it.source}] ${it.title}\n   ${it.summary ?? ""}\n   publicado: ${it.published ?? "?"}${it.body ? `\n   texto: ${it.body.slice(0, 900)}` : ""}`,
    )
    .join("\n\n");

  let events: Extracted[] = [];
  let raw: string;
  try {
    raw = await chat(
      EXTRACT_PROMPT,
      `Hoje é ${today}.\n\nItens:\n\n${list}\n\nExtraia os eventos em JSON.`,
    );
  } catch (err) {
    // Provedor fora do ar: não é culpa do lote, volta na próxima rodada.
    console.error(`[extract] IA falhou, lote fica pendente (${err})`);
    return null;
  }
  if (process.env.DEBUG_EXTRACT) console.log(`[extract:raw]\n${raw}`);
  try {
    events = parseJson(raw);
  } catch (err) {
    // Resposta que não parseia tende a se repetir para o mesmo lote: conta a
    // tentativa, e depois de algumas o lote sai da fila.
    markAttempt(batch.map((it) => it.id));
    console.error(`[extract] resposta inválida, lote fica pendente (${err})`);
    return null;
  }

  let stored = 0;
  const rejected: BatchResult["rejected"] = new Map();
  // Item que não aparece em nenhum evento: a IA leu e não achou rolê.
  const reasons = new Map<string, SkipReason>(
    batch.map((it) => [it.id, "ia_sem_evento"]),
  );
  const virouEvento = new Set<string>();
  const manchetes: { ev: Extracted; src: Item; end: string | null }[] = [];
  const grava = (
    ev: Extracted,
    title: string,
    src: Item,
    end: string | null,
  ) => {
    upsertEvent({
      title,
      date: ev.date,
      end_date: end,
      // Só HH:MM: o horário vai para o Markdown do Telegram, que a IA não controla.
      time: /^\d{2}:\d{2}$/.test(ev.time ?? "") ? ev.time : null,
      // A IA às vezes manda número (ex.: price: 0): só texto entra, senão semVazio() lança.
      venue: typeof ev.venue === "string" ? ev.venue : null,
      city: typeof ev.city === "string" ? ev.city : null,
      price: typeof ev.price === "string" ? ev.price : null,
      link: src.link,
      image: src.image,
    });
    virouEvento.add(src.id);
    reasons.delete(src.id);
    stored++;
  };
  const recusa = (ev: Extracted, motivo: SkipReason) => {
    push(rejected, motivo, ev.title.trim());
    const src = batch[ev.item - 1];
    if (src && !virouEvento.has(src.id)) reasons.set(src.id, motivo);
  };
  for (const ev of events) {
    // Item nulo ou fora do formato é descartado; sem o "?." o laço lança e o lote trava.
    if (typeof ev?.title !== "string" || !ev.title.trim()) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ev.date ?? "")) {
      recusa(ev, "data_invalida");
      continue;
    }
    // Festival em andamento vale: o que conta é o último dia. Fim antes do
    // início é lixo da IA: vira evento de um dia, não descarte.
    // Fim que não é data ("sábado") não pode entrar: em string, "sábado" > "2026…" é verdade.
    const fim = /^\d{4}-\d{2}-\d{2}$/.test(ev.end_date ?? "")
      ? ev.end_date
      : null;
    const end = fim && fim > ev.date ? fim : null;
    if ((end ?? ev.date) < today) {
      recusa(ev, "ja_passou");
      continue;
    }
    // Anti-alucinação: todo evento precisa apontar p/ um item real do lote.
    const src = batch[ev.item - 1];
    if (pareceNoticia(ev.title)) {
      recusa(ev, "manchete");
      if (src) manchetes.push({ ev, src, end });
      continue;
    }
    if (!src) {
      push(rejected, "item_inexistente", ev.title.trim());
      continue;
    }
    grava(ev, ev.title.trim(), src, end);
  }
  // Segunda chance: data e local valem, só o nome veio como manchete.
  const pendentes = manchetes.filter((m) => !virouEvento.has(m.src.id));
  const nomes = await renameHeadlines(
    pendentes.map((m) => ({
      headline: m.ev.title.trim(),
      text: m.src.body ?? m.src.summary ?? "",
    })),
  );
  const rescued: string[] = [];
  for (const [i, title] of nomes) {
    const { ev, src, end } = pendentes[i];
    if (virouEvento.has(src.id)) continue;
    grava(ev, title, src, end);
    rescued.push(src.id);
  }
  return { stored, reasons, rejected, rescued };
}

// Amostra de títulos por motivo no log: o bastante para achar um rolê perdido
// sem DEBUG_EXTRACT, sem despejar o lote inteiro.
const LOG_SAMPLE = 5;

const sample = (titles: string[]) => {
  const shown = titles.slice(0, LOG_SAMPLE).map((t) => `"${t}"`);
  const rest = titles.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} e +${rest}` : shown.join(", ");
};

/** "sem_data=40, duplicata=2" — contagem estável (ordem alfabética). */
const tally = (reasons: Iterable<string>) => {
  const counts = new Map<string, number>();
  for (const r of reasons) counts.set(r, (counts.get(r) ?? 0) + 1);
  return [...counts]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([r, n]) => `${r}=${n}`)
    .join(", ");
};

/** Extract dated events from pending items via AI. Returns count stored. */
export async function extractEvents(today: string): Promise<number> {
  // Fila inteira (não só o teto de IA): o que não tem cara de data é
  // descartado de graça, senão a fila cresce pra sempre e itens antigos
  // nunca chegam a ser lidos.
  const limit = env.digestMaxItems * 10;
  const esgotados = retireExhaustedItems();
  if (esgotados)
    console.log(
      `[extract] ${esgotados} item(ns) saíram da fila após ${MAX_ITEM_ATTEMPTS} tentativas (tentativas_esgotadas)`,
    );
  const queue = pendingItems(limit);
  if (!queue.length) {
    console.log("[extract] nada novo para extrair");
    return 0;
  }
  // Fila maior que o teto lido: o excedente (o mais antigo) nem é avaliado
  // nesta rodada. Sem este aviso, um rolê podia envelhecer ali em silêncio.
  const total = pendingCount();
  if (total > queue.length)
    console.warn(
      `[extract] fila com ${total} itens; só os ${queue.length} mais recentes foram avaliados`,
    );

  const candidates: Item[] = [];
  const skipped: Item[] = [];
  const reason = new Map<string, SkipReason>();
  const skip = (it: Item, why: SkipReason) => {
    skipped.push(it);
    reason.set(it.id, why);
  };
  // Artigo velho republicado nem abre matéria nem vai pra IA (ver publishedStale).
  const fresh = queue.filter((it) => !publishedStale(it));
  for (const it of queue) if (publishedStale(it)) skip(it, "publicacao_antiga");
  // Só abre matéria de quem parece rolê; o resto segue o filtro barato de data.
  const { unread } = await enrichItems(
    fresh.filter((it) => hasDateHint(it) || looksLikeEvent(it)),
  );
  // Sem data só porque a matéria não foi lida (teto ou Google bloqueado): fica
  // na fila (até 48h) em vez de ser descartado — a data costuma estar no corpo.
  const retryAfter = new Date(Date.now() - RETRY_UNREAD_MS).toISOString();
  for (const it of fresh) {
    if (hasDateHint(it)) candidates.push(it);
    else if (!unread.has(it.id) || it.fetched_at < retryAfter)
      skip(it, "sem_data");
  }
  // Dentro do teto, rolê primeiro; duplicata da mesma matéria sai do lote.
  const { keep: ranked, dupes } = rankCandidates(candidates);
  for (const it of dupes) skip(it, "duplicata");
  const batch = ranked.slice(0, env.digestMaxItems);
  if (ranked.length > batch.length)
    console.warn(
      `[extract] ${ranked.length - batch.length} candidato(s) além do teto de ${env.digestMaxItems} — ficam pendentes`,
    );

  const batches = chunk(batch, BATCH);
  const results = await pool(batches, CONCURRENCY, (b) => runBatch(today, b));
  let stored = 0;
  const rejected: BatchResult["rejected"] = new Map();
  const done = batches.filter((_, i) => results[i] !== null).flat();
  const rescued: string[] = [];
  for (const r of results) {
    if (!r) continue;
    stored += r.stored;
    rescued.push(...r.rescued);
    for (const [id, why] of r.reasons) reason.set(id, why);
    for (const [why, titles] of r.rejected)
      for (const t of titles) push(rejected, why, t);
  }

  markDigested(
    [...done, ...skipped].map((it) => it.id),
    (id) => reason.get(id) ?? null,
  );
  markRescued(rescued);
  if (rescued.length)
    console.log(
      `[extract] ${rescued.length} item(ns) recuperado(s) na segunda chance (manchete renomeada)`,
    );
  // Um resumo por rodada, sempre (não só com DEBUG_EXTRACT): quanto saiu da
  // fila e por quê. O motivo de cada item fica em items.skip_reason.
  const motivos = tally(reason.values());
  console.log(
    `[extract] ${stored} eventos de ${batch.length} itens enviados à IA (${queue.length} na fila${motivos ? `; descartes: ${motivos}` : ""})`,
  );
  for (const [why, titles] of [...rejected].sort(([a], [b]) =>
    a.localeCompare(b),
  ))
    console.log(
      `[extract] ${titles.length} evento(s) recusado(s) (${why}): ${sample(titles)}`,
    );
  return stored;
}
