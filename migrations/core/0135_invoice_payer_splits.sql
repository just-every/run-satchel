CREATE TABLE s_invoice_splits (
 bill_id TEXT PRIMARY KEY REFERENCES s_bills(id),
 revision TEXT NOT NULL,
 artifact_digest TEXT NOT NULL,
 mode TEXT NOT NULL CHECK(mode IN('fixed','percentage')),
 shares TEXT NOT NULL CHECK(json_valid(shares) AND json_array_length(shares)=2),
 reference TEXT NOT NULL,
 approved_by TEXT NOT NULL,
 approved_at TEXT NOT NULL
);
CREATE TRIGGER s_invoice_splits_keep_update BEFORE UPDATE ON s_invoice_splits
 BEGIN SELECT RAISE(ABORT,'constraint: invoice payer approvals are immutable'); END;
CREATE TRIGGER s_invoice_splits_keep_delete BEFORE DELETE ON s_invoice_splits
 BEGIN SELECT RAISE(ABORT,'constraint: invoice payer approvals are immutable'); END;
