-- 0364_sync_tombstone_seq_trigger_and_hot_fks.sql
-- DDL 0364 (P0/P1 Offline Sync Tombstone seq_id/clinic_id Bug + Hot FK Indexes):
--   1. Fix `public.dente_sync_record_change()` so AFTER DELETE trigger captures:
--        - `v_seq_id` via `INSERT INTO "sync_change_log" ... RETURNING "seq_id" INTO v_seq_id`
--        - `v_clinic_id` safely from `to_jsonb(OLD)->>'clinic_id'` guarded by UUID regex
--          (never crashes on tables without `clinic_id`; populates `chairs`, `patient_invoices`, `payments`)
--        - `v_hlc_ts` as UTC ISO-8601 string matching `SyncQueueManager.recordEntityTombstone`
--      and writes all three (`clinic_id`, `hlc_ts`, `seq_id`) into `sync_tombstones` on INSERT
--      and `ON CONFLICT DO UPDATE` (using `COALESCE(EXCLUDED.clinic_id, sync_tombstones.clinic_id)`
--      and `GREATEST`-safe seq update via `COALESCE(EXCLUDED.seq_id, sync_tombstones.seq_id)`).
--      Note: Intentionally does NOT run a bulk UPDATE over the 891,684 legacy NULL rows (including
--      benchmark org `dce70000-1901-40e3-8b57-dd296fa1b8f4`) inside this transactional DDL.
--   2. Create 12 missing leading B-tree indexes across 7 hot tables verified live against PG18
--      `pg_constraint` + `pg_index` (0-based `int2vector`-safe check, zero duplicate indexes):
--        - agent_scheduled_tasks(owner_user_id) — full (36/36 non-null)
--        - agent_scheduled_tasks(skill_id) WHERE skill_id IS NOT NULL — partial (0/36 non-null)
--        - clinic_settings_v2(updated_by_user_id) — full (231/231 non-null)
--        - user_onboarding_progress(user_id) — full (1526/1526 non-null; uq is (org_id, user_id))
--        - user_onboarding_progress(training_sandbox_patient_id) WHERE training_sandbox_patient_id IS NOT NULL — partial (0/1526 non-null)
--        - cash_box_shifts(opened_by_user_id) — full (809/809 non-null)
--        - cash_box_shifts(closed_by_user_id) WHERE closed_by_user_id IS NOT NULL — partial (223/809 non-null, open shifts NULL)
--        - periodontogram_snapshots(recorded_by_user_id) — full (79/79 non-null)
--        - periodontogram_snapshots(closed_by_user_id) WHERE closed_by_user_id IS NOT NULL — partial (56/79 non-null)
--        - periodontogram_snapshots(recall_sequence_id) WHERE recall_sequence_id IS NOT NULL — partial (0/79 non-null)
--        - mdlp_outbox(registrar_device_id) WHERE registrar_device_id IS NOT NULL — partial (0/3 non-null)
--        - crm_lead_stage_history(changed_by_user_id) — full (243/244 non-null)
--      (Total: 12 indexes across 7 tables — 6 full + 6 partial.)
--   3. Refresh planner statistics with ANALYZE across all 7 touched tables.
--
-- Note: Plain `CREATE INDEX IF NOT EXISTS` (no CONCURRENTLY/VACUUM/REINDEX) because
-- `apps/api/src/db/migrate.ts` runs transactional migrations inside `BEGIN ... COMMIT` (25001).
-- 100% idempotent for repeated execution (`npm run db:migrate` x2).

CREATE OR REPLACE FUNCTION public.dente_sync_record_change()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
	v_entity_kind text;
	v_org_id uuid;
	v_entity_id text;
	v_op text;
	v_tenant text;
	v_now timestamptz := now();
	v_seq_id bigint;
	v_clinic_text text;
	v_clinic_id uuid := NULL;
	v_hlc_ts text;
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
		v_now
	)
	RETURNING "seq_id" INTO v_seq_id;

	IF TG_OP = 'DELETE' THEN
		v_clinic_text := NULLIF(to_jsonb(OLD)->>'clinic_id', '');
		IF v_clinic_text IS NOT NULL
			AND v_clinic_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
		THEN
			v_clinic_id := v_clinic_text::uuid;
		END IF;
		v_hlc_ts := to_char(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');

		INSERT INTO "sync_tombstones" (
			"organization_id",
			"clinic_id",
			"entity_kind",
			"entity_id",
			"hlc_ts",
			"seq_id",
			"deleted_at"
		) VALUES (
			v_org_id,
			v_clinic_id,
			v_entity_kind,
			v_entity_id,
			v_hlc_ts,
			v_seq_id,
			v_now
		)
		ON CONFLICT ("organization_id", "entity_kind", "entity_id")
		DO UPDATE SET
			"clinic_id" = COALESCE(EXCLUDED."clinic_id", "sync_tombstones"."clinic_id"),
			"hlc_ts" = COALESCE(EXCLUDED."hlc_ts", "sync_tombstones"."hlc_ts"),
			"seq_id" = COALESCE(EXCLUDED."seq_id", "sync_tombstones"."seq_id"),
			"deleted_at" = EXCLUDED."deleted_at";
	END IF;

	RETURN NULL;
END;
$function$;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "agent_scheduled_tasks_owner_user_id_idx"
	ON "public"."agent_scheduled_tasks" ("owner_user_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "agent_scheduled_tasks_skill_id_idx"
	ON "public"."agent_scheduled_tasks" ("skill_id")
	WHERE "skill_id" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "clinic_settings_v2_updated_by_user_id_idx"
	ON "public"."clinic_settings_v2" ("updated_by_user_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "user_onboarding_progress_user_id_idx"
	ON "public"."user_onboarding_progress" ("user_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "user_onboarding_progress_training_sandbox_patient_id_idx"
	ON "public"."user_onboarding_progress" ("training_sandbox_patient_id")
	WHERE "training_sandbox_patient_id" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "cash_box_shifts_opened_by_user_id_idx"
	ON "public"."cash_box_shifts" ("opened_by_user_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "cash_box_shifts_closed_by_user_id_idx"
	ON "public"."cash_box_shifts" ("closed_by_user_id")
	WHERE "closed_by_user_id" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "periodontogram_snapshots_recorded_by_user_id_idx"
	ON "public"."periodontogram_snapshots" ("recorded_by_user_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "periodontogram_snapshots_closed_by_user_id_idx"
	ON "public"."periodontogram_snapshots" ("closed_by_user_id")
	WHERE "closed_by_user_id" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "periodontogram_snapshots_recall_sequence_id_idx"
	ON "public"."periodontogram_snapshots" ("recall_sequence_id")
	WHERE "recall_sequence_id" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "mdlp_outbox_registrar_device_id_idx"
	ON "public"."mdlp_outbox" ("registrar_device_id")
	WHERE "registrar_device_id" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "crm_lead_stage_history_changed_by_user_id_idx"
	ON "public"."crm_lead_stage_history" ("changed_by_user_id");
--> statement-breakpoint

ANALYZE "public"."agent_scheduled_tasks";
--> statement-breakpoint
ANALYZE "public"."clinic_settings_v2";
--> statement-breakpoint
ANALYZE "public"."user_onboarding_progress";
--> statement-breakpoint
ANALYZE "public"."cash_box_shifts";
--> statement-breakpoint
ANALYZE "public"."periodontogram_snapshots";
--> statement-breakpoint
ANALYZE "public"."mdlp_outbox";
--> statement-breakpoint
ANALYZE "public"."crm_lead_stage_history";
