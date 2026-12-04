import type { NewPost, PublicPost } from './rules';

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

export async function fetchPosts(before?: number): Promise<{ posts: PublicPost[]; nextBefore: number | null }> {
  const qs = before ? `?before=${before}` : '';
  return read(await fetch(`/api/guestbook${qs}`, { headers: { 'x-device-id': deviceId() } }));
}

export async function submitPost(post: NewPost & { website: string; turnstileToken: string }): Promise<PublicPost | null> {
  const res = await fetch('/api/guestbook', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...post, deviceId: deviceId() }),
  });
  return (await read<{ post: PublicPost | null }>(res)).post;
}
