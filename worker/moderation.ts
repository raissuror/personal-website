/**
 * Owner-only moderation, reached from the signed link in each Telegram / Discord notification.
 * GET only shows the post or comment (chat apps prefetch links for previews); actions need a POST from the page.
 */
import { CATEGORY_LABEL, isCategory } from '../src/guestbook/rules';
import type { Env } from './env';
import { refreshCommentCount } from './guestbook';
import { escapeHtml, hmac, readBody, safeEqual, sameOrigin } from './util';

const ACTIONS = ['hide', 'show', 'ban', 'unban', 'delete'] as const;
type Action = (typeof ACTIONS)[number];
export type ModKind = 'post' | 'comment';

interface ItemRow {
  id: string;
  name: string;
  body: string;
  created_at: number;
  status: string;
  ip_hash: string;
  device_id: string;
  /** Posts only. */
  category?: string;
  link?: string | null;
  /** Comments only. */
  post_id?: string;
}

// Posts keep the original message format so links already sent to Telegram stay valid.
const sign = (secret: string, kind: ModKind, id: string) => hmac(secret, kind === 'post' ? `mod:${id}` : `mod:comment:${id}`);

const TABLE: Record<ModKind, string> = { post: 'posts', comment: 'comments' };

export async function moderationUrl(env: Env, origin: string, kind: ModKind, id: string): Promise<string | null> {
  if (!env.MOD_SECRET) return null;
  const type = kind === 'comment' ? '&type=comment' : '';
  return `${origin}/api/guestbook/mod?id=${encodeURIComponent(id)}${type}&sig=${await sign(env.MOD_SECRET, kind, id)}`;
}

async function verified(env: Env, kind: ModKind, id: string, sig: string): Promise<boolean> {
  if (!env.MOD_SECRET || !id || !sig) return false;
  return safeEqual(await sign(env.MOD_SECRET, kind, id), sig);
}

const kindOf = (v: string | null): ModKind => (v === 'comment' ? 'comment' : 'post');

const page = (title: string, content: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title><style>
body{font:16px/1.5 system-ui,sans-serif;max-width:640px;margin:24px auto;padding:0 16px;color:#1d3340;background:#f7f7ef}
.card{background:#fff;border:2px solid #1d3340;padding:16px;margin:16px 0}.parent{background:#e3eef0}
pre{white-space:pre-wrap;word-break:break-word;font:inherit;margin:8px 0}
.meta{color:#4f6b7a;font-size:14px}.status{font-weight:700;text-transform:uppercase}
form{display:inline-block;margin:4px 8px 4px 0}button{font:inherit;padding:8px 14px;cursor:pointer;border:2px solid #1d3340;background:#e3eef0}
button.danger{background:#e8894a;color:#fff}
</style></head><body><h1>${escapeHtml(title)}</h1>${content}</body></html>`,
    {
      status,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
        // Not 'no-referrer': that makes browsers send `Origin: null` on the moderation form POSTs.
        'referrer-policy': 'same-origin',
        'x-robots-tag': 'noindex, nofollow',
      },
    },
  );

const notFound = () => page('Not found', '<p>This link is invalid, or it was deleted.</p>', 404);

export async function moderationPage(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const kind = kindOf(url.searchParams.get('type'));
  const id = url.searchParams.get('id') ?? '';
  const sig = url.searchParams.get('sig') ?? '';
  if (!(await verified(env, kind, id, sig))) return notFound();

  const item = await env.DB.prepare(`SELECT * FROM ${TABLE[kind]} WHERE id = ?1`).bind(id).first<ItemRow>();
  if (!item) return notFound();

  const [banRows, countRow] = await env.DB.batch<{ n: number }>([
    env.DB.prepare('SELECT COUNT(*) AS n FROM bans WHERE key IN (?1, ?2)').bind(`ip:${item.ip_hash}`, `dev:${item.device_id}`),
    env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM posts WHERE ip_hash = ?1 OR device_id = ?2)
            + (SELECT COUNT(*) FROM comments WHERE ip_hash = ?1 OR device_id = ?2) AS n`,
    ).bind(item.ip_hash, item.device_id),
  ]);
  const banned = Number(banRows.results[0]?.n) > 0;
  const authorItems = Number(countRow.results[0]?.n);

  const button = (action: Action, label: string, danger = false) =>
    `<form method="post"><input type="hidden" name="type" value="${kind}"><input type="hidden" name="id" value="${escapeHtml(id)}">` +
    `<input type="hidden" name="sig" value="${escapeHtml(sig)}"><input type="hidden" name="action" value="${action}">` +
    `<button${danger ? ' class="danger"' : ''}>${label}</button></form>`;

  let context = '';
  let heading = '';
  if (kind === 'comment') {
    const parent = await env.DB.prepare('SELECT name, body FROM posts WHERE id = ?1').bind(item.post_id).first<{ name: string; body: string }>();
    heading = `<strong>${escapeHtml(item.name)}</strong> · comment`;
    if (parent) {
      context = `<div class="card parent"><div class="meta">On the note by <strong>${escapeHtml(parent.name)}</strong>:</div>
<pre>${escapeHtml(parent.body.slice(0, 300))}${parent.body.length > 300 ? '…' : ''}</pre></div>`;
    }
  } else {
    const category = item.category && isCategory(item.category) ? CATEGORY_LABEL[item.category] : (item.category ?? '');
    heading = `<strong>${escapeHtml(item.name)}</strong> · ${escapeHtml(category)}`;
  }

  const noun = kind === 'comment' ? 'comment' : 'post';
  const flash = url.searchParams.get('done');
  return page(
    kind === 'comment' ? 'Guestbook comment' : 'Guestbook post',
    `${flash ? `<p><strong>Done: ${escapeHtml(flash)}.</strong></p>` : ''}
${context}
<div class="card">
  <div>${heading}</div>
  <div class="meta">${new Date(item.created_at).toUTCString()} · status: <span class="status">${escapeHtml(item.status)}</span></div>
  <pre>${escapeHtml(item.body)}</pre>
  ${item.link ? `<div class="meta">Link: ${escapeHtml(item.link)}</div>` : ''}
</div>
<p class="meta">This author has ${authorItems} post(s) and comment(s). ${banned ? '<strong>Author is banned</strong> (their posts and comments are only visible to themselves).' : ''}</p>
<div>
  ${item.status === 'visible' ? button('hide', `Hide ${noun}`) : ''}
  ${item.status === 'hidden' ? button('show', `Show ${noun} again`) : ''}
  ${banned ? button('unban', 'Unban author') : button('ban', 'Ban author (device + network)', true)}
  ${button('delete', 'Delete forever', true)}
</div>
<p class="meta">Ban hides all of the author's posts and comments from everyone else and silently hides anything they write later.
They still see their own, so they have no reason to try another device.</p>`,
  );
}

/** Recounts visible comments on every post this author commented on. */
const refreshAuthorCounts = (env: Env, ipHash: string, deviceId: string) =>
  env.DB.prepare(
    `UPDATE posts SET comment_count = (SELECT COUNT(*) FROM comments c WHERE c.post_id = posts.id AND c.status = 'visible')
     WHERE id IN (SELECT post_id FROM comments WHERE ip_hash = ?1 OR device_id = ?2)`,
  ).bind(ipHash, deviceId);

export async function moderate(req: Request, env: Env): Promise<Response> {
  if (!sameOrigin(req)) return notFound();
  const raw = await readBody(req, 2048);
  if (raw === null) return notFound();
  const form = new URLSearchParams(raw);
  const kind = kindOf(form.get('type'));
  const id = form.get('id') ?? '';
  const sig = form.get('sig') ?? '';
  const action = form.get('action') as Action;
  if (!(await verified(env, kind, id, sig)) || !ACTIONS.includes(action)) return notFound();

  const table = TABLE[kind];
  const item = await env.DB.prepare(`SELECT ip_hash, device_id, ${kind === 'comment' ? 'post_id' : 'id AS post_id'} FROM ${table} WHERE id = ?1`)
    .bind(id)
    .first<{ ip_hash: string; device_id: string; post_id: string }>();
  if (!item) return notFound();
  const { ip_hash: ipHash, device_id: deviceId, post_id: postId } = item;
  const keys = [`ip:${ipHash}`, `dev:${deviceId}`];
  const now = Date.now();

  switch (action) {
    case 'hide':
    case 'show':
      await env.DB.batch([
        env.DB.prepare(`UPDATE ${table} SET status = ?2 WHERE id = ?1`).bind(id, action === 'hide' ? 'hidden' : 'visible'),
        ...(kind === 'comment' ? [refreshCommentCount(env, postId)] : []),
      ]);
      break;
    case 'ban':
      await env.DB.batch([
        ...keys.map((k) => env.DB.prepare('INSERT OR IGNORE INTO bans (key, created_at, post_id) VALUES (?1, ?2, ?3)').bind(k, now, id)),
        env.DB.prepare("UPDATE posts SET status = 'shadow' WHERE (ip_hash = ?1 OR device_id = ?2) AND status = 'visible'").bind(ipHash, deviceId),
        env.DB.prepare("UPDATE comments SET status = 'shadow' WHERE (ip_hash = ?1 OR device_id = ?2) AND status = 'visible'").bind(ipHash, deviceId),
        refreshAuthorCounts(env, ipHash, deviceId),
      ]);
      break;
    case 'unban':
      await env.DB.batch([
        env.DB.prepare('DELETE FROM bans WHERE key IN (?1, ?2)').bind(keys[0], keys[1]),
        env.DB.prepare("UPDATE posts SET status = 'visible' WHERE (ip_hash = ?1 OR device_id = ?2) AND status = 'shadow'").bind(ipHash, deviceId),
        env.DB.prepare("UPDATE comments SET status = 'visible' WHERE (ip_hash = ?1 OR device_id = ?2) AND status = 'shadow'").bind(ipHash, deviceId),
        refreshAuthorCounts(env, ipHash, deviceId),
      ]);
      break;
    case 'delete':
      if (kind === 'comment') {
        await env.DB.batch([env.DB.prepare('DELETE FROM comments WHERE id = ?1').bind(id), refreshCommentCount(env, postId)]);
      } else {
        await env.DB.batch([
          env.DB.prepare('DELETE FROM comments WHERE post_id = ?1').bind(id),
          env.DB.prepare('DELETE FROM likes WHERE post_id = ?1').bind(id),
          env.DB.prepare('DELETE FROM posts WHERE id = ?1').bind(id),
        ]);
      }
      return page('Deleted', `<p>The ${kind} was deleted.</p>`);
  }

  const back = new URL('/api/guestbook/mod', req.url);
  back.searchParams.set('id', id);
  if (kind === 'comment') back.searchParams.set('type', 'comment');
  back.searchParams.set('sig', sig);
  back.searchParams.set('done', action);
  return Response.redirect(back.toString(), 303);
}
