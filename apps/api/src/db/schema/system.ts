import type {
	AnonymizedTableProfile,
	FkGraphSnapshot,
	MigrationBundleClarificationAnswers,
	MigrationBundleEntityKind,
	MigrationBundleLlmTelemetry,
	MigrationBundleSourceKind,
	MigrationBundleSpec,
	MigrationBundleStatus,
	MigrationConfidenceRoute,
	MigrationConnectorKind,
	MigrationEntityBreakdown,
	MigrationFieldLineage,
	MigrationMappingSnapshot,
	MigrationReconciliationCheck,
	MigrationSyncMode,
} from "@dental/shared";
import { sql } from "drizzle-orm";
import {
	type AnyPgColumn,
	bigint,
	boolean,
	index,
	integer,
	jsonb,
	numeric,
	pgTable,
	primaryKey,
	real,
	text,
	timestamp,
	unique,
	uniqueIndex,
	uuid,
	varchar,
} from "drizzle-orm/pg-core";
import {
	migrationEntityKind,
	migrationQuarantineReason,
	migrationQuarantineResolution,
	migrationRunStatus,
	migrationSourceKind,
	migrationStagingStatus,
} from "./_common.js";
import { organizations, users } from "./auth.js";

export const importBatches = pgTable(
	"import_batches",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		sourceName: text("source_name").notNull(),
		status: text("status").notNull(),
		totalRows: integer("total_rows").notNull().default(0),
		importedRows: integer("imported_rows").notNull().default(0),
		skippedRows: integer("skipped_rows").notNull().default(0),
		warningRows: integer("warning_rows").notNull().default(0),
		blockedRows: integer("blocked_rows").notNull().default(0),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		organizationIdIdx: index("import_batches_organization_id_idx").on(
			t.organizationId,
		),
	}),
);

export const auditEvents = pgTable(
	"audit_events",
	{
		id: uuid("id").default(sql`uuidv7()`).notNull(),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		actorUserId: uuid("actor_user_id").references(() => users.id),
		entityType: text("entity_type").notNull(),
		entityId: text("entity_id").notNull(),
		action: text("action").notNull(),
		reason: text("reason"),
		prevHash: text("prev_hash"),
		entryHash: text("entry_hash"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => {
		return {
			pk: primaryKey({
				name: "audit_events_pkey",
				columns: [table.id, table.createdAt],
			}),
			idxAuditOrgCreated: index("idx_audit_org_created").on(
				table.organizationId,
				table.createdAt,
			),
			idxAuditEventsOrgCreatedIdDesc: index("idx_audit_events_org_created_id_desc").on(
				table.organizationId,
				table.createdAt.desc(),
				table.id.desc(),
			),
			idxAuditEventsActorUserId: index("idx_audit_events_actor_user_id").on(
				table.actorUserId,
			),
			idxAuditEventsOrgEntityCreatedDesc: index(
				"idx_audit_events_org_entity_created_desc",
			).on(
				table.organizationId,
				table.entityType,
				table.entityId,
				table.createdAt.desc(),
			),
		};
	},
);

// #55 — интеграции::продокторов_синхронизация_отзывов
export const prodoctorovSyncExports = pgTable(
	"prodoctorov_sync_exports",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		priceListSyncStatus: text("price_list_sync_status")
			.default("synced")
			.notNull(),
		availableSlotsCount: integer("available_slots_count")
			.default(120)
			.notNull(),
		medflexClubBadge: boolean("medflex_club_badge").default(true).notNull(),
		lastSyncedAt: timestamp("last_synced_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		organizationIdIdx: index("prodoctorov_sync_exports_organizationId_idx").on(
			t.organizationId,
		),
	}),
);

// #58 — пациенты::геокодинг_адресов_через_dadata
export const dadataGeocodedAddresses = pgTable(
	"dadata_geocoded_addresses",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		patientName: text("patient_name").notNull(),
		rawAddress: text("raw_address").notNull(),
		fiasId: text("fias_id").notNull(),
		qcGeo: integer("qc_geo").default(0).notNull(),
		geoLat: text("geo_lat").notNull(),
		geoLon: text("geo_lon").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		organizationIdIdx: index("dadata_geocoded_addresses_organizationId_idx").on(
			t.organizationId,
		),
	}),
);

// system RAM watchdogs (server health monitoring)
export const systemRamWatchdogs = pgTable(
	"system_ram_watchdogs",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		heapUsedMb: numeric("heap_used_mb", { precision: 8, scale: 2 }),
		heapTotalMb: numeric("heap_total_mb", { precision: 8, scale: 2 }),
		rssMb: numeric("rss_mb", { precision: 8, scale: 2 }),
		externalMb: numeric("external_mb", { precision: 8, scale: 2 }),
		gcCount: integer("gc_count"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		organizationIdIdx: index("system_ram_watchdogs_organizationId_idx").on(
			t.organizationId,
		),
	}),
);

/**
 * Суточные срезы BI-аналитики.
 *
 * Та же история, что и с outgoing_notifications: таблица есть в 0000, объявления
 * не было, поэтому не загружались services/biAnalyticsWorker.ts и
 * scripts/cronAnalyticsWorker.ts.
 */
export const biAnalyticsSnapshots = pgTable(
	"bi_analytics_snapshots",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id").notNull(),
		snapshotDate: timestamp("snapshot_date", { withTimezone: true }).notNull(),
		cohortLtvJson: jsonb("cohort_ltv_json").notNull().default({}),
		planFunnelJson: jsonb("plan_funnel_json").notNull().default({}),
		chairUtilizationJson: jsonb("chair_utilization_json").notNull().default({}),
		doctorProfitabilityJson: jsonb("doctor_profitability_json")
			.notNull()
			.default({}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => ({
		organizationIdIdx: index("bi_analytics_snapshots_organization_id_idx").on(
			table.organizationId,
		),
		snapshotDateIdx: index("bi_analytics_snapshots_snapshot_date_idx").on(
			table.snapshotDate,
		),
	}),
);

export const migrationBundles = pgTable(
	"migration_bundles",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		title: text("title").notNull(),
		detectedVendorCode: text("detected_vendor_code"),
		connectorKind: text("connector_kind")
			.$type<MigrationConnectorKind>()
			.notNull(),
		syncMode: text("sync_mode")
			.$type<MigrationSyncMode>()
			.notNull()
			.default("initial"),
		parentBundleId: uuid("parent_bundle_id").references(
			(): AnyPgColumn => migrationBundles.id,
			{ onDelete: "set null" },
		),
		specJson: jsonb("spec_json").$type<MigrationBundleSpec | null>(),
		fkGraphJson: jsonb("fk_graph_json").$type<FkGraphSnapshot | null>(),
		confidenceRoute: text("confidence_route")
			.$type<MigrationConfidenceRoute>()
			.notNull()
			.default("human_quiz"),
		overallConfidence: real("overall_confidence").notNull().default(0),
		clarificationAnswersJson: jsonb(
			"clarification_answers_json",
		).$type<MigrationBundleClarificationAnswers | null>(),
		llmTelemetryJson: jsonb(
			"llm_telemetry_json",
		).$type<MigrationBundleLlmTelemetry | null>(),
		status: text("status")
			.$type<MigrationBundleStatus>()
			.notNull()
			.default("draft"),
		startedByUserId: uuid("started_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => ({
		idxMigrationBundlesOrgCreated: index(
			"idx_migration_bundles_org_created",
		).on(table.organizationId, table.createdAt),
		idxMigrationBundlesOrgStatus: index("idx_migration_bundles_org_status").on(
			table.organizationId,
			table.status,
		),
		idxMigrationBundlesParent: index("idx_migration_bundles_parent").on(
			table.parentBundleId,
		),
	}),
);

export const migrationRuns = pgTable(
	"migration_runs",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		bundleId: uuid("bundle_id").references(() => migrationBundles.id, {
			onDelete: "set null",
		}),
		syncMode: text("sync_mode")
			.$type<MigrationSyncMode>()
			.notNull()
			.default("initial"),
		sourceName: text("source_name").notNull(),
		sourceKind: migrationSourceKind("source_kind").notNull(),
		/** sha256 исходных байт — узнаёт повторно загружаемый файл, но не запрещает его. */
		sourceFingerprint: text("source_fingerprint"),
		sourceBytes: integer("source_bytes"),
		detectedEncoding: text("detected_encoding"),
		encodingConfidence: real("encoding_confidence"),
		vendorProfile: text("vendor_profile"),
		status: migrationRunStatus("status").notNull().default("draft"),
		dryRun: boolean("dry_run").notNull().default(true),
		/** Инвариант сверки: sourceRows = loaded + updated + duplicate + quarantined + skipped. */
		sourceRows: integer("source_rows").notNull().default(0),
		stagedRows: integer("staged_rows").notNull().default(0),
		loadedRows: integer("loaded_rows").notNull().default(0),
		updatedRows: integer("updated_rows").notNull().default(0),
		duplicateRows: integer("duplicate_rows").notNull().default(0),
		quarantinedRows: integer("quarantined_rows").notNull().default(0),
		skippedRows: integer("skipped_rows").notNull().default(0),
		mappingJson: jsonb("mapping_json").$type<MigrationMappingSnapshot | null>(),
		llmCalls: integer("llm_calls").notNull().default(0),
		/** Прямая мера галлюцинаций: сколько ответов модели отвергла проверка. */
		llmRejectedSuggestions: integer("llm_rejected_suggestions")
			.notNull()
			.default(0),
		startedByUserId: uuid("started_by_user_id").references(() => users.id),
		startedAt: timestamp("started_at", { withTimezone: true }),
		finishedAt: timestamp("finished_at", { withTimezone: true }),
		errorClass: text("error_class"),
		errorMessage: text("error_message"),
		// ---- Асинхронное выполнение (миграция 0129) ----
		/** Человекочитаемая фаза: «Укладка строк», «Загрузка платежей». */
		phase: text("phase"),
		/** Процесс-владелец: хост и pid. Пусто — прогон никем не занят. */
		workerId: text("worker_id"),
		/** Отметка живучести владельца. Устаревшая означает, что процесс умер. */
		heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
		queuedAt: timestamp("queued_at", { withTimezone: true }),
		/** Путь к временному файлу источника: фазы не требуют повторной заливки. */
		uploadPath: text("upload_path"),
		uploadFileName: text("upload_file_name"),
		/** Прогресс считается по стейджингу — верен и после перезапуска процесса. */
		progressTotal: integer("progress_total").notNull().default(0),
		progressDone: integer("progress_done").notNull().default(0),
		/** Сколько раз прогон подбирался после падения владельца. */
		resumeCount: integer("resume_count").notNull().default(0),
		sourceMoneyTotalKopecks: bigint("source_money_total_kopecks", {
			mode: "bigint",
		}),
		sourceAdvancesKopecks: bigint("source_advances_kopecks", {
			mode: "bigint",
		}),
		sourceDebtsKopecks: bigint("source_debts_kopecks", {
			mode: "bigint",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => {
		return {
			idxMigrationRunsOrgCreated: index("migration_runs_org_created_idx").on(
				table.organizationId,
				table.createdAt,
			),
			startedByUserIdIdx: index("migration_runs_startedByUserId_idx").on(
				table.startedByUserId,
			),
			idxMigrationRunsBundleId: index("idx_migration_runs_bundle_id").on(
				table.bundleId,
			),
		};
	},
);

export const migrationStagingRecords = pgTable(
	"migration_staging_records",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		runId: uuid("run_id")
			.notNull()
			// SAFE CASCADE: ephemeral migration staging buffer for run
			.references(() => migrationRuns.id, { onDelete: "cascade" }),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		entityKind: migrationEntityKind("entity_kind").notNull().default("unknown"),
		sourceTable: text("source_table").notNull().default(""),
		sourceRowNumber: integer("source_row_number").notNull(),
		/** Исходная строка дословно. Единственное доказательство того, что было в старой системе. */
		rawJson: jsonb("raw_json").$type<Record<string, string>>().notNull(),
		rawHash: text("raw_hash").notNull(),
		naturalKey: text("natural_key"),
		normalizedJson: jsonb("normalized_json").$type<Record<
			string,
			unknown
		> | null>(),
		lineageJson: jsonb("lineage_json").$type<MigrationFieldLineage[] | null>(),
		status: migrationStagingStatus("status").notNull().default("pending"),
		targetEntityId: uuid("target_entity_id"),
		confidence: real("confidence").notNull().default(1),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => {
		return {
			stagingRowUnique: unique("migration_staging_row_unique").on(
				table.runId,
				table.sourceTable,
				table.sourceRowNumber,
			),
			idxStagingRunStatus: index("migration_staging_run_status_idx").on(
				table.runId,
				table.status,
			),
			idxStagingHash: index("migration_staging_hash_idx").on(
				table.runId,
				table.rawHash,
			),
			organizationIdIdx: index(
				"migration_staging_records_organizationId_idx",
			).on(table.organizationId),
		};
	},
);

export const migrationQuarantineRecords = pgTable(
	"migration_quarantine_records",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		runId: uuid("run_id")
			.notNull()
			// SAFE CASCADE: ephemeral migration quarantine buffer for run
			.references(() => migrationRuns.id, { onDelete: "cascade" }),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		stagingRecordId: uuid("staging_record_id").references(
			() => migrationStagingRecords.id,
			// SAFE CASCADE: ephemeral migration quarantine buffer for staging row
			{ onDelete: "cascade" },
		),
		entityKind: migrationEntityKind("entity_kind").notNull().default("unknown"),
		reason: migrationQuarantineReason("reason").notNull(),
		/** false — строку можно загрузить, но оператор должен знать. Не блокирует перенос. */
		blocking: boolean("blocking").notNull().default(true),
		fieldPath: text("field_path"),
		/** Текст для человека. Без сырых персональных данных — они остаются в стейджинге. */
		message: text("message").notNull(),
		suggestedFix: text("suggested_fix"),
		resolution: migrationQuarantineResolution("resolution")
			.notNull()
			.default("open"),
		resolvedAt: timestamp("resolved_at", { withTimezone: true }),
		resolvedByUserId: uuid("resolved_by_user_id").references(() => users.id),
		retryCount: integer("retry_count").notNull().default(0),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => {
		return {
			idxQuarantineRun: index("migration_quarantine_run_idx").on(
				table.runId,
				table.resolution,
				table.reason,
			),
			organizationIdIdx: index(
				"migration_quarantine_records_organizationId_idx",
			).on(table.organizationId),
			stagingRecordIdIdx: index(
				"migration_quarantine_records_stagingRecordId_idx",
			).on(table.stagingRecordId),
			resolvedByUserIdIdx: index(
				"migration_quarantine_records_resolvedByUserId_idx",
			).on(table.resolvedByUserId),
		};
	},
);

export const migrationEntityLinks = pgTable(
	"migration_entity_links",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		entityKind: migrationEntityKind("entity_kind").notNull(),
		sourceSystem: text("source_system").notNull(),
		sourceEntityId: text("source_entity_id").notNull(),
		naturalKey: text("natural_key"),
		/**
		 * Внешнего ключа нет намеренно: ссылка указывает в разные таблицы в
		 * зависимости от entityKind, а откат должен пережить удаление цели.
		 */
		targetEntityId: uuid("target_entity_id").notNull(),
		createdByRunId: uuid("created_by_run_id").references(
			() => migrationRuns.id,
			{ onDelete: "set null" },
		),
		lastSyncedHash: text("last_synced_hash"),
		lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
		lastUpdatedByRunId: uuid("last_updated_by_run_id").references(
			() => migrationRuns.id,
			{ onDelete: "set null" },
		),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => {
		return {
			entityLinkSourceUnique: unique("migration_entity_links_source_unique").on(
				table.organizationId,
				table.entityKind,
				table.sourceSystem,
				table.sourceEntityId,
			),
			idxEntityLinksOrg: index("migration_entity_links_organization_id_idx").on(
				table.organizationId,
			),
			idxEntityLinksTarget: index("migration_entity_links_target_idx").on(
				table.targetEntityId,
			),
			idxEntityLinksRun: index("migration_entity_links_run_idx").on(
				table.createdByRunId,
			),
			idxEntityLinksLastUpdatedRun: index(
				"idx_migration_entity_links_last_updated_run",
			).on(table.lastUpdatedByRunId),
		};
	},
);

export const migrationReconciliations = pgTable(
	"migration_reconciliations",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		runId: uuid("run_id")
			.notNull()
			.references(() => migrationRuns.id, { onDelete: "restrict" }),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		generatedAt: timestamp("generated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		balanced: boolean("balanced").notNull(),
		checksJson: jsonb("checks_json")
			.$type<MigrationReconciliationCheck[]>()
			.notNull(),
		entityBreakdownJson: jsonb("entity_breakdown_json")
			.$type<MigrationEntityBreakdown[]>()
			.notNull(),
		/*
		 * Сверка переноса из старой программы: копейки здесь важнее всего.
		 *
		 * Сверка существует ровно затем, чтобы поймать расхождение. При integer
		 * разница меньше рубля исчезала на каждой строке, и вывод «сошлось» мог
		 * скрывать потерянные копейки — хуже, чем честное расхождение.
		 */
		sourceMoneyTotalKopecks: bigint("source_money_total_kopecks", {
			mode: "bigint",
		}),
		loadedMoneyTotalKopecks: bigint("loaded_money_total_kopecks", {
			mode: "bigint",
		}),
		quarantinedMoneyTotalKopecks: bigint("quarantined_money_total_kopecks", {
			mode: "bigint",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => {
		return {
			idxReconciliationRun: index("migration_reconciliations_run_idx").on(
				table.runId,
				table.generatedAt,
			),
			organizationIdIdx: index(
				"migration_reconciliations_organizationId_idx",
			).on(table.organizationId),
		};
	},
);

export const systemBackgroundJobs = pgTable(
	"system_background_jobs",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			// SAFE CASCADE: ephemeral background job queue item
			.references(() => organizations.id, { onDelete: "cascade" }),
		queueName: varchar("queue_name", { length: 64 }).notNull(),
		taskName: varchar("task_name", { length: 128 }).notNull(),
		payload: jsonb("payload")
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		status: varchar("status", { length: 32 }).notNull().default("pending"),
		retryCount: integer("retry_count").notNull().default(0),
		maxRetries: integer("max_retries").notNull().default(3),
		scheduledFor: timestamp("scheduled_for", { withTimezone: true })
			.notNull()
			.defaultNow(),
		startedAt: timestamp("started_at", { withTimezone: true }),
		finishedAt: timestamp("finished_at", { withTimezone: true }),
		lastError: text("last_error"),
		idempotencyKey: text("idempotency_key"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		idxBackgroundJobsQueueStatus: index("idx_background_jobs_queue_status").on(
			t.queueName,
			t.status,
			t.scheduledFor,
		),
		idxBackgroundJobsOrgId: index("idx_background_jobs_org_id").on(
			t.organizationId,
		),
		idxBackgroundJobsIdempotencyKey: index("idx_background_jobs_idempotency_key")
			.on(t.idempotencyKey)
			.where(sql`"idempotency_key" IS NOT NULL`),
		uqBackgroundJobsOrgQueueTaskIdempotency: uniqueIndex(
			"uq_system_background_jobs_org_queue_task_idempotency",
		)
			.on(t.organizationId, t.queueName, t.taskName, t.idempotencyKey)
			.where(sql`"idempotency_key" IS NOT NULL`),
	}),
);

export const migrationBundleSources = pgTable(
	"migration_bundle_sources",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		bundleId: uuid("bundle_id")
			.notNull()
			// SAFE CASCADE: ephemeral migration bundle source descriptor
			.references(() => migrationBundles.id, { onDelete: "cascade" }),
		runId: uuid("run_id").references(() => migrationRuns.id, {
			onDelete: "set null",
		}),
		sourceKey: text("source_key").notNull(),
		sourceKind: text("source_kind")
			.$type<MigrationBundleSourceKind>()
			.notNull(),
		detectedEntityKind: text("detected_entity_kind")
			.$type<MigrationBundleEntityKind>()
			.notNull()
			.default("unknown"),
		loadOrder: integer("load_order").notNull().default(100),
		estimatedRows: integer("estimated_rows").notNull().default(0),
		profileJson: jsonb("profile_json").$type<AnonymizedTableProfile | null>(),
		uploadPath: text("upload_path"),
		sha256: text("sha256"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => ({
		uqBundleKey: unique("uq_migration_bundle_sources_bundle_key").on(
			table.bundleId,
			table.sourceKey,
		),
		idxOrg: index("idx_migration_bundle_sources_org").on(table.organizationId),
		idxBundleOrder: index("idx_migration_bundle_sources_bundle_order").on(
			table.bundleId,
			table.loadOrder,
		),
		idxRun: index("idx_migration_bundle_sources_run").on(table.runId),
	}),
);

export const migrationDeltaWatermarks = pgTable(
	"migration_delta_watermarks",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		sourceSystem: text("source_system").notNull(),
		sourceTable: text("source_table").notNull(),
		entityKind: text("entity_kind").notNull(),
		lastBundleId: uuid("last_bundle_id").references(() => migrationBundles.id, {
			onDelete: "set null",
		}),
		highWatermarkTs: timestamp("high_watermark_ts", { withTimezone: true }),
		highWatermarkId: text("high_watermark_id"),
		syncedRowCount: integer("synced_row_count").notNull().default(0),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => ({
		uqOrgSrcTbl: unique("uq_migration_delta_watermarks_org_src_tbl").on(
			table.organizationId,
			table.sourceSystem,
			table.sourceTable,
		),
		idxOrgSys: index("idx_migration_delta_watermarks_org_sys").on(
			table.organizationId,
			table.sourceSystem,
		),
		idxBundle: index("idx_migration_delta_watermarks_bundle").on(
			table.lastBundleId,
		),
	}),
);

export type MigrationBundleRow = typeof migrationBundles.$inferSelect;
export type NewMigrationBundleRow = typeof migrationBundles.$inferInsert;
export type MigrationBundleSourceRow =
	typeof migrationBundleSources.$inferSelect;
export type NewMigrationBundleSourceRow =
	typeof migrationBundleSources.$inferInsert;
export type MigrationDeltaWatermarkRow =
	typeof migrationDeltaWatermarks.$inferSelect;
export type NewMigrationDeltaWatermarkRow =
	typeof migrationDeltaWatermarks.$inferInsert;

export const publicRouteIndex = pgTable(
	"public_route_index",
	{
		tokenHash: text("token_hash").primaryKey(),
		kind: text("kind").notNull(),
		organizationId: uuid("organization_id")
			.notNull()
			// SAFE CASCADE: rebuildable public route token index
			.references(() => organizations.id, { onDelete: "cascade" }),
		resourceId: uuid("resource_id"),
		metadataJson: jsonb("metadata_json")
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		expiresAt: timestamp("expires_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => ({
		orgKindResourceIdx: index("idx_public_route_index_org_kind_resource").on(
			table.organizationId,
			table.kind,
			table.resourceId,
		),
	}),
);

export type PublicRouteIndexRow = typeof publicRouteIndex.$inferSelect;
export type NewPublicRouteIndexRow = typeof publicRouteIndex.$inferInsert;

export type SystemBackgroundJob = typeof systemBackgroundJobs.$inferSelect;
export type NewSystemBackgroundJob = typeof systemBackgroundJobs.$inferInsert;

