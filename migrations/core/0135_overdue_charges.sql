ALTER TABLE s_invoice_issue_details ADD COLUMN due_date TEXT;

CREATE TABLE s_payment_profiles (
 sequence INTEGER PRIMARY KEY AUTOINCREMENT,
 id TEXT NOT NULL UNIQUE,
 recorded_matter_id TEXT NOT NULL REFERENCES s_matters(id),
 scope TEXT NOT NULL CHECK(scope IN ('matter','client')),
 scope_key TEXT NOT NULL,
 agreement_reference TEXT NOT NULL,
 signed_date TEXT NOT NULL,
 terms_days INTEGER NOT NULL CHECK(terms_days BETWEEN 0 AND 365),
 grace_days INTEGER NOT NULL CHECK(grace_days BETWEEN 0 AND 365),
 kind TEXT NOT NULL CHECK(kind IN ('none','interest','late_fee')),
 rate_bps INTEGER NOT NULL CHECK(rate_bps BETWEEN 0 AND 10000),
 fee_cents INTEGER NOT NULL CHECK(fee_cents BETWEEN 0 AND 100000000),
 recorded_by TEXT NOT NULL,
 recorded_at TEXT NOT NULL,
 CHECK((kind='none' AND rate_bps=0 AND fee_cents=0)
    OR (kind='interest' AND rate_bps>0 AND fee_cents=0)
    OR (kind='late_fee' AND rate_bps=0 AND fee_cents>0))
);
CREATE INDEX s_payment_profiles_scope ON s_payment_profiles(scope,scope_key,sequence);
CREATE TABLE s_overdue_charge_decisions (
 id TEXT PRIMARY KEY,
 bill_id TEXT NOT NULL REFERENCES s_bills(id),
 bill_revision TEXT NOT NULL,
 profile_id TEXT NOT NULL REFERENCES s_payment_profiles(id),
 kind TEXT NOT NULL CHECK(kind IN ('interest','late_fee')),
 period TEXT NOT NULL,
 as_of TEXT NOT NULL,
 eligible_cents INTEGER NOT NULL CHECK(eligible_cents>0),
 cents INTEGER NOT NULL CHECK(cents>0),
 decision TEXT NOT NULL CHECK(decision IN ('posted','waived')),
 reason TEXT NOT NULL CHECK(length(reason)>0),
 decided_by TEXT NOT NULL,
 decided_operator_id TEXT NOT NULL,
 decided_at TEXT NOT NULL,
 review_id TEXT NOT NULL UNIQUE,
 UNIQUE(bill_id,kind,period)
);
CREATE TRIGGER s_payment_profiles_immutable BEFORE UPDATE ON s_payment_profiles BEGIN SELECT RAISE(ABORT,'constraint: signed payment profiles are immutable'); END;
CREATE TRIGGER s_payment_profiles_retained BEFORE DELETE ON s_payment_profiles BEGIN SELECT RAISE(ABORT,'constraint: signed payment profiles are retained'); END;
CREATE TRIGGER s_overdue_charges_immutable BEFORE UPDATE ON s_overdue_charge_decisions BEGIN SELECT RAISE(ABORT,'constraint: overdue charge history is immutable'); END;
CREATE TRIGGER s_overdue_charges_retained BEFORE DELETE ON s_overdue_charge_decisions BEGIN SELECT RAISE(ABORT,'constraint: overdue charge history is retained'); END;
