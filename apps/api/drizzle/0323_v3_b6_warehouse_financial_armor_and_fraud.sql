-- Migration 0323: Horizon V3-B6 — Native PG18 Analytics Warehouse, Financial Armor & Clinic Fraud Detection Engine
-- Strictly idempotent DDL with ENABLE + FORCE ROW LEVEL SECURITY, tenant_isolation policies, and dente_rls_tester grants.

CREATE TABLE IF NOT EXISTS analytics_daily_facts (
	id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
	organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
	clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
	fact_date DATE NOT NULL,
	doctor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
	gross_revenue_kopecks BIGINT NOT NULL DEFAULT 0,
	net_revenue_kopecks BIGINT NOT NULL DEFAULT 0,
	cash_collected_kopecks BIGINT NOT NULL DEFAULT 0,
	card_collected_kopecks BIGINT NOT NULL DEFAULT 0,
	sbp_collected_kopecks BIGINT NOT NULL DEFAULT 0,
	refunds_kopecks BIGINT NOT NULL DEFAULT 0,
	discounts_kopecks BIGINT NOT NULL DEFAULT 0,
	cogs_materials_kopecks BIGINT NOT NULL DEFAULT 0,
	doctor_payroll_kopecks BIGINT NOT NULL DEFAULT 0,
	lab_cost_kopecks BIGINT NOT NULL DEFAULT 0,
	visits_completed INTEGER NOT NULL DEFAULT 0,
	visits_no_show INTEGER NOT NULL DEFAULT 0,
	new_patients_count INTEGER NOT NULL DEFAULT 0,
	returning_patients_count INTEGER NOT NULL DEFAULT 0,
	chair_minutes_occupied INTEGER NOT NULL DEFAULT 0,
	chair_minutes_available INTEGER NOT NULL DEFAULT 0,
	updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	CONSTRAINT uq_analytics_daily_facts_grain UNIQUE NULLS NOT DISTINCT (organization_id, clinic_id, fact_date, doctor_user_id)
);

CREATE INDEX IF NOT EXISTS idx_analytics_daily_facts_org_date
	ON analytics_daily_facts (organization_id, fact_date DESC);

CREATE INDEX IF NOT EXISTS idx_analytics_daily_facts_org_clinic_date
	ON analytics_daily_facts (organization_id, clinic_id, fact_date DESC);

ALTER TABLE analytics_daily_facts ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics_daily_facts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON analytics_daily_facts;
CREATE POLICY tenant_isolation ON analytics_daily_facts
	USING (
		current_setting('app.rls_superuser_bypass', true) = '1'
		OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);

CREATE TABLE IF NOT EXISTS accounting_adjustment_notes (
	id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
	organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
	note_number VARCHAR(40) NOT NULL,
	note_kind TEXT NOT NULL CHECK (note_kind IN ('debit_note', 'credit_note')),
	target_closed_period_ym VARCHAR(7) NOT NULL CHECK (target_closed_period_ym ~ '^\d{4}-\d{2}$'),
	posting_open_period_ym VARCHAR(7) NOT NULL CHECK (posting_open_period_ym ~ '^\d{4}-\d{2}$'),
	reference_entity_type TEXT NOT NULL CHECK (reference_entity_type IN ('payment', 'invoice', 'lab_settlement_act', 'payroll_statement', 'dms_registry', 'expense')),
	reference_entity_id UUID NOT NULL,
	signed_delta_kopecks BIGINT NOT NULL CHECK (signed_delta_kopecks <> 0),
	reason TEXT NOT NULL,
	resulting_cash_operation_id UUID REFERENCES cash_operations(id) ON DELETE RESTRICT,
	approved_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	CONSTRAINT chk_accounting_adjustment_notes_period_order CHECK (posting_open_period_ym > target_closed_period_ym),
	CONSTRAINT uq_accounting_adjustment_notes_org_number UNIQUE (organization_id, note_number)
);

CREATE INDEX IF NOT EXISTS idx_accounting_adjustment_notes_org_periods
	ON accounting_adjustment_notes (organization_id, posting_open_period_ym DESC, target_closed_period_ym DESC);

ALTER TABLE accounting_adjustment_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounting_adjustment_notes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON accounting_adjustment_notes;
CREATE POLICY tenant_isolation ON accounting_adjustment_notes
	USING (
		current_setting('app.rls_superuser_bypass', true) = '1'
		OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);

CREATE TABLE IF NOT EXISTS cash_shift_handover_discrepancies (
	id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
	organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
	cash_shift_id UUID NOT NULL REFERENCES cash_box_shifts(id) ON DELETE CASCADE,
	cash_box_id UUID NOT NULL REFERENCES cash_boxes(id) ON DELETE RESTRICT,
	expected_cash_kopecks BIGINT NOT NULL,
	counted_cash_kopecks BIGINT NOT NULL,
	delta_kopecks BIGINT NOT NULL CHECK (delta_kopecks = counted_cash_kopecks - expected_cash_kopecks AND delta_kopecks <> 0),
	adjusting_cash_operation_id UUID NOT NULL REFERENCES cash_operations(id) ON DELETE RESTRICT,
	resolution_mode TEXT NOT NULL DEFAULT 'pending_review' CHECK (resolution_mode IN ('pending_review', 'writeoff_clinic', 'staff_liability', 'found_next_shift')),
	outgoing_cashier_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
	incoming_cashier_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
	comment TEXT,
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	CONSTRAINT uq_cash_shift_handover_discrepancies_shift UNIQUE (organization_id, cash_shift_id)
);

CREATE INDEX IF NOT EXISTS idx_cash_shift_handover_discrepancies_org_created
	ON cash_shift_handover_discrepancies (organization_id, created_at DESC);

ALTER TABLE cash_shift_handover_discrepancies ENABLE ROW LEVEL SECURITY;
ALTER TABLE cash_shift_handover_discrepancies FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON cash_shift_handover_discrepancies;
CREATE POLICY tenant_isolation ON cash_shift_handover_discrepancies
	USING (
		current_setting('app.rls_superuser_bypass', true) = '1'
		OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);

CREATE TABLE IF NOT EXISTS acquiring_shift_reconciliations (
	id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
	organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
	cash_shift_id UUID REFERENCES cash_box_shifts(id) ON DELETE SET NULL,
	provider TEXT NOT NULL CHECK (provider IN ('sberbank', 'tbank', 'sbp', 'manual_csv', 'other')),
	reconciliation_date DATE NOT NULL,
	crm_card_total_kopecks BIGINT NOT NULL DEFAULT 0,
	terminal_total_kopecks BIGINT NOT NULL DEFAULT 0,
	delta_kopecks BIGINT NOT NULL DEFAULT 0,
	matched_count INTEGER NOT NULL DEFAULT 0,
	unmatched_terminal_count INTEGER NOT NULL DEFAULT 0,
	unmatched_crm_count INTEGER NOT NULL DEFAULT 0,
	status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('matched', 'discrepancy_detected', 'resolved', 'pending')),
	raw_zreport_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_acquiring_shift_reconciliations_org_date
	ON acquiring_shift_reconciliations (organization_id, reconciliation_date DESC, status);

ALTER TABLE acquiring_shift_reconciliations ENABLE ROW LEVEL SECURITY;
ALTER TABLE acquiring_shift_reconciliations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON acquiring_shift_reconciliations;
CREATE POLICY tenant_isolation ON acquiring_shift_reconciliations
	USING (
		current_setting('app.rls_superuser_bypass', true) = '1'
		OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);

CREATE TABLE IF NOT EXISTS acquiring_reconciliation_items (
	id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
	organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
	reconciliation_id UUID NOT NULL REFERENCES acquiring_shift_reconciliations(id) ON DELETE CASCADE,
	match_status TEXT NOT NULL CHECK (match_status IN ('matched', 'terminal_only_unrecorded_in_crm', 'crm_only_missing_on_terminal', 'amount_mismatch')),
	payment_id UUID REFERENCES payments(id) ON DELETE SET NULL,
	external_rrn VARCHAR(64),
	external_transaction_id VARCHAR(128),
	sbp_operation_id VARCHAR(128),
	crm_amount_kopecks BIGINT,
	terminal_amount_kopecks BIGINT,
	transacted_at TIMESTAMPTZ,
	resolution_note TEXT,
	resolved_at TIMESTAMPTZ,
	resolved_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_acquiring_reconciliation_items_recon_status
	ON acquiring_reconciliation_items (organization_id, reconciliation_id, match_status);

ALTER TABLE acquiring_reconciliation_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE acquiring_reconciliation_items FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON acquiring_reconciliation_items;
CREATE POLICY tenant_isolation ON acquiring_reconciliation_items
	USING (
		current_setting('app.rls_superuser_bypass', true) = '1'
		OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);

CREATE TABLE IF NOT EXISTS clinic_anomaly_alerts (
	id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
	organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
	clinic_id UUID REFERENCES clinics(id) ON DELETE SET NULL,
	rule_code TEXT NOT NULL CHECK (rule_code IN (
		'ghost_visit_with_clinical_trace',
		'completed_visit_zero_billing',
		'cash_refund_spike',
		'unattributed_implant_writeoff',
		'off_hours_financial_mutation',
		'ledger_drift_detected',
		'price_override_abuse',
		'shift_cash_discrepancy',
		'acquiring_zreport_mismatch'
	)),
	severity TEXT NOT NULL CHECK (severity IN ('medium', 'high', 'critical')),
	entity_type TEXT NOT NULL,
	entity_id UUID,
	actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
	estimated_exposure_kopecks BIGINT NOT NULL DEFAULT 0,
	evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
	status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved', 'false_positive')),
	resolution_note TEXT,
	resolved_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
	resolved_at TIMESTAMPTZ,
	dedupe_key VARCHAR(160) NOT NULL,
	detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	CONSTRAINT uq_clinic_anomaly_alerts_org_dedupe UNIQUE (organization_id, dedupe_key)
);

CREATE INDEX IF NOT EXISTS idx_clinic_anomaly_alerts_org_status_detected
	ON clinic_anomaly_alerts (organization_id, status, severity, detected_at DESC);

ALTER TABLE clinic_anomaly_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinic_anomaly_alerts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON clinic_anomaly_alerts;
CREATE POLICY tenant_isolation ON clinic_anomaly_alerts
	USING (
		current_setting('app.rls_superuser_bypass', true) = '1'
		OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);

DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
		GRANT SELECT, INSERT, UPDATE, DELETE ON
			analytics_daily_facts,
			accounting_adjustment_notes,
			cash_shift_handover_discrepancies,
			acquiring_shift_reconciliations,
			acquiring_reconciliation_items,
			clinic_anomaly_alerts
		TO dente_rls_tester;
	END IF;
END
$$;
