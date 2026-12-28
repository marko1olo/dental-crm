import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	unique,
	uuid,
} from "drizzle-orm/pg-core";
import { organizations, users } from "./auth.js";
import { visits } from "./clinical/visitsSchema.js";
import { patients } from "./patients.js";

export type AiUsagePrivacyMode = "disabled" | "rf_only" | "anonymized_cloud";

export type AiUsageCostBucket =
	| "clinical_copilot"
	| "ambient_scribe"
	| "vision_critic"
	| "voice_stt"
	| "chairside_clinical"
	| "configurator_manual"
	| "scheduled_automation"
	| "vision_implant_critic"
	| "subagent_offload";

export const aiUsageLedger = pgTable(
	"ai_usage_ledger",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		userId: uuid("user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		provider: text("provider").notNull(),
		model: text("model").notNull(),
		feature: text("feature").notNull(),
		privacyMode: text("privacy_mode")
			.$type<AiUsagePrivacyMode>()
			.notNull()
			.default("anonymized_cloud"),
		isByok: boolean("is_byok").notNull().default(false),
		promptTokens: integer("prompt_tokens").notNull().default(0),
		completionTokens: integer("completion_tokens").notNull().default(0),
		audioSeconds: integer("audio_seconds").notNull().default(0),
		estimatedCostKopecks: bigint("estimated_cost_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		cachedPromptTokens: integer("cached_prompt_tokens").notNull().default(0),
		latencyMs: integer("latency_ms").notNull().default(0),
		routingTier: text("routing_tier").notNull().default("chairside_fast"),
		costBucket: text("cost_bucket")
			.$type<AiUsageCostBucket>()
			.notNull()
			.default("clinical_copilot"),
		isLocal: boolean("is_local").notNull().default(false),
		visitId: uuid("visit_id").references(() => visits.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgCreatedIdx: index("idx_ai_usage_ledger_org_created").on(
			t.organizationId,
			t.createdAt,
		),
		orgFeatureCreatedIdx: index("idx_ai_usage_ledger_org_feature_created").on(
			t.organizationId,
			t.feature,
			t.createdAt,
		),
	}),
);

export type AiUsageLedgerRow = typeof aiUsageLedger.$inferSelect;
export type NewAiUsageLedgerRow = typeof aiUsageLedger.$inferInsert;

export type ProactiveClinicalAlertSeverity = "critical" | "warning" | "info";
export type ProactiveClinicalAlertStatus =
	| "active"
	| "acknowledged"
	| "resolved"
	| "dismissed";

export const proactiveClinicalAlerts = pgTable(
	"proactive_clinical_alerts",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			// SAFE CASCADE: ephemeral expiring proactive alert cache
			.references(() => organizations.id, { onDelete: "cascade" }),
		alertDomain: text("alert_domain").notNull(),
		dedupeKey: text("dedupe_key").notNull(),
		patientId: uuid("patient_id").references(() => patients.id, {
			// SAFE CASCADE: ephemeral expiring proactive alert cache
			onDelete: "cascade",
		}),
		appointmentId: uuid("appointment_id"),
		visitId: uuid("visit_id"),
		severity: text("severity")
			.$type<ProactiveClinicalAlertSeverity>()
			.notNull()
			.default("warning"),
		title: text("title").notNull(),
		message: text("message").notNull(),
		payloadJson: jsonb("payload_json")
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		status: text("status")
			.$type<ProactiveClinicalAlertStatus>()
			.notNull()
			.default("active"),
		acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
		acknowledgedByUserId: uuid("acknowledged_by_user_id").references(
			() => users.id,
			{ onDelete: "set null" },
		),
		expiresAt: timestamp("expires_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		uqOrgDomainDedupe: unique(
			"uq_proactive_clinical_alerts_org_domain_dedupe",
		).on(t.organizationId, t.alertDomain, t.dedupeKey),
		orgStatusDomainIdx: index(
			"idx_proactive_clinical_alerts_org_status_domain",
		).on(t.organizationId, t.status, t.alertDomain, t.createdAt),
		orgExpiresIdx: index("idx_proactive_clinical_alerts_org_expires").on(
			t.organizationId,
			t.expiresAt,
		),
		patientIdIdx: index("proactive_clinical_alerts_patient_id_idx").on(
			t.patientId,
		),
		acknowledgedByUserIdIdx: index(
			"proactive_clinical_alerts_acknowledged_by_user_id_idx",
		).on(t.acknowledgedByUserId),
	}),
);

export type ProactiveClinicalAlertRow =
	typeof proactiveClinicalAlerts.$inferSelect;
export type NewProactiveClinicalAlertRow =
	typeof proactiveClinicalAlerts.$inferInsert;
