// Bun carrega .env automaticamente — sem dotenv.
// "abc" dá NaN, e NaN em slice() esvazia a rodada sem erro: cai no padrão.
// Negativo também: slice(0, -5) corta o fim da lista em silêncio.
const num = (v: string | undefined, d: number) => {
  const t = v?.trim();
  const n = Number(t);
  return t && Number.isFinite(n) && n >= 0 ? n : d;
};

export const env = {
  litellmBaseUrl:
    process.env.LITELLM_BASE_URL ??
    "http://litellm.ai.svc.cluster.local:4000/v1",
  litellmKey: process.env.LITELLM_API_KEY ?? "",
  litellmModel: process.env.LITELLM_MODEL ?? "cloud/auto",

  telegramToken: process.env.TELEGRAM_BOT_TOKEN ?? "",
  telegramChatIds: (process.env.TELEGRAM_CHAT_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),

  // @ do bot sem o "@": liga o botão "Lembrar no Telegram" do site.
  telegramBotUsername: (process.env.TELEGRAM_BOT_USERNAME ?? "")
    .trim()
    .replace(/^@/, ""),

  // Endereço público do dashboard (https://…) para as metas og:; vazio = Host da requisição.
  publicUrl: (process.env.PUBLIC_URL ?? "").trim(),

  // Chave do painel /status?chave=… (saúde das fontes); vazio = rota desligada.
  statusKey: (process.env.STATUS_KEY ?? "").trim(),

  cronIngestion: process.env.CRON_INGESTION ?? "*/30 * * * *",
  // PORT vazia cai no padrão: Number("") é 0, e a porta 0 é escolhida pelo SO.
  port: num(process.env.PORT, 3000),
  cronDigest: process.env.CRON_DIGEST ?? "0 11 * * *",

  dbPath: process.env.DB_PATH ?? "./data/store.db",
  // 0 = sem limite: o Google News devolve até 100 itens e o teto de 20 descartava 80.
  maxItemsPerFeed: num(process.env.MAX_ITEMS_PER_FEED, 0),
  // Teto de itens enviados à IA por digest (em lotes paralelos, não numa call).
  digestMaxItems: num(process.env.DIGEST_MAX_ITEMS, 120),
  feedTimeoutMs: num(process.env.FEED_TIMEOUT_MS, 12000),
  // Provider travado não pode pendurar o digest inteiro (CronJob).
  aiTimeoutMs: num(process.env.AI_TIMEOUT_MS, 60000),
  aiMaxTokens: num(process.env.AI_MAX_TOKENS, 4096),
  // Locais geocodificados por rodada (Nominatim: 1 req/s) — 0 desliga.
  geocodeMax: num(process.env.GEOCODE_MAX, 25),
  // Matérias abertas por rodada para ler o corpo (o RSS só traz a manchete).
  articleMax: num(process.env.ARTICLE_MAX, 40),
  // Perfis de redes sociais públicas (bsky:/yt:/tg:/URL) — ver sources/social.ts.
  extraFeeds: process.env.EXTRA_FEEDS ?? "",
  // Google News por IPv6 (o IPv4 do cluster leva 429) — exige hostNetwork.
  googleIpv6: process.env.GOOGLE_IPV6 === "1",
};
