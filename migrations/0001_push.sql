-- The devices that receive this app's notifications (Web Push, hub-apps ADR-038): one row per browser
-- subscription, its push service's endpoint as the key, the user it belongs to, and the two keys the message is
-- encrypted for. Removed when the device unsubscribes or the push service answers 404 or 410.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  user TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  label TEXT,
  created_at TEXT NOT NULL,
  last_sent_at TEXT
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user ON push_subscriptions (user);
