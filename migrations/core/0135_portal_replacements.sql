CREATE TABLE s_portal_replacements(
 id TEXT PRIMARY KEY,
 former_grant_id TEXT NOT NULL REFERENCES s_portal_grants(id),
 delegate_of TEXT NOT NULL,
 reason TEXT NOT NULL,
 recorded_by TEXT NOT NULL,
 recorded_at TEXT NOT NULL
);
CREATE INDEX s_portal_replacements_former ON s_portal_replacements(former_grant_id,recorded_at DESC,id DESC);
CREATE TRIGGER s_portal_replacements_no_update BEFORE UPDATE ON s_portal_replacements
BEGIN SELECT RAISE(ABORT,'portal replacements are history'); END;
CREATE TRIGGER s_portal_replacements_no_delete BEFORE DELETE ON s_portal_replacements
BEGIN SELECT RAISE(ABORT,'portal replacements are history'); END;
