-- Android app (Dec 2026): a phone with no signal saves a visit on the
-- device and sends it later, possibly more than once (a retry after a
-- dropped reply). client_id is the id the phone gave the record when it
-- was made: the same client_id twice means the same record, so a resend
-- returns the first copy instead of making a duplicate. Unique per org,
-- and only when given, so the website's existing saves are untouched.
ALTER TABLE contacts ADD COLUMN client_id UUID;
CREATE UNIQUE INDEX contacts_org_client_id ON contacts (org_id, client_id) WHERE client_id IS NOT NULL;

ALTER TABLE field_captures
  ADD COLUMN client_id UUID,
  ADD COLUMN note TEXT,
  ADD COLUMN transcript TEXT,
  ADD COLUMN transcript_en TEXT,
  ADD COLUMN transcript_lang TEXT,
  -- When the visit happened on the phone, which can be hours before the
  -- server sees it. created_at stays the server's receipt time.
  ADD COLUMN captured_at TIMESTAMPTZ;
CREATE UNIQUE INDEX field_captures_org_client_id ON field_captures (org_id, client_id) WHERE client_id IS NOT NULL;

ALTER TABLE follow_up_reminders ADD COLUMN client_id UUID;
CREATE UNIQUE INDEX follow_up_reminders_org_client_id ON follow_up_reminders (org_id, client_id) WHERE client_id IS NOT NULL;
