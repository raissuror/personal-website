import type { NewComment, NewPost, PublicComment, PublicPost, Sort } from './rules';

/** Cloudflare's always-pass test key in dev; the real key comes from VITE_TURNSTILE_SITE_KEY at build time. */
export const TURNSTILE_SITE_KEY: string =
  import.meta.env.VITE_TURNSTILE_SITE_KEY || (import.meta.env.DEV ? '1x00000000000000000000AA' : '');

const DEVICE_KEY = 'outpost:device-id';
let memoryId: string | null = null;

/** A random id kept in this browser. Helps rate limits and bans; the IP is checked too. */
export function deviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    memoryId ??= crypto.randomUUID();
    return memoryId;
  }
}

async function read<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !data) throw new Error(data?.error ?? `Something went wrong (${res.status}).`);
  return data;
}

const deviceHeaders = () => ({ 'x-device-id': deviceId() });

const postJson = (url: string, body: Record<string, unknown>) =>
  fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...body, deviceId: deviceId() }),
  });

export async function fetchPosts(sort: Sort, offset = 0): Promise<{ posts: PublicPost[]; nextOffset: number | null }> {
  const qs = new URLSearchParams({ sort, offset: String(offset) });
  return read(await fetch(`/api/guestbook?${qs}`, { headers: deviceHeaders() }));
}

export async function submitPost(post: NewPost & { website: string; turnstileToken: string }): Promise<PublicPost | null> {
  return (await read<{ post: PublicPost | null }>(await postJson('/api/guestbook', { ...post }))).post;
}

export async function setLiked(postId: string, liked: boolean): Promise<{ liked: boolean; likes: number }> {
  return read(await postJson('/api/guestbook/like', { postId, liked }));
}

export async function fetchComments(postId: string): Promise<PublicComment[]> {
  const qs = new URLSearchParams({ postId });
  return (await read<{ comments: PublicComment[] }>(await fetch(`/api/guestbook/comments?${qs}`, { headers: deviceHeaders() }))).comments;
}

export async function submitComment(
  postId: string,
  comment: NewComment & { website: string; turnstileToken: string },
): Promise<PublicComment | null> {
  return (await read<{ comment: PublicComment | null }>(await postJson('/api/guestbook/comments', { postId, ...comment }))).comment;
}

const NAME_KEY = 'outpost:guestbook-name';

/** The name used last time, to prefill comment forms. */
export const rememberedName = (): string => {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
};

export const rememberName = (name: string) => {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    // Storage blocked: just no prefill next time.
  }
};
