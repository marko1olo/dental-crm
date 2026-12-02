-- Wave B5 (DDL 0313): AI Privacy & Usage Ledger (`ai_usage_ledger`),
-- Proactive Clinical Alerts persistence (`proactive_clinical_alerts`),
-- and indexed idempotency key on `system_background_jobs`.

-- 1. Журнал учёта расхода и биллинга AI/STT по клиникам (152-ФЗ / BYOK / квоты)
CREATE TABLE IF NOT EXISTS "ai_usage_ledger" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"user_id" uuid,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"feature" text NOT NULL,
	"privacy_mode" text DEFAULT 'anonymized_cloud' NOT NULL,
	"is_byok" boolean DEFAULT false NOT NULL,
	"prompt_tokens" integer DEFAULT 0 NOT NULL,
	"completion_tokens" integer DEFAULT 0 NOT NULL,
	"audio_seconds" integer DEFAULT 0 NOT NULL,
	"estimated_cost_kopecks" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_usage_ledger_privacy_mode_check"
		CHECK ("privacy_mode" IN ('disabled', 'rf_only', 'anonymized_cloud')),
	CONSTRAINT "ai_usage_ledger_organization_id_organizations_id_fk"
		FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	CONSTRAINT "ai_usage_ledger_user_id_users_id_fk"
		FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE SET NULL
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_ai_usage_ledger_org_created"
	ON "ai_usage_ledger" ("organization_id", "created_at");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_ai_usage_ledger_org_feature_created"
	ON "ai_usage_ledger" ("organization_id", "feature", "created_at");--> statement-breakpoint

ALTER TABLE "ai_usage_ledger" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ai_usage_ledger" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "ai_usage_ledger";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "ai_usage_ledger"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		"organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

-- 2. Персистентное хранилище проактивных клинических алертов фоновых демонов
CREATE TABLE IF NOT EXISTS "proactive_clinical_alerts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"alert_domain" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"patient_id" uuid,
	"appointment_id" uuid,
	"visit_id" uuid,
	"severity" text DEFAULT 'warning' NOT NULL,
	"title" text NOT NULL,
	"message" text NOT NULL,
	"payload_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"acknowledged_at" timestamp with time zone,
	"acknowledged_by_user_id" uuid,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proactive_clinical_alerts_severity_check"
		CHECK ("severity" IN ('critical', 'warning', 'info')),
	CONSTRAINT "proactive_clinical_alerts_status_check"
		CHECK ("status" IN ('active', 'acknowledged', 'resolved', 'dismissed')),
	CONSTRAINT "uq_proactive_clinical_alerts_org_domain_dedupe"
		UNIQUE ("organization_id", "alert_domain", "dedupe_key"),
	CONSTRAINT "proactive_clinical_alerts_organization_id_organizations_id_fk"
		FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
	CONSTRAINT "proactive_clinical_alerts_patient_id_patients_id_fk"
		FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE CASCADE,
	CONSTRAINT "proactive_clinical_alerts_acknowledged_by_user_id_users_id_fk"
		FOREIGN KEY ("acknowledged_by_user_id") REFERENCES "public"."users"("id") ON DELETE SET NULL
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_proactive_clinical_alerts_org_status_domain"
	ON "proactive_clinical_alerts" ("organization_id", "status", "alert_domain", "created_at");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_proactive_clinical_alerts_org_expires"
	ON "proactive_clinical_alerts" ("organization_id", "expires_at");--> statement-breakpoint

ALTER TABLE "proactive_clinical_alerts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "proactive_clinical_alerts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "proactive_clinical_alerts";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "proactive_clinical_alerts"
	USING (
		current_setting('app.superuser_bypass', true) = 'on'
		OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	)
	WITH CHECK (
		"organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
	);--> statement-breakpoint

-- 3. Индексированный ключ идемпотентности для очереди фоновых задач (вместо JSONB-скана)
ALTER TABLE "system_background_jobs"
	ADD COLUMN IF NOT EXISTS "idempotency_key" text;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_background_jobs_idempotency_key"
	ON "system_background_jobs" ("idempotency_key")
	WHERE "idempotency_key" IS NOT NULL;--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "uq_system_background_jobs_org_queue_task_idempotency"
	ON "system_background_jobs" ("organization_id", "queue_name", "task_name", "idempotency_key")
	WHERE "idempotency_key" IS NOT NULL;
