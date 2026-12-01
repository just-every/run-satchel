-- Scan receipts are local to the firm installation. Original provenance stays immutable.
CREATE TABLE s_document_scan_receipts (
 document_id TEXT NOT NULL,
 version INTEGER NOT NULL,
 object_key TEXT NOT NULL,
 sha256 TEXT NOT NULL,
 attempt_id TEXT NOT NULL,
 lease_until TEXT NOT NULL,
 verdict TEXT CHECK(verdict IN ('clean','flagged','failed')),
 PRIMARY KEY(document_id,version),
 FOREIGN KEY(document_id,version) REFERENCES s_document_r2_versions(document_id,version)
);
