import { inRegion } from "../config/region.ts";
import { upsertEvent } from "../db.ts";
import type { Parsed } from "./comum.ts";
import { MAX_SOURCE_BODY, readCapped } from "./public-url.ts";

// A home da Uhuu traz o catálogo inteiro numa resposta (medido em 13/12/2026:
// 193 eventos até 10/2027, em 227 cards com repetidos), sem paginação. A busca
// (/busca?termo=) está em Disallow no robots.txt deles, pagina de 12 em 12 e,
// sem resultado, mostra o catálogo como "sugestão": não se usa mais. O filtro
// real é a cidade de cada card. Cada card carrega um bloco gtag com os dados
// já estruturados — data, hora, local, cidade e preço.
const HOME = "https://uhuu.com/";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";

const campo = (bloco: string, chave: string) =>
  bloco.match(new RegExp(`${chave}:\\s*'([^']*)'`))?.[1]?.trim() || null;

/** Extrai os eventos do catálogo da home da Uhuu, sem repetidos. */
export async function scrapeUhuu(today: string): Promise<Parsed[]> {
  const html = await fetch(HOME, {
    headers: { "user-agent": UA },
    signal: AbortSignal.timeout(20000),
  }).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return readCapped(r, MAX_SOURCE_BODY);
  });

  const out: Parsed[] = [];
  const vistos = new Set<string>();
  for (const card of html.split('class="item card-evento"').slice(1)) {
    // O mesmo evento aparece em várias vitrines da home.
    const id = card.match(/portal-card-event-(\d+)/)?.[1];
    if (id) {
      if (vistos.has(id)) continue;
      vistos.add(id);
    }
    const gtag = card.match(/items:\s*\[\{([\s\S]*?)\}\]/)?.[1];
    if (!gtag) continue;
    const nome = campo(gtag, "item_name");
    const dataBr = campo(gtag, "event_date");
    if (!nome || !dataBr) continue;
    const [dia, mes, ano] = dataBr.split("/");
    if (!ano) continue;
    const date = `${ano}-${mes}-${dia}`;
    if (date < today) continue;
    const preco = campo(gtag, "price");
    const hora = campo(gtag, "event_hour");
    out.push({
      title: nome,
      date,
      // 00:00 é data sem horário, como nas outras fontes.
      time: hora && hora !== "00:00" ? hora : null,
      venue: campo(gtag, "local_nome"),
      city: campo(gtag, "local_cidade"),
      price: preco ? `R$ ${preco}` : null,
      link:
        card.match(/href="(https:\/\/uhuu\.com\/evento\/[^"]+)"/)?.[1] ??
        "https://uhuu.com",
      image: card.match(/data-src="(https?:\/\/[^"]+)"/)?.[1] ?? null,
    });
  }
  return out;
}

/** Eventos da Uhuu na região. */
export async function syncUhuu(today: string): Promise<number> {
  let stored = 0;
  const vistos = new Set<string>();
  try {
    for (const ev of await scrapeUhuu(today)) {
      if (!inRegion(ev.city)) continue;
      const chave = `${ev.title}|${ev.date}`;
      if (vistos.has(chave)) continue;
      vistos.add(chave);
      upsertEvent(ev);
      stored++;
    }
  } catch (err) {
    console.warn(`[uhuu] falhou: ${err}`);
  }
  console.log(`[uhuu] ${stored} eventos`);
  return stored;
}
