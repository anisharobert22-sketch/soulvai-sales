-- Dec 2026: a phone stays logged in for 60 days. The short login (1 hour)
-- is renewed in the background with a refresh token; each renewal replaces
-- the token (rotation). Only a hash of the token is stored. Removing a
-- person or resetting their password revokes their tokens.
CREATE TABLE refresh_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  replaced_by UUID
);
CREATE INDEX refresh_tokens_user ON refresh_tokens (user_id) WHERE revoked_at IS NULL;
