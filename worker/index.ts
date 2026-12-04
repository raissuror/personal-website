import type { Env } from './env';
import { createComment, createPost, listComments, listPosts, toggleLike } from './guestbook';
import { moderate, moderationPage } from './moderation';
import { fail } from './util';

export default {
  async fetch(req, env, ctx): Promise<Response> {
    const { pathname } = new URL(req.url);

    try {
      if (pathname === '/api/guestbook') {
        if (req.method === 'GET') return await listPosts(req, env);
        if (req.method === 'POST') return await createPost(req, env, ctx);
        return fail(405, 'Method not allowed');
      }
      if (pathname === '/api/guestbook/like') {
        if (req.method === 'POST') return await toggleLike(req, env);
        return fail(405, 'Method not allowed');
      }
      if (pathname === '/api/guestbook/comments') {
        if (req.method === 'GET') return await listComments(req, env);
        if (req.method === 'POST') return await createComment(req, env, ctx);
        return fail(405, 'Method not allowed');
      }
      if (pathname === '/api/guestbook/mod') {
        if (req.method === 'GET') return await moderationPage(req, env);
        if (req.method === 'POST') return await moderate(req, env);
        return fail(405, 'Method not allowed');
      }
      if (pathname.startsWith('/api/')) return fail(404, 'Not found');
    } catch (err) {
      console.error('api error', err);
      return fail(500, 'Something went wrong. Try again later.');
    }

    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;
