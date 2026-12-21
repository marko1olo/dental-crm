-- S11-01 / S11-02 / S11-03 / S11-04 forward RLS remediation.
--
-- Commits 5a8ce70c3f and 1cd3abc8fa edited already-applied migrations
-- (0000_canonical_baseline.sql, 0323_v3_b6_warehouse_financial_armor_and_fraud.sql,
-- 0327_v2_v5_clinical_ai_brain_and_undo_ledger.sql) in place. Every database
-- provisioned before those commits kept the stale, defective policies on 22 tables.
--
-- This migration idempotently reapplies the exact canonical policies on all 22 tables
-- (guarded by to_regclass so it is safe on both full and partial schemas):
--   - S11-01 + S11-02 (6 tables): COALESCE(current_organization_id, current_tenant)
--     in both USING and explicit WITH CHECK:
--       clinic_hardware_devices, medflex_doctor_mappings, medflex_integrations,
--       medflex_webhook_logs, radiology_ai_findings, radiology_ai_reports
--   - S11-02 (2 tables): explicit WITH CHECK mirroring USING:
--       outpatient_verifications, patient_archive_reasons
--   - S11-03 (8 tables): strip app.superuser_bypass escape from WITH CHECK while
--     preserving read bypass in USING (idempotency_keys stays AS RESTRICTIVE on clinic_id):
--       dente_telegram_account_configs, idempotency_keys, procedure_material_rules,
--       system_background_jobs, doctor_clinical_style_profiles, radiology_ai_feedback,
--       ai_action_undo_ledger, visit_ambient_evidence
--   - S11-04 (6 tables from 0323): replace dead app.rls_superuser_bypass = '1' with
--     canonical app.superuser_bypass = 'on' in USING while keeping tenant-only WITH CHECK:
--       analytics_daily_facts, accounting_adjustment_notes,
--       cash_shift_handover_discrepancies, acquiring_shift_reconciliations,
--       acquiring_reconciliation_items, clinic_anomaly_alerts

DO $$
BEGIN
	-- S11-01 + S11-02 (6 tables from 0000_canonical_baseline.sql)
	IF to_regclass('public.clinic_hardware_devices') IS NOT NULL THEN
		ALTER TABLE "public"."clinic_hardware_devices" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."clinic_hardware_devices" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."clinic_hardware_devices";
		CREATE POLICY "tenant_isolation" ON "public"."clinic_hardware_devices"
			USING ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid))
			WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));
	END IF;

	IF to_regclass('public.medflex_doctor_mappings') IS NOT NULL THEN
		ALTER TABLE "public"."medflex_doctor_mappings" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."medflex_doctor_mappings" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."medflex_doctor_mappings";
		CREATE POLICY "tenant_isolation" ON "public"."medflex_doctor_mappings"
			USING ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid))
			WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));
	END IF;

	IF to_regclass('public.medflex_integrations') IS NOT NULL THEN
		ALTER TABLE "public"."medflex_integrations" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."medflex_integrations" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."medflex_integrations";
		CREATE POLICY "tenant_isolation" ON "public"."medflex_integrations"
			USING ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid))
			WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));
	END IF;

	IF to_regclass('public.medflex_webhook_logs') IS NOT NULL THEN
		ALTER TABLE "public"."medflex_webhook_logs" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."medflex_webhook_logs" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."medflex_webhook_logs";
		CREATE POLICY "tenant_isolation" ON "public"."medflex_webhook_logs"
			USING ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid))
			WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));
	END IF;

	IF to_regclass('public.radiology_ai_findings') IS NOT NULL THEN
		ALTER TABLE "public"."radiology_ai_findings" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."radiology_ai_findings" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."radiology_ai_findings";
		CREATE POLICY "tenant_isolation" ON "public"."radiology_ai_findings"
			USING ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid))
			WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));
	END IF;

	IF to_regclass('public.radiology_ai_reports') IS NOT NULL THEN
		ALTER TABLE "public"."radiology_ai_reports" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."radiology_ai_reports" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."radiology_ai_reports";
		CREATE POLICY "tenant_isolation" ON "public"."radiology_ai_reports"
			USING ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid))
			WITH CHECK ((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid));
	END IF;

	-- S11-02 (2 tables from 0000_canonical_baseline.sql)
	IF to_regclass('public.outpatient_verifications') IS NOT NULL THEN
		ALTER TABLE "public"."outpatient_verifications" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."outpatient_verifications" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."outpatient_verifications";
		CREATE POLICY "tenant_isolation" ON "public"."outpatient_verifications"
			USING ((current_setting('app.current_tenant'::text, true) = (organization_id)::text))
			WITH CHECK ((current_setting('app.current_tenant'::text, true) = (organization_id)::text));
	END IF;

	IF to_regclass('public.patient_archive_reasons') IS NOT NULL THEN
		ALTER TABLE "public"."patient_archive_reasons" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."patient_archive_reasons" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."patient_archive_reasons";
		CREATE POLICY "tenant_isolation" ON "public"."patient_archive_reasons"
			USING ((current_setting('app.current_tenant'::text, true) = (organization_id)::text))
			WITH CHECK ((current_setting('app.current_tenant'::text, true) = (organization_id)::text));
	END IF;

	-- S11-03 (4 tables from 0000_canonical_baseline.sql)
	IF to_regclass('public.dente_telegram_account_configs') IS NOT NULL THEN
		ALTER TABLE "public"."dente_telegram_account_configs" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."dente_telegram_account_configs" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."dente_telegram_account_configs";
		CREATE POLICY "tenant_isolation" ON "public"."dente_telegram_account_configs"
			USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)))
			WITH CHECK (((organization_id = (COALESCE(NULLIF(current_setting('app.current_organization_id'::text, true), ''::text), NULLIF(current_setting('app.current_tenant'::text, true), ''::text)))::uuid)));
	END IF;

	IF to_regclass('public.idempotency_keys') IS NOT NULL THEN
		ALTER TABLE "public"."idempotency_keys" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."idempotency_keys" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "idempotency_keys_tenant_isolation" ON "public"."idempotency_keys";
		CREATE POLICY "idempotency_keys_tenant_isolation" ON "public"."idempotency_keys" AS RESTRICTIVE
			USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (clinic_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
			WITH CHECK (((clinic_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)));
	END IF;

	IF to_regclass('public.procedure_material_rules') IS NOT NULL THEN
		ALTER TABLE "public"."procedure_material_rules" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."procedure_material_rules" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."procedure_material_rules";
		CREATE POLICY "tenant_isolation" ON "public"."procedure_material_rules"
			USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id IS NULL) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
			WITH CHECK (((organization_id IS NULL) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)));
	END IF;

	IF to_regclass('public.system_background_jobs') IS NOT NULL THEN
		ALTER TABLE "public"."system_background_jobs" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."system_background_jobs" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."system_background_jobs";
		CREATE POLICY "tenant_isolation" ON "public"."system_background_jobs"
			USING (((current_setting('app.superuser_bypass'::text, true) = 'on'::text) OR (organization_id IS NULL) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)))
			WITH CHECK (((organization_id IS NULL) OR (organization_id = (NULLIF(current_setting('app.current_tenant'::text, true), ''::text))::uuid)));
	END IF;

	-- S11-03 (4 tables from 0327_v2_v5_clinical_ai_brain_and_undo_ledger.sql)
	IF to_regclass('public.doctor_clinical_style_profiles') IS NOT NULL THEN
		ALTER TABLE "public"."doctor_clinical_style_profiles" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."doctor_clinical_style_profiles" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."doctor_clinical_style_profiles";
		CREATE POLICY "tenant_isolation" ON "public"."doctor_clinical_style_profiles"
			USING (
				current_setting('app.superuser_bypass', true) = 'on'
				OR (
					NULLIF(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
					AND "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
				)
			)
			WITH CHECK (
				(
					NULLIF(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
					AND "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
				)
			);
	END IF;

	IF to_regclass('public.radiology_ai_feedback') IS NOT NULL THEN
		ALTER TABLE "public"."radiology_ai_feedback" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."radiology_ai_feedback" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."radiology_ai_feedback";
		CREATE POLICY "tenant_isolation" ON "public"."radiology_ai_feedback"
			USING (
				current_setting('app.superuser_bypass', true) = 'on'
				OR (
					NULLIF(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
					AND "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
				)
			)
			WITH CHECK (
				(
					NULLIF(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
					AND "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
				)
			);
	END IF;

	IF to_regclass('public.ai_action_undo_ledger') IS NOT NULL THEN
		ALTER TABLE "public"."ai_action_undo_ledger" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."ai_action_undo_ledger" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."ai_action_undo_ledger";
		CREATE POLICY "tenant_isolation" ON "public"."ai_action_undo_ledger"
			USING (
				current_setting('app.superuser_bypass', true) = 'on'
				OR (
					NULLIF(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
					AND "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
				)
			)
			WITH CHECK (
				(
					NULLIF(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
					AND "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
				)
			);
	END IF;

	IF to_regclass('public.visit_ambient_evidence') IS NOT NULL THEN
		ALTER TABLE "public"."visit_ambient_evidence" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."visit_ambient_evidence" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."visit_ambient_evidence";
		CREATE POLICY "tenant_isolation" ON "public"."visit_ambient_evidence"
			USING (
				current_setting('app.superuser_bypass', true) = 'on'
				OR (
					NULLIF(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
					AND "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
				)
			)
			WITH CHECK (
				(
					NULLIF(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
					AND "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
				)
			);
	END IF;

	-- S11-04 (6 tables from 0323_v3_b6_warehouse_financial_armor_and_fraud.sql)
	IF to_regclass('public.analytics_daily_facts') IS NOT NULL THEN
		ALTER TABLE "public"."analytics_daily_facts" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."analytics_daily_facts" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."analytics_daily_facts";
		CREATE POLICY "tenant_isolation" ON "public"."analytics_daily_facts"
			USING (
				current_setting('app.superuser_bypass', true) = 'on'
				OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
			)
			WITH CHECK (
				organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
			);
	END IF;

	IF to_regclass('public.accounting_adjustment_notes') IS NOT NULL THEN
		ALTER TABLE "public"."accounting_adjustment_notes" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."accounting_adjustment_notes" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."accounting_adjustment_notes";
		CREATE POLICY "tenant_isolation" ON "public"."accounting_adjustment_notes"
			USING (
				current_setting('app.superuser_bypass', true) = 'on'
				OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
			)
			WITH CHECK (
				organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
			);
	END IF;

	IF to_regclass('public.cash_shift_handover_discrepancies') IS NOT NULL THEN
		ALTER TABLE "public"."cash_shift_handover_discrepancies" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."cash_shift_handover_discrepancies" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."cash_shift_handover_discrepancies";
		CREATE POLICY "tenant_isolation" ON "public"."cash_shift_handover_discrepancies"
			USING (
				current_setting('app.superuser_bypass', true) = 'on'
				OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
			)
			WITH CHECK (
				organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
			);
	END IF;

	IF to_regclass('public.acquiring_shift_reconciliations') IS NOT NULL THEN
		ALTER TABLE "public"."acquiring_shift_reconciliations" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."acquiring_shift_reconciliations" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."acquiring_shift_reconciliations";
		CREATE POLICY "tenant_isolation" ON "public"."acquiring_shift_reconciliations"
			USING (
				current_setting('app.superuser_bypass', true) = 'on'
				OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
			)
			WITH CHECK (
				organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
			);
	END IF;

	IF to_regclass('public.acquiring_reconciliation_items') IS NOT NULL THEN
		ALTER TABLE "public"."acquiring_reconciliation_items" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."acquiring_reconciliation_items" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."acquiring_reconciliation_items";
		CREATE POLICY "tenant_isolation" ON "public"."acquiring_reconciliation_items"
			USING (
				current_setting('app.superuser_bypass', true) = 'on'
				OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
			)
			WITH CHECK (
				organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
			);
	END IF;

	IF to_regclass('public.clinic_anomaly_alerts') IS NOT NULL THEN
		ALTER TABLE "public"."clinic_anomaly_alerts" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."clinic_anomaly_alerts" FORCE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "tenant_isolation" ON "public"."clinic_anomaly_alerts";
		CREATE POLICY "tenant_isolation" ON "public"."clinic_anomaly_alerts"
			USING (
				current_setting('app.superuser_bypass', true) = 'on'
				OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
			)
			WITH CHECK (
				organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
			);
	END IF;
END
$$;
