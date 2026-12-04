/**
 * Owner-only moderation, reached from the signed link in each Telegram / Discord notification.
 * GET only shows the post (chat apps prefetch links for previews); actions need a POST from the page.
 */
import { CATEGORY_LABEL, isCategory } from '../src/guestbook/rules';
import type { Env } from './env';
import { escapeHtml, hmac, readBody, safeEqual, sameOrigin } from './util';

const ACTIONS = ['hide', 'show', 'ban', 'unban', 'delete'] as const;
type Action = (typeof ACTIONS)[number];

interface ModRow {
  id: string;
  name: string;
  category: string;
  body: string;
  link: string | null;
  created_at: number;
  status: string;
  ip_hash: string;
  device_id: string;
}

const sign = (secret: string, id: string) => hmac(secret, `mod:${id}`);

export async function moderationUrl(env: Env, origin: string, id: string): Promise<string | null> {
  if (!env.MOD_SECRET) return null;
  return `${origin}/api/guestbook/mod?id=${encodeURIComponent(id)}&sig=${await sign(env.MOD_SECRET, id)}`;
}

async function verified(env: Env, id: string, sig: string): Promise<boolean> {
  if (!env.MOD_SECRET || !id || !sig) return false;
  return safeEqual(await sign(env.MOD_SECRET, id), sig);
}

const page = (title: string, content: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title><style>
body{font:16px/1.5 system-ui,sans-serif;max-width:640px;margin:24px auto;padding:0 16px;color:#1d3340;background:#f7f7ef}
.card{background:#fff;border:2px solid #1d3340;padding:16px;margin:16px 0}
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

const notFound = () => page('Not found', '<p>This link is invalid, or the post was deleted.</p>', 404);

export async function moderationPage(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const id = url.searchParams.get('id') ?? '';
  const sig = url.searchParams.get('sig') ?? '';
  if (!(await verified(env, id, sig))) return notFound();

  const post = await env.DB.prepare('SELECT * FROM posts WHERE id = ?1').bind(id).first<ModRow>();
  if (!post) return notFound();

  const [banRows, countRow] = await env.DB.batch<{ n: number }>([
    env.DB.prepare('SELECT COUNT(*) AS n FROM bans WHERE key IN (?1, ?2)').bind(`ip:${post.ip_hash}`, `dev:${post.device_id}`),
    env.DB.prepare('SELECT COUNT(*) AS n FROM posts WHERE ip_hash = ?1 OR device_id = ?2').bind(post.ip_hash, post.device_id),
  ]);
  const banned = Number(banRows.results[0]?.n) > 0;
  const authorPosts = Number(countRow.results[0]?.n);

  const button = (action: Action, label: string, danger = false) =>
    `<form method="post"><input type="hidden" name="id" value="${escapeHtml(id)}"><input type="hidden" name="sig" value="${escapeHtml(sig)}">` +
    `<input type="hidden" name="action" value="${action}"><button${danger ? ' class="danger"' : ''}>${label}</button></form>`;

  const category = isCategory(post.category) ? CATEGORY_LABEL[post.category] : post.category;
  const flash = url.searchParams.get('done');
  return page(
    'Guestbook post',
    `${flash ? `<p><strong>Done: ${escapeHtml(flash)}.</strong></p>` : ''}
<div class="card">
  <div><strong>${escapeHtml(post.name)}</strong> · ${escapeHtml(category)}</div>
  <div class="meta">${new Date(post.created_at).toUTCString()} · status: <span class="status">${escapeHtml(post.status)}</span></div>
  <pre>${escapeHtml(post.body)}</pre>
  ${post.link ? `<div class="meta">Link: ${escapeHtml(post.link)}</div>` : ''}
</div>
<p class="meta">This author has ${authorPosts} post(s). ${banned ? '<strong>Author is banned</strong> (their posts are only visible to themselves).' : ''}</p>
<div>
  ${post.status === 'visible' ? button('hide', 'Hide post') : ''}
  ${post.status === 'hidden' ? button('show', 'Show post again') : ''}
  ${banned ? button('unban', 'Unban author') : button('ban', 'Ban author (device + network)', true)}
  ${button('delete', 'Delete forever', true)}
</div>
<p class="meta">Ban hides all of the author's posts from everyone else and silently hides anything they post later.
They still see their own posts, so they have no reason to try another device.</p>`,
  );
}

export async function moderate(req: Request, env: Env): Promise<Response> {
  if (!sameOrigin(req)) return notFound();
  const raw = await readBody(req, 2048);
  if (raw === null) return notFound();
  const form = new URLSearchParams(raw);
  const id = form.get('id') ?? '';
  const sig = form.get('sig') ?? '';
  const action = form.get('action') as Action;
  if (!(await verified(env, id, sig)) || !ACTIONS.includes(action)) return notFound();

  const post = await env.DB.prepare('SELECT ip_hash, device_id FROM posts WHERE id = ?1').bind(id).first<Pick<ModRow, 'ip_hash' | 'device_id'>>();
  if (!post) return notFound();
  const keys = [`ip:${post.ip_hash}`, `dev:${post.device_id}`];
  const now = Date.now();

  switch (action) {
    case 'hide':
      await env.DB.prepare("UPDATE posts SET status = 'hidden' WHERE id = ?1").bind(id).run();
      break;
    case 'show':
      await env.DB.prepare("UPDATE posts SET status = 'visible' WHERE id = ?1").bind(id).run();
      break;
    case 'ban':
      await env.DB.batch([
        ...keys.map((k) => env.DB.prepare('INSERT OR IGNORE INTO bans (key, created_at, post_id) VALUES (?1, ?2, ?3)').bind(k, now, id)),
        env.DB.prepare("UPDATE posts SET status = 'shadow' WHERE (ip_hash = ?1 OR device_id = ?2) AND status = 'visible'").bind(post.ip_hash, post.device_id),
      ]);
      break;
    case 'unban':
      await env.DB.batch([
        env.DB.prepare('DELETE FROM bans WHERE key IN (?1, ?2)').bind(keys[0], keys[1]),
        env.DB.prepare("UPDATE posts SET status = 'visible' WHERE (ip_hash = ?1 OR device_id = ?2) AND status = 'shadow'").bind(post.ip_hash, post.device_id),
      ]);
      break;
    case 'delete':
      await env.DB.prepare('DELETE FROM posts WHERE id = ?1').bind(id).run();
      return page('Deleted', '<p>The post was deleted.</p>');
  }

  const back = new URL('/api/guestbook/mod', req.url);
  back.searchParams.set('id', id);
  back.searchParams.set('sig', sig);
  back.searchParams.set('done', action);
  return Response.redirect(back.toString(), 303);
}
