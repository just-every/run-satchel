ALTER TABLE s_portal_replacements ADD COLUMN revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0);
DROP INDEX s_portal_replacements_former;
CREATE INDEX s_portal_replacements_former ON s_portal_replacements(former_grant_id,revision DESC,recorded_at DESC,id DESC);
