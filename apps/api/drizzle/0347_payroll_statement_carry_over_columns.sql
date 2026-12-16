-- C3 / S13-1: Persist Labor Code RF Art. 137 deferral and the negative carry-over
-- debt on closed payroll statements (doctor_payroll_statements).
--
-- Before this migration only net_payout_kopecks = signedNetBalanceKop was stored.
-- The next period re-lifted the whole signed negative balance as prior debt, so the
-- deduction already applied in the closed period (penalties_total_kopecks) was
-- deducted a second time. Both columns are canonical bigint kopecks (no *Rub).
-- Legacy rows keep the DEFAULT 0: for them the debt chain restarts from real data
-- instead of re-lifting the previously double-counted signed balance.

ALTER TABLE doctor_payroll_statements
	ADD COLUMN IF NOT EXISTS labor_code_137_deferred_kop BIGINT NOT NULL DEFAULT 0;

ALTER TABLE doctor_payroll_statements
	ADD COLUMN IF NOT EXISTS negative_carry_over_kop BIGINT NOT NULL DEFAULT 0;
