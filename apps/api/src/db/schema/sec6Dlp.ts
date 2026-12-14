import { sql } from "drizzle-orm";
import {
	boolean,
	index,
	integer,
	pgTable,
	text,
	timestamp,
	uuid,
} from "drizzle-orm/pg-core";
import { clinics, organizations, users } from "./auth.js";
import { patients } from "./patientsSchema/patientCore.js";

export const dlpClinicPolicies = pgTable("dlp_clinic_policies", {
	organizationId: uuid("organization_id")
		.primaryKey()
		.references(() => organizations.id, { onDelete: "restrict" }),
	enabled: boolean("enabled").notNull().default(true),
	autoBypassSoloDoctor: boolean("auto_bypass_solo_doctor").notNull().default(true),
	maskPhonesInLists: boolean("mask_phones_in_lists").notNull().default(true),
	maskExemptRoles: text("mask_exempt_roles")
		.array()
		.notNull()
		.default(sql`ARRAY['owner']::text[]`),
	foreignCardsHourlyLimit: integer("foreign_cards_hourly_limit").notNull().default(45),
	keysetPagesPerMinuteLimit: integer("keyset_pages_per_minute_limit").notNull().default(8),
	requireOwnerStepupForExport: boolean("require_owner_stepup_for_export").notNull().default(true),
	watermarkPdfExports: boolean("watermark_pdf_exports").notNull().default(true),
	notifyOwnerTelegram: boolean("notify_owner_telegram").notNull().default(true),
	updatedByUserId: uuid("updated_by_user_id").references(() => users.id, {
		onDelete: "set null",
	}),
	updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const dlpPhoneRevealLogs = pgTable(
	"dlp_phone_reveal_logs",
	{
		id: uuid("id").default(sql`uuidv7()`).primaryKey(),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id").references(() => clinics.id, { onDelete: "set null" }),
		actorUserId: uuid("actor_user_id")
			.notNull()
			.references(() => users.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		reason: text("reason").notNull(),
		wasInActorSchedule: boolean("was_in_actor_schedule").notNull().default(false),
		ipAddress: text("ip_address"),
		revealedAt: timestamp("revealed_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(t) => [
		index("idx_dlp_phone_reveal_org_actor_time").on(
			t.organizationId,
			t.actorUserId,
			t.revealedAt,
		),
	],
);

export const dlpExfiltrationIncidents = pgTable(
	"dlp_exfiltration_incidents",
	{
		id: uuid("id").default(sql`uuidv7()`).primaryKey(),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		actorUserId: uuid("actor_user_id")
			.notNull()
			.references(() => users.id, { onDelete: "restrict" }),
		triggerKind: text("trigger_kind").notNull(),
		observedCount: integer("observed_count").notNull(),
		thresholdValue: integer("threshold_value").notNull(),
		samplePatientIds: uuid("sample_patient_ids")
			.array()
			.notNull()
			.default(sql`ARRAY[]::uuid[]`),
		softBlockedUntil: timestamp("soft_blocked_until", { withTimezone: true }),
		status: text("status").notNull().default("open"),
		resolvedByUserId: uuid("resolved_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		resolutionNote: text("resolution_note"),
		ipAddress: text("ip_address"),
		userAgent: text("user_agent"),
		detectedAt: timestamp("detected_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(t) => [index("idx_dlp_incidents_org_status").on(t.organizationId, t.status, t.detectedAt)],
);

export const dlpExportApprovals = pgTable(
	"dlp_export_approvals",
	{
		id: uuid("id").default(sql`uuidv7()`).primaryKey(),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		ownerUserId: uuid("owner_user_id")
			.notNull()
			.references(() => users.id, { onDelete: "restrict" }),
		exportScope: text("export_scope").notNull(),
		verificationMethod: text("verification_method").notNull(),
		approvalTokenHash: text("approval_token_hash").notNull().unique(),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
		consumedAt: timestamp("consumed_at", { withTimezone: true }),
		rowsExported: integer("rows_exported"),
		exportSha256: text("export_sha256"),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(t) => [
		index("idx_dlp_export_approvals_org_created").on(t.organizationId, t.createdAt),
	],
);
