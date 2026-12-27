-- 0359_rls_nullif_validate_checks_and_drop_defaults.sql
-- DDL 0359 (PG18 RLS NULLIF Fail-Closed, Validate 14/17 DDL-0348 CHECKs, Drop Implicit Clinical Defaults):
--   1. Forward-fix all 52 public RLS policies missing NULLIF(..., '')::uuid (7 patterns),
--      wrapping expressions in PG18 InitPlan (SELECT ...) and preserving exact bypass
--      asymmetry (superuser_bypass in USING ONLY on the 19 Pattern #2 policies;
--      NEVER in WITH CHECK on any policy; NEVER added to the other 33 policies).
--      Prevents 22P02 invalid_text_representation when app.current_tenant = '' (fail-closed 0 rows).
--   2. VALIDATE CONSTRAINT on the 14/17 clean NOT VALID checks from DDL 0348
--      (skips the 3 cash constraints blocked by 1,530 pre-0348 rows / 43 orgs;
--       top 3 test/seed orgs hold 1,324 / 1,530 = 86.5%).
--   3. DROP DEFAULT (and DROP NOT NULL on lab_items.shade_final) for implicit clinical
--      brand/shade/geometry defaults in implant_catalog_items & lab_items.
--
-- Idempotent for repeated execution (`npm run db:migrate` x2).

DO $$
DECLARE
    v_row RECORD;
    v_tenant_expr CONSTANT text := $expr$(
        SELECT CASE
            WHEN NULLIF(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            THEN NULLIF(current_setting('app.current_tenant', true), '')::uuid
            ELSE NULL::uuid
        END
    )$expr$;
    v_bypass_expr CONSTANT text := $expr$((SELECT COALESCE(current_setting('app.superuser_bypass', true), '')) = 'on')$expr$;
    v_using_sql text;
    v_check_sql text;
BEGIN
    FOR v_row IN
        SELECT tbl, pol, keep_bypass_in_using
        FROM (VALUES
            -- Pattern #1 (5): tenant-only CASE regex without NULLIF
            ('agent_rules', 'tenant_isolation', false),
            ('agent_scheduled_tasks', 'tenant_isolation', false),
            ('agent_skills', 'tenant_isolation', false),
            ('clinic_agent_hooks', 'tenant_isolation', false),
            ('clinic_mcp_servers', 'tenant_isolation', false),

            -- Pattern #2 (19): superuser_bypass in USING ONLY; WITH CHECK tenant-only
            ('autopilot_sequences', 'tenant_isolation', true),
            ('booking_channel_connections', 'tenant_isolation', true),
            ('corporate_contract_members', 'tenant_isolation', true),
            ('corporate_service_contracts', 'tenant_isolation', true),
            ('currency_exchange_snapshots', 'tenant_isolation', true),
            ('dlp_clinic_policies', 'tenant_isolation', true),
            ('dlp_exfiltration_incidents', 'tenant_isolation', true),
            ('dlp_export_approvals', 'tenant_isolation', true),
            ('dlp_phone_reveal_logs', 'tenant_isolation', true),
            ('dms_coverage_rules', 'tenant_isolation', true),
            ('dr_restore_drill_runs', 'tenant_isolation', true),
            ('external_booking_links', 'tenant_isolation', true),
            ('fleet_nodes', 'tenant_isolation', true),
            ('nps_feedback_responses', 'tenant_isolation', true),
            ('organization_api_keys', 'tenant_isolation', true),
            ('outbound_webhook_deliveries', 'tenant_isolation', true),
            ('outbound_webhook_subscriptions', 'tenant_isolation', true),
            ('waitlist_slot_offer_claims', 'tenant_isolation', true),
            ('waitlist_slot_offers', 'tenant_isolation', true),

            -- Pattern #3 (10): regex AND cast (short-circuit crash 22P02 on '')
            ('branch_deposit_escrow_reserves', 'tenant_isolation', false),
            ('branch_offline_leases', 'tenant_isolation', false),
            ('cbct_multi_implant_plans', 'tenant_isolation', false),
            ('cbct_sinus_gbr_assessments', 'tenant_isolation', false),
            ('cbct_stl_registrations', 'tenant_isolation', false),
            ('cbct_surgical_guide_exports', 'tenant_isolation', false),
            ('clinic_tax_profiles', 'tenant_isolation', false),
            ('fiscal_saga_attempts', 'tenant_isolation', false),
            ('fleet_upgrade_events', 'tenant_isolation', false),
            ('payment_fiscal_line_allocations', 'tenant_isolation', false),

            -- Pattern #4 (7): (organization_id)::text = current_setting AND regex
            ('ceph_analyses', 'ceph_analyses_tenant_isolation', false),
            ('country_fiscal_codes', 'country_fiscal_codes_tenant_isolation', false),
            ('dsd_aesthetic_designs', 'dsd_aesthetic_designs_tenant_isolation', false),
            ('gnatho_tmj_assessments', 'gnatho_tmj_assessments_tenant_isolation', false),
            ('ortho_activation_logs', 'ortho_activation_logs_tenant_isolation', false),
            ('ortho_timelapse_exports', 'ortho_timelapse_exports_tenant_isolation', false),
            ('patient_aligner_home_checkins', 'patient_aligner_home_checkins_tenant_isolation', false),

            -- Pattern #5 (4): COALESCE ~* CASE without NULLIF
            ('dental_lab_partners', 'tenant_isolation', false),
            ('lab_order_revisions', 'tenant_isolation', false),
            ('lab_partner_access_tokens', 'tenant_isolation', false),
            ('lab_settlement_acts', 'tenant_isolation', false),

            -- Pattern #6 (5): COALESCE ~ CASE without NULLIF
            ('inventory_suppliers', 'tenant_isolation', false),
            ('purchase_order_items', 'tenant_isolation', false),
            ('purchase_orders', 'tenant_isolation', false),
            ('supplier_sku_mappings', 'tenant_isolation', false),
            ('visit_unit_economics', 'tenant_isolation', false),

            -- Pattern #7 (2): text equality current_setting = organization_id::text
            ('outpatient_verifications', 'tenant_isolation', false),
            ('patient_archive_reasons', 'tenant_isolation', false)
        ) AS t(tbl, pol, keep_bypass_in_using)
    LOOP
        IF to_regclass(format('public.%I', v_row.tbl)) IS NULL THEN
            RAISE EXCEPTION 'DDL 0359: expected table public.% does not exist', v_row.tbl;
        END IF;

        IF NOT EXISTS (
            SELECT 1
            FROM pg_policies
            WHERE schemaname = 'public'
              AND tablename = v_row.tbl
              AND policyname = v_row.pol
        ) THEN
            RAISE EXCEPTION 'DDL 0359: expected policy %.% does not exist', v_row.tbl, v_row.pol;
        END IF;

        v_check_sql := format('(organization_id = %s)', v_tenant_expr);
        IF v_row.keep_bypass_in_using THEN
            v_using_sql := format('(%s OR (organization_id = %s))', v_bypass_expr, v_tenant_expr);
        ELSE
            v_using_sql := v_check_sql;
        END IF;

        EXECUTE format(
            'ALTER POLICY %I ON public.%I USING (%s) WITH CHECK (%s)',
            v_row.pol,
            v_row.tbl,
            v_using_sql,
            v_check_sql
        );
    END LOOP;
END $$;
--> statement-breakpoint

-- 2. VALIDATE CONSTRAINT for the 14/17 clean NOT VALID checks from DDL 0348
DO $$
DECLARE
    v_con RECORD;
BEGIN
    FOR v_con IN
        SELECT tbl, conname
        FROM (VALUES
            ('cash_box_shifts', 'chk_cash_box_shifts_closing_balance_nonneg'),
            ('cash_box_shifts', 'chk_cash_box_shifts_expense_total_nonneg'),
            ('cash_box_shifts', 'chk_cash_box_shifts_income_total_nonneg'),
            ('cash_box_shifts', 'chk_cash_box_shifts_start_balance_nonneg'),
            ('cash_operations', 'chk_cash_operations_amount_nonneg'),
            ('installment_contracts', 'chk_installment_contracts_down_payment_nonneg'),
            ('installment_contracts', 'chk_installment_contracts_paid_amount_nonneg'),
            ('installment_contracts', 'chk_installment_contracts_remaining_amount_nonneg'),
            ('installment_contracts', 'chk_installment_contracts_total_amount_nonneg'),
            ('patient_bonus_balances', 'chk_patient_bonus_balances_active_points_nonneg'),
            ('patient_bonus_balances', 'chk_patient_bonus_balances_lifetime_earned_points_nonneg'),
            ('patient_bonus_balances', 'chk_patient_bonus_balances_lifetime_expired_points_nonneg'),
            ('patient_bonus_balances', 'chk_patient_bonus_balances_lifetime_spent_points_nonneg'),
            ('patient_bonus_balances', 'chk_patient_bonus_balances_pending_points_nonneg')
        ) AS c(tbl, conname)
    LOOP
        IF EXISTS (
            SELECT 1
            FROM pg_constraint
            WHERE connamespace = 'public'::regnamespace
              AND conrelid = to_regclass(format('public.%I', v_con.tbl))
              AND conname = v_con.conname
              AND NOT convalidated
        ) THEN
            EXECUTE format(
                'ALTER TABLE public.%I VALIDATE CONSTRAINT %I',
                v_con.tbl,
                v_con.conname
            );
        END IF;
    END LOOP;
END $$;
--> statement-breakpoint

-- 3. Drop implicit clinical brand / shade / CAD defaults (0340 / 0320 leftovers)
ALTER TABLE "public"."implant_catalog_items"
    ALTER COLUMN "brand" DROP DEFAULT,
    ALTER COLUMN "connection_type" DROP DEFAULT,
    ALTER COLUMN "smartpeg_type" DROP DEFAULT;
--> statement-breakpoint

ALTER TABLE "public"."lab_items"
    ALTER COLUMN "shade_final" DROP DEFAULT,
    ALTER COLUMN "shade_final" DROP NOT NULL,
    ALTER COLUMN "translucency_level" DROP DEFAULT,
    ALTER COLUMN "cement_gap_microns" DROP DEFAULT,
    ALTER COLUMN "extra_margin_gap_microns" DROP DEFAULT,
    ALTER COLUMN "minimal_thickness_mm" DROP DEFAULT;
