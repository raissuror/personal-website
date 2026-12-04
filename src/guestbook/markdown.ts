/**
 * A small, safe Markdown renderer for guestbook posts.
 *
 * Safety comes from the order of work: every character of the input is HTML-escaped first,
 * then only a fixed set of markup is added back. Nothing a visitor types can become an
 * attribute, a script, a style or an arbitrary tag.
 *
 * Supported: paragraphs, line breaks, # headings, > quotes, - / 1. lists, ``` code blocks,
 * `code`, **bold**, *italic*, ~~strike~~, [text](https://…), bare https:// links, and the
 * attribute-free inline tags <b> <i> <u> <s> <em> <strong> <code> <mark> <br>.
 */

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Inline tags allowed back in, without attributes: `&lt;b&gt;` → `<b>`. */
const ALLOWED_TAG = /&lt;(\/?)(b|i|u|s|em|strong|code|mark|br)\s*\/?&gt;/gi;

const LINK_ATTRS = 'target="_blank" rel="nofollow ugc noopener noreferrer"';

/** `url` is already HTML-escaped. Only http(s) and mailto links are kept. */
function anchor(url: string, text: string): string {
  if (!/^(https?:\/\/|mailto:)/i.test(url)) return text;
  return `<a href="${url}" ${LINK_ATTRS}>${text}</a>`;
}

/** Formats one escaped line of text. */
function inline(escaped: string): string {
  // Code spans and links are swapped for placeholders so later rules can't reach inside them.
  const held: string[] = [];
  const hold = (html: string) => `\u0000${held.push(html) - 1}\u0000`;

  let s = escaped
    .replace(/`([^`]+)`/g, (_, code: string) => hold(`<code>${code}</code>`))
    .replace(/\[([^\]\n]{1,200})\]\(([^)\s]{1,500})\)/g, (_, text: string, url: string) => hold(anchor(url, text)))
    // Bare links stop at whitespace or an escaped < > " ' and drop trailing punctuation.
    // eslint-disable-next-line no-control-regex
    .replace(/\bhttps?:\/\/(?:(?!&(?:lt|gt|quot|#39);)[^\s\u0000])+/gi, (match: string) => {
      const url = match.replace(/[.,;:!?)]+$/, '');
      return hold(anchor(url, url)) + match.slice(url.length);
    });

  s = s
    .replace(/\*\*(?=\S)([^*]*?\S)\*\*/g, '<strong>$1</strong>')
    .replace(/__(?=\S)([^_]*?\S)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*(?=\S)([^*]*?\S)\*/g, '$1<em>$2</em>')
    .replace(/(^|[^\w_])_(?=\S)([^_]*?\S)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~(?=\S)([^~]*?\S)~~/g, '<s>$1</s>')
    .replace(ALLOWED_TAG, (_, slash: string, tag: string) => (tag.toLowerCase() === 'br' ? '<br>' : `<${slash}${tag.toLowerCase()}>`));

  // A link's text can hold a code span, so restore until nothing is left (at most two levels).
  for (let pass = 0; pass < 3 && s.includes('\u0000'); pass++) {
    // eslint-disable-next-line no-control-regex
    s = s.replace(/\u0000(\d+)\u0000/g, (_, i: string) => held[Number(i)] ?? '');
  }
  return s;
}

export function renderMarkdown(source: string): string {
  // eslint-disable-next-line no-control-regex
  const lines = escapeHtml(source.replace(/\u0000/g, '').replace(/\r\n?/g, '\n')).split('\n');
  const out: string[] = [];
  let para: string[] = [];
  let list = null as { tag: 'ul' | 'ol'; items: string[] } | null;
  let quote: string[] = [];

  const flushPara = () => {
    if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list) out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`);
    list = null;
  };
  const flushQuote = () => {
    if (quote.length) out.push(`<blockquote>${quote.map(inline).join('<br>')}</blockquote>`);
    quote = [];
  };
  const flushAll = () => {
    flushPara();
    flushList();
    flushQuote();
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (/^\s*```/.test(line)) {
      flushAll();
      const code: string[] = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i]);
      out.push(`<pre><code>${code.join('\n')}</code></pre>`);
      continue;
    }
    if (!line.trim()) {
      flushAll();
      continue;
    }

    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      flushAll();
      out.push(`<h4>${inline(heading[2])}</h4>`);
      continue;
    }

    const quoted = /^&gt;\s?(.*)$/.exec(line);
    if (quoted) {
      flushPara();
      flushList();
      quote.push(quoted[1]);
      continue;
    }

    const bullet = /^\s*[-*+]\s+(.+)$/.exec(line);
    const numbered = /^\s*\d{1,3}[.)]\s+(.+)$/.exec(line);
    if (bullet || numbered) {
      flushPara();
      flushQuote();
      const tag = bullet ? 'ul' : 'ol';
      const item = (bullet ?? numbered)![1];
      // `list` is reassigned inside the flush helpers, so TypeScript can't track it here.
      const open = list as { tag: 'ul' | 'ol'; items: string[] } | null;
      if (open?.tag === tag) open.items.push(item);
      else {
        flushList();
        list = { tag, items: [item] };
      }
      continue;
    }

    flushList();
    flushQuote();
    para.push(line);
  }
  flushAll();
  return out.join('');
}
