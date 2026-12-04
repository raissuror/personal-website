import { CATEGORY_LABEL, type PublicPost } from '../src/guestbook/rules';
import type { Env } from './env';

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** Tells the owner about a new post on Telegram and/or Discord (whichever is configured). Never throws. */
export async function notifyNewPost(env: Env, post: PublicPost, modUrl: string | null): Promise<void> {
  const head = `New guestbook post · ${CATEGORY_LABEL[post.category]}\nFrom: ${post.name}`;
  const link = post.link ? `\nLink: ${post.link}` : '';
  const jobs: Promise<unknown>[] = [];

  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    // Plain text (no parse_mode), so nothing in the post can format or inject into the message.
    const canButton = modUrl?.startsWith('https://');
    const text = `${head}${link}\n\n${clip(post.body, 3000)}${modUrl && !canButton ? `\n\nModerate: ${modUrl}` : ''}`;
    jobs.push(
      fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id: env.TELEGRAM_CHAT_ID,
          text,
          link_preview_options: { is_disabled: true },
          reply_markup: canButton ? { inline_keyboard: [[{ text: 'Review / hide / ban', url: modUrl }]] } : undefined,
        }),
      }),
    );
  }

  if (env.DISCORD_WEBHOOK_URL) {
    // Body in a code block so its Markdown/mentions don't render; mentions are disabled anyway.
    const body = clip(post.body, 1400).replace(/`/g, 'ˋ');
    const content = `**${head.replace(/[*_~|`]/g, '')}**${link ? `\nLink: <${post.link}>` : ''}\n\`\`\`\n${body}\n\`\`\`${modUrl ? `\nModerate: <${modUrl}>` : ''}`;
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
