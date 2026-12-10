-- 0342_normalize_text_dates_and_tz.sql
-- Wave W16 (DB-02 / MINE-03): Convert 31 legacy TEXT date/timestamp columns into native
-- PostgreSQL 18 DATE (30 calendar date columns) and TIMESTAMPTZ (1 event instant column:
-- payments.fiscal_receipt_issued_at).
--
-- Two-phase safe migration (zero 22007 invalid_datetime_format crashes on legacy imports):
--   1. Creates IMMUTABLE helper `public.dente_date_iso_immutable(date)` for GIN search index
--      `idx_patients_search_trgm_gin` (avoids PG STABLE restriction on date::text / to_char).
--   2. Creates pg_temp safe parsers (`pg_temp.safe_parse_date_or_null` and
--      `pg_temp.safe_parse_timestamptz_or_null`) handling ISO YYYY-MM-DD, Russian DD.MM.YYYY,
--      DICOM YYYYMMDD, ISO-8601 timestamps, empty strings "", and malformed strings gracefully.
--   3. Safely drops & recreates dependent views (`doctor_shifts`, `radiology_studies`) and
--      expression GIN index (`idx_patients_search_trgm_gin`) inside the same transaction.
--   4. Idempotent: checks `information_schema.columns.data_type IN ('text', 'character varying')`
--      before each ALTER COLUMN, so repeated execution is a safe no-op.

CREATE OR REPLACE FUNCTION public.dente_date_iso_immutable(d date)
RETURNS text
LANGUAGE sql
IMMUTABLE
STRICT
AS $$
	SELECT lpad(extract(year FROM d)::int::text, 4, '0')
		|| '-' || lpad(extract(month FROM d)::int::text, 2, '0')
		|| '-' || lpad(extract(day FROM d)::int::text, 2, '0');
$$;

CREATE OR REPLACE FUNCTION pg_temp.safe_parse_date_or_null(raw text)
RETURNS date
LANGUAGE plpgsql
AS $$
DECLARE
	cleaned text;
	m text[];
BEGIN
	cleaned := NULLIF(btrim(raw), '');
	IF cleaned IS NULL OR lower(cleaned) IN ('null', 'undefined', 'n/a', '-', '—') THEN
		RETURN NULL;
	END IF;

	-- ISO-8601 date or timestamp prefix: YYYY-MM-DD[T...]
	IF cleaned ~ '^\d{4}-\d{2}-\d{2}' THEN
		BEGIN
			RETURN substring(cleaned FROM 1 FOR 10)::date;
		EXCEPTION WHEN OTHERS THEN
			RETURN NULL;
		END;
	END IF;

	-- Russian GOST DD.MM.YYYY [HH:MM...]
	IF cleaned ~ '^\d{2}\.\d{2}\.\d{4}' THEN
		m := regexp_match(cleaned, '^(\d{2})\.(\d{2})\.(\d{4})');
		IF m IS NOT NULL THEN
			BEGIN
				RETURN make_date(m[3]::int, m[2]::int, m[1]::int);
			EXCEPTION WHEN OTHERS THEN
				RETURN NULL;
			END;
		END IF;
	END IF;

	-- DICOM VR=DA compact YYYYMMDD
	IF cleaned ~ '^\d{8}$' THEN
		BEGIN
			RETURN make_date(
				substring(cleaned FROM 1 FOR 4)::int,
				substring(cleaned FROM 5 FOR 2)::int,
				substring(cleaned FROM 7 FOR 2)::int
			);
		EXCEPTION WHEN OTHERS THEN
			RETURN NULL;
		END;
	END IF;

	-- Slash variants YYYY/MM/DD or DD/MM/YYYY
	IF cleaned ~ '^\d{4}/\d{2}/\d{2}' THEN
		m := regexp_match(cleaned, '^(\d{4})/(\d{2})/(\d{2})');
		IF m IS NOT NULL THEN
			BEGIN
				RETURN make_date(m[1]::int, m[2]::int, m[3]::int);
			EXCEPTION WHEN OTHERS THEN
				RETURN NULL;
			END;
		END IF;
	END IF;

	IF cleaned ~ '^\d{2}/\d{2}/\d{4}' THEN
		m := regexp_match(cleaned, '^(\d{2})/(\d{2})/(\d{4})');
		IF m IS NOT NULL THEN
			BEGIN
				RETURN make_date(m[3]::int, m[2]::int, m[1]::int);
			EXCEPTION WHEN OTHERS THEN
				RETURN NULL;
			END;
		END IF;
	END IF;

	-- Fallback PG parser inside exception guard
	BEGIN
		RETURN cleaned::date;
	EXCEPTION WHEN OTHERS THEN
		RETURN NULL;
	END;
END;
$$;

CREATE OR REPLACE FUNCTION pg_temp.safe_parse_timestamptz_or_null(raw text)
RETURNS timestamp with time zone
LANGUAGE plpgsql
AS $$
DECLARE
	cleaned text;
	parsed_date date;
BEGIN
	cleaned := NULLIF(btrim(raw), '');
	IF cleaned IS NULL OR lower(cleaned) IN ('null', 'undefined', 'n/a', '-', '—') THEN
		RETURN NULL;
	END IF;

	-- ISO-8601 timestamp or standard PG timestamptz literal
	IF cleaned ~ '^\d{4}-\d{2}-\d{2}' THEN
		BEGIN
			RETURN cleaned::timestamptz;
		EXCEPTION WHEN OTHERS THEN
			NULL;
		END;
	END IF;

	-- Russian DD.MM.YYYY HH24:MI(:SS)
	IF cleaned ~ '^\d{2}\.\d{2}\.\d{4}\s+\d{2}:\d{2}(:\d{2})?$' THEN
		BEGIN
			RETURN to_timestamp(
				cleaned,
				CASE WHEN length(cleaned) >= 19 THEN 'DD.MM.YYYY HH24:MI:SS' ELSE 'DD.MM.YYYY HH24:MI' END
			);
		EXCEPTION WHEN OTHERS THEN
			NULL;
		END;
	END IF;

	-- Calendar date fallback -> midnight UTC
	parsed_date := pg_temp.safe_parse_date_or_null(cleaned);
	IF parsed_date IS NOT NULL THEN
		RETURN (parsed_date::timestamp AT TIME ZONE 'UTC');
	END IF;

	BEGIN
		RETURN cleaned::timestamptz;
	EXCEPTION WHEN OTHERS THEN
		RETURN NULL;
	END;
END;
$$;

DO $$
DECLARE
	col_spec record;
	cur_type text;
	cur_nullable text;
	has_doctor_shifts_view boolean := false;
	has_radiology_studies_view boolean := false;
	has_patients_gin_idx boolean := false;
	has_created_at boolean := false;
	using_expr text;
BEGIN
	-- Check dependent views & expression indexes before ALTER COLUMN
	SELECT EXISTS (
		SELECT 1 FROM pg_views WHERE schemaname = 'public' AND viewname = 'doctor_shifts'
	) INTO has_doctor_shifts_view;

	SELECT EXISTS (
		SELECT 1 FROM pg_views WHERE schemaname = 'public' AND viewname = 'radiology_studies'
	) INTO has_radiology_studies_view;

	SELECT EXISTS (
		SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'idx_patients_search_trgm_gin'
	) INTO has_patients_gin_idx;

	IF has_doctor_shifts_view THEN
		DROP VIEW public.doctor_shifts;
	END IF;

	IF has_radiology_studies_view THEN
		DROP VIEW public.radiology_studies;
	END IF;

	IF has_patients_gin_idx THEN
		DROP INDEX public.idx_patients_search_trgm_gin;
	END IF;

	-- Phase 1: 30 calendar date TEXT columns -> native PostgreSQL DATE
	FOR col_spec IN
		SELECT * FROM (VALUES
			('agent_scheduled_tasks', 'spent_today_date', '1970-01-01'),
			('bank_statement_transactions', 'document_date', '1970-01-01'),
			('bank_statements', 'period_start', '1970-01-01'),
			('bank_statements', 'period_end', '1970-01-01'),
			('dms_billing_registries', 'period_start', '1970-01-01'),
			('dms_billing_registries', 'period_end', '1970-01-01'),
			('dms_billing_registries', 'reconciliation_act_date', '1970-01-01'),
			('dms_guarantee_letters', 'issue_date', '1970-01-01'),
			('dms_guarantee_letters', 'patient_birth_date', '1900-01-01'),
			('dms_guarantee_letters', 'valid_from', '1970-01-01'),
			('dms_guarantee_letters', 'valid_until', '1970-01-01'),
			('dms_registry_items', 'service_date', '1970-01-01'),
			('doctor_shift_rosters', 'date_iso', '1970-01-01'),
			('electronic_prescriptions', 'patient_birth_date', '1900-01-01'),
			('imaging_studies', 'dicom_birth_date', '1900-01-01'),
			('imaging_studies', 'study_date', '1970-01-01'),
			('implant_osseointegration_checkpoints', 'due_date', '1970-01-01'),
			('inventory_supplier_invoice_items', 'expiration_date', '1970-01-01'),
			('inventory_supplier_invoices', 'invoice_date', '1970-01-01'),
			('mdlp_items', 'expiration_date', '1970-01-01'),
			('organizations', 'medical_license_issued_at', '1970-01-01'),
			('ortho_course_milestones', 'due_date', '1970-01-01'),
			('patient_implant_installations', 'expiration_date', '1970-01-01'),
			('patient_implant_passports', 'expected_loading_date', '1970-01-01'),
			('patient_implant_passports', 'expiry_date', '1970-01-01'),
			('patients', 'birth_date', '1900-01-01'),
			('payments', 'payer_birth_date', '1900-01-01'),
			('portal_budget_tokens', 'patient_birth_date', '1900-01-01'),
			('rebooking_conversion_rules', 'appointment_date', '1970-01-01'),
			('treatment_plans', 'curator_next_contact_date', '1970-01-01')
		) AS t(tbl, col, fallback_ymd)
	LOOP
		SELECT c.data_type, c.is_nullable
		INTO cur_type, cur_nullable
		FROM information_schema.columns c
		WHERE c.table_schema = 'public'
		  AND c.table_name = col_spec.tbl
		  AND c.column_name = col_spec.col;

		IF cur_type IN ('text', 'character varying') THEN
			IF cur_nullable = 'NO' THEN
				SELECT EXISTS (
					SELECT 1 FROM information_schema.columns
					WHERE table_schema = 'public' AND table_name = col_spec.tbl AND column_name = 'created_at'
				) INTO has_created_at;

				IF has_created_at AND col_spec.fallback_ymd = '1970-01-01' THEN
					using_expr := format(
						'COALESCE(pg_temp.safe_parse_date_or_null(%I), created_at::date, DATE %L)',
						col_spec.col,
						col_spec.fallback_ymd
					);
				ELSE
					using_expr := format(
						'COALESCE(pg_temp.safe_parse_date_or_null(%I), DATE %L)',
						col_spec.col,
						col_spec.fallback_ymd
					);
				END IF;
			ELSE
				using_expr := format('pg_temp.safe_parse_date_or_null(%I)', col_spec.col);
			END IF;

			EXECUTE format(
				'ALTER TABLE public.%I ALTER COLUMN %I TYPE date USING %s',
				col_spec.tbl,
				col_spec.col,
				using_expr
			);
		END IF;
	END LOOP;

	-- Phase 2: Event instant TEXT column -> native PostgreSQL TIMESTAMPTZ
	SELECT c.data_type
	INTO cur_type
	FROM information_schema.columns c
	WHERE c.table_schema = 'public'
	  AND c.table_name = 'payments'
	  AND c.column_name = 'fiscal_receipt_issued_at';

	IF cur_type IN ('text', 'character varying') THEN
		ALTER TABLE public.payments
			ALTER COLUMN fiscal_receipt_issued_at TYPE timestamp with time zone
			USING pg_temp.safe_parse_timestamptz_or_null(fiscal_receipt_issued_at);
	END IF;

	-- Phase 3: Recreate expression GIN index and dependent views with native DATE columns
	IF has_patients_gin_idx THEN
		CREATE INDEX idx_patients_search_trgm_gin ON public.patients USING gin (
			(
				coalesce(full_name, '') || ' ' ||
				coalesce(phone, '') || ' ' ||
				regexp_replace(coalesce(phone, ''), '\D', '', 'g') || ' ' ||
				coalesce(email, '') || ' ' ||
				coalesce(public.dente_date_iso_immutable(birth_date), '') || ' ' ||
				coalesce(administrative_profile->>'snils', '') || ' ' ||
				coalesce(administrative_profile->>'insurancePolicyNumber', '') || ' ' ||
				coalesce(administrative_profile->>'cardNumber', '') || ' ' ||
				cast(id AS text)
			) gin_trgm_ops
		);
	END IF;

	IF has_doctor_shifts_view THEN
		CREATE VIEW public.doctor_shifts AS
		SELECT
			id,
			organization_id,
			doctor_id,
			doctor_name,
			cabinet_id,
			chair_id,
			date_iso,
			start_time,
			end_time,
			role,
			specialty,
			created_at,
			updated_at
		FROM public.doctor_shift_rosters;
	END IF;

	IF has_radiology_studies_view THEN
		CREATE VIEW public.radiology_studies AS
		SELECT
			id,
			organization_id,
			patient_id,
			visit_id,
			doctor_id,
			kind,
			title,
			tooth_code,
			tooth_code AS tooth_number,
			region,
			captured_at,
			source_kind,
			source_name,
			status,
			ai_summary,
			storage_path,
			dicom_study_uid,
			study_instance_uid,
			series_instance_uid,
			modality,
			series_description,
			study_date,
			slice_count,
			dimensions,
			voxel_spacing,
			file_size_bytes,
			binding_status,
			binding_confidence,
			dicom_patient_name,
			dicom_patient_id,
			dicom_birth_date,
			created_at
		FROM public.imaging_studies;
	END IF;
END $$;
