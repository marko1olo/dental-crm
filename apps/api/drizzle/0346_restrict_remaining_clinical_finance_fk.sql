-- H-54 / W15: Harden remaining clinical, financial, legal, inventory, lab,
-- imaging, and audit foreign keys from ON DELETE CASCADE to ON DELETE RESTRICT.
-- Idempotent across re-runs: discovers live pg_constraint names dynamically,
-- updates only constraints not yet at confdeltype = 'r' (RESTRICT), and
-- preserves existing ON UPDATE behavior and deferrability.

DO $$
DECLARE
	v_rec RECORD;
	v_on_update_sql TEXT;
	v_defer_sql TEXT;
BEGIN
	FOR v_rec IN
		WITH target_fks(tbl, col) AS (
			VALUES
				('accounting_adjustment_notes', 'organization_id'),
				('acquiring_reconciliation_items', 'organization_id'),
				('acquiring_reconciliation_items', 'reconciliation_id'),
				('acquiring_shift_reconciliations', 'organization_id'),
				('agent_scheduled_tasks', 'organization_id'),
				('agent_scheduled_tasks', 'owner_user_id'),
				('ai_action_undo_ledger', 'organization_id'),
				('ai_usage_ledger', 'organization_id'),
				('autoclave_import_batches', 'organization_id'),
				('autopilot_sequences', 'organization_id'),
				('autopilot_sequences', 'patient_id'),
				('bank_statement_transactions', 'organization_id'),
				('bank_statement_transactions', 'statement_id'),
				('bank_statements', 'organization_id'),
				('booking_channel_connections', 'clinic_id'),
				('booking_channel_connections', 'organization_id'),
				('branch_stock_transfer_items', 'organization_id'),
				('branch_stock_transfer_items', 'transfer_id'),
				('branch_stock_transfers', 'organization_id'),
				('call_ai_analyses', 'communication_event_id'),
				('cash_box_shifts', 'cash_box_id'),
				('cash_box_shifts', 'organization_id'),
				('cash_boxes', 'organization_id'),
				('cash_expense_reasons', 'organization_id'),
				('cash_operations', 'cash_box_id'),
				('cash_operations', 'organization_id'),
				('cash_shift_handover_discrepancies', 'cash_shift_id'),
				('cash_shift_handover_discrepancies', 'organization_id'),
				('cbct_multi_implant_plans', 'imaging_study_id'),
				('cbct_multi_implant_plans', 'organization_id'),
				('cbct_sinus_gbr_assessments', 'imaging_study_id'),
				('cbct_sinus_gbr_assessments', 'organization_id'),
				('cbct_stl_registrations', 'imaging_study_id'),
				('cbct_stl_registrations', 'organization_id'),
				('cbct_surgical_guide_exports', 'imaging_study_id'),
				('cbct_surgical_guide_exports', 'organization_id'),
				('ceph_analyses', 'organization_id'),
				('ceph_analyses', 'patient_id'),
				('clinic_anomaly_alerts', 'organization_id'),
				('clinic_mobile_apps', 'organization_id'),
				('clinic_service_price_overrides', 'clinic_id'),
				('clinic_service_price_overrides', 'organization_id'),
				('clinic_service_price_overrides', 'service_id'),
				('commerceml_exported_packages', 'organization_id'),
				('commerceml_sync_journal', 'organization_id'),
				('corporate_contract_members', 'contract_id'),
				('corporate_contract_members', 'organization_id'),
				('corporate_contract_members', 'patient_id'),
				('corporate_service_contracts', 'organization_id'),
				('crm_lead_stage_history', 'lead_id'),
				('crm_lead_stage_history', 'organization_id'),
				('cross_org_emr_consents', 'organization_id'),
				('cross_org_emr_consents', 'patient_id'),
				('cross_org_emr_consents', 'target_organization_id'),
				('currency_exchange_snapshots', 'organization_id'),
				('dental_lab_partners', 'organization_id'),
				('dicom_ae_routes', 'organization_id'),
				('dlp_clinic_policies', 'organization_id'),
				('dlp_exfiltration_incidents', 'actor_user_id'),
				('dlp_exfiltration_incidents', 'organization_id'),
				('dlp_export_approvals', 'organization_id'),
				('dlp_export_approvals', 'owner_user_id'),
				('dlp_phone_reveal_logs', 'actor_user_id'),
				('dlp_phone_reveal_logs', 'organization_id'),
				('dlp_phone_reveal_logs', 'patient_id'),
				('dms_billing_registries', 'organization_id'),
				('dms_coverage_rules', 'guarantee_letter_id'),
				('dms_coverage_rules', 'organization_id'),
				('dms_registry_items', 'organization_id'),
				('dms_registry_items', 'registry_id'),
				('doctor_payroll_statements', 'doctor_id'),
				('doctor_payroll_statements', 'organization_id'),
				('dr_restore_drill_runs', 'organization_id'),
				('dsd_aesthetic_designs', 'organization_id'),
				('dsd_aesthetic_designs', 'patient_id'),
				('external_booking_links', 'appointment_id'),
				('external_booking_links', 'organization_id'),
				('fiscal_marking_checks', 'organization_id'),
				('fleet_nodes', 'organization_id'),
				('franchise_network_links', 'franchisee_organization_id'),
				('franchise_network_links', 'hq_organization_id'),
				('gnatho_tmj_assessments', 'organization_id'),
				('gnatho_tmj_assessments', 'patient_id'),
				('imaging_annotations', 'series_id'),
				('imaging_annotations', 'study_id'),
				('imaging_instances', 'series_id'),
				('imaging_series', 'study_id'),
				('implant_osseointegration_checkpoints', 'organization_id'),
				('implant_osseointegration_checkpoints', 'passport_id'),
				('installment_contracts', 'organization_id'),
				('installment_contracts', 'patient_id'),
				('installment_tranches', 'contract_id'),
				('installment_tranches', 'organization_id'),
				('inter_branch_clearing_entries', 'organization_id'),
				('internal_clinical_handoffs', 'from_doctor_id'),
				('internal_clinical_handoffs', 'patient_id'),
				('intraoral_scan_sessions', 'organization_id'),
				('intraoral_scan_sessions', 'patient_id'),
				('inventory_suppliers', 'organization_id'),
				('judicial_dossier_exports', 'organization_id'),
				('judicial_dossier_exports', 'patient_id'),
				('lab_order_revisions', 'lab_order_id'),
				('lab_order_revisions', 'organization_id'),
				('lab_partner_access_tokens', 'lab_partner_id'),
				('lab_partner_access_tokens', 'organization_id'),
				('lab_settlement_acts', 'organization_id'),
				('medical_record_copy_requests', 'organization_id'),
				('medical_record_copy_requests', 'patient_id'),
				('migration_media_backfill_jobs', 'bundle_id'),
				('migration_media_backfill_jobs', 'organization_id'),
				('migration_reconciliations', 'run_id'),
				('migration_revenue_audit_reports', 'bundle_id'),
				('migration_revenue_audit_reports', 'organization_id'),
				('migration_source_merges', 'organization_id'),
				('migration_source_merges', 'primary_bundle_id'),
				('migration_source_merges', 'secondary_bundle_id'),
				('nps_feedback_responses', 'organization_id'),
				('offline_conversion_exports', 'payment_id'),
				('organization_api_keys', 'organization_id'),
				('organization_subscriptions', 'organization_id'),
				('ortho_activation_logs', 'course_id'),
				('ortho_activation_logs', 'organization_id'),
				('ortho_activation_logs', 'patient_id'),
				('ortho_course_milestones', 'course_id'),
				('ortho_course_milestones', 'organization_id'),
				('ortho_timelapse_exports', 'organization_id'),
				('ortho_timelapse_exports', 'patient_id'),
				('ortho_treatment_courses', 'organization_id'),
				('ortho_treatment_courses', 'patient_id'),
				('orthodontic_handover_acts', 'course_id'),
				('orthodontic_handover_acts', 'organization_id'),
				('orthodontic_handover_acts', 'patient_id'),
				('outbound_webhook_deliveries', 'organization_id'),
				('outbound_webhook_deliveries', 'subscription_id'),
				('outbound_webhook_subscriptions', 'organization_id'),
				('patient_abonement_usages', 'abonement_id'),
				('patient_abonement_usages', 'patient_id'),
				('patient_abonements', 'patient_id'),
				('patient_aligner_home_checkins', 'organization_id'),
				('patient_aligner_home_checkins', 'patient_id'),
				('patient_archive_reasons', 'organization_id'),
				('patient_duplicate_decisions', 'left_patient_id'),
				('patient_duplicate_decisions', 'right_patient_id'),
				('patient_implant_passports', 'organization_id'),
				('patient_implant_passports', 'patient_id'),
				('payment_execution_sagas', 'organization_id'),
				('payment_execution_sagas', 'patient_id'),
				('pdn_compliance_profiles', 'organization_id'),
				('pdn_destruction_acts', 'organization_id'),
				('pdn_security_incidents', 'organization_id'),
				('pep_agreements', 'organization_id'),
				('pep_agreements', 'patient_id'),
				('periodontogram_sites', 'snapshot_id'),
				('periodontogram_sites', 'tooth_id'),
				('periodontogram_snapshots', 'organization_id'),
				('periodontogram_snapshots', 'patient_id'),
				('periodontogram_teeth', 'snapshot_id'),
				('procedure_tech_card_items', 'inventory_item_id'),
				('procedure_tech_card_items', 'tech_card_id'),
				('procedure_tech_cards', 'organization_id'),
				('procedure_tech_cards', 'service_id'),
				('purchase_order_items', 'organization_id'),
				('purchase_order_items', 'purchase_order_id'),
				('purchase_orders', 'organization_id'),
				('radiology_ai_feedback', 'imaging_study_id'),
				('radiology_ai_feedback', 'organization_id'),
				('revenue_attribution_events', 'patient_id'),
				('revenue_attribution_events', 'payment_id'),
				('settings_audit_log', 'organization_id'),
				('signing_packets', 'organization_id'),
				('signing_packets', 'patient_id'),
				('stock_batches', 'inventory_item_id'),
				('stock_batches', 'organization_id'),
				('supplier_sku_mappings', 'inventory_item_id'),
				('supplier_sku_mappings', 'organization_id'),
				('supplier_sku_mappings', 'supplier_id'),
				('tax_deduction_submissions', 'organization_id'),
				('tax_deduction_submissions', 'patient_id'),
				('tax_submission_payment_links', 'organization_id'),
				('tax_submission_payment_links', 'submission_id'),
				('treatment_consumable_deductions', 'organization_id'),
				('treatment_consumables', 'inventory_item_id'),
				('treatment_consumables', 'organization_id'),
				('treatment_plan_items_new', 'plan_id'),
				('treatment_plan_stages', 'plan_id'),
				('visit_ambient_evidence', 'organization_id'),
				('visit_ambient_evidence', 'visit_id'),
				('visit_legal_evidence_snapshots', 'organization_id'),
				('visit_legal_evidence_snapshots', 'patient_id'),
				('visit_legal_evidence_snapshots', 'visit_id'),
				('visit_unit_economics', 'organization_id'),
				('visit_unit_economics', 'visit_id'),
				('vkk_quality_audits', 'organization_id'),
				('waitlist_slot_offer_claims', 'organization_id'),
				('waitlist_slot_offers', 'organization_id'),
				('warehouses', 'organization_id'),
				('warranty_certificates', 'organization_id'),
				('warranty_certificates', 'patient_id'),
				('warranty_checkup_cycles', 'organization_id'),
				('warranty_checkup_cycles', 'patient_id'),
				('warranty_checkup_cycles', 'warranty_certificate_id'),
				('warranty_claims', 'organization_id'),
				('warranty_claims', 'patient_id')
		)
		SELECT
			c.conname,
			c.conrelid::regclass AS table_reg,
			att.attname AS col_name,
			c.confrelid::regclass AS ref_table_reg,
			ref_att.attname AS ref_col_name,
			c.confupdtype,
			c.confdeltype,
			c.condeferrable,
			c.condeferred
		FROM target_fks tf
		JOIN pg_class cl
			ON cl.relname = tf.tbl
			AND cl.relnamespace = 'public'::regnamespace
			AND cl.relkind = 'r'
		JOIN pg_attribute att
			ON att.attrelid = cl.oid
			AND att.attname = tf.col
			AND NOT att.attisdropped
		JOIN pg_constraint c
			ON c.conrelid = cl.oid
			AND c.contype = 'f'
			AND array_length(c.conkey, 1) = 1
			AND c.conkey[1] = att.attnum
		JOIN pg_attribute ref_att
			ON ref_att.attrelid = c.confrelid
			AND ref_att.attnum = c.confkey[1]
		WHERE c.confdeltype <> 'r'
	LOOP
		v_on_update_sql := CASE v_rec.confupdtype
			WHEN 'c' THEN ' ON UPDATE CASCADE'
			WHEN 'r' THEN ' ON UPDATE RESTRICT'
			WHEN 'n' THEN ' ON UPDATE SET NULL'
			WHEN 'd' THEN ' ON UPDATE SET DEFAULT'
			ELSE ''
		END;

		v_defer_sql := CASE
			WHEN v_rec.condeferrable AND v_rec.condeferred THEN ' DEFERRABLE INITIALLY DEFERRED'
			WHEN v_rec.condeferrable THEN ' DEFERRABLE INITIALLY IMMEDIATE'
			ELSE ''
		END;

		EXECUTE format(
			'ALTER TABLE %s DROP CONSTRAINT IF EXISTS %I',
			v_rec.table_reg,
			v_rec.conname
		);

		EXECUTE format(
			'ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %s (%I)%s ON DELETE RESTRICT%s',
			v_rec.table_reg,
			v_rec.conname,
			v_rec.col_name,
			v_rec.ref_table_reg,
			v_rec.ref_col_name,
			v_on_update_sql,
			v_defer_sql
		);
	END LOOP;
END
$$;
