import { useCallback, useEffect, useMemo, useState } from 'react';
import { TURNSTILE_SITE_KEY, fetchComments, fetchPosts, rememberName, rememberedName, setLiked, submitComment, submitPost } from '../guestbook/api';
import { renderMarkdown } from '../guestbook/markdown';
import {
  CATEGORIES,
  CATEGORY_LABEL,
  COMMENT_LIMITS,
  LIMITS,
  validateComment,
  validatePost,
  type Category,
  type NewPost,
  type PublicComment,
  type PublicPost,
  type Sort,
} from '../guestbook/rules';
import { Turnstile } from '../guestbook/Turnstile';

const DRAFT_KEY = 'outpost:guestbook-draft';
const EMPTY: NewPost = { name: '', category: 'hello', body: '', link: '' };

const loadDraft = (): NewPost => {
  try {
    return { ...EMPTY, name: rememberedName(), ...JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? '{}') };
  } catch {
    return EMPTY;
  }
};
const saveDraft = (d: NewPost | null) => {
  try {
    if (d) sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d));
    else sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    // Storage blocked: the draft just won't survive closing the board.
  }
};

const dateFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

/** The guestbook: notes from visitors, plus a form to leave one. */
export function GuestbookBoard() {
  const [posts, setPosts] = useState<PublicPost[]>([]);
  const [sort, setSort] = useState<Sort>('top');
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [filter, setFilter] = useState<Category | 'all'>('all');
  const [writing, setWriting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async (offset = 0) => {
    setLoadState('loading');
    try {
      const page = await fetchPosts(sort, offset);
      setPosts((prev) => (offset ? [...prev, ...page.posts] : page.posts));
      setNextOffset(page.nextOffset);
      setLoadState('ready');
    } catch {
      setLoadState('error');
    }
  }, [sort]);

  useEffect(() => {
    void load();
  }, [load]);

  const shown = useMemo(() => (filter === 'all' ? posts : posts.filter((p) => p.category === filter)), [posts, filter]);

  const updatePost = useCallback((id: string, patch: Partial<PublicPost>) => {
    setPosts((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  }, []);

  const onPosted = (post: PublicPost | null) => {
    if (post) setPosts((prev) => [post, ...prev]);
    setWriting(false);
    setNotice('Thanks! Your note is on the board.');
  };

  return (
    <div className="guestbook">
      <div className="guestbook-intro">
        <p>
          Say hi, leave feedback, ask to connect or collaborate, or show what you're working on. Notes are public, and I
          read every one.
        </p>
        {!writing && (
          <button
            type="button"
            className="px-btn px-btn--primary"
            onClick={() => {
              setWriting(true);
              setNotice(null);
            }}
          >
            WRITE A NOTE &gt;
          </button>
        )}
      </div>

      {notice && <p className="guestbook-notice" role="status">{notice}</p>}
      {writing && <GuestbookForm onCancel={() => setWriting(false)} onPosted={onPosted} />}

      <div className="guestbook-sort" role="group" aria-label="Sort notes">
        {(['top', 'new'] as const).map((s) => (
          <button key={s} type="button" className={sort === s ? 'is-active' : ''} aria-pressed={sort === s} onClick={() => setSort(s)}>
            {s === 'top' ? 'TOP' : 'NEW'}
          </button>
        ))}
      </div>

      <div className="guestbook-filters" role="group" aria-label="Filter notes">
        {(['all', ...CATEGORIES] as const).map((c) => (
          <button key={c} type="button" className={`guestbook-filter ${filter === c ? 'is-active' : ''}`} aria-pressed={filter === c} onClick={() => setFilter(c)}>
            {c === 'all' ? 'All' : CATEGORY_LABEL[c]}
          </button>
        ))}
      </div>

      <ul className="guestbook-list">
        {shown.map((p) => (
          <GuestbookNote key={p.id} post={p} onChange={updatePost} />
        ))}
      </ul>

      {loadState === 'ready' && shown.length === 0 && (
        <p className="guestbook-empty">{posts.length ? 'No notes on this topic yet.' : 'The board is empty. Be the first to pin a note!'}</p>
      )}
      {loadState === 'loading' && <p className="guestbook-empty">Loading notes…</p>}
      {loadState === 'error' && (
        <p className="guestbook-empty">
          Couldn't load the board.{' '}
          <button type="button" className="guestbook-link-btn" onClick={() => void load()}>Try again</button>
        </p>
      )}
      {loadState === 'ready' && nextOffset !== null && (
        <button type="button" className="px-btn px-btn--sm guestbook-more" onClick={() => void load(nextOffset)}>
          OLDER NOTES
        </button>
      )}
    </div>
  );
}

interface NoteProps {
  post: PublicPost;
  onChange: (id: string, patch: Partial<PublicPost>) => void;
}

function GuestbookNote({ post, onChange }: NoteProps) {
  const html = useMemo(() => renderMarkdown(post.body), [post.body]);
  const [threadOpen, setThreadOpen] = useState(false);
  const [liking, setLiking] = useState(false);

  const toggleLike = async () => {
    if (liking) return;
    const want = !post.liked;
    // Optimistic: flip right away, then settle on what the server says.
    onChange(post.id, { liked: want, likes: Math.max(0, post.likes + (want ? 1 : -1)) });
    setLiking(true);
    try {
      const res = await setLiked(post.id, want);
      onChange(post.id, res);
    } catch {
      onChange(post.id, { liked: post.liked, likes: post.likes });
    } finally {
      setLiking(false);
    }
  };

  return (
    <li className={`guestbook-note guestbook-note--${post.category}`}>
      <header className="guestbook-note-head">
        <strong className="guestbook-note-name">{post.name}</strong>
        <span className="guestbook-tag">{CATEGORY_LABEL[post.category]}</span>
        <time className="guestbook-note-date" dateTime={new Date(post.createdAt).toISOString()}>
          {dateFormat.format(post.createdAt)}
        </time>
      </header>
      {/* Safe: renderMarkdown escapes all input and only adds a fixed set of tags back. */}
      <div className="guestbook-md" dangerouslySetInnerHTML={{ __html: html }} />
      {post.link && (
        <a className="guestbook-note-link" href={post.link} target="_blank" rel="nofollow ugc noopener noreferrer">
          {hostOf(post.link)} <span className="glyph" aria-hidden>↗</span>
        </a>
      )}
      <footer className="guestbook-note-actions">
        <button
          type="button"
          className={`guestbook-action ${post.liked ? 'is-active' : ''}`}
          aria-pressed={post.liked}
          aria-label={`Thumbs up (${post.likes})`}
          onClick={() => void toggleLike()}
        >
          <span className="glyph" aria-hidden>👍</span> {post.likes}
        </button>
        <button
          type="button"
          className={`guestbook-action ${threadOpen ? 'is-active' : ''}`}
          aria-expanded={threadOpen}
          onClick={() => setThreadOpen((o) => !o)}
        >
          <span className="glyph" aria-hidden>💬</span> {post.comments} {post.comments === 1 ? 'comment' : 'comments'}
        </button>
      </footer>
      {threadOpen && <CommentThread post={post} onCount={(comments) => onChange(post.id, { comments })} />}
    </li>
  );
}

interface FormProps {
  onCancel: () => void;
  onPosted: (post: PublicPost | null) => void;
}

function GuestbookForm({ onCancel, onPosted }: FormProps) {
  const [draft, setDraft] = useState<NewPost>(loadDraft);
  const [website, setWebsite] = useState(''); // honeypot
  const [tab, setTab] = useState<'write' | 'preview'>('write');
  const [token, setToken] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => saveDraft(draft), [draft]);

  const set = <K extends keyof NewPost>(key: K, value: NewPost[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const preview = useMemo(() => (tab === 'preview' ? renderMarkdown(draft.body) : ''), [tab, draft.body]);

  if (!TURNSTILE_SITE_KEY) return <p className="guestbook-error">Writing notes isn't switched on yet. Check back soon!</p>;

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const checked = validatePost(draft);
    if (!checked.ok) return setError(checked.error);
    if (!token) return setError('Please finish the "are you human" check first.');
    setSending(true);
    setError(null);
    try {
      const post = await submitPost({ ...checked.post, website, turnstileToken: token });
      rememberName(checked.post.name);
      saveDraft(null);
      onPosted(post);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
      setCaptchaKey((k) => k + 1); // tokens are single use
    } finally {
      setSending(false);
    }
  };

  return (
    <form className="guestbook-form px-panel" onSubmit={onSubmit} noValidate>
      <div className="guestbook-row">
        <label className="guestbook-field">
          <span>Your name</span>
          <input value={draft.name} maxLength={LIMITS.nameMax} autoComplete="name" required onChange={(e) => set('name', e.target.value)} />
        </label>
        <label className="guestbook-field">
          <span>Topic</span>
          <select value={draft.category} onChange={(e) => set('category', e.target.value as Category)}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="guestbook-field">
        <div className="guestbook-tabs" role="tablist">
          <span>Message</span>
          <button type="button" role="tab" aria-selected={tab === 'write'} className={tab === 'write' ? 'is-active' : ''} onClick={() => setTab('write')}>Write</button>
          <button type="button" role="tab" aria-selected={tab === 'preview'} className={tab === 'preview' ? 'is-active' : ''} onClick={() => setTab('preview')}>Preview</button>
        </div>
        {tab === 'write' ? (
          <textarea
            value={draft.body}
            rows={6}
            maxLength={LIMITS.bodyMax}
            aria-label="Message"
            placeholder="Hi! I'm… / I'd love to… / Check out…"
            onChange={(e) => set('body', e.target.value)}
          />
        ) : (
          <div className="guestbook-md guestbook-preview" dangerouslySetInnerHTML={{ __html: preview || '<p><em>Nothing to preview yet.</em></p>' }} />
        )}
        <small className="guestbook-hint">
          Markdown works: **bold**, *italic*, `code`, [link](https://…), - lists, &gt; quotes. Simple tags like &lt;b&gt; &lt;i&gt; &lt;u&gt; too.
          <span className="guestbook-count">{draft.body.length} / {LIMITS.bodyMax}</span>
        </small>
      </div>

      <label className="guestbook-field">
        <span>Link (optional): your site, LinkedIn, project…</span>
        <input type="url" inputMode="url" value={draft.link} maxLength={LIMITS.linkMax} placeholder="https://" onChange={(e) => set('link', e.target.value)} />
      </label>

      {/* Honeypot: hidden from people, irresistible to bots. */}
      <label className="guestbook-hp" aria-hidden="true">
        Website
        <input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
      </label>

      <Turnstile onToken={setToken} resetKey={captchaKey} />

      {error && <p className="guestbook-error" role="alert">{error}</p>}

      <div className="guestbook-actions">
        <button type="button" className="px-btn px-btn--ghost px-btn--sm" onClick={onCancel}>CANCEL</button>
        <button type="submit" className="px-btn px-btn--primary" disabled={sending}>
          {sending ? 'PINNING…' : 'PIN TO BOARD >'}
        </button>
      </div>
      <p className="guestbook-fineprint">Be kind. Spam and abuse get removed. Up to {LIMITS.daily} notes a day.</p>
    </form>
  );
}

// ---------------------------------------------------------------- comments

interface ThreadProps {
  post: PublicPost;
  /** Visible comment count changed (after posting). */
  onCount: (count: number) => void;
}

/** Comments under a note, plus a small reply form. */
function CommentThread({ post, onCount }: ThreadProps) {
  const [comments, setComments] = useState<PublicComment[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [replying, setReplying] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchComments(post.id)
      .then((list) => !cancelled && setComments(list))
      .catch(() => !cancelled && setError("Couldn't load comments."));
    return () => {
      cancelled = true;
    };
  }, [post.id]);

  const onPosted = (comment: PublicComment | null) => {
    setReplying(false);
    if (!comment) return;
    setComments((prev) => [...(prev ?? []), comment]);
    onCount(post.comments + 1);
  };

  return (
    <div className="guestbook-thread">
      {error && <p className="guestbook-empty">{error}</p>}
      {!comments && !error && <p className="guestbook-empty">Loading comments…</p>}
      {comments && comments.length > 0 && (
        <ul className="guestbook-comments">
          {comments.map((c) => (
            <GuestbookComment key={c.id} comment={c} />
          ))}
        </ul>
      )}
      {comments && comments.length === 0 && !replying && <p className="guestbook-empty">No comments yet.</p>}
      {replying ? (
        <CommentForm postId={post.id} onCancel={() => setReplying(false)} onPosted={onPosted} />
      ) : (
        <button type="button" className="px-btn px-btn--sm guestbook-reply" onClick={() => setReplying(true)}>
          REPLY
        </button>
      )}
    </div>
  );
}

function GuestbookComment({ comment }: { comment: PublicComment }) {
  const html = useMemo(() => renderMarkdown(comment.body), [comment.body]);
  return (
    <li className="guestbook-comment">
      <header className="guestbook-note-head">
        <strong className="guestbook-comment-name">{comment.name}</strong>
        <time className="guestbook-note-date" dateTime={new Date(comment.createdAt).toISOString()}>
          {dateFormat.format(comment.createdAt)}
        </time>
      </header>
      {/* Safe: renderMarkdown escapes all input and only adds a fixed set of tags back. */}
      <div className="guestbook-md" dangerouslySetInnerHTML={{ __html: html }} />
    </li>
  );
}

interface CommentFormProps {
  postId: string;
  onCancel: () => void;
  onPosted: (comment: PublicComment | null) => void;
}

function CommentForm({ postId, onCancel, onPosted }: CommentFormProps) {
  const [name, setName] = useState(rememberedName);
  const [body, setBody] = useState('');
  const [website, setWebsite] = useState(''); // honeypot
  const [token, setToken] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!TURNSTILE_SITE_KEY) return <p className="guestbook-error">Comments aren't switched on yet.</p>;

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const checked = validateComment({ name, body });
    if (!checked.ok) return setError(checked.error);
    if (!token) return setError('Please finish the "are you human" check first.');
    setSending(true);
    setError(null);
    try {
      const comment = await submitComment(postId, { ...checked.comment, website, turnstileToken: token });
      rememberName(checked.comment.name);
      onPosted(comment);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
      setCaptchaKey((k) => k + 1); // tokens are single use
    } finally {
      setSending(false);
    }
  };

  return (
    <form className="guestbook-form guestbook-form--comment" onSubmit={onSubmit} noValidate>
      <label className="guestbook-field">
        <span>Your name</span>
        <input value={name} maxLength={LIMITS.nameMax} autoComplete="name" onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="guestbook-field">
        <span>Comment</span>
        <textarea value={body} rows={3} maxLength={COMMENT_LIMITS.bodyMax} onChange={(e) => setBody(e.target.value)} />
        <small className="guestbook-hint">
          Markdown works.
          <span className="guestbook-count">{body.length} / {COMMENT_LIMITS.bodyMax}</span>
        </small>
      </label>
      <label className="guestbook-hp" aria-hidden="true">
        Website
        <input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
      </label>
      <Turnstile onToken={setToken} resetKey={captchaKey} />
      {error && <p className="guestbook-error" role="alert">{error}</p>}
      <div className="guestbook-actions">
        <button type="button" className="px-btn px-btn--ghost px-btn--sm" onClick={onCancel}>CANCEL</button>
        <button type="submit" className="px-btn px-btn--primary px-btn--sm" disabled={sending}>
          {sending ? 'SENDING…' : 'COMMENT >'}
        </button>
      </div>
    </form>
  );
}
