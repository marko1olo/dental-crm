-- Wave B4 (DDL 0312): Offline Sync Change Log (`sync_change_log`),
-- missing `updated_at` timestamps on `appointments` / `patient_invoices`,
-- schedule conflict tracking (`has_schedule_conflict`, `conflict_group_id`),
-- and automatic PG18 change/tombstone triggers across clinical & financial entities.

-- 1. Единый тенант-изолированный журнал изменений для keyset-синхронизации (SYNC-3 / SYNC-6)
CREATE TABLE IF NOT EXISTS "sync_change_log" (
	"seq_id" bigserial NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_kind" text NOT NULL,
	"entity_id" text NOT NULL,
	"op" text NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sync_change_log_op_check" CHECK ("op" IN ('upsert', 'delete')),
	CONSTRAINT "sync_change_log_organization_id_organizations_id_fk"
		FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "sync_change_log_org_seq_idx"
	ON "sync_change_log" ("organization_id", "seq_id");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "sync_change_log_org_kind_entity_idx"
	ON "sync_change_log" ("organization_id", "entity_kind", "entity_id");--> statement-breakpoint

ALTER TABLE "sync_change_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sync_change_log" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "sync_change_log";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sync_change_log"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		"organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

-- 2. Недостающие колонки `updated_at` и поля детекции коллизий расписания (SYNC-2 / SYNC-3)
ALTER TABLE "appointments"
	ADD COLUMN IF NOT EXISTS "has_schedule_conflict" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "appointments"
	ADD COLUMN IF NOT EXISTS "conflict_group_id" uuid;--> statement-breakpoint
ALTER TABLE "appointments"
	ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "appointments_org_updated_id_idx"
	ON "appointments" ("organization_id", "updated_at", "id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "appointments_org_conflict_idx"
	ON "appointments" ("organization_id", "starts_at")
	WHERE "has_schedule_conflict" = true;--> statement-breakpoint

ALTER TABLE "patient_invoices"
	ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "patient_invoices_org_updated_id_idx"
	ON "patient_invoices" ("organization_id", "updated_at", "id");--> statement-breakpoint

-- 3. Автоматическое обновление `updated_at` при UPDATE (с защитой DR-восстановления)
CREATE OR REPLACE FUNCTION "dente_touch_updated_at"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	IF current_setting('app.dente_dr_restore', true) = 'on' THEN
		RETURN NEW;
	END IF;
	IF NEW."updated_at" IS NOT DISTINCT FROM OLD."updated_at" THEN
		NEW."updated_at" := now();
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_appointments_touch_updated_at" ON "appointments";--> statement-breakpoint
CREATE TRIGGER "trg_appointments_touch_updated_at"
	BEFORE UPDATE ON "appointments"
	FOR EACH ROW
	EXECUTE FUNCTION "dente_touch_updated_at"();--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_patient_invoices_touch_updated_at" ON "patient_invoices";--> statement-breakpoint
CREATE TRIGGER "trg_patient_invoices_touch_updated_at"
	BEFORE UPDATE ON "patient_invoices"
	FOR EACH ROW
	EXECUTE FUNCTION "dente_touch_updated_at"();--> statement-breakpoint

-- 4. Единый триггер журнала синхронизации и tombstones по всем 15 клинико-финансовым таблицам
CREATE OR REPLACE FUNCTION "dente_sync_record_change"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	v_entity_kind text;
	v_org_id uuid;
	v_entity_id text;
	v_op text;
	v_tenant text;
BEGIN
	IF current_setting('app.dente_dr_restore', true) = 'on' THEN
		RETURN NULL;
	END IF;

	v_tenant := NULLIF(current_setting('app.current_tenant', true), '');
	IF v_tenant IS NULL THEN
		RETURN NULL;
	END IF;

	v_entity_kind := COALESCE(NULLIF(TG_ARGV[0], ''), TG_TABLE_NAME);

	IF TG_OP = 'DELETE' THEN
		v_org_id := OLD."organization_id";
		v_entity_id := OLD."id"::text;
		v_op := 'delete';
	ELSE
		v_org_id := NEW."organization_id";
		v_entity_id := NEW."id"::text;
		v_op := 'upsert';
	END IF;

	IF v_org_id IS NULL OR v_entity_id IS NULL OR v_org_id::text <> v_tenant THEN
		RETURN NULL;
	END IF;

	INSERT INTO "sync_change_log" (
		"organization_id",
		"entity_kind",
		"entity_id",
		"op",
		"changed_at"
	) VALUES (
		v_org_id,
		v_entity_kind,
		v_entity_id,
		v_op,
		now()
	);

	IF TG_OP = 'DELETE' THEN
		INSERT INTO "sync_tombstones" (
			"organization_id",
			"entity_kind",
			"entity_id",
			"deleted_at"
		) VALUES (
			v_org_id,
			v_entity_kind,
			v_entity_id,
			now()
		)
		ON CONFLICT ("organization_id", "entity_kind", "entity_id")
		DO UPDATE SET "deleted_at" = EXCLUDED."deleted_at";
	END IF;

	RETURN NULL;
END;
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_patients_sync_change" ON "patients";--> statement-breakpoint
CREATE TRIGGER "trg_patients_sync_change"
	AFTER INSERT OR UPDATE OR DELETE ON "patients"
	FOR EACH ROW EXECUTE FUNCTION "dente_sync_record_change"('patient');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_visits_sync_change" ON "visits";--> statement-breakpoint
CREATE TRIGGER "trg_visits_sync_change"
	AFTER INSERT OR UPDATE OR DELETE ON "visits"
	FOR EACH ROW EXECUTE FUNCTION "dente_sync_record_change"('visit');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_visit_diaries_sync_change" ON "visit_diaries";--> statement-breakpoint
CREATE TRIGGER "trg_visit_diaries_sync_change"
	AFTER INSERT OR UPDATE OR DELETE ON "visit_diaries"
	FOR EACH ROW EXECUTE FUNCTION "dente_sync_record_change"('visit_diary');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_payments_sync_change" ON "payments";--> statement-breakpoint
CREATE TRIGGER "trg_payments_sync_change"
	AFTER INSERT OR UPDATE OR DELETE ON "payments"
	FOR EACH ROW EXECUTE FUNCTION "dente_sync_record_change"('payment');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_patient_invoices_sync_change" ON "patient_invoices";--> statement-breakpoint
CREATE TRIGGER "trg_patient_invoices_sync_change"
	AFTER INSERT OR UPDATE OR DELETE ON "patient_invoices"
	FOR EACH ROW EXECUTE FUNCTION "dente_sync_record_change"('patient_invoice');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_appointments_sync_change" ON "appointments";--> statement-breakpoint
CREATE TRIGGER "trg_appointments_sync_change"
	AFTER INSERT OR UPDATE OR DELETE ON "appointments"
	FOR EACH ROW EXECUTE FUNCTION "dente_sync_record_change"('appointment');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_tooth_states_sync_change" ON "tooth_states";--> statement-breakpoint
CREATE TRIGGER "trg_tooth_states_sync_change"
	AFTER INSERT OR UPDATE OR DELETE ON "tooth_states"
	FOR EACH ROW EXECUTE FUNCTION "dente_sync_record_change"('odontogram_state');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_treatment_plans_sync_change" ON "treatment_plans";--> statement-breakpoint
CREATE TRIGGER "trg_treatment_plans_sync_change"
	AFTER INSERT OR UPDATE OR DELETE ON "treatment_plans"
	FOR EACH ROW EXECUTE FUNCTION "dente_sync_record_change"('treatment_plan');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_treatment_items_sync_change" ON "treatment_items";--> statement-breakpoint
CREATE TRIGGER "trg_treatment_items_sync_change"
	AFTER INSERT OR UPDATE OR DELETE ON "treatment_items"
	FOR EACH ROW EXECUTE FUNCTION "dente_sync_record_change"('treatment_item');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_clinical_tasks_sync_change" ON "clinical_tasks";--> statement-breakpoint
CREATE TRIGGER "trg_clinical_tasks_sync_change"
	AFTER INSERT OR UPDATE OR DELETE ON "clinical_tasks"
	FOR EACH ROW EXECUTE FUNCTION "dente_sync_record_change"('clinical_task');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_service_catalog_items_sync_change" ON "service_catalog_items";--> statement-breakpoint
CREATE TRIGGER "trg_service_catalog_items_sync_change"
	AFTER INSERT OR UPDATE OR DELETE ON "service_catalog_items"
	FOR EACH ROW EXECUTE FUNCTION "dente_sync_record_change"('service_catalog_item');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_chairs_sync_change" ON "chairs";--> statement-breakpoint
CREATE TRIGGER "trg_chairs_sync_change"
	AFTER INSERT OR UPDATE OR DELETE ON "chairs"
	FOR EACH ROW EXECUTE FUNCTION "dente_sync_record_change"('chair');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_users_sync_change" ON "users";--> statement-breakpoint
CREATE TRIGGER "trg_users_sync_change"
	AFTER INSERT OR UPDATE OR DELETE ON "users"
	FOR EACH ROW EXECUTE FUNCTION "dente_sync_record_change"('user');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_family_groups_sync_change" ON "family_groups";--> statement-breakpoint
CREATE TRIGGER "trg_family_groups_sync_change"
	AFTER INSERT OR UPDATE OR DELETE ON "family_groups"
	FOR EACH ROW EXECUTE FUNCTION "dente_sync_record_change"('family_group');--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_dms_guarantee_letters_sync_change" ON "dms_guarantee_letters";--> statement-breakpoint
CREATE TRIGGER "trg_dms_guarantee_letters_sync_change"
	AFTER INSERT OR UPDATE OR DELETE ON "dms_guarantee_letters"
	FOR EACH ROW EXECUTE FUNCTION "dente_sync_record_change"('dms_guarantee_letter');
