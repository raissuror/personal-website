import { CATEGORY_LABEL, type PublicComment, type PublicPost } from '../src/guestbook/rules';
import type { Env } from './env';

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

interface Alert {
  /** First line, e.g. "New guestbook post · Say hi". */
  title: string;
  /** Short plain lines under the title (author, link…). */
  lines: string[];
  body: string;
  link?: string | null;
  modUrl: string | null;
}

/** Sends an alert to Telegram and/or Discord (whichever is configured). Never throws. */
async function send(env: Env, alert: Alert): Promise<void> {
  const head = [alert.title, ...alert.lines].join('\n');
  const jobs: Promise<unknown>[] = [];

  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    // Plain text (no parse_mode), so nothing in the post can format or inject into the message.
    const canButton = alert.modUrl?.startsWith('https://');
    const text = `${head}\n\n${clip(alert.body, 3000)}${alert.modUrl && !canButton ? `\n\nModerate: ${alert.modUrl}` : ''}`;
    jobs.push(
      fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id: env.TELEGRAM_CHAT_ID,
          text,
          link_preview_options: { is_disabled: true },
          reply_markup: canButton ? { inline_keyboard: [[{ text: 'Review / hide / ban', url: alert.modUrl }]] } : undefined,
        }),
      }),
    );
  }

  if (env.DISCORD_WEBHOOK_URL) {
    // Body in a code block so its Markdown/mentions don't render; mentions are disabled anyway.
    const body = clip(alert.body, 1400).replace(/`/g, 'ˋ');
    const plainHead = clip(head.replace(/[*_~|`<>]/g, ''), 400);
    const content = `${plainHead}\n\`\`\`\n${body}\n\`\`\`${alert.modUrl ? `\nModerate: <${alert.modUrl}>` : ''}`;
    jobs.push(
      fetch(env.DISCORD_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: clip(content, 2000), allowed_mentions: { parse: [] } }),
      }),
    );
  }

  const results = await Promise.allSettled(jobs);
  for (const r of results) {
    if (r.status === 'rejected') console.error('notify failed', r.reason);
    else if (r.value instanceof Response && !r.value.ok) console.error('notify failed', r.value.status, await r.value.text());
  }
}

export const notifyNewPost = (env: Env, post: PublicPost, modUrl: string | null) =>
  send(env, {
    title: `New guestbook post · ${CATEGORY_LABEL[post.category]}`,
    lines: [`From: ${post.name}`, ...(post.link ? [`Link: ${post.link}`] : [])],
    body: post.body,
    modUrl,
  });

export const notifyNewComment = (env: Env, comment: PublicComment, postAuthor: string, modUrl: string | null) =>
  send(env, {
    title: 'New guestbook comment',
    lines: [`From: ${comment.name}`, `On the note by: ${postAuthor}`],
    body: comment.body,
    modUrl,
  });
