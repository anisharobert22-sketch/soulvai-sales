-- Dec 2026: (1) a visit can be entered up to 7 days after it happened,
-- without location; it is marked so the owner can count them.
ALTER TABLE field_captures ADD COLUMN entered_later BOOLEAN NOT NULL DEFAULT false;

-- (2) Alerts for admins: computed every 15 minutes, each one once
-- (dedupe_key), pushed to the admins' phones/browsers (Web Push).
CREATE TABLE alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('missed', 'hot_cold', 'idle', 'dm_today', 'location_flag')),
  dedupe_key TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  target JSONB NOT NULL DEFAULT '{}',   -- what the alert opens, e.g. {"kind":"missed","user_id":"..."}
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  pushed_at TIMESTAMPTZ,
  UNIQUE (org_id, dedupe_key)
);
CREATE INDEX alerts_org_recent ON alerts (org_id, created_at DESC);

CREATE TABLE alert_seen (
  alert_id UUID NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id),
  seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (alert_id, user_id)
);

-- Off switches per person; a missing row means "on".
CREATE TABLE alert_settings (
  user_id UUID NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL,
  enabled BOOLEAN NOT NULL,
  PRIMARY KEY (user_id, kind)
);

CREATE TABLE push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  device TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_ok_at TIMESTAMPTZ
);
