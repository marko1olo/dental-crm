import type { MutationVector, SyncMutationEntityKind } from "@dental/shared";
import { sql } from "drizzle-orm";
import {
	bigint,
	bigserial,
	check,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
	varchar,
} from "drizzle-orm/pg-core";
import { clinics, organizations } from "./auth.js";
import { patients } from "./patients.js";

/**
 * Server-side idempotency log for all synchronized and direct mutations.
 * Enforces exactly-once execution, prevents double spending and duplicate billing receipts.
 */
export const syncIdempotencyRecords = pgTable(
	"sync_idempotency_records",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "cascade" }),
		idempotencyKey: text("idempotency_key").notNull(),
		payloadHash: text("payload_hash").notNull(),
		entityKind: text("entity_kind").$type<SyncMutationEntityKind>().notNull(),
		entityId: text("entity_id").notNull(),
		action: text("action").notNull(),
		responseStatus: integer("response_status").notNull().default(200),
		responseJson: jsonb("response_json").$type<Record<string, unknown> | null>(),
		clientMutationVector: jsonb("client_mutation_vector").$type<MutationVector | null>(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgIdempotencyKeyIdx: uniqueIndex(
			"sync_idempotency_records_org_key_idx",
		).on(t.organizationId, t.idempotencyKey),
		organizationIdIdx: index(
			"sync_idempotency_records_organization_id_idx",
		).on(t.organizationId),
		orgEntityIdx: index("sync_idempotency_records_org_entity_idx").on(
			t.organizationId,
			t.entityKind,
			t.entityId,
		),
		orgCreatedIdx: index("idx_sync_idempotency_records_org_created").on(
			t.organizationId,
			t.createdAt,
		),
	}),
);

export type SyncIdempotencyRecord =
	typeof syncIdempotencyRecords.$inferSelect;
export type NewSyncIdempotencyRecord =
	typeof syncIdempotencyRecords.$inferInsert;

/**
 * Field-level vector clock state for entities.
 * Tracks per-field timestamps and versions for deterministic CRDT conflict resolution.
 */
export const syncEntityVectors = pgTable(
	"sync_entity_vectors",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "cascade" }),
		entityKind: text("entity_kind").$type<SyncMutationEntityKind>().notNull(),
		entityId: text("entity_id").notNull(),
		currentVersion: integer("current_version").notNull().default(1),
		rowVersion: integer("row_version").notNull().default(1),
		vectorJson: jsonb("vector_json").$type<MutationVector>().notNull().default({}),
		lastMutationId: text("last_mutation_id"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgEntityKindIdIdx: uniqueIndex(
			"sync_entity_vectors_org_kind_entity_idx",
		).on(t.organizationId, t.entityKind, t.entityId),
		organizationIdIdx: index(
			"sync_entity_vectors_organization_id_idx",
		).on(t.organizationId),
	}),
);

export type SyncEntityVector = typeof syncEntityVectors.$inferSelect;
export type NewSyncEntityVector = typeof syncEntityVectors.$inferInsert;

/**
 * Deletion tombstones for offline catch-up sync (`pullChanges`).
 * Ensures deleted/archived/voided entities propagate reliably to offline clients.
 */
export const syncTombstones = pgTable(
	"sync_tombstones",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "cascade" }),
		clinicId: uuid("clinic_id").references(() => clinics.id, {
			onDelete: "restrict",
		}),
		entityKind: text("entity_kind").$type<SyncMutationEntityKind>().notNull(),
		entityId: text("entity_id").notNull(),
		hlcTs: text("hlc_ts"),
		seqId: bigint("seq_id", { mode: "bigint" }),
		deletedAt: timestamp("deleted_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		deletedByUserId: uuid("deleted_by_user_id"),
		reason: text("reason"),
	},
	(t) => ({
		orgEntityKindIdIdx: uniqueIndex(
			"sync_tombstones_org_kind_entity_idx",
		).on(t.organizationId, t.entityKind, t.entityId),
		orgDeletedIdIdx: index("sync_tombstones_org_deleted_id_idx").on(
			t.organizationId,
			t.deletedAt,
			t.id,
		),
		orgClinicHlcIdx: index("idx_sync_tombstones_org_clinic_hlc").on(
			t.organizationId,
			t.clinicId,
			t.hlcTs,
		),
		orgSeqIdx: index("idx_sync_tombstones_org_seq").on(
			t.organizationId,
			t.seqId,
		),
		clinicIdPartialIdx: index("sync_tombstones_clinic_id_idx")
			.on(t.clinicId)
			.where(sql`${t.clinicId} IS NOT NULL`),
	}),
);

export type SyncTombstone = typeof syncTombstones.$inferSelect;
export type NewSyncTombstone = typeof syncTombstones.$inferInsert;

export type SyncChangeLogEntityKind =
	| SyncMutationEntityKind
	| "treatment_plan"
	| "service_catalog_item"
	| "chair"
	| "user"
	| "family_group"
	| "dms_guarantee_letter";

export type SyncChangeLogOp = "upsert" | "delete";

/**
 * Append-only monotonic per-tenant change log (`seq_id BIGSERIAL`) for reliable keyset sync pull
 * and WebSocket reconnect catch-up (`lastSeqId`) across all clinical and financial entities.
 */
export const syncChangeLog = pgTable(
	"sync_change_log",
	{
		seqId: bigserial("seq_id", { mode: "bigint" }).notNull(),
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "cascade" }),
		entityKind: text("entity_kind").$type<SyncChangeLogEntityKind>().notNull(),
		entityId: text("entity_id").notNull(),
		op: text("op").$type<SyncChangeLogOp>().notNull(),
		changedAt: timestamp("changed_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgSeqIdx: index("sync_change_log_org_seq_idx").on(t.organizationId, t.seqId),
		orgKindEntityIdx: index("sync_change_log_org_kind_entity_idx").on(
			t.organizationId,
			t.entityKind,
			t.entityId,
		),
		orgChangedSeqIdx: index("idx_sync_change_log_org_changed_seq").on(
			t.organizationId,
			t.changedAt,
			t.seqId,
		),
		opCheck: check("sync_change_log_op_check", sql`${t.op} IN ('upsert', 'delete')`),
	}),
);

export type SyncChangeLogRow = typeof syncChangeLog.$inferSelect;
export type NewSyncChangeLogRow = typeof syncChangeLog.$inferInsert;

export type MediaBackfillJobState =
	| "pending"
	| "in_progress"
	| "completed"
	| "failed"
	| "quarantined"
	| "cancelled";

/**
 * M6 / W21 Streaming Media Backfill Queue (concurrency=1, opt-in encrypted source URL).
 * Stores queued external CRM media assets for low-RAM night-window backfill with SHA-256 deduplication.
 */
export const migrationMediaBackfillQueue = pgTable(
	"migration_media_backfill_queue",
	{
		jobId: uuid("job_id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id").references(() => clinics.id, {
			onDelete: "restrict",
		}),
		externalUrlEncrypted: text("external_url_encrypted").notNull(),
		targetPatientId: uuid("target_patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		sha256: varchar("sha256", { length: 64 }),
		state: varchar("state", { length: 32 })
			.$type<MediaBackfillJobState>()
			.notNull()
			.default("pending"),
		attempts: integer("attempts").notNull().default(0),
		nextRetryAt: timestamp("next_retry_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		lastError: text("last_error"),
		rowVersion: integer("row_version").notNull().default(1),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgClinicStateRetryIdx: index(
			"idx_migration_media_backfill_org_clinic_state_retry",
		).on(t.organizationId, t.clinicId, t.state, t.nextRetryAt),
		orgPatientIdx: index("idx_migration_media_backfill_org_patient").on(
			t.organizationId,
			t.targetPatientId,
		),
		orgSha256Idx: index("idx_migration_media_backfill_org_sha256").on(
			t.organizationId,
			t.sha256,
		),
		stateCheck: check(
			"chk_migration_media_backfill_state",
			sql`${t.state} IN ('pending', 'in_progress', 'completed', 'failed', 'quarantined', 'cancelled')`,
		),
	}),
);

export type MigrationMediaBackfillJob =
	typeof migrationMediaBackfillQueue.$inferSelect;
export type NewMigrationMediaBackfillJob =
	typeof migrationMediaBackfillQueue.$inferInsert;

/**
 * HYB-05 Per-device sync cursor watermark for safe retention pruning of `sync_change_log`.
 */
export const syncDeviceWatermarks = pgTable(
	"sync_device_watermarks",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id").references(() => clinics.id, {
			onDelete: "restrict",
		}),
		clientId: text("client_id").notNull(),
		lastSyncedSeqId: bigint("last_synced_seq_id", { mode: "bigint" })
			.notNull()
			.default(sql`0`),
		lastPullAt: timestamp("last_pull_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		rowVersion: integer("row_version").notNull().default(1),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgClientUq: uniqueIndex("uq_sync_device_watermarks_org_client").on(
			t.organizationId,
			t.clientId,
		),
		orgSeqIdx: index("idx_sync_device_watermarks_org_seq").on(
			t.organizationId,
			t.lastSyncedSeqId,
		),
	}),
);

export type SyncDeviceWatermark = typeof syncDeviceWatermarks.$inferSelect;
export type NewSyncDeviceWatermark = typeof syncDeviceWatermarks.$inferInsert;
