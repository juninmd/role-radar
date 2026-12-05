import { env } from "./config/env.ts";
import { norm } from "./config/region.ts";
import { getChatPreferences } from "./db.ts";
import { fetchPublic, readBytesCapped } from "./sources/public-url.ts";

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

// Tentativas por chamada quando o Telegram responde 429 (flood control).
const MAX_TRIES = 3;
// Upload de 10 MB cabe folgado; sem prazo, o digest trava se o Telegram não responde.
const TIMEOUT_MS = 30_000;

/**
 * Chama a Bot API; em 429 espera o retry_after pedido e tenta de novo. Erro
 * de rede vira resposta de falha: derrubar o digest no meio perderia o
 * registro do que já foi entregue.
 */
async function tg(method: string, init: RequestInit): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(
        `https://api.telegram.org/bot${env.telegramToken}/${method}`,
        {
          method: "POST",
          signal: AbortSignal.timeout(TIMEOUT_MS),
          ...init,
        },
      );
    } catch (err) {
      console.error(`[telegram] ${method} falhou na rede: ${err}`);
      return Response.error();
    }
    if (res.status !== 429 || attempt === MAX_TRIES) return res;
    const body = (await res.json().catch(() => ({}))) as {
      parameters?: { retry_after?: number };
    };
    const wait = Math.min(body.parameters?.retry_after ?? 1, 60);
    console.warn(`[telegram] 429 em ${method}, aguardando ${wait}s`);
    await Bun.sleep(wait * 1000);
  }
}

const tgJson = (method: string, body: unknown) =>
  tg(method, {
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

export interface TelegramButton {
  text: string;
  url: string;
}

export interface SendTelegramOptions {
  city?: string | null;
  category?: string | null;
}

// Corte por ponto de código: slice() na divisa de um emoji deixava surrogate solto.
const legenda = (texto: string) => Array.from(texto).slice(0, 1000).join("");

/**
 * Send a Markdown message to every configured chat. Returns whether every
 * chunk reached every chat; unconfigured prints to console and counts as sent.
 */
export async function sendTelegram(
  text: string,
  buttons?: TelegramButton[][],
  opts?: SendTelegramOptions,
): Promise<boolean> {
  if (!env.telegramToken || !env.telegramChatIds.length) {
    console.log("[telegram] não configurado — imprimindo no console:\n");
    console.log(text);
    if (buttons?.length) console.log(`[botões: ${JSON.stringify(buttons)}]`);
    return true;
  }
  let delivered = true;
  for (const chatId of env.telegramChatIds) {
    if (opts) {
      const prefs = getChatPreferences(chatId);
      if (
        opts.city &&
        prefs.silenced_cities.some((c) => norm(c) === norm(opts.city as string))
      ) {
        continue;
      }
      if (
        opts.category &&
        prefs.filter_categories.length &&
        !prefs.filter_categories.includes(opts.category)
      ) {
        continue;
      }
    }
    const chunks = split(text, 3800);
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const chunkButtons = i === chunks.length - 1 ? buttons : undefined;
      if (!(await sendTelegramTo(chatId, chunk, chunkButtons)))
        delivered = false;
    }
  }
  return delivered;
}

/**
 * Send a photo album (sendMediaGroup, até 10 fotos). A legenda vai na 1ª foto.
 * Cai para mensagem de texto se o álbum falhar ou não houver fotos.
 */
export async function sendTelegramAlbum(
  caption: string,
  photos: string[],
): Promise<boolean> {
  const imgs = photos.filter(Boolean).slice(0, 10);
  if (!env.telegramToken || !env.telegramChatIds.length) {
    console.log("[telegram] não configurado — imprimindo no console:\n");
    console.log(`[álbum ${imgs.length} fotos]\n${caption}`);
    return true;
  }
  if (!imgs.length) return sendTelegram(caption);
  // sendMediaGroup exige 2 a 10 fotos: com uma só, o álbum falhava e o pôster sumia.
  if (imgs.length === 1) return sendTelegramPhoto(caption, imgs[0] as string);

  let delivered = true;
  for (const chatId of env.telegramChatIds) {
    const media = imgs.map((url, i) => ({
      type: "photo",
      media: url,
      ...(i === 0 ? { caption: legenda(caption), parse_mode: "Markdown" } : {}),
    }));
    const res = await tgJson("sendMediaGroup", { chat_id: chatId, media });
    if (!res.ok) {
      console.warn(`[telegram] sendMediaGroup ${res.status} — fallback texto`);
      if (!(await sendTelegramTo(chatId, caption))) delivered = false;
    }
  }
  return delivered;
}

/** Send a photo with Markdown caption; falls back to text-only message. */
export async function sendTelegramPhoto(
  caption: string,
  photo: string,
  buttons?: TelegramButton[][],
  opts?: SendTelegramOptions,
): Promise<boolean> {
  if (!env.telegramToken || !env.telegramChatIds.length) {
    console.log("[telegram] não configurado — imprimindo no console:\n");
    console.log(`[foto: ${photo}]\n${caption}`);
    if (buttons?.length) console.log(`[botões: ${JSON.stringify(buttons)}]`);
    return true;
  }
  let delivered = true;
  for (const chatId of env.telegramChatIds) {
    if (opts) {
      const prefs = getChatPreferences(chatId);
      if (
        opts.city &&
        prefs.silenced_cities.some((c) => norm(c) === norm(opts.city as string))
      ) {
        continue;
      }
      if (
        opts.category &&
        prefs.filter_categories.length &&
        !prefs.filter_categories.includes(opts.category)
      ) {
        continue;
      }
    }
    // Degrada um problema por vez, preservando o máximo: Markdown -> texto puro
    // (salva legenda com marcação inválida) -> upload dos bytes (salva host que
    // o Telegram não consegue buscar) -> mensagem sem foto.
    let res = await photoPorUrl(chatId, caption, photo, "Markdown", buttons);
    if (!res.ok)
      res = await photoPorUrl(chatId, caption, photo, undefined, buttons);
    if (!res.ok && (await uploadPhoto(chatId, caption, photo, buttons)))
      continue;
    if (!res.ok) {
      console.warn(`[telegram] sendPhoto ${res.status} — fallback p/ texto`);
      if (!(await sendTelegramTo(chatId, caption, buttons))) delivered = false;
    }
  }
  return delivered;
}

/**
 * Envia texto a um chat em Markdown; se o Telegram recusa (400, Markdown
 * malformado), reenvia como texto puro. Falha final vai para o log. Também é
 * a última degradação de foto/álbum: a legenda como mensagem de texto.
 */
export async function sendTelegramTo(
  chatId: string,
  text: string,
  buttons?: TelegramButton[][],
): Promise<boolean> {
  // Telegram recusa mensagem acima de 4096 caracteres: a agenda de 7 dias é dividida.
  const partes = split(text, 3800);
  if (partes.length > 1) {
    let ok = true;
    for (let i = 0; i < partes.length; i++)
      ok =
        (await sendTelegramTo(
          chatId,
          partes[i] as string,
          i === partes.length - 1 ? buttons : undefined,
        )) && ok;
    return ok;
  }
  let res = await send(chatId, text, "Markdown", buttons);
  if (res.status === 400) res = await send(chatId, text, undefined, buttons);
  if (!res.ok) console.error(`[telegram] ${res.status}: ${await res.text()}`);
  return res.ok;
}

function photoPorUrl(
  chatId: string,
  caption: string,
  photo: string,
  parseMode?: string,
  buttons?: TelegramButton[][],
): Promise<Response> {
  return tgJson("sendPhoto", {
    chat_id: chatId,
    photo,
    caption: legenda(caption),
    ...(parseMode ? { parse_mode: parseMode } : {}),
    ...(buttons?.length ? { reply_markup: { inline_keyboard: buttons } } : {}),
  });
}

/**
 * Baixa a imagem e envia como multipart. Serve para host que o Telegram não
 * consegue buscar sozinho. Vai sem parse_mode: se chegou aqui, a legenda já
 * falhou como Markdown.
 */
async function uploadPhoto(
  chatId: string,
  caption: string,
  url: string,
  buttons?: TelegramButton[][],
): Promise<boolean> {
  try {
    const img = await fetchPublic(url, {
      headers: { "user-agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(15000),
      redirect: "follow",
    });
    if (!img.ok) return false;
    // Teto do Telegram para foto por upload; lê um byte a mais só para detectar estouro.
    const bytes = await readBytesCapped(img, MAX_UPLOAD_BYTES + 1);
    if (!bytes.byteLength || bytes.byteLength > MAX_UPLOAD_BYTES) return false;

    const form = new FormData();
    form.append("chat_id", chatId);
    form.append("caption", legenda(caption));
    form.append(
      "photo",
      new Blob([bytes], { type: "image/jpeg" }),
      url.split("/").pop()?.split("?")[0] || "foto.jpg",
    );
    if (buttons?.length) {
      form.append("reply_markup", JSON.stringify({ inline_keyboard: buttons }));
    }
    const res = await tg("sendPhoto", { body: form });
    if (res.ok) console.log("[telegram] foto enviada por upload");
    return res.ok;
  } catch (err) {
    console.warn(`[telegram] upload de foto falhou: ${err}`);
    return false;
  }
}

function send(
  chatId: string,
  text: string,
  parseMode?: string,
  buttons?: TelegramButton[][],
): Promise<Response> {
  return tgJson("sendMessage", {
    chat_id: chatId,
    text,
    ...(parseMode ? { parse_mode: parseMode } : {}),
    disable_web_page_preview: true,
    ...(buttons?.length ? { reply_markup: { inline_keyboard: buttons } } : {}),
  });
}

/** Corta linha maior que `max` sem partir par surrogate (emoji). */
function cutLine(line: string, max: number): string[] {
  const out: string[] = [];
  let rest = line;
  while (rest.length > max) {
    const cut = /[\uD800-\uDBFF]/.test(rest[max - 1]) ? max - 1 : max;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  out.push(rest);
  return out;
}

function split(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const out: string[] = [];
  let buf = "";
  // Pedaço de até max-1 mais o "\n" sempre cabe num chunk sozinho.
  for (const line of text.split("\n").flatMap((l) => cutLine(l, max - 1))) {
    if (buf.length + line.length + 1 > max) {
      out.push(buf);
      buf = "";
    }
    buf += `${line}\n`;
  }
  if (buf) out.push(buf);
  return out;
}
