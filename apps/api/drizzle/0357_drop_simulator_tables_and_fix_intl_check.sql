-- 0357_drop_simulator_tables_and_fix_intl_check.sql
-- DDL 0357:
--   1. Idempotent backfill of family_groups.balance_kopecks from legacy numeric balance (FORCE RLS safe).
--   2. Drop 13 dead simulator / orphan tables (0 surviving inbound FKs, 0 views/triggers/functions verified in PG18).
--      Drops child log tables before parent equipment tables using RESTRICT (no blind CASCADE).
--      Strictly preserves: autoclave_daily_tests, electronic_prescriptions, electronic_prescription_items,
--      sterilization_logs, sterilizer_equipments.
--   3. Replace legacy sterilizer_equipments.location_room default 'ЦСО (Стерилизационная)' -> 'Стерилизационная'.
--   4. Loosen CIS-only CHECK constraints on organizations.{country_code,currency_code} to ISO format
--      (^[A-Z]{2}$ / ^[A-Z]{3}$) so ES/EUR, AE/AED, US/USD, DE/EUR, GB/GBP, KG/KGS are allowed while junk fails 23514.
--   5. Remove phantom NOT NULL and DEFAULT 'D2' from patient_implant_installations.bone_density_class.
--   6. Safe non-destructive dedup of service_catalog_items (mark duplicates is_active=false keeping most FK-referenced row),
--      drop duplicate btree index idx_service_catalog_items_organization_id, and create partial UNIQUE index
--      service_catalog_items_org_active_code_uniq.
--
-- Fully idempotent for repeated execution (npm run db:migrate x2).

-- 1. Idempotent backfill: family_groups.balance_kopecks <- ROUND(balance * 100)::bigint
DO $$
DECLARE
	v_has_balance boolean;
	v_prev_bypass text := current_setting('app.superuser_bypass', true);
	v_prev_tenant text := current_setting('app.current_tenant', true);
	v_org uuid;
BEGIN
	SELECT EXISTS (
		SELECT 1
		FROM information_schema.columns
		WHERE table_schema = 'public'
		  AND table_name = 'family_groups'
		  AND column_name = 'balance'
	) INTO v_has_balance;

	IF v_has_balance THEN
		PERFORM set_config('app.superuser_bypass', 'on', true);
		FOR v_org IN
			SELECT DISTINCT "organization_id"
			FROM "public"."family_groups"
			WHERE "balance_kopecks" = 0
			  AND "balance" IS NOT NULL
			  AND "balance" <> 0
		LOOP
			PERFORM set_config('app.current_tenant', v_org::text, true);
			UPDATE "public"."family_groups"
			SET "balance_kopecks" = ROUND("balance" * 100)::bigint
			WHERE "organization_id" = v_org
			  AND "balance_kopecks" = 0
			  AND "balance" IS NOT NULL
			  AND "balance" <> 0;
		END LOOP;
		PERFORM set_config('app.superuser_bypass', COALESCE(v_prev_bypass, ''), true);
		PERFORM set_config('app.current_tenant', COALESCE(v_prev_tenant, ''), true);
	END IF;
END $$;
--> statement-breakpoint

-- 2. Drop 13 dead tables (child logs before parent equipments; RESTRICT guarantees zero silent cascade damage)
DROP TABLE IF EXISTS "public"."bactericidal_irradiator_logs" RESTRICT;
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."bactericidal_equipments" RESTRICT;
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."general_cleaning_logs" RESTRICT;
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."medical_waste_logs" RESTRICT;
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."emergency_biohazard_logs" RESTRICT;
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."temperature_humidity_logs" RESTRICT;
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."temperature_humidity_equipments" RESTRICT;
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."pre_sterilization_cleaning_logs" RESTRICT;
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."anesthesia_logs" RESTRICT;
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."drug_interactions" RESTRICT;
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."landing_field_mappings" RESTRICT;
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."workstation_usb_bindings" RESTRICT;
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."dadata_geocoded_addresses" RESTRICT;
--> statement-breakpoint

-- 3. Remove bureaucratic 'ЦСО' prefix from sterilizer_equipments.location_room default
ALTER TABLE "public"."sterilizer_equipments"
	ALTER COLUMN "location_room" SET DEFAULT 'Стерилизационная';
--> statement-breakpoint

-- 4. Loosen CIS-only CHECK constraints on organizations.{country_code,currency_code} to ISO format validation
ALTER TABLE "public"."organizations"
	DROP CONSTRAINT IF EXISTS "chk_organizations_country_code";
--> statement-breakpoint
ALTER TABLE "public"."organizations"
	ADD CONSTRAINT "chk_organizations_country_code"
	CHECK (("country_code")::text ~ '^[A-Z]{2}$');
--> statement-breakpoint
ALTER TABLE "public"."organizations"
	DROP CONSTRAINT IF EXISTS "chk_organizations_currency_code";
--> statement-breakpoint
ALTER TABLE "public"."organizations"
	ADD CONSTRAINT "chk_organizations_currency_code"
	CHECK (("currency_code")::text ~ '^[A-Z]{3}$');
--> statement-breakpoint

-- 5. Remove phantom NOT NULL and DEFAULT 'D2' from patient_implant_installations.bone_density_class
ALTER TABLE "public"."patient_implant_installations"
	ALTER COLUMN "bone_density_class" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "public"."patient_implant_installations"
	ALTER COLUMN "bone_density_class" DROP DEFAULT;
--> statement-breakpoint

-- 6. Non-destructive deduplication of active service_catalog_items (FORCE RLS safe, zero DELETE)
DO $$
DECLARE
	v_prev_bypass text := current_setting('app.superuser_bypass', true);
	v_prev_tenant text := current_setting('app.current_tenant', true);
	v_org uuid;
BEGIN
	PERFORM set_config('app.superuser_bypass', 'on', true);
	FOR v_org IN
		SELECT "organization_id"
		FROM "public"."service_catalog_items"
		WHERE "is_active" = true
		  AND "code" IS NOT NULL
		  AND btrim("code") <> ''
		GROUP BY "organization_id", upper(btrim("code"))
		HAVING count(*) > 1
	LOOP
		PERFORM set_config('app.current_tenant', v_org::text, true);
		WITH ranked AS (
			SELECT
				s."id",
				row_number() OVER (
					PARTITION BY s."organization_id", upper(btrim(s."code"))
					ORDER BY (
						(SELECT count(*) FROM "public"."treatment_items" t WHERE t."service_id" = s."id")
						+ (SELECT count(*) FROM "public"."patient_abonements" pa WHERE pa."service_catalog_item_id" = s."id")
						+ (SELECT count(*) FROM "public"."clinic_service_price_overrides" co WHERE co."service_id" = s."id")
						+ (SELECT count(*) FROM "public"."country_fiscal_codes" cf WHERE cf."service_catalog_item_id" = s."id")
						+ (SELECT count(*) FROM "public"."procedure_tech_cards" pt WHERE pt."service_id" = s."id")
					) DESC,
					s."id" ASC
				) AS rn
			FROM "public"."service_catalog_items" s
			WHERE s."organization_id" = v_org
			  AND s."is_active" = true
			  AND s."code" IS NOT NULL
			  AND btrim(s."code") <> ''
		)
		UPDATE "public"."service_catalog_items" s
		SET "is_active" = false
		FROM ranked r
		WHERE s."id" = r."id"
		  AND s."organization_id" = v_org
		  AND r.rn > 1;
	END LOOP;
	PERFORM set_config('app.superuser_bypass', COALESCE(v_prev_bypass, ''), true);
	PERFORM set_config('app.current_tenant', COALESCE(v_prev_tenant, ''), true);
END $$;
--> statement-breakpoint

DROP INDEX IF EXISTS "public"."idx_service_catalog_items_organization_id";
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "service_catalog_items_org_active_code_uniq"
	ON "public"."service_catalog_items" ("organization_id", upper(btrim("code")))
	WHERE "is_active" = true AND "code" IS NOT NULL AND btrim("code") <> '';
--> statement-breakpoint

ANALYZE "public"."service_catalog_items";
