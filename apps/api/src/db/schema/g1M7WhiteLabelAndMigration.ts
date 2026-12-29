import {
	DEFAULT_CLINIC_MOBILE_APP_BACKGROUND_COLOR,
	DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR,
} from "@dental/shared";
import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	check,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	unique,
	uuid,
} from "drizzle-orm/pg-core";
import { clinics, organizations, users } from "./auth.js";
import { patients } from "./patients.js";
import { migrationBundles } from "./system.js";

export const clinicMobileApps = pgTable(
	"clinic_mobile_apps",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id").references(() => clinics.id, { onDelete: "set null" }),
		clinicSlug: text("clinic_slug").notNull(),
		appName: text("app_name").notNull(),
		shortName: text("short_name").notNull(),
		themeColor: text("theme_color").notNull().default(DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR),
		backgroundColor: text("background_color").notNull().default(DEFAULT_CLINIC_MOBILE_APP_BACKGROUND_COLOR),
		iconSourceStorageKey: text("icon_source_storage_key"),
		iconsGeneratedAt: timestamp("icons_generated_at", { withTimezone: true }),
		manifestVersion: integer("manifest_version").notNull().default(1),
		androidPackageId: text("android_package_id"),
		rustoreUrl: text("rustore_url"),
		apkBuildStatus: text("apk_build_status").notNull().default("not_built"),
		apkVersionCode: integer("apk_version_code").notNull().default(1),
		apkVersionName: text("apk_version_name").notNull().default("1.0.0"),
		apkArtifactKey: text("apk_artifact_key"),
		apkSha256: text("apk_sha256"),
		apkLastError: text("apk_last_error"),
		signingKeystoreEncrypted: text("signing_keystore_encrypted"),
		signingKeyAlias: text("signing_key_alias"),
		signingKeyPasswordEncrypted: text("signing_key_password_encrypted"),
		vapidPublicKey: text("vapid_public_key"),
		vapidPrivateKeyEncrypted: text("vapid_private_key_encrypted"),
		isEnabled: boolean("is_enabled").notNull().default(true),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => ({
		uqOrg: unique("uq_clinic_mobile_apps_org").on(table.organizationId),
		uqSlug: unique("uq_clinic_mobile_apps_slug").on(table.clinicSlug),
		idxOrg: index("idx_clinic_mobile_apps_org").on(table.organizationId, table.isEnabled),
		chkSlug: check("chk_clinic_mobile_apps_slug", sql`${table.clinicSlug} ~ '^[a-z][a-z0-9_-]{1,40}$'`),
		chkApkStatus: check(
			"chk_clinic_mobile_apps_apk_status",
			sql`${table.apkBuildStatus} IN ('not_built', 'queued', 'building', 'ready', 'failed', 'signing_key_missing')`,
		),
	}),
);

export const pushSubscriptions = pgTable(
	"push_subscriptions",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			// SAFE CASCADE: ephemeral push notification device token
			.references(() => organizations.id, { onDelete: "cascade" }),
		// SAFE CASCADE: ephemeral push notification device token
		patientId: uuid("patient_id").references(() => patients.id, { onDelete: "cascade" }),
		// SAFE CASCADE: ephemeral push notification device token
		userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
		platform: text("platform").notNull().default("webpush"),
		endpoint: text("endpoint"),
		p256dh: text("p256dh"),
		authSecret: text("auth_secret"),
		fcmToken: text("fcm_token"),
		userAgent: text("user_agent"),
		isActive: boolean("is_active").notNull().default(true),
		revokedAt: timestamp("revoked_at", { withTimezone: true }),
		revokeReason: text("revoke_reason"),
		lastPushedAt: timestamp("last_pushed_at", { withTimezone: true }),
		failureCount: integer("failure_count").notNull().default(0),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => ({
		uqOrgEndpoint: unique("uq_push_subscriptions_org_endpoint").on(table.organizationId, table.endpoint),
		uqOrgFcm: unique("uq_push_subscriptions_org_fcm").on(table.organizationId, table.fcmToken),
		idxOrgPatientActive: index("idx_push_subscriptions_org_patient_active").on(
			table.organizationId,
			table.patientId,
			table.isActive,
		),
		idxOrgUserActive: index("idx_push_subscriptions_org_user_active").on(
			table.organizationId,
			table.userId,
			table.isActive,
		),
		chkSubject: check(
			"chk_push_subscriptions_subject",
			sql`${table.patientId} IS NOT NULL OR ${table.userId} IS NOT NULL`,
		),
		chkPlatform: check(
			"chk_push_subscriptions_platform",
			sql`${table.platform} IN ('webpush', 'fcm', 'rustore')`,
		),
	}),
);

export const migrationSourceMerges = pgTable(
	"migration_source_merges",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		primaryBundleId: uuid("primary_bundle_id")
			.notNull()
			.references(() => migrationBundles.id, { onDelete: "restrict" }),
		secondaryBundleId: uuid("secondary_bundle_id")
			.notNull()
			.references(() => migrationBundles.id, { onDelete: "restrict" }),
		secondarySourceType: text("secondary_source_type").notNull(),
		matchedExactPhoneCount: integer("matched_exact_phone_count").notNull().default(0),
		matchedFuzzyNameBirthdateCount: integer("matched_fuzzy_name_birthdate_count").notNull().default(0),
		familyCollisionGuardedCount: integer("family_collision_guarded_count").notNull().default(0),
		sharedPhoneQuarantinedCount: integer("shared_phone_quarantined_count").notNull().default(0),
		queuedForManualReviewCount: integer("queued_for_manual_review_count").notNull().default(0),
		newPatientsCreatedCount: integer("new_patients_created_count").notNull().default(0),
		survivorshipPolicyJson: jsonb("survivorship_policy_json").notNull().default(sql`'{}'::jsonb`),
		mergeDetailsJson: jsonb("merge_details_json").notNull().default(sql`'{}'::jsonb`),
		status: text("status").notNull().default("completed"),
		createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => ({
		uqPair: unique("uq_migration_source_merges_pair").on(
			table.organizationId,
			table.primaryBundleId,
			table.secondaryBundleId,
		),
		idxOrgPrimary: index("idx_migration_source_merges_org_primary").on(
			table.organizationId,
			table.primaryBundleId,
			table.createdAt,
		),
		chkType: check(
			"chk_migration_source_merges_type",
			sql`${table.secondarySourceType} IN ('primary_mis', 'secondary_crm', 'excel_pricelist', 'accounting_1c')`,
		),
		chkStatus: check(
			"chk_migration_source_merges_status",
			sql`${table.status} IN ('completed', 'completed_with_warnings', 'failed')`,
		),
	}),
);

export const migrationMediaBackfillJobs = pgTable(
	"migration_media_backfill_jobs",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		bundleId: uuid("bundle_id")
			.notNull()
			.references(() => migrationBundles.id, { onDelete: "restrict" }),
		mode: text("mode").notNull().default("night_window"),
		status: text("status").notNull().default("queued"),
		hotWindowDays: integer("hot_window_days").notNull().default(14),
		nightWindowStartHour: integer("night_window_start_hour").notNull().default(22),
		nightWindowEndHour: integer("night_window_end_hour").notNull().default(7),
		maxThroughputKbps: integer("max_throughput_kbps").notNull().default(4096),
		hotTotalFiles: integer("hot_total_files").notNull().default(0),
		hotCopiedFiles: integer("hot_copied_files").notNull().default(0),
		coldTotalFiles: integer("cold_total_files").notNull().default(0),
		coldCopiedFiles: integer("cold_copied_files").notNull().default(0),
		totalBytesCopied: bigint("total_bytes_copied", { mode: "bigint" }).notNull().default(0n),
		lastCursor: text("last_cursor"),
		lastError: text("last_error"),
		startedAt: timestamp("started_at", { withTimezone: true }),
		completedAt: timestamp("completed_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => ({
		uqBundle: unique("uq_migration_media_backfill_bundle").on(table.organizationId, table.bundleId),
		idxOrgStatus: index("idx_migration_media_backfill_org_status").on(
			table.organizationId,
			table.status,
			table.updatedAt,
		),
		chkMode: check(
			"chk_migration_media_backfill_mode",
			sql`${table.mode} IN ('hot_14d_only', 'night_window', 'continuous_throttled')`,
		),
		chkStatus: check(
			"chk_migration_media_backfill_status",
			sql`${table.status} IN ('queued', 'running_hot', 'running_cold', 'paused_business_hours', 'paused_manual', 'completed', 'failed')`,
		),
	}),
);

export const migrationRevenueAuditReports = pgTable(
	"migration_revenue_audit_reports",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		bundleId: uuid("bundle_id")
			.notNull()
			.references(() => migrationBundles.id, { onDelete: "restrict" }),
		orphanCompletedWorkKopecks: bigint("orphan_completed_work_kopecks", { mode: "bigint" }).notNull().default(0n),
		uncollectedPlansKopecks: bigint("uncollected_plans_kopecks", { mode: "bigint" }).notNull().default(0n),
		unclosedAdvancesKopecks: bigint("unclosed_advances_kopecks", { mode: "bigint" }).notNull().default(0n),
		unbilledConsumablesDeltaKopecks: bigint("unbilled_consumables_delta_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		phantomAppointmentsDeltaKopecks: bigint("phantom_appointments_delta_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		totalFrozenRevenueKopecks: bigint("total_frozen_revenue_kopecks", { mode: "bigint" }).notNull().default(0n),
		topCasesJson: jsonb("top_cases_json").notNull().default(sql`'[]'::jsonb`),
		dataCompletenessWarningsJson: jsonb("data_completeness_warnings_json").notNull().default(sql`'[]'::jsonb`),
		anonymizedExportOnly: boolean("anonymized_export_only").notNull().default(true),
		pdfStorageKey: text("pdf_storage_key"),
		generatedByUserId: uuid("generated_by_user_id").references(() => users.id, { onDelete: "set null" }),
		generatedAt: timestamp("generated_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => ({
		uqBundle: unique("uq_migration_revenue_audit_bundle").on(table.organizationId, table.bundleId),
		idxOrgBundle: index("idx_migration_revenue_audit_org_bundle").on(table.organizationId, table.bundleId),
	}),
);

export type ClinicMobileAppRow = typeof clinicMobileApps.$inferSelect;
export type NewClinicMobileAppRow = typeof clinicMobileApps.$inferInsert;
export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;
export type NewPushSubscriptionRow = typeof pushSubscriptions.$inferInsert;
export type MigrationSourceMergeRow = typeof migrationSourceMerges.$inferSelect;
export type MigrationMediaBackfillJobRow = typeof migrationMediaBackfillJobs.$inferSelect;
export type MigrationRevenueAuditReportRow = typeof migrationRevenueAuditReports.$inferSelect;
