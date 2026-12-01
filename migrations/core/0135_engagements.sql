CREATE TABLE s_engagements (
 id TEXT PRIMARY KEY,
 lead_id TEXT NOT NULL REFERENCES s_leads(id),
 version INTEGER NOT NULL CHECK(version>0),
 template_version INTEGER NOT NULL CHECK(template_version>0),
 conflict_id TEXT NOT NULL REFERENCES s_conflicts(id),
 prepared_by TEXT NOT NULL,
 created_at TEXT NOT NULL,
 title TEXT NOT NULL,
 terms TEXT NOT NULL,
 signers TEXT NOT NULL,
 original_sha256 TEXT NOT NULL,
 original_base64 TEXT,
 provider_origin TEXT NOT NULL,
 provider_id TEXT,
 status TEXT NOT NULL CHECK(status IN ('draft','sending','uncertain','pending','declined','expired','voided','complete','filed')),
 signed_at TEXT NOT NULL DEFAULT '[null,null]',
 sent_at TEXT,
 checked_at TEXT,
 provider_reply TEXT,
 completed_at TEXT,
 matter_id TEXT UNIQUE REFERENCES s_matters(id),
 signed_document_id TEXT REFERENCES s_documents(id),
 certificate_document_id TEXT REFERENCES s_documents(id),
 revision TEXT NOT NULL,
 UNIQUE(lead_id,version),
 UNIQUE(provider_origin,provider_id)
);
CREATE INDEX s_engagement_conflict ON s_engagements(conflict_id);
CREATE TABLE s_engagement_artifacts (
 engagement_id TEXT NOT NULL REFERENCES s_engagements(id),
 kind TEXT NOT NULL CHECK(kind IN ('signed','certificate')),
 size INTEGER NOT NULL,
 sha256 TEXT NOT NULL,
 content_base64 TEXT NOT NULL,
 PRIMARY KEY(engagement_id,kind)
);
