CREATE TABLE s_expense_markup_approvals (
 id TEXT PRIMARY KEY,
 entry_id TEXT NOT NULL REFERENCES s_expense_details(entry_id),
 matter_id TEXT NOT NULL REFERENCES s_matters(id),
 entry_revision TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version > 0),
 rate_bps INTEGER NOT NULL CHECK(rate_bps BETWEEN 0 AND 10000),
 cost_cents INTEGER NOT NULL CHECK(cost_cents >= 0),
 markup_cents INTEGER NOT NULL CHECK(markup_cents >= 0),
 reference TEXT NOT NULL,
 approved_by TEXT NOT NULL,
 approved_at TEXT NOT NULL,
 UNIQUE(entry_id,entry_revision,version)
);
CREATE TRIGGER s_expense_markup_immutable_update BEFORE UPDATE ON s_expense_markup_approvals
 BEGIN SELECT RAISE(ABORT,'expense markup approvals are immutable'); END;
CREATE TRIGGER s_expense_markup_immutable_delete BEFORE DELETE ON s_expense_markup_approvals
 BEGIN SELECT RAISE(ABORT,'expense markup approvals are immutable'); END;
