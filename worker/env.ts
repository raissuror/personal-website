export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  /** Cloudflare Turnstile secret key. Required: without it, posting is turned off. */
  TURNSTILE_SECRET?: string;
  /** Salt for hashing visitor IPs, so raw IPs are never stored. */
  IP_SALT?: string;
  /** Signs the moderation links sent to Telegram / Discord. */
  MOD_SECRET?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  DISCORD_WEBHOOK_URL?: string;
}
