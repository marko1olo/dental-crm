import type { MutationVector, SyncMutationEntityKind } from "@dental/shared";
import { sql } from "drizzle-orm";
import {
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
} from "drizzle-orm/pg-core";
import { organizations } from "./auth.js";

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
		entityKind: text("entity_kind").$type<SyncMutationEntityKind>().notNull(),
		entityId: text("entity_id").notNull(),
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
		seqId: bigserial("seq_id", { mode: "number" }).notNull(),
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
		opCheck: check("sync_change_log_op_check", sql`${t.op} IN ('upsert', 'delete')`),
	}),
);

export type SyncChangeLogRow = typeof syncChangeLog.$inferSelect;
export type NewSyncChangeLogRow = typeof syncChangeLog.$inferInsert;
