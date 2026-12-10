-- 0341_restrict_fk_finance_clinical.sql
-- Wave W15 (DB-01 / MINE-14): Convert ON DELETE CASCADE foreign keys in 13 protected
-- financial, fiscal, warehouse, and clinical (EMR/visits/prescriptions/documents/loyalty)
-- schemas to ON DELETE RESTRICT atomically inside a single transaction.
--
-- Compliance:
--   - Federal Law 402-FZ Art. 29 (primary accounting documents >= 5 years)
--   - Federal Law 54-FZ (fiscal receipts & Z-report reconciliation trail)
--   - Federal Law 323-FZ / Order 834n & 785n (EMR & clinical records >= 25 years)
--   - Federal Law 63-FZ (electronic document signatures)
--
-- Idempotent: inspects live pg_constraint catalog for confdeltype = 'c' on the
-- protected table list and atomically recreates each constraint in a single
-- `ALTER TABLE ... DROP CONSTRAINT ..., ADD CONSTRAINT ...` statement (zero
-- orphan-row window). Safe to run repeatedly on fresh and upgraded PG18 databases.

DO $$
DECLARE
	protected_tables CONSTANT text[] := ARRAY[
		-- v3F1F2FiscalAndFleet.ts
		'clinic_tax_profiles',
		'payment_fiscal_line_allocations',
		'fiscal_saga_attempts',
		'branch_offline_leases',
		'branch_deposit_escrow_reserves',
		'fleet_upgrade_events',
		-- outpatientCore.ts
		'outpatient_templates',
		'outpatient_verifications',
		-- clinical/documents/egiszSyncSchema.ts
		'egisz_logs',
		'egisz_outbox',
		-- billingModules/billingPaymentsAndFiscalSchema.ts
		'fiscal_receipt_queue',
		'advance_deposit_taggings',
		'payroll_clawback_adjustments',
		-- billingModules/billingInvoicesSchema.ts
		'invoice_items',
		-- clinical/visitsSchema.ts
		'visit_examination_photo_links',
		'patient_photo_protocols',
		-- documents.ts
		'document_templates',
		'document_signatures',
		-- clinical/documents/prescriptionsAndDrugsSchema.ts
		'electronic_prescriptions',
		'electronic_prescription_items',
		-- patientsSchema/loyaltyModules/loyaltyBonusesTable.ts
		'patient_bonus_balances',
		'bonus_transactions',
		-- patientsSchema/loyaltyModules/referralsAndCertificatesTable.ts
		'patient_referral_codes',
		'gift_certificates',
		-- patientsSchema/loyaltyModules/familyGroupsTable.ts
		'patient_relationships',
		-- inventory/inventorySupplierInvoicesTable.ts
		'inventory_supplier_invoice_items',
		-- patientsSchema/patientMedicalData.ts
		'patient_drug_allergies'
	];
	rec record;
	new_def text;
BEGIN
	FOR rec IN
		SELECT
			c.oid,
			n.nspname AS schema_name,
			t.relname AS table_name,
			c.conname AS constraint_name,
			pg_get_constraintdef(c.oid) AS constraint_def
		FROM pg_constraint c
		JOIN pg_class t ON t.oid = c.conrelid
		JOIN pg_namespace n ON n.oid = t.relnamespace
		WHERE n.nspname = 'public'
		  AND c.contype = 'f'
		  AND c.confdeltype = 'c'
		  AND t.relname = ANY(protected_tables)
		ORDER BY t.relname, c.conname
	LOOP
		new_def := regexp_replace(
			rec.constraint_def,
			'\s+ON\s+DELETE\s+CASCADE',
			' ON DELETE RESTRICT',
			'gi'
		);

		IF new_def !~* 'ON\s+DELETE\s+RESTRICT' THEN
			new_def := new_def || ' ON DELETE RESTRICT';
		END IF;

		EXECUTE format(
			'ALTER TABLE %I.%I DROP CONSTRAINT %I, ADD CONSTRAINT %I %s',
			rec.schema_name,
			rec.table_name,
			rec.constraint_name,
			rec.constraint_name,
			new_def
		);
	END LOOP;
END $$;
