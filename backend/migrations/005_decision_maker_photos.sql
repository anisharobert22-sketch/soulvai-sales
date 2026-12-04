-- Dec 2026: on every visit the salesperson says whether they met the person
-- who decides; if not, who that is and when to meet them. Photos of the
-- shop's name board and of the software the shop uses today go with the
-- visit. The shop's contact person and email are kept on the contact.
ALTER TABLE contacts
  ADD COLUMN contact_person TEXT,
  ADD COLUMN email TEXT;

ALTER TABLE field_captures
  ADD COLUMN dm_met BOOLEAN,          -- NULL: visit saved before this was asked
  ADD COLUMN dm_name TEXT,
  ADD COLUMN dm_role TEXT,            -- Owner | Partner | Manager | Accountant
  ADD COLUMN dm_phone TEXT,
  ADD COLUMN dm_meet_at TIMESTAMPTZ,
  ADD COLUMN photos JSONB NOT NULL DEFAULT '[]'; -- [{ "kind": "board" | "software", "url": "/uploads/photos/..." }]
