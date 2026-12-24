import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { env } from "../config/env.ts";
import { getEvent } from "../db.ts";
import {
  createList,
  getList,
  isEventId,
  isListCode,
  type ListView,
  vote,
} from "../lists.ts";
import {
  buildCatalog,
  type Catalog,
  type CatalogEvent,
  venueSlug,
} from "./catalog.ts";
import { buildIcs } from "./ics.ts";
import { buildStatus, renderStatus } from "./status.ts";

const TZ = "America/Sao_Paulo";
const PUBLIC_DIR = join(import.meta.dir, "..", "..", "public");
// O dado só muda com ingest/digest (outro processo); 60 s de defasagem é aceitável.
const CATALOG_TTL_MS = 60_000;

const CSP = [
  "default-src 'self'",
  "script-src 'self' https://cdn.jsdelivr.net",
  "style-src 'self' https://cdn.jsdelivr.net https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com",
  // Capas de evento vêm de dezenas de bilheterias; tiles do mapa, da CARTO.
  "img-src 'self' https: data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
].join("; ");

const SECURITY_HEADERS = {
  "content-security-policy": CSP,
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  // Localização só para a própria página: o botão "Perto de mim" depende dela.
  "permissions-policy": "camera=(), microphone=(), geolocation=(self)",
};

// Aceita gzip se algum item da lista for "gzip" sem q=0 (recusa explícita).
const wantsGzip = (req: Request) =>
  (req.headers.get("accept-encoding") ?? "").split(",").some((item) => {
    const [coding, ...params] = item.trim().split(";");
    return (
      coding?.toLowerCase() === "gzip" &&
      !params.some((p) => /^\s*q\s*=\s*0(\.0*)?\s*$/.test(p))
    );
  });

/** Manda a variante gzip só quando o cliente pede; a comprimida já vem pronta. */
function send(
  req: Request,
  raw: Uint8Array<ArrayBuffer>,
  gz: Uint8Array<ArrayBuffer>,
  headers: Record<string, string>,
): Response {
  const h = { ...headers, vary: "accept-encoding" };
  if (!wantsGzip(req)) return new Response(raw, { headers: h });
  return new Response(gz, { headers: { ...h, "content-encoding": "gzip" } });
}

/**
 * Mapa fixo "/js/app.js" → arquivo, montado uma vez no boot. A URL nunca
 * vira caminho de disco, então `..`/encoding não escapa de public/.
 */
function listPublic(dir: string, base = dir): Map<string, string> {
  const files = new Map<string, string>();
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      for (const [k, v] of listPublic(full, base)) files.set(k, v);
    } else files.set(`/${relative(base, full).split(sep).join("/")}`, full);
  }
  return files;
}

/**
 * Origem pública para as metas og: (WhatsApp exige URL absoluta). PUBLIC_URL
 * manda; senão vem do Host/X-Forwarded-*, aceito só com formato de host.
 */
export function publicOrigin(req: Request, fixed = env.publicUrl): string {
  if (fixed) return fixed.replace(/\/+$/, "");
  const url = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? url.host;
  const proto =
    req.headers.get("x-forwarded-proto") ?? url.protocol.slice(0, -1);
  const okHost = /^[a-z0-9.-]+(:\d{1,5})?$/i.test(host);
  const okProto = proto === "https" || proto === "http";
  return okHost && okProto ? `${proto}://${host}` : url.origin;
}

const escAttr = (s: string) =>
  s.replace(
    /[&"<>']/g,
    (c) =>
      ({ "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;", "'": "&#39;" })[
        c
      ] as string,
  );

const DIAS_SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

/** "sáb 19/12 às 21:00" — data curta para a prévia do link. */
export function shortWhen(ev: Pick<CatalogEvent, "date" | "time">): string {
  const [y, m, d] = ev.date.split("-").map(Number);
  const wd = DIAS_SEMANA[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${wd} ${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}${ev.time ? ` às ${ev.time}` : ""}`;
}

/**
 * index.html com as metas og: do evento: o WhatsApp lê só o HTML do link, e
 * o que vem depois do # nunca chega ao servidor. Sem capa, fica o og.png.
 */
export function eventPage(
  html: string,
  ev: CatalogEvent,
  origin: string,
): string {
  const when = shortWhen(ev);
  const title = `${ev.title} · ${when}`;
  const desc = [
    [ev.venue, ev.city].filter(Boolean).join(", "),
    ev.price,
    "no Rolê Radar",
  ]
    .filter(Boolean)
    .join(" · ");
  const url = `${origin}/e/${encodeURIComponent(ev.id)}`;
  const meta = (attr: string, key: string, value: string) => (h: string) =>
    h.replace(
      new RegExp(`(<meta ${attr}="${key}" content=")[^"]*(")`),
      // Função, não string: "$&" num título viraria padrão de substituição.
      (_, a: string, b: string) => `${a}${escAttr(value)}${b}`,
    );
  let out = [
    meta("property", "og:title", title),
    meta("property", "og:description", desc),
    meta("name", "description", desc),
    meta("property", "og:url", url),
    meta("property", "og:image:alt", ev.title),
  ].reduce((h, f) => f(h), html);
  out = out.replace(
    /<title>[^<]*<\/title>/,
    () => `<title>${escAttr(title)} — Rolê Radar</title>`,
  );
  if (ev.image) {
    // Capa de bilheteria tem tamanho desconhecido: as dimensões do og.png sairiam erradas.
    out = meta(
      "property",
      "og:image",
      ev.image,
    )(out).replace(/\s*<meta property="og:image:(width|height)"[^>]*>/g, "");
  }
  return out;
}

/**
 * index.html com as metas og: de uma lista (/l/<código>): "3 rolês para sex
 * 19/12 a dom 21/12", com os títulos na descrição e a capa do primeiro.
 */
export function listPage(
  html: string,
  list: ListView,
  events: CatalogEvent[],
  origin: string,
): string {
  const porId = new Map(events.map((e) => [e.id, e]));
  const evs = list.ids
    .map((id) => porId.get(id))
    .filter((e): e is CatalogEvent => !!e)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (!evs.length) return html;
  const dia = (e: CatalogEvent) => shortWhen({ date: e.date, time: null });
  const first = evs[0];
  const last = evs.at(-1) as CatalogEvent;
  const quando =
    first.date === last.date
      ? `para ${dia(first)}`
      : `de ${dia(first)} a ${dia(last)}`;
  const title = `${evs.length} ${evs.length === 1 ? "rolê" : "rolês"} ${quando}`;
  const desc = `${evs
    .slice(0, 3)
    .map((e) => e.title)
    .join(
      ", ",
    )}${evs.length > 3 ? ` e mais ${evs.length - 3}` : ""}. Marque o que você topa no Rolê Radar.`;
  const fake: CatalogEvent = {
    ...first,
    id: "",
    title,
    image: evs.find((e) => e.image)?.image ?? null,
  };
  return eventPage(html, fake, origin)
    .replace(
      /(<meta property="og:description" content=")[^"]*(")/,
      (_, a: string, b: string) => `${a}${escAttr(desc)}${b}`,
    )
    .replace(
      /(<meta name="description" content=")[^"]*(")/,
      (_, a: string, b: string) => `${a}${escAttr(desc)}${b}`,
    )
    .replace(
      /(<meta property="og:url" content=")[^"]*(")/,
      (_, a: string, b: string) =>
        `${a}${escAttr(`${origin}/l/${list.code}`)}${b}`,
    )
    .replace(
      /<title>[^<]*<\/title>/,
      () => `<title>${escAttr(title)} — Rolê Radar</title>`,
    );
}

/**
 * index.html com as metas og: de um local (/local/<slug>): "Teatro Exemplo ·
 * Ribeirão Preto", quantos rolês e os primeiros títulos, com a capa do
 * primeiro que tiver imagem. Local sem rolê marcado abre o app normal.
 */
export function venuePage(
  html: string,
  slug: string,
  events: CatalogEvent[],
  origin: string,
): string {
  const evs = events
    .filter((e) => e.venue && venueSlug(e.venue, e.city) === slug)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (!evs.length) return html;
  const first = evs[0];
  const title = [first.venue, first.city].filter(Boolean).join(" · ");
  const desc = `${evs.length} ${evs.length === 1 ? "rolê marcado" : "rolês marcados"}: ${evs
    .slice(0, 3)
    .map((e) => `${e.title} (${shortWhen({ date: e.date, time: null })})`)
    .join(", ")}${evs.length > 3 ? ` e mais ${evs.length - 3}` : ""}.`;
  const fake: CatalogEvent = {
    ...first,
    id: "",
    title,
    image: evs.find((e) => e.image)?.image ?? null,
  };
  const set = (re: RegExp, value: string) => (h: string) =>
    h.replace(re, (_, a: string, b: string) => `${a}${escAttr(value)}${b}`);
  return [
    set(/(<meta property="og:title" content=")[^"]*(")/, title),
    set(/(<meta property="og:description" content=")[^"]*(")/, desc),
    set(/(<meta name="description" content=")[^"]*(")/, desc),
    set(
      /(<meta property="og:url" content=")[^"]*(")/,
      `${origin}/local/${slug}`,
    ),
  ]
    .reduce((h, f) => f(h), eventPage(html, fake, origin))
    .replace(
      /<title>[^<]*<\/title>/,
      () => `<title>${escAttr(title)} — Rolê Radar</title>`,
    );
}

/** Corpo JSON pequeno de um POST, ou null se não for JSON ou passar do teto. */
async function readJson(req: Request, max = 4096): Promise<unknown> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (Number.isFinite(len) && len > max) return null;
  // Sem Content-Length (chunked) req.text() leria o corpo inteiro: corta no teto.
  const reader = req.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  const buf = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buf.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(buf));
  } catch {
    return null;
  }
}

/**
 * Agenda recortada pela query: ?ids= (favoritos), ?cidade=, ?cat= e
 * ?preco=gratis|50|100 (+ semPreco=1 para manter os sem preço). Sem
 * parâmetro, devolve tudo.
 */
export function filterIcsEvents(
  events: CatalogEvent[],
  params: URLSearchParams,
): CatalogEvent[] {
  const lista = (k: string) =>
    (params.get(k) ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 300);
  // ?ids= vazio (favoritos sem nada salvo) = agenda vazia, não agenda inteira.
  const ids = params.has("ids") ? new Set(lista("ids")) : null;
  const cidades = new Set(lista("cidade"));
  const cats = new Set(lista("cat"));
  const preco = params.get("preco");
  const teto = preco === "gratis" ? 0 : Number(preco);
  const semPreco = params.get("semPreco") === "1";
  return events.filter(
    (e) =>
      (!ids || ids.has(e.id)) &&
      (!cidades.size || cidades.has(e.city ?? "")) &&
      (!cats.size || cats.has(e.category)) &&
      (!preco ||
        !Number.isFinite(teto) ||
        (e.priceMin === null ? semPreco : e.priceMin <= teto)),
  );
}

/**
 * ?plano=<id>.<dia>,…: os rolês do fim de semana montado, cada um só no dia
 * escolhido. Dia fora do período do evento é ignorado.
 */
export function planIcsEvents(
  events: CatalogEvent[],
  plano: string,
): CatalogEvent[] {
  const porId = new Map(events.map((e) => [e.id, e]));
  return plano
    .split(",")
    .slice(0, 12)
    .flatMap((par) => {
      const [id = "", dia = ""] = par.trim().split(".");
      const ev = porId.get(id);
      if (!ev || dia < ev.date || dia > (ev.endDate ?? ev.date)) return [];
      return /^\d{4}-\d{2}-\d{2}$/.test(dia)
        ? [{ ...ev, date: dia, endDate: null }]
        : [];
    });
}

export function createHandler(
  publicDir = PUBLIC_DIR,
  build: (day: string) => Catalog = buildCatalog,
  statusKey = env.statusKey,
) {
  const files = listPublic(publicDir);
  const today = () => new Date().toLocaleDateString("en-CA", { timeZone: TZ });

  let cache: {
    day: string;
    at: number;
    catalog: Catalog;
    raw: Uint8Array<ArrayBuffer>;
    gz: Uint8Array<ArrayBuffer>;
    // ICS é montado sob demanda e fica com o snapshot: sem isso, cada GET refazia o arquivo.
    ics: string | null;
  } | null = null;
  const current = () => {
    const day = today();
    if (cache?.day === day && Date.now() - cache.at < CATALOG_TTL_MS)
      return cache;
    const catalog = build(day);
    const raw = new TextEncoder().encode(JSON.stringify(catalog));
    const gz = new Uint8Array(Bun.gzipSync(raw));
    cache = { day, at: Date.now(), catalog, raw, gz, ics: null };
    return cache;
  };

  // Asset relido quando o mtime muda: dev vê edição sem reiniciar o servidor.
  const assets = new Map<
    string,
    {
      mtime: number;
      etag: string;
      type: string;
      raw: Uint8Array<ArrayBuffer>;
      gz: Uint8Array<ArrayBuffer>;
    }
  >();
  const asset = (path: string) => {
    const mtime = statSync(path).mtimeMs;
    const hit = assets.get(path);
    if (hit?.mtime === mtime) return hit;
    const raw = new Uint8Array(readFileSync(path));
    const entry = {
      mtime,
      // Fraco: a mesma tag serve para a versão com e sem gzip.
      etag: `W/"${mtime.toString(36)}-${raw.byteLength.toString(36)}"`,
      type: Bun.file(path).type,
      raw,
      gz: new Uint8Array(Bun.gzipSync(raw)),
    };
    assets.set(path, entry);
    return entry;
  };

  // Uma cópia por origem (normalmente uma só): o gzip não é refeito a cada GET.
  const pages = new Map<
    string,
    { mtime: number; raw: Uint8Array<ArrayBuffer>; gz: Uint8Array<ArrayBuffer> }
  >();
  const page = (path: string, origin: string) => {
    const base = asset(path);
    const hit = pages.get(origin);
    if (hit?.mtime === base.mtime) return hit;
    const html = new TextDecoder()
      .decode(base.raw)
      .replaceAll("{{origin}}", origin.replace(/[&"<>]/g, ""));
    const raw = new TextEncoder().encode(html);
    const entry = {
      mtime: base.mtime,
      raw,
      gz: new Uint8Array(Bun.gzipSync(raw)),
    };
    if (pages.size > 8) pages.clear();
    pages.set(origin, entry);
    return entry;
  };

  const route = (req: Request): Response => {
    const { pathname } = new URL(req.url);
    if (req.method !== "GET" && req.method !== "HEAD")
      return new Response("método não permitido", { status: 405 });

    if (pathname === "/health") {
      return Response.json({
        ok: true,
        events: current().catalog.events.length,
      });
    }
    if (pathname === "/agenda.ics") {
      const snap = current();
      const params = new URL(req.url).searchParams;
      // Agenda inteira fica no cache; recorte é barato e montado na hora.
      // Cancelado não entra na agenda assinada: ele sumiria do calendário.
      const vivos = snap.catalog.events.filter((e) => e.status !== "cancelado");
      if (!params.size) snap.ics ??= buildIcs(vivos);
      const ics = params.size
        ? buildIcs(
            params.has("plano")
              ? planIcsEvents(vivos, params.get("plano") ?? "")
              : filterIcsEvents(vivos, params),
          )
        : (snap.ics as string);
      return new Response(ics, {
        headers: {
          ...SECURITY_HEADERS,
          "content-type": "text/calendar;charset=utf-8",
          "content-disposition": 'attachment; filename="role-radar.ics"',
          "cache-control": "public, max-age=300",
        },
      });
    }
    if (pathname === "/status" || pathname === "/api/status") {
      const params = new URL(req.url).searchParams;
      // Sem STATUS_KEY a rota nem existe: nomes de fontes e motivos são internos.
      if (!statusKey || params.get("chave") !== statusKey)
        return new Response("não encontrado", { status: 404 });
      const data = buildStatus(today());
      const priv = {
        ...SECURITY_HEADERS,
        "cache-control": "no-store",
        "x-robots-tag": "noindex",
      };
      return pathname === "/api/status"
        ? Response.json(data, { headers: priv })
        : new Response(renderStatus(data), {
            headers: { ...priv, "content-type": "text/html;charset=utf-8" },
          });
    }
    if (pathname.startsWith("/e/")) {
      const index = files.get("/index.html");
      if (!index) return new Response("não encontrado", { status: 404 });
      let id = "";
      try {
        id = decodeURIComponent(pathname.slice(3));
      } catch {}
      const origin = publicOrigin(req);
      const ev = current().catalog.events.find((e) => e.id === id);
      const { raw } = page(index, origin);
      const html = new TextDecoder().decode(raw);
      // Evento que já passou abre o app normal (status 200): o link não quebra.
      const body = new TextEncoder().encode(
        ev ? eventPage(html, ev, origin) : html,
      );
      return send(req, body, new Uint8Array(Bun.gzipSync(body)), {
        ...SECURITY_HEADERS,
        "content-type": "text/html;charset=utf-8",
        "cache-control": "no-cache",
      });
    }
    if (pathname.startsWith("/local/")) {
      const index = files.get("/index.html");
      if (!index) return new Response("não encontrado", { status: 404 });
      const origin = publicOrigin(req);
      const html = new TextDecoder().decode(page(index, origin).raw);
      const slug = pathname.slice(7).replace(/\/$/, "");
      const body = new TextEncoder().encode(
        /^[a-z0-9-]{1,80}$/.test(slug)
          ? venuePage(html, slug, current().catalog.events, origin)
          : html,
      );
      return send(req, body, new Uint8Array(Bun.gzipSync(body)), {
        ...SECURITY_HEADERS,
        "content-type": "text/html;charset=utf-8",
        "cache-control": "no-cache",
      });
    }
    const listIcs = /^\/l\/([^/]+)\/agenda\.ics$/.exec(pathname);
    if (listIcs) {
      const code = listIcs[1];
      const list = isListCode(code) ? getList(code) : null;
      if (!list) return new Response("não encontrado", { status: 404 });
      const ids = new Set(list.ids);
      const evs = current()
        .catalog.events.filter((e) => ids.has(e.id) && e.status !== "cancelado")
        .sort(
          (a, b) =>
            a.date.localeCompare(b.date) ||
            (a.time ?? "").localeCompare(b.time ?? ""),
        );
      return new Response(buildIcs(evs), {
        headers: {
          ...SECURITY_HEADERS,
          "content-type": "text/calendar;charset=utf-8",
          "content-disposition": 'attachment; filename="role-radar-lista.ics"',
          "cache-control": "no-store",
        },
      });
    }
    if (pathname.startsWith("/l/")) {
      const index = files.get("/index.html");
      if (!index) return new Response("não encontrado", { status: 404 });
      const origin = publicOrigin(req);
      const html = new TextDecoder().decode(page(index, origin).raw);
      const list = getList(pathname.slice(3).replace(/\/$/, ""));
      // Lista que expirou abre o app normal: o link não quebra.
      const body = new TextEncoder().encode(
        list ? listPage(html, list, current().catalog.events, origin) : html,
      );
      return send(req, body, new Uint8Array(Bun.gzipSync(body)), {
        ...SECURITY_HEADERS,
        "content-type": "text/html;charset=utf-8",
        "cache-control": "no-cache",
      });
    }
    if (pathname === "/api/catalog") {
      const { raw, gz } = current();
      return send(req, raw, gz, {
        ...SECURITY_HEADERS,
        "content-type": "application/json;charset=utf-8",
        "cache-control": "public, max-age=300",
      });
    }
    const file = files.get(pathname === "/" ? "/index.html" : pathname);
    if (!file) return new Response("não encontrado", { status: 404 });
    let { type, raw, gz, etag } = asset(file);
    // index.html leva a origem pública nas metas og: (prévia no WhatsApp).
    if (file.endsWith("index.html")) {
      const origin = publicOrigin(req);
      ({ raw, gz } = page(file, origin));
      etag = `${etag.slice(0, -1)}-${Bun.hash(origin).toString(36)}"`;
    }
    // no-cache: módulos ES de versões diferentes misturados quebram o app após deploy.
    const headers = {
      ...SECURITY_HEADERS,
      "content-type": type,
      "cache-control": "no-cache",
      etag,
    };
    // Revalidação barata: arquivo que não mudou volta como 304, sem corpo.
    if (req.headers.get("if-none-match") === etag)
      return new Response(null, {
        status: 304,
        headers: { ...headers, vary: "accept-encoding" },
      });
    return send(req, raw, gz, headers);
  };

  // Toda resposta sai com os cabeçalhos de segurança, inclusive health e 404.
  return (req: Request): Response => {
    const res = route(req);
    for (const [nome, valor] of Object.entries(SECURITY_HEADERS))
      if (!res.headers.has(nome)) res.headers.set(nome, valor);
    return res;
  };
}

/**
 * API das listas "mandar para a galera". Fica fora do createHandler porque
 * lê corpo de POST (assíncrono); o resto do servidor responde na hora.
 */
export function createListApi() {
  // Criação de lista por IP: um grupo cria poucas; um script, milhares.
  const criadas = new Map<string, number[]>();
  const podeCriar = (ip: string) => {
    const agora = Date.now();
    const recentes = (criadas.get(ip) ?? []).filter(
      (t) => agora - t < 3_600_000,
    );
    if (recentes.length >= 30) return false;
    recentes.push(agora);
    if (criadas.size > 5000) criadas.clear();
    criadas.set(ip, recentes);
    return true;
  };
  const json = (body: unknown, status = 200) =>
    Response.json(body, {
      status,
      headers: { ...SECURITY_HEADERS, "cache-control": "no-store" },
    });

  /** /api/listas (POST cria), /api/listas/<código> (GET) e …/voto (POST). */
  return async (req: Request, ip = ""): Promise<Response> => {
    const { pathname } = new URL(req.url);
    // Formulário de outro site não pode votar nem criar lista por quem visita.
    const ct = req.headers.get("content-type") ?? "";
    if (req.method === "POST" && !ct.startsWith("application/json"))
      return json({ erro: "envie JSON" }, 415);
    if (pathname === "/api/listas") {
      if (req.method !== "POST") return json({ erro: "use POST" }, 405);
      if (!podeCriar(ip)) return json({ erro: "muitas listas" }, 429);
      const body = (await readJson(req)) as { ids?: unknown } | null;
      // Só rolê que existe no banco: id inventado não entra na lista.
      const ids = Array.isArray(body?.ids)
        ? body.ids.filter(
            (id) => typeof id === "string" && isEventId(id) && !!getEvent(id),
          )
        : [];
      const code = createList(ids);
      return code ? json({ code }, 201) : json({ erro: "lista vazia" }, 400);
    }
    const m = /^\/api\/listas\/([^/]+)(\/voto)?$/.exec(pathname);
    if (!m || !isListCode(m[1])) return json({ erro: "não encontrada" }, 404);
    const code = m[1];
    if (!m[2]) {
      if (req.method !== "GET") return json({ erro: "use GET" }, 405);
      const eu = new URL(req.url).searchParams.get("eu");
      const list = getList(code, eu);
      return list ? json(list) : json({ erro: "não encontrada" }, 404);
    }
    if (req.method !== "POST") return json({ erro: "use POST" }, 405);
    const body = (await readJson(req)) as {
      id?: unknown;
      eu?: unknown;
      topa?: unknown;
    } | null;
    const list = vote(code, body?.id, body?.eu, body?.topa === true);
    return list ? json(list) : json({ erro: "voto inválido" }, 400);
  };
}

export function serve(
  port: number,
  handler = createHandler(),
  lists = createListApi(),
) {
  const server = Bun.serve({
    port,
    // Listas (POST com corpo) são assíncronas; o resto responde na hora.
    fetch: (req, srv) =>
      new URL(req.url).pathname.startsWith("/api/listas")
        ? lists(req, srv.requestIP(req)?.address ?? "")
        : handler(req),
    // Sem isto o modo dev do Bun responde 500 com mensagem, caminhos e código.
    development: false,
    error(err) {
      console.error("[web] erro não tratado:", err);
      return new Response("erro interno", {
        status: 500,
        headers: { "content-type": "text/plain;charset=utf-8" },
      });
    },
  });
  console.log(`[web] dashboard em http://localhost:${server.port}`);
  return server;
}
