import type {
	FleetReleaseChannel,
	OpenApiScope,
	OutboundWebhookDeliveryStatus,
	OutboundWebhookEventType,
} from "@dental/shared";
import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	date,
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

export type DrRestoreDrillStatus = "passed" | "failed";

export const drRestoreDrillRuns = pgTable(
	"dr_restore_drill_runs",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		backupFileName: text("backup_file_name").notNull(),
		backupMigrationHead: text("backup_migration_head").notNull(),
		authTagVerified: boolean("auth_tag_verified").notNull().default(false),
		schemaParityVerified: boolean("schema_parity_verified")
			.notNull()
			.default(false),
		fkDagRestoreVerified: boolean("fk_dag_restore_verified")
			.notNull()
			.default(false),
		mediaVaultSampledCount: integer("media_vault_sampled_count")
			.notNull()
			.default(0),
		mediaVaultVerifiedCount: integer("media_vault_verified_count")
			.notNull()
			.default(0),
		restoredRowsTotal: bigint("restored_rows_total", { mode: "bigint" })
			.notNull()
			.default(0n),
		durationMs: integer("duration_ms").notNull().default(0),
		status: text("status").$type<DrRestoreDrillStatus>().notNull(),
		failureSummary: text("failure_summary"),
		executedAt: timestamp("executed_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgExecIdx: index("idx_dr_restore_drill_org_exec").on(
			t.organizationId,
			t.executedAt,
		),
	}),
);

export type DrRestoreDrillRunRow = typeof drRestoreDrillRuns.$inferSelect;
export type NewDrRestoreDrillRunRow = typeof drRestoreDrillRuns.$inferInsert;

export const fleetNodes = pgTable(
	"fleet_nodes",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id").references(() => clinics.id, {
			onDelete: "set null",
		}),
		nodeFingerprint: text("node_fingerprint").notNull(),
		ed25519PublicKeyPem: text("ed25519_public_key_pem").notNull(),
		releaseChannel: text("release_channel")
			.$type<FleetReleaseChannel>()
			.notNull()
			.default("stable"),
		pinnedVersion: text("pinned_version"),
		appVersion: text("app_version").notNull(),
		migrationHead: text("migration_head").notNull(),
		osPlatform: text("os_platform").notNull(),
		diskFreeMb: integer("disk_free_mb"),
		lastBackupAt: timestamp("last_backup_at", { withTimezone: true }),
		lastRestoreDrillOk: boolean("last_restore_drill_ok"),
		fnExpiresAt: date("fn_expires_at", { mode: "string" }),
		dlqTotalCount: integer("dlq_total_count").notNull().default(0),
		rollbackEventsCount: integer("rollback_events_count").notNull().default(0),
		lastRollbackAt: timestamp("last_rollback_at", { withTimezone: true }),
		lastHeartbeatAt: timestamp("last_heartbeat_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		nodeFingerprintUniq: unique("fleet_nodes_node_fingerprint_uniq").on(
			t.nodeFingerprint,
		),
		orgChannelIdx: index("idx_fleet_nodes_org_channel").on(
			t.organizationId,
			t.releaseChannel,
			t.lastHeartbeatAt,
		),
	}),
);

export type FleetNodeRow = typeof fleetNodes.$inferSelect;
export type NewFleetNodeRow = typeof fleetNodes.$inferInsert;

export const organizationApiKeys = pgTable(
	"organization_api_keys",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		name: text("name").notNull(),
		keyPrefix: text("key_prefix").notNull(),
		keyHash: text("key_hash").notNull(),
		scopes: text("scopes").array().$type<OpenApiScope[]>().notNull(),
		rateLimitRpm: integer("rate_limit_rpm").notNull().default(120),
		allowClinicalDiagnoses: boolean("allow_clinical_diagnoses")
			.notNull()
			.default(false),
		expiresAt: timestamp("expires_at", { withTimezone: true }),
		revokedAt: timestamp("revoked_at", { withTimezone: true }),
		lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
		createdByUserId: uuid("created_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		keyHashUniq: unique("organization_api_keys_key_hash_uniq").on(t.keyHash),
		orgActiveIdx: index("idx_organization_api_keys_org_active").on(
			t.organizationId,
			t.revokedAt,
			t.createdAt,
		),
	}),
);

export type OrganizationApiKeyRow = typeof organizationApiKeys.$inferSelect;
export type NewOrganizationApiKeyRow = typeof organizationApiKeys.$inferInsert;

export const outboundWebhookSubscriptions = pgTable(
	"outbound_webhook_subscriptions",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		name: text("name").notNull(),
		targetUrl: text("target_url").notNull(),
		signingSecretVaultKey: text("signing_secret_vault_key").notNull(),
		eventTypes: text("event_types")
			.array()
			.$type<OutboundWebhookEventType[]>()
			.notNull(),
		allowClinicalDiagnoses: boolean("allow_clinical_diagnoses")
			.notNull()
			.default(false),
		isActive: boolean("is_active").notNull().default(true),
		consecutiveFailures: integer("consecutive_failures").notNull().default(0),
		disabledReason: text("disabled_reason"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgActiveIdx: index("idx_outbound_webhook_subscriptions_org_active").on(
			t.organizationId,
			t.isActive,
		),
	}),
);

export type OutboundWebhookSubscriptionRow =
	typeof outboundWebhookSubscriptions.$inferSelect;
export type NewOutboundWebhookSubscriptionRow =
	typeof outboundWebhookSubscriptions.$inferInsert;

export const outboundWebhookDeliveries = pgTable(
	"outbound_webhook_deliveries",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		subscriptionId: uuid("subscription_id")
			.notNull()
			.references(() => outboundWebhookSubscriptions.id, {
				onDelete: "restrict",
			}),
		eventId: uuid("event_id").notNull(),
		eventType: text("event_type").$type<OutboundWebhookEventType>().notNull(),
		payloadJson: jsonb("payload_json")
			.$type<Record<string, unknown>>()
			.notNull(),
		status: text("status")
			.$type<OutboundWebhookDeliveryStatus>()
			.notNull()
			.default("pending"),
		attemptCount: integer("attempt_count").notNull().default(0),
		lastHttpStatus: integer("last_http_status"),
		lastError: text("last_error"),
		nextRetryAt: timestamp("next_retry_at", { withTimezone: true }),
		deliveredAt: timestamp("delivered_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		dueIdx: index("idx_wh_deliveries_due")
			.on(t.status, t.nextRetryAt)
			.where(sql`"status" IN ('pending', 'retrying')`),
		orgSubCreatedIdx: index("idx_wh_deliveries_org_sub_created").on(
			t.organizationId,
			t.subscriptionId,
			t.createdAt,
		),
	}),
);

export type OutboundWebhookDeliveryRow =
	typeof outboundWebhookDeliveries.$inferSelect;
export type NewOutboundWebhookDeliveryRow =
	typeof outboundWebhookDeliveries.$inferInsert;
