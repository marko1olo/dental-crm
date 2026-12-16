-- S03-2 (P1): закрыть дыру изоляции тенантов — 37 мультитенантных таблиц с
-- organization_id без RLS. Контракт rls.ts («fail-closed: запрос к тенантной
-- таблице без withTenantCtx возвращает 0 строк») на них не действовал: запрос
-- без tenant-ctx возвращал ЧУЖИЕ строки. Полный реестр — тест
-- src/db/tests/rlsTenantCoverage.test.ts (красный до этой миграции).
--
-- Паттерн — канонический DO-блок 0328: неразрывная пара ENABLE + FORCE,
-- политика tenant_isolation (USING/WITH CHECK по organization_id =
-- current_setting('app.current_tenant', true) с uuid-валидацией), грант
-- dente_rls_tester для RLS-тестов. Вершина очереди на момент миграции — 0347,
-- вставка задним числом запрещена.

DO $$
DECLARE
	tbl text;
BEGIN
	FOREACH tbl IN ARRAY ARRAY[
		'acquiring_reconcile_batches',
		'acquiring_reconcile_rows',
		'autoclave_import_batches',
		'call_ai_analyses',
		'clinic_mobile_apps',
		'dicom_ae_routes',
		'fiscal_marking_checks',
		'fiscal_saga_jobs',
		'interbranch_clearing_batches',
		'interbranch_clearing_entries',
		'internal_clinical_handoffs',
		'judicial_dossier_exports',
		'medical_record_copy_requests',
		'migration_media_backfill_jobs',
		'migration_media_backfill_queue',
		'migration_revenue_audit_reports',
		'migration_source_merges',
		'offline_conversion_exports',
		'orthodontic_handover_acts',
		'patient_abonement_usages',
		'patient_abonements',
		'payment_execution_sagas',
		'pdn_compliance_profiles',
		'pdn_destruction_acts',
		'pdn_security_incidents',
		'pep_agreements',
		'push_subscriptions',
		'revenue_attribution_events',
		'signing_packets',
		'sync_device_watermarks',
		'tax_deduction_submissions',
		'tax_submission_payment_links',
		'visit_legal_evidence_snapshots',
		'vkk_quality_audits',
		'warranty_checkup_cycles',
		'warranty_claims',
		'workstation_usb_bindings'
	]
	LOOP
		EXECUTE format('ALTER TABLE "public".%I ENABLE ROW LEVEL SECURITY', tbl);
		EXECUTE format('ALTER TABLE "public".%I FORCE ROW LEVEL SECURITY', tbl);
		EXECUTE format('DROP POLICY IF EXISTS "tenant_isolation" ON "public".%I', tbl);
		EXECUTE format(
			$pol$
			CREATE POLICY "tenant_isolation" ON "public".%I
			AS PERMISSIVE FOR ALL TO public
			USING (
				"organization_id" = CASE
					WHEN current_setting('app.current_tenant', true) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
					THEN current_setting('app.current_tenant', true)::uuid
					ELSE NULL::uuid
				END
			)
			WITH CHECK (
				"organization_id" = CASE
					WHEN current_setting('app.current_tenant', true) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
					THEN current_setting('app.current_tenant', true)::uuid
					ELSE NULL::uuid
				END
			)
			$pol$,
			tbl
		);
		IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
			EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON "public".%I TO dente_rls_tester', tbl);
		END IF;
	END LOOP;
END
$$;
