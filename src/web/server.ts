import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { env } from "../config/env.ts";
import { buildCatalog, type Catalog, type CatalogEvent } from "./catalog.ts";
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
  // A tela nunca usa câmera, microfone nem localização.
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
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
      if (!params.size) snap.ics ??= buildIcs(snap.catalog.events);
      const ics = params.size
        ? buildIcs(filterIcsEvents(snap.catalog.events, params))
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

export function serve(port: number, handler = createHandler()) {
  const server = Bun.serve({
    port,
    fetch: handler,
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
