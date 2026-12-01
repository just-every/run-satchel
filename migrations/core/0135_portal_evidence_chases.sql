CREATE TABLE s_portal_evidence_chases (
 request_id TEXT PRIMARY KEY REFERENCES s_document_requests(id),
 recipient TEXT NOT NULL,
 portal_grant_id TEXT NOT NULL REFERENCES s_portal_grants(id),
 approved_by TEXT NOT NULL,
 approver_id TEXT NOT NULL,
 approver_role TEXT NOT NULL CHECK(approver_role IN ('owner','lawyer')),
 expires_at TEXT NOT NULL,
 max_contacts INTEGER NOT NULL CHECK(max_contacts BETWEEN 1 AND 10),
 contact_count INTEGER NOT NULL DEFAULT 1 CHECK(contact_count BETWEEN 1 AND max_contacts),
 next_contact_at TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','escalated','stopped')),
 escalated_at TEXT,
 escalation_reason TEXT,
 stop_reason TEXT
);
CREATE INDEX s_portal_evidence_chases_due ON s_portal_evidence_chases(status, next_contact_at);
