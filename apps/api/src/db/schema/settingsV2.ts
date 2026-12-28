import { sql } from "drizzle-orm";
import {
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
import { chairs } from "./schedule/chairsTable.js";

export interface PermissionOverridesPayload {
	allow: string[];
	deny: string[];
}

export const clinicSettingsV2 = pgTable(
	"clinic_settings_v2",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			// SAFE CASCADE: scoped clinic settings configuration
			.references(() => organizations.id, { onDelete: "cascade" }),
		scopeType: text("scope_type").notNull(),
		scopeId: uuid("scope_id").notNull(),
		settingKey: text("setting_key").notNull(),
		valueJson: jsonb("value_json").notNull(),
		valueVersion: integer("value_version").notNull().default(1),
		updatedByUserId: uuid("updated_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		scopeKeyUnique: unique("uq_clinic_settings_v2_scope_key").on(
			t.organizationId,
			t.scopeType,
			t.scopeId,
			t.settingKey,
		),
		orgScopeIdx: index("idx_clinic_settings_v2_org_scope").on(
			t.organizationId,
			t.scopeType,
			t.scopeId,
		),
		orgKeyIdx: index("idx_clinic_settings_v2_org_key").on(
			t.organizationId,
			t.settingKey,
		),
		updatedByUserIdIdx: index("clinic_settings_v2_updated_by_user_id_idx").on(
			t.updatedByUserId,
		),
		scopeTypeCheck: check(
			"chk_clinic_settings_v2_scope_type",
			sql`${t.scopeType} IN ('org', 'branch', 'workstation', 'user')`,
		),
	}),
);

export const clinicEncryptedSecrets = pgTable(
	"clinic_encrypted_secrets",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			// SAFE CASCADE: scoped encrypted provider credentials config
			.references(() => organizations.id, { onDelete: "cascade" }),
		scopeType: text("scope_type").notNull(),
		scopeId: uuid("scope_id").notNull(),
		secretKey: text("secret_key").notNull(),
		providerGroup: text("provider_group").notNull(),
		encryptedPayload: text("encrypted_payload").notNull(),
		encryptionKid: text("encryption_kid").notNull(),
		maskedHint: text("masked_hint").notNull(),
		allowedEgressHosts: text("allowed_egress_hosts")
			.array()
			.notNull()
			.default(sql`'{}'::text[]`),
		lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }),
		lastVerifyOk: boolean("last_verify_ok"),
		lastVerifyMessage: text("last_verify_message"),
		updatedByUserId: uuid("updated_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		scopeKeyUnique: unique("uq_clinic_encrypted_secrets_scope_key").on(
			t.organizationId,
			t.scopeType,
			t.scopeId,
			t.secretKey,
		),
		orgGroupIdx: index("idx_clinic_encrypted_secrets_org_group").on(
			t.organizationId,
			t.providerGroup,
		),
		kidIdx: index("idx_clinic_encrypted_secrets_kid").on(t.encryptionKid),
		scopeTypeCheck: check(
			"chk_clinic_encrypted_secrets_scope_type",
			sql`${t.scopeType} IN ('org', 'branch', 'workstation', 'user')`,
		),
	}),
);

export const workstationProfiles = pgTable(
	"workstation_profiles",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			// SAFE CASCADE: workstation hardware profile config
			.references(() => organizations.id, { onDelete: "cascade" }),
		clinicId: uuid("clinic_id").references(() => clinics.id, {
			onDelete: "set null",
		}),
		chairId: uuid("chair_id").references(() => chairs.id, {
			onDelete: "set null",
		}),
		deviceFingerprint: text("device_fingerprint").notNull(),
		displayName: text("display_name").notNull(),
		platform: text("platform").notNull(),
		nodeRole: text("node_role").notNull().default("client_workstation"),
		hardwareTier: text("hardware_tier").notNull().default("balanced"),
		lowSpecOverride: text("low_spec_override").notNull().default("auto"),
		peripheralsJson: jsonb("peripherals_json")
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		localBridgesJson: jsonb("local_bridges_json")
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		lanIp: text("lan_ip"),
		appVersion: text("app_version"),
		lanHttpsPort: integer("lan_https_port").notNull().default(4443),
		localAgentPort: integer("local_agent_port").notNull().default(4190),
		caFingerprintSha256: text("ca_fingerprint_sha256"),
		secondMonitorDisplayId: text("second_monitor_display_id"),
		firewallStatusJson: jsonb("firewall_status_json")
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		lastSelfHealAt: timestamp("last_self_heal_at", { withTimezone: true }),
		isActive: boolean("is_active").notNull().default(true),
		lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgFingerprintUnique: unique("uq_workstation_org_fingerprint").on(
			t.organizationId,
			t.deviceFingerprint,
		),
		orgClinicIdx: index("idx_workstation_profiles_org_clinic").on(
			t.organizationId,
			t.clinicId,
		),
	}),
);

export const settingsAuditLog = pgTable(
	"settings_audit_log",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		batchId: uuid("batch_id").notNull(),
		scopeType: text("scope_type").notNull(),
		scopeId: uuid("scope_id").notNull(),
		settingKey: text("setting_key").notNull(),
		isSecret: boolean("is_secret").notNull().default(false),
		oldValueJson: jsonb("old_value_json"),
		newValueJson: jsonb("new_value_json"),
		changeSource: text("change_source").notNull(),
		actorUserId: uuid("actor_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		actorDisplayName: text("actor_display_name"),
		reason: text("reason"),
		revertedAt: timestamp("reverted_at", { withTimezone: true }),
		revertedByUserId: uuid("reverted_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		revertBatchId: uuid("revert_batch_id"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgTimeIdx: index("idx_settings_audit_log_org_time").on(
			t.organizationId,
			t.createdAt,
			t.id,
		),
		orgKeyIdx: index("idx_settings_audit_log_org_key").on(
			t.organizationId,
			t.settingKey,
			t.createdAt,
		),
		batchIdx: index("idx_settings_audit_log_batch").on(
			t.organizationId,
			t.batchId,
		),
	}),
);

export const userOnboardingProgress = pgTable(
	"user_onboarding_progress",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			// SAFE CASCADE: ephemeral user onboarding progress state
			.references(() => organizations.id, { onDelete: "cascade" }),
		userId: uuid("user_id")
			.notNull()
			// SAFE CASCADE: ephemeral user onboarding progress state
			.references(() => users.id, { onDelete: "cascade" }),
		roleTrackId: text("role_track_id").notNull(),
		status: text("status").notNull().default("not_started"),
		completedStepsJson: jsonb("completed_steps_json")
			.$type<string[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		checklistDismissedKeys: jsonb("checklist_dismissed_keys")
			.$type<string[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		trainingSandboxPatientId: uuid("training_sandbox_patient_id").references(
			() => patients.id,
			{ onDelete: "set null" },
		),
		trainingSandboxExpiresAt: timestamp("training_sandbox_expires_at", {
			withTimezone: true,
		}),
		startedAt: timestamp("started_at", { withTimezone: true }),
		completedAt: timestamp("completed_at", { withTimezone: true }),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgUserUnique: unique("uq_user_onboarding_org_user").on(
			t.organizationId,
			t.userId,
		),
		userIdIdx: index("user_onboarding_progress_user_id_idx").on(t.userId),
		trainingSandboxPatientIdIdx: index(
			"user_onboarding_progress_training_sandbox_patient_id_idx",
		)
			.on(t.trainingSandboxPatientId)
			.where(sql`${t.trainingSandboxPatientId} IS NOT NULL`),
	}),
);
