-- Thumbs up and comments.
-- like_count / comment_count are kept on posts so the board can sort by them cheaply.
-- comment_count only counts comments everyone can see (status 'visible').
ALTER TABLE posts ADD COLUMN like_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE posts ADD COLUMN comment_count INTEGER NOT NULL DEFAULT 0;
CREATE INDEX posts_score ON posts (status, (like_count + comment_count) DESC, created_at DESC);

-- One thumbs up per device per post. ip_hash is kept to cap likes from one network.
CREATE TABLE likes (
  post_id    TEXT NOT NULL,
  device_id  TEXT NOT NULL,
  ip_hash    TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (post_id, device_id)
);
CREATE INDEX likes_post_ip ON likes (post_id, ip_hash);
CREATE INDEX likes_ip_created ON likes (ip_hash, created_at);

-- Comments under a post. Same statuses as posts: visible | hidden | shadow.
CREATE TABLE comments (
  id         TEXT PRIMARY KEY,
  post_id    TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  name       TEXT NOT NULL,
  body       TEXT NOT NULL,
  ip_hash    TEXT NOT NULL,
  device_id  TEXT NOT NULL,
  body_hash  TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'visible'
);
CREATE INDEX comments_post ON comments (post_id, status, created_at);
CREATE INDEX comments_ip_created ON comments (ip_hash, created_at);
CREATE INDEX comments_device_created ON comments (device_id, created_at);
CREATE INDEX comments_created ON comments (created_at);
