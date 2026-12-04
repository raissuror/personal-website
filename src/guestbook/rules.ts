/**
 * Guestbook rules shared by the browser form and the Worker API (worker/guestbook.ts).
 * The Worker is the one that enforces them; the form only uses them for early feedback.
 */

export const CATEGORIES = ['hello', 'feedback', 'connect', 'collab', 'promo'] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABEL: Record<Category, string> = {
  hello: 'Say hi',
  feedback: 'Feedback',
  connect: "Let's connect",
  collab: 'Collaboration',
  promo: 'Show & tell',
};

export const LIMITS = {
  nameMax: 40,
  bodyMin: 3,
  bodyMax: 1500,
  linkMax: 200,
  /** Links allowed inside the message (the separate link field doesn't count). */
  bodyLinksMax: 3,
  /** Per visitor (IP or device): posts per 10 minutes, and per day. */
  burst: 2,
  daily: 5,
  /** Whole board: new posts per day, so a flood can't bury it or run up the database. */
  boardDaily: 150,
  pageSize: 30,
} as const;

export interface PublicPost {
  id: string;
  name: string;
  category: Category;
  /** Raw Markdown (with a few inline HTML tags). Rendered safely by src/guestbook/markdown.ts. */
  body: string;
  link: string | null;
  createdAt: number;
}

export interface NewPost {
  name: string;
  category: Category;
  body: string;
  link: string;
}

export const isCategory = (v: unknown): v is Category => typeof v === 'string' && (CATEGORIES as readonly string[]).includes(v);

/** Drops control characters (keeps newline and tab), trims, and limits blank lines. */
export function cleanText(s: string, multiline: boolean): string {
  let out = s.normalize('NFC').replace(/\r\n?/g, '\n');
  // eslint-disable-next-line no-control-regex
  out = out.replace(/[\u0000-\u0008\u000B-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '');
  out = multiline ? out.replace(/\n{3,}/g, '\n\n') : out.replace(/\s+/g, ' ');
  return out.trim();
}

export const isHttpUrl = (s: string): boolean => {
  try {
    const u = new URL(s);
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password;
  } catch {
    return false;
  }
};

const countLinks = (body: string) => (body.match(/https?:\/\//gi) ?? []).length;

/** Returns cleaned fields, or a message saying what's wrong. */
export function validatePost(input: Partial<Record<keyof NewPost, unknown>>): { ok: true; post: NewPost } | { ok: false; error: string } {
  const name = cleanText(String(input.name ?? ''), false);
  const body = cleanText(String(input.body ?? ''), true);
  const link = cleanText(String(input.link ?? ''), false);
  const category = input.category;

  if (!name) return { ok: false, error: 'Add your name.' };
  if (name.length > LIMITS.nameMax) return { ok: false, error: `Name is too long (max ${LIMITS.nameMax}).` };
  if (!isCategory(category)) return { ok: false, error: 'Pick a topic.' };
  if (body.length < LIMITS.bodyMin) return { ok: false, error: 'Write a little more.' };
  if (body.length > LIMITS.bodyMax) return { ok: false, error: `Message is too long (max ${LIMITS.bodyMax}).` };
  if (countLinks(body) > LIMITS.bodyLinksMax) return { ok: false, error: `Up to ${LIMITS.bodyLinksMax} links in the message, please.` };
  if (link && (link.length > LIMITS.linkMax || !isHttpUrl(link))) return { ok: false, error: 'The link must start with https://' };

  return { ok: true, post: { name, category, body, link } };
}
