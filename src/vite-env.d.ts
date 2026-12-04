/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Cloudflare Turnstile site key (public). Set at build time; see README "Guestbook". */
  readonly VITE_TURNSTILE_SITE_KEY?: string;
}
