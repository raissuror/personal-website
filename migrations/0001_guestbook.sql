-- Guestbook posts. status: visible | hidden (removed by the owner) | shadow (author is banned:
-- only the author's own device still sees it, so a ban is not obvious and less likely to be dodged).
CREATE TABLE posts (
  id         TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  name       TEXT NOT NULL,
  category   TEXT NOT NULL,
  body       TEXT NOT NULL,
  link       TEXT,
  ip_hash    TEXT NOT NULL,
  device_id  TEXT NOT NULL,
  body_hash  TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'visible'
);
CREATE INDEX posts_status_created ON posts (status, created_at DESC);
CREATE INDEX posts_created ON posts (created_at);
CREATE INDEX posts_ip_created ON posts (ip_hash, created_at);
CREATE INDEX posts_device_created ON posts (device_id, created_at);
CREATE INDEX posts_body_hash ON posts (body_hash, created_at);

-- Banned identities. key is 'ip:<hash>' or 'dev:<device id>'.
CREATE TABLE bans (
  key        TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  post_id    TEXT
);
