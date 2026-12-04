import { LIMITS, isCategory, validatePost, type PublicPost } from '../src/guestbook/rules';
import type { Env } from './env';
import { notifyNewPost } from './notify';
import { moderationUrl } from './moderation';
import { DEVICE_ID, fail, json, readBody, sameOrigin, sha256Hex } from './util';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

interface PostRow {
  id: string;
  name: string;
  category: string;
  body: string;
  link: string | null;
  created_at: number;
}

const toPublic = (r: PostRow): PublicPost => ({
  id: r.id,
  name: r.name,
  category: isCategory(r.category) ? r.category : 'hello',
  body: r.body,
  link: r.link,
  createdAt: r.created_at,
});

/** Visible posts, newest first. A banned author still sees their own (shadow) posts, so the ban isn't obvious. */
export async function listPosts(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const before = Number(url.searchParams.get('before')) || Number.MAX_SAFE_INTEGER;
  const device = req.headers.get('x-device-id') ?? '';
  const deviceId = DEVICE_ID.test(device) ? device : '';

  const { results } = await env.DB.prepare(
    `SELECT id, name, category, body, link, created_at FROM posts
     WHERE (status = 'visible' OR (status = 'shadow' AND device_id = ?1)) AND created_at < ?2
     ORDER BY created_at DESC LIMIT ?3`,
  )
    .bind(deviceId, before, LIMITS.pageSize + 1)
    .all<PostRow>();

  const page = results.slice(0, LIMITS.pageSize).map(toPublic);
  const nextBefore = results.length > LIMITS.pageSize ? page[page.length - 1].createdAt : null;
  return json({ posts: page, nextBefore });
}

async function verifyTurnstile(secret: string, token: string, ip: string): Promise<boolean> {
  if (!token || token.length > 2048) return false;
  const form = new FormData();
  form.append('secret', secret);
  form.append('response', token);
  form.append('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  if (!res.ok) return false;
  const outcome = await res.json<{ success?: boolean }>();
  return outcome.success === true;
}

export async function createPost(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!sameOrigin(req)) return fail(403, 'Posting is only allowed from this site.');
  if (!env.TURNSTILE_SECRET || !env.IP_SALT) return fail(503, "The guestbook isn't open yet.");
  if (!req.headers.get('content-type')?.includes('application/json')) return fail(415, 'Bad request.');

  const raw = await readBody(req, 8 * 1024);
  if (raw === null) return fail(413, 'That message is too large.');
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw);
  } catch {
    return fail(400, 'Bad request.');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return fail(400, 'Bad request.');

  // Honeypot: a hidden field people never fill. Pretend it worked so bots don't adapt.
  if (typeof data.website === 'string' && data.website.trim()) return json({ post: null }, 201);

  const checked = validatePost(data);
  if (!checked.ok) return fail(400, checked.error);
  const post = checked.post;

  const deviceId = String(data.deviceId ?? '');
  if (!DEVICE_ID.test(deviceId)) return fail(400, 'Bad request.');

  const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
  if (!(await verifyTurnstile(env.TURNSTILE_SECRET, String(data.turnstileToken ?? ''), ip))) {
    return fail(403, 'The "are you human" check failed. Please try again.');
  }

  const now = Date.now();
  const ipHash = await sha256Hex(`${env.IP_SALT}:${ip}`);
  const bodyHash = await sha256Hex(post.body.toLowerCase().replace(/\s+/g, ' '));

  const [mine, board, dupe, ban] = await env.DB.batch<Record<string, number | null>>([
    env.DB.prepare(
      `SELECT COALESCE(SUM(created_at > ?3), 0) AS burst, COUNT(*) AS daily FROM posts
       WHERE (ip_hash = ?1 OR device_id = ?2) AND created_at > ?4`,
    ).bind(ipHash, deviceId, now - 10 * MINUTE, now - DAY),
    env.DB.prepare('SELECT COUNT(*) AS n FROM posts WHERE created_at > ?1').bind(now - DAY),
    env.DB.prepare('SELECT 1 AS hit FROM posts WHERE body_hash = ?1 AND created_at > ?2 LIMIT 1').bind(bodyHash, now - 7 * DAY),
    env.DB.prepare('SELECT 1 AS hit FROM bans WHERE key IN (?1, ?2) LIMIT 1').bind(`ip:${ipHash}`, `dev:${deviceId}`),
  ]);

  const limits = mine.results[0] ?? {};
  if (Number(limits.burst) >= LIMITS.burst) return fail(429, 'Easy there! Wait a few minutes before posting again.');
  if (Number(limits.daily) >= LIMITS.daily) return fail(429, "You've posted a lot today. Come back tomorrow!");
  if (Number(board.results[0]?.n) >= LIMITS.boardDaily) return fail(503, 'The board is full for today. Try again tomorrow.');
  if (dupe.results.length) return fail(409, 'This message was already posted.');

  const banned = ban.results.length > 0;
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO posts (id, created_at, name, category, body, link, ip_hash, device_id, body_hash, status)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
  )
    .bind(id, now, post.name, post.category, post.body, post.link || null, ipHash, deviceId, bodyHash, banned ? 'shadow' : 'visible')
    .run();

  const created: PublicPost = { id, name: post.name, category: post.category, body: post.body, link: post.link || null, createdAt: now };
  if (!banned) ctx.waitUntil(notifyNewPost(env, created, await moderationUrl(env, new URL(req.url).origin, id)));
  return json({ post: created }, 201);
}
