import {
  COMMENT_LIMITS,
  LIKE_LIMITS,
  LIMITS,
  isCategory,
  validateComment,
  validatePost,
  type PublicComment,
  type PublicPost,
  type Sort,
} from '../src/guestbook/rules';
import type { Env } from './env';
import { notifyNewComment, notifyNewPost } from './notify';
import { moderationUrl } from './moderation';
import { DEVICE_ID, fail, json, readBody, sameOrigin, sha256Hex } from './util';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

interface PostRow {
  id: string;
  name: string;
  category: string;
  body: string;
  link: string | null;
  created_at: number;
  like_count: number;
  comment_count: number;
  liked: number;
}

interface CommentRow {
  id: string;
  post_id: string;
  name: string;
  body: string;
  created_at: number;
}

const toPublicPost = (r: PostRow): PublicPost => ({
  id: r.id,
  name: r.name,
  category: isCategory(r.category) ? r.category : 'hello',
  body: r.body,
  link: r.link,
  createdAt: r.created_at,
  likes: r.like_count,
  comments: r.comment_count,
  liked: r.liked > 0,
});

const toPublicComment = (r: CommentRow): PublicComment => ({
  id: r.id,
  postId: r.post_id,
  name: r.name,
  body: r.body,
  createdAt: r.created_at,
});

/** The device id a visitor sends with every request ('' if missing or malformed). */
const deviceOf = (req: Request, body?: Record<string, unknown>) => {
  const raw = String(body?.deviceId ?? req.headers.get('x-device-id') ?? '');
  return DEVICE_ID.test(raw) ? raw : '';
};

const ipOf = (req: Request) => req.headers.get('cf-connecting-ip') ?? 'unknown';

const ipHashOf = (env: Env, req: Request) => sha256Hex(`${env.IP_SALT}:${ipOf(req)}`);

const normalizedHash = (body: string) => sha256Hex(body.toLowerCase().replace(/\s+/g, ' '));

/** Same-origin JSON body, at most `max` bytes. Returns a Response when the request is refused. */
async function readJson(req: Request, max: number): Promise<Record<string, unknown> | Response> {
  if (!sameOrigin(req)) return fail(403, 'Only allowed from this site.');
  if (!req.headers.get('content-type')?.includes('application/json')) return fail(415, 'Bad request.');
  const raw = await readBody(req, max);
  if (raw === null) return fail(413, 'That message is too large.');
  try {
    const data = JSON.parse(raw);
    if (data && typeof data === 'object' && !Array.isArray(data)) return data as Record<string, unknown>;
  } catch {
    // fall through
  }
  return fail(400, 'Bad request.');
}

async function verifyTurnstile(secret: string, token: string, ip: string): Promise<boolean> {
  if (!token || token.length > 2048) return false;
  const form = new FormData();
  form.append('secret', secret);
  form.append('response', token);
  form.append('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  if (!res.ok) {
    console.error('turnstile siteverify http error', res.status);
    return false;
  }
  const outcome = await res.json<{ success?: boolean; 'error-codes'?: string[] }>();
  // e.g. "invalid-input-secret" means TURNSTILE_SECRET is wrong or was rotated.
  if (outcome.success !== true) console.warn('turnstile rejected', outcome['error-codes']);
  return outcome.success === true;
}

/** Is the author (by network or device) banned? */
async function isBanned(env: Env, ipHash: string, deviceId: string): Promise<boolean> {
  const row = await env.DB.prepare('SELECT 1 AS hit FROM bans WHERE key IN (?1, ?2) LIMIT 1').bind(`ip:${ipHash}`, `dev:${deviceId}`).first();
  return row !== null;
}

/** Can this visitor see the post? Public posts, or their own shadow-hidden ones. */
async function visiblePost(env: Env, postId: string, deviceId: string): Promise<{ name: string } | null> {
  if (!postId || postId.length > 64) return null;
  return env.DB.prepare("SELECT name FROM posts WHERE id = ?1 AND (status = 'visible' OR (status = 'shadow' AND device_id = ?2))")
    .bind(postId, deviceId)
    .first<{ name: string }>();
}

// ------------------------------------------------------------------- posts

/**
 * Posts for the board. sort=top: most thumbs up + comments first; sort=new: newest first.
 * A banned author still sees their own (shadow) posts, so the ban isn't obvious.
 */
export async function listPosts(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const sort: Sort = url.searchParams.get('sort') === 'new' ? 'new' : 'top';
  const offset = Math.min(Math.max(0, Math.floor(Number(url.searchParams.get('offset')) || 0)), 10_000);
  const deviceId = deviceOf(req);

  const order = sort === 'top' ? '(p.like_count + p.comment_count) DESC, p.created_at DESC' : 'p.created_at DESC';
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.name, p.category, p.body, p.link, p.created_at, p.like_count, p.comment_count,
            EXISTS (SELECT 1 FROM likes l WHERE l.post_id = p.id AND l.device_id = ?1) AS liked
     FROM posts p
     WHERE p.status = 'visible' OR (p.status = 'shadow' AND p.device_id = ?1)
     ORDER BY ${order} LIMIT ?2 OFFSET ?3`,
  )
    .bind(deviceId, LIMITS.pageSize + 1, offset)
    .all<PostRow>();

  const posts = results.slice(0, LIMITS.pageSize).map(toPublicPost);
  const nextOffset = results.length > LIMITS.pageSize ? offset + LIMITS.pageSize : null;
  return json({ posts, nextOffset });
}

export async function createPost(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!env.TURNSTILE_SECRET || !env.IP_SALT) return fail(503, "The guestbook isn't open yet.");
  const data = await readJson(req, 8 * 1024);
  if (data instanceof Response) return data;

  // Honeypot: a hidden field people never fill. Pretend it worked so bots don't adapt.
  if (typeof data.website === 'string' && data.website.trim()) return json({ post: null }, 201);

  const checked = validatePost(data);
  if (!checked.ok) return fail(400, checked.error);
  const post = checked.post;

  const deviceId = deviceOf(req, data);
  if (!deviceId) return fail(400, 'Bad request.');
  if (!(await verifyTurnstile(env.TURNSTILE_SECRET, String(data.turnstileToken ?? ''), ipOf(req)))) {
    return fail(403, 'The "are you human" check failed. Please try again.');
  }

  const now = Date.now();
  const ipHash = await ipHashOf(env, req);
  const bodyHash = await normalizedHash(post.body);

  const [mine, board, dupe] = await env.DB.batch<Record<string, number | null>>([
    env.DB.prepare(
      `SELECT COALESCE(SUM(created_at > ?3), 0) AS burst, COUNT(*) AS daily FROM posts
       WHERE (ip_hash = ?1 OR device_id = ?2) AND created_at > ?4`,
    ).bind(ipHash, deviceId, now - 10 * MINUTE, now - DAY),
    env.DB.prepare('SELECT COUNT(*) AS n FROM posts WHERE created_at > ?1').bind(now - DAY),
    env.DB.prepare('SELECT 1 AS hit FROM posts WHERE body_hash = ?1 AND created_at > ?2 LIMIT 1').bind(bodyHash, now - 7 * DAY),
  ]);

  const limits = mine.results[0] ?? {};
  if (Number(limits.burst) >= LIMITS.burst) return fail(429, 'Easy there! Wait a few minutes before posting again.');
  if (Number(limits.daily) >= LIMITS.daily) return fail(429, "You've posted a lot today. Come back tomorrow!");
  if (Number(board.results[0]?.n) >= LIMITS.boardDaily) return fail(503, 'The board is full for today. Try again tomorrow.');
  if (dupe.results.length) return fail(409, 'This message was already posted.');

  const banned = await isBanned(env, ipHash, deviceId);
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO posts (id, created_at, name, category, body, link, ip_hash, device_id, body_hash, status)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
  )
    .bind(id, now, post.name, post.category, post.body, post.link || null, ipHash, deviceId, bodyHash, banned ? 'shadow' : 'visible')
    .run();

  const created: PublicPost = {
    id,
    name: post.name,
    category: post.category,
    body: post.body,
    link: post.link || null,
    createdAt: now,
    likes: 0,
    comments: 0,
    liked: false,
  };
  if (!banned) ctx.waitUntil(notifyNewPost(env, created, await moderationUrl(env, new URL(req.url).origin, 'post', id)));
  return json({ post: created }, 201);
}

// ------------------------------------------------------------------- likes

/** Toggles this visitor's thumbs up on a post. Body: { postId, deviceId, liked }. */
export async function toggleLike(req: Request, env: Env): Promise<Response> {
  if (!env.IP_SALT) return fail(503, "The guestbook isn't open yet.");
  const data = await readJson(req, 1024);
  if (data instanceof Response) return data;

  const postId = String(data.postId ?? '');
  const want = data.liked === true;
  const deviceId = deviceOf(req, data);
  if (!deviceId) return fail(400, 'Bad request.');
  if (!(await visiblePost(env, postId, deviceId))) return fail(404, 'That note is gone.');

  const ipHash = await ipHashOf(env, req);
  const now = Date.now();
  const count = () => env.DB.prepare('SELECT like_count AS n FROM posts WHERE id = ?1').bind(postId).first<{ n: number }>();

  if (!want) {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM likes WHERE post_id = ?1 AND device_id = ?2').bind(postId, deviceId),
      env.DB.prepare('UPDATE posts SET like_count = (SELECT COUNT(*) FROM likes WHERE post_id = ?1) WHERE id = ?1').bind(postId),
    ]);
    return json({ liked: false, likes: (await count())?.n ?? 0 });
  }

  const [network, hourly] = await env.DB.batch<{ n: number }>([
    env.DB.prepare('SELECT COUNT(*) AS n FROM likes WHERE post_id = ?1 AND ip_hash = ?2 AND device_id != ?3').bind(postId, ipHash, deviceId),
    env.DB.prepare('SELECT COUNT(*) AS n FROM likes WHERE ip_hash = ?1 AND created_at > ?2').bind(ipHash, now - HOUR),
  ]);
  if (Number(hourly.results[0]?.n) >= LIKE_LIMITS.hourly) return fail(429, 'Slow down a little!');

  // Banned visitors and extra likes from one network "work" for them but don't count.
  const counts = Number(network.results[0]?.n) < LIKE_LIMITS.perPostPerNetwork && !(await isBanned(env, ipHash, deviceId));
  if (counts) {
    await env.DB.batch([
      env.DB.prepare('INSERT OR IGNORE INTO likes (post_id, device_id, ip_hash, created_at) VALUES (?1, ?2, ?3, ?4)').bind(postId, deviceId, ipHash, now),
      env.DB.prepare('UPDATE posts SET like_count = (SELECT COUNT(*) FROM likes WHERE post_id = ?1) WHERE id = ?1').bind(postId),
    ]);
  }
  const likes = (await count())?.n ?? 0;
  return json({ liked: true, likes: counts ? likes : likes + 1 });
}

// ---------------------------------------------------------------- comments

/** Comments on one post, oldest first. Authors still see their own shadow-hidden comments. */
export async function listComments(req: Request, env: Env): Promise<Response> {
  const postId = new URL(req.url).searchParams.get('postId') ?? '';
  const deviceId = deviceOf(req);
  if (!(await visiblePost(env, postId, deviceId))) return fail(404, 'That note is gone.');

  const { results } = await env.DB.prepare(
    `SELECT id, post_id, name, body, created_at FROM comments
     WHERE post_id = ?1 AND (status = 'visible' OR (status = 'shadow' AND device_id = ?2))
     ORDER BY created_at ASC LIMIT ?3`,
  )
    .bind(postId, deviceId, COMMENT_LIMITS.perPostMax)
    .all<CommentRow>();
  return json({ comments: results.map(toPublicComment) });
}

/** Body: { postId, name, body, website (honeypot), turnstileToken, deviceId }. */
export async function createComment(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!env.TURNSTILE_SECRET || !env.IP_SALT) return fail(503, "The guestbook isn't open yet.");
  const data = await readJson(req, 4 * 1024);
  if (data instanceof Response) return data;
  if (typeof data.website === 'string' && data.website.trim()) return json({ comment: null }, 201);

  const checked = validateComment(data);
  if (!checked.ok) return fail(400, checked.error);
  const comment = checked.comment;

  const deviceId = deviceOf(req, data);
  if (!deviceId) return fail(400, 'Bad request.');
  const postId = String(data.postId ?? '');
  const post = await visiblePost(env, postId, deviceId);
  if (!post) return fail(404, 'That note is gone.');

  if (!(await verifyTurnstile(env.TURNSTILE_SECRET, String(data.turnstileToken ?? ''), ipOf(req)))) {
    return fail(403, 'The "are you human" check failed. Please try again.');
  }

  const now = Date.now();
  const ipHash = await ipHashOf(env, req);
  const bodyHash = await normalizedHash(comment.body);

  const [mine, board, dupe] = await env.DB.batch<Record<string, number | null>>([
    env.DB.prepare(
      `SELECT COALESCE(SUM(created_at > ?3), 0) AS burst, COUNT(*) AS daily FROM comments
       WHERE (ip_hash = ?1 OR device_id = ?2) AND created_at > ?4`,
    ).bind(ipHash, deviceId, now - 10 * MINUTE, now - DAY),
    env.DB.prepare('SELECT COUNT(*) AS n FROM comments WHERE created_at > ?1').bind(now - DAY),
    env.DB.prepare('SELECT 1 AS hit FROM comments WHERE post_id = ?1 AND body_hash = ?2 LIMIT 1').bind(postId, bodyHash),
  ]);

  const limits = mine.results[0] ?? {};
  if (Number(limits.burst) >= COMMENT_LIMITS.burst) return fail(429, 'Easy there! Wait a few minutes before commenting again.');
  if (Number(limits.daily) >= COMMENT_LIMITS.daily) return fail(429, "You've commented a lot today. Come back tomorrow!");
  if (Number(board.results[0]?.n) >= COMMENT_LIMITS.boardDaily) return fail(503, 'Comments are full for today. Try again tomorrow.');
  if (dupe.results.length) return fail(409, 'This comment was already posted.');

  const banned = await isBanned(env, ipHash, deviceId);
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO comments (id, post_id, created_at, name, body, ip_hash, device_id, body_hash, status)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
    ).bind(id, postId, now, comment.name, comment.body, ipHash, deviceId, bodyHash, banned ? 'shadow' : 'visible'),
    refreshCommentCount(env, postId),
  ]);

  const created: PublicComment = { id, postId, name: comment.name, body: comment.body, createdAt: now };
  if (!banned) {
    ctx.waitUntil(notifyNewComment(env, created, post.name, await moderationUrl(env, new URL(req.url).origin, 'comment', id)));
  }
  return json({ comment: created }, 201);
}

/** Recounts the visible comments of one post. */
export const refreshCommentCount = (env: Env, postId: string) =>
  env.DB.prepare(
    "UPDATE posts SET comment_count = (SELECT COUNT(*) FROM comments WHERE post_id = ?1 AND status = 'visible') WHERE id = ?1",
  ).bind(postId);
