import { stat } from "node:fs/promises";
import path from "node:path";
import {
	isValidUuid,
	type AnonymizedTableProfile,
	type CreateMigrationBundleBody,
	type ExecuteBundleBody,
	type MigrationBundleDetailResponse,
	type MigrationBundleEntityKind,
	type MigrationBundleSourceSummary,
	type MigrationBundleStatus,
	type MigrationBundleSummary,
	type MigrationConfidenceRoute,
	type MigrationSyncMode,
	type RegisterBundleSourceInput,
} from "@dental/shared";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx, type TenantDb } from "../db/rls.js";
import {
	migrationBundles,
	migrationBundleSources,
	migrationDeltaWatermarks,
	migrationRuns,
} from "../db/schema.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import { emitBundleProgress } from "./bundleProgressBus.js";
import { MigrationLinkResolver } from "./loader/linkResolver.js";
import {
	buildAnonymizedSourceProfile,
	inferBundleFkGraph,
	inferEntityKindFromTableAndColumns,
	toRunEntityKind,
} from "./bundleDependencyGraph.js";
import {
	serializeDeltaWatermark,
	upsertDeltaWatermark,
} from "./deltaWatermarkStore.js";
import { rollbackRun } from "./engineModules/migrationHistory.js";
import {
	executeRunPhase,
	finishRunPhase,
	mapRunPhase,
	stageRunPhase,
} from "./phases.js";
import { createRun, updateRun } from "./runStore.js";
import { StreamingSourceMoneyAccumulator } from "./sourceMoney.js";
import { detectSourceShape, streamSourceRows } from "./streamStage.js";

const logger = createApiLogger("migrationBundleEngine");

export class MigrationBundleNotFoundError extends Error {
	readonly code = "MIGRATION_BUNDLE_NOT_FOUND";

	constructor(message = "Пакет миграции не найден в этой организации.") {
		super(message);
		this.name = "MigrationBundleNotFoundError";
	}
}

function parseOptionalBigInt(value: string | null | undefined): bigint | null {
	if (value === null || value === undefined || value === "") return null;
	return BigInt(value);
}

function serializeBundle(
	row: typeof migrationBundles.$inferSelect,
): MigrationBundleSummary {
	return {
		id: row.id,
		title: row.title,
		detectedVendorCode: row.detectedVendorCode,
		connectorKind: row.connectorKind,
		syncMode: row.syncMode,
		parentBundleId: row.parentBundleId,
		confidenceRoute: row.confidenceRoute,
		overallConfidence: row.overallConfidence,
		status: row.status,
		fkGraph: row.fkGraphJson ?? null,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

function serializeBundleSource(
	source: typeof migrationBundleSources.$inferSelect,
	linkedRun: typeof migrationRuns.$inferSelect | null,
): MigrationBundleSourceSummary {
	return {
		id: source.id,
		bundleId: source.bundleId,
		runId: source.runId,
		runStatus: linkedRun?.status ?? null,
		sourceKey: source.sourceKey,
		sourceKind: source.sourceKind,
		detectedEntityKind: source.detectedEntityKind,
		loadOrder: source.loadOrder,
		estimatedRows: source.estimatedRows,
		profile: source.profileJson ?? null,
		sha256: source.sha256,
		sourceMoneyTotalKopecks:
			linkedRun?.sourceMoneyTotalKopecks !== null &&
			linkedRun?.sourceMoneyTotalKopecks !== undefined
				? linkedRun.sourceMoneyTotalKopecks.toString()
				: null,
		sourceAdvancesKopecks:
			linkedRun?.sourceAdvancesKopecks !== null &&
			linkedRun?.sourceAdvancesKopecks !== undefined
				? linkedRun.sourceAdvancesKopecks.toString()
				: null,
		sourceDebtsKopecks:
			linkedRun?.sourceDebtsKopecks !== null &&
			linkedRun?.sourceDebtsKopecks !== undefined
				? linkedRun.sourceDebtsKopecks.toString()
				: null,
		createdAt: source.createdAt.toISOString(),
	};
}

export async function createMigrationBundle(
	input: CreateMigrationBundleBody & {
		organizationId: string;
		startedByUserId: string | null;
		tx?: TenantDb | undefined;
	},
): Promise<MigrationBundleSummary> {
	const runInsert = async (tx: TenantDb) => {
		const [row] = await tx
			.insert(migrationBundles)
			.values({
				organizationId: input.organizationId,
				title: input.title,
				connectorKind: input.connectorKind,
				detectedVendorCode: input.detectedVendorCode ?? null,
				syncMode: input.syncMode,
				parentBundleId: input.parentBundleId ?? null,
				startedByUserId: input.startedByUserId,
				status: "draft",
			})
			.returning();
		if (!row) {
			throw new Error("Не удалось создать пакет миграции.");
		}
		return row;
	};
	const created = input.tx
		? await runInsert(input.tx)
		: await withTenantWriteCtx(input.organizationId, runInsert);
	return serializeBundle(created);
}

export async function listMigrationBundles(
	organizationId: string,
	limit = 50,
	tx?: TenantDb,
): Promise<MigrationBundleSummary[]> {
	const runSelect = (dbTx: TenantDb) =>
		dbTx
			.select()
			.from(migrationBundles)
			.where(eq(migrationBundles.organizationId, organizationId))
			.orderBy(desc(migrationBundles.createdAt))
			.limit(limit);
	const rows = tx
		? await runSelect(tx)
		: await withTenantReadCtx(organizationId, runSelect);
	return rows.map(serializeBundle);
}

export async function getMigrationBundleDetail(
	bundleId: string,
	organizationId: string,
	tx?: TenantDb,
): Promise<MigrationBundleDetailResponse | null> {
	const runDetail = async (dbTx: TenantDb): Promise<MigrationBundleDetailResponse | null> => {
		const [bundle] = await dbTx
			.select()
			.from(migrationBundles)
			.where(
				and(
					eq(migrationBundles.id, bundleId),
					eq(migrationBundles.organizationId, organizationId),
				),
			);
		if (!bundle) return null;

		const sources = await dbTx
			.select()
			.from(migrationBundleSources)
			.where(
				and(
					eq(migrationBundleSources.bundleId, bundleId),
					eq(migrationBundleSources.organizationId, organizationId),
				),
			)
			.orderBy(
				asc(migrationBundleSources.loadOrder),
				asc(migrationBundleSources.sourceKey),
			);

		const runIds = sources
			.map((s) => s.runId)
			.filter((id): id is string => typeof id === "string");
		const runsMap = new Map<string, typeof migrationRuns.$inferSelect>();
		if (runIds.length > 0) {
			const runRows = await dbTx
				.select()
				.from(migrationRuns)
				.where(
					and(
						eq(migrationRuns.organizationId, organizationId),
						inArray(migrationRuns.id, runIds),
					),
				);
			for (const runRow of runRows) {
				runsMap.set(runRow.id, runRow);
			}
		}

		const watermarkRows = await dbTx
			.select()
			.from(migrationDeltaWatermarks)
			.where(
				and(
					eq(migrationDeltaWatermarks.organizationId, organizationId),
					eq(migrationDeltaWatermarks.lastBundleId, bundleId),
				),
			)
			.orderBy(asc(migrationDeltaWatermarks.sourceTable));

		return {
			bundle: serializeBundle(bundle),
			sources: sources.map((source) =>
				serializeBundleSource(
					source,
					source.runId ? (runsMap.get(source.runId) ?? null) : null,
				),
			),
			watermarks: watermarkRows.map(serializeDeltaWatermark),
		};
	};
	return tx ? runDetail(tx) : withTenantReadCtx(organizationId, runDetail);
}

function resolveConfidenceRouting(
	sources: ReadonlyArray<{ detectedEntityKind: MigrationBundleEntityKind }>,
): { route: MigrationConfidenceRoute; score: number; status: MigrationBundleStatus } {
	if (sources.length === 0) {
		return { route: "human_quiz", score: 0, status: "draft" };
	}
	const knownCount = sources.filter(
		(s) => s.detectedEntityKind !== "unknown",
	).length;
	const score = knownCount / sources.length;
	if (score >= 0.92) {
		return { route: "autopilot", score, status: "ready_for_commit" };
	}
	return { route: "human_quiz", score, status: "needs_clarification" };
}

/**
 * Регистрирует несколько таблиц/источников внутри пакета миграции, строит граф
 * зависимостей (FK Graph), рассчитывает топологический `load_order`, сохраняет
 * Zero-PII профиль и при `createRuns = true` заводит связанные `migration_runs`.
 */
export async function registerBundleSources(input: {
	bundleId: string;
	organizationId: string;
	startedByUserId: string | null;
	sources: readonly RegisterBundleSourceInput[];
	createRuns: boolean;
}): Promise<MigrationBundleDetailResponse> {
	const existingDetail = await getMigrationBundleDetail(
		input.bundleId,
		input.organizationId,
	);
	if (!existingDetail) {
		throw new MigrationBundleNotFoundError("Пакет миграции не найден в этой организации.");
	}

	const normalizedInputs = input.sources.map((src) => {
		const detectedEntityKind =
			src.detectedEntityKind === "unknown" && src.columns.length > 0
				? inferEntityKindFromTableAndColumns(src.sourceKey, src.columns)
				: src.detectedEntityKind;
		return { ...src, detectedEntityKind };
	});

	const existingByKey = new Map(
		existingDetail.sources.map((s) => [s.sourceKey, s]),
	);
	const mergedNodes = new Map<
		string,
		{
			sourceKey: string;
			detectedEntityKind: MigrationBundleEntityKind;
			columns: readonly string[];
			foreignKeyHints: RegisterBundleSourceInput["foreignKeyHints"];
		}
	>();

	for (const prev of existingDetail.sources) {
		mergedNodes.set(prev.sourceKey, {
			sourceKey: prev.sourceKey,
			detectedEntityKind: prev.detectedEntityKind,
			columns: prev.profile?.columns.map((c) => c.columnName) ?? [],
			foreignKeyHints: undefined,
		});
	}
	for (const incoming of normalizedInputs) {
		mergedNodes.set(incoming.sourceKey, {
			sourceKey: incoming.sourceKey,
			detectedEntityKind: incoming.detectedEntityKind,
			columns: incoming.columns,
			foreignKeyHints: incoming.foreignKeyHints,
		});
	}

	const plan = inferBundleFkGraph([...mergedNodes.values()]);
	const confidence = resolveConfidenceRouting([...mergedNodes.values()]);

	// Создаём связанные прогоны поштучно до короткого апдейта bundle (вне одной гигантской TX).
	const runIdBySourceKey = new Map<string, string>();
	for (const src of normalizedInputs) {
		const prev = existingByKey.get(src.sourceKey);
		let runId = prev?.runId ?? null;
		const moneyTotal = parseOptionalBigInt(src.sourceMoneyTotalKopecks);
		const advances = parseOptionalBigInt(src.sourceAdvancesKopecks);
		const debts = parseOptionalBigInt(src.sourceDebtsKopecks);

		if (input.createRuns && src.sourceKind === "table" && !runId) {
			let sourceBytes = 0;
			if (src.uploadPath) {
				try {
					sourceBytes = (await stat(src.uploadPath)).size;
				} catch (err) {
					logger.warn(
						{ err: safeLogError(err), uploadPath: src.uploadPath },
						"[bundleEngine] Failed to stat upload file before createRun",
					);
				}
			}
			const uploadFileName = src.uploadPath
				? path.basename(src.uploadPath).replace(/^[^_]+__/, "")
				: src.sourceKey;

			const createdRun = await createRun({
				organizationId: input.organizationId,
				startedByUserId: input.startedByUserId,
				sourceName: src.sourceKey,
				sourceKind: src.legacySourceKind ?? "delimited",
				sourceFingerprint: src.sha256 ?? src.sourceKey,
				sourceBytes,
				uploadPath: src.uploadPath ?? "",
				uploadFileName,
				detectedEncoding: "utf-8",
				encodingConfidence: 1,
				bundleId: input.bundleId,
				syncMode: existingDetail.bundle.syncMode,
				sourceMoneyTotalKopecks: moneyTotal,
				sourceAdvancesKopecks: advances,
				sourceDebtsKopecks: debts,
			});
			runId = createdRun.id;
		} else if (
			runId &&
			(moneyTotal !== null || advances !== null || debts !== null)
		) {
			await updateRun(runId, input.organizationId, {
				bundleId: input.bundleId,
				syncMode: existingDetail.bundle.syncMode,
				...(moneyTotal !== null ? { sourceMoneyTotalKopecks: moneyTotal } : {}),
				...(advances !== null ? { sourceAdvancesKopecks: advances } : {}),
				...(debts !== null ? { sourceDebtsKopecks: debts } : {}),
			});
		}

		if (runId) {
			runIdBySourceKey.set(src.sourceKey, runId);
		}
	}

	await withTenantWriteCtx(input.organizationId, async (tx) => {
		// Обновляем load_order для уже существовавших источников.
		for (const prev of existingDetail.sources) {
			const nextOrder = plan.loadOrderBySourceKey.get(prev.sourceKey) ?? prev.loadOrder;
			await tx
				.update(migrationBundleSources)
				.set({ loadOrder: nextOrder })
				.where(
					and(
						eq(migrationBundleSources.id, prev.id),
						eq(migrationBundleSources.organizationId, input.organizationId),
					),
				);
		}

		for (const src of normalizedInputs) {
			const loadOrder = plan.loadOrderBySourceKey.get(src.sourceKey) ?? 100;
			const profile: AnonymizedTableProfile =
				src.profile ??
				buildAnonymizedSourceProfile({
					sourceKey: src.sourceKey,
					rowCount: src.estimatedRows,
					columns: src.columns,
					sampleRows: [],
					entityKind: src.detectedEntityKind,
					loadOrder,
				});
			const runId = runIdBySourceKey.get(src.sourceKey) ?? null;

			await tx
				.insert(migrationBundleSources)
				.values({
					organizationId: input.organizationId,
					bundleId: input.bundleId,
					runId,
					sourceKey: src.sourceKey,
					sourceKind: src.sourceKind,
					detectedEntityKind: src.detectedEntityKind,
					loadOrder,
					estimatedRows: src.estimatedRows,
					profileJson: profile,
					uploadPath: src.uploadPath ?? null,
					sha256: src.sha256 ?? null,
				})
				.onConflictDoUpdate({
					target: [
						migrationBundleSources.bundleId,
						migrationBundleSources.sourceKey,
					],
					set: {
						...(runId ? { runId } : {}),
						sourceKind: src.sourceKind,
						detectedEntityKind: src.detectedEntityKind,
						loadOrder,
						estimatedRows: src.estimatedRows,
						profileJson: profile,
						uploadPath: src.uploadPath ?? null,
						sha256: src.sha256 ?? null,
					},
				});
		}

		await tx
			.update(migrationBundles)
			.set({
				fkGraphJson: plan.fkGraph,
				specJson: {
					version: 2,
					vendorCode: existingDetail.bundle.detectedVendorCode,
					sourceOrder: plan.fkGraph.topologicalOrder,
				},
				confidenceRoute: confidence.route,
				overallConfidence: confidence.score,
				status: confidence.status,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(migrationBundles.id, input.bundleId),
					eq(migrationBundles.organizationId, input.organizationId),
				),
			);
	});

	const refreshed = await getMigrationBundleDetail(
		input.bundleId,
		input.organizationId,
	);
	if (!refreshed) {
		throw new MigrationBundleNotFoundError("Пакет миграции исчез после регистрации источников.");
	}
	return refreshed;
}

/**
 * Потоково индексирует залитые файлы/мультилистовые книги/ZIP-архивы в пакет миграции
 * без `readFileSync` и без удержания транзакции PG во время чтения диска.
 */
export async function ingestUploadedFilesIntoBundle(input: {
	bundleId: string;
	organizationId: string;
	startedByUserId: string | null;
	uploads: ReadonlyArray<{
		readonly filePath: string;
		readonly fileName: string;
		readonly byteSize: number;
		readonly fingerprint: string;
	}>;
}): Promise<MigrationBundleDetailResponse> {
	const sourcesToRegister: RegisterBundleSourceInput[] = [];

	for (const upload of input.uploads) {
		const initialShape = await detectSourceShape({
			filePath: upload.filePath,
			fileName: upload.fileName,
			byteSize: upload.byteSize,
			forcedKind: undefined,
		});

		const tableNames =
			initialShape.availableTables && initialShape.availableTables.length > 0
				? initialShape.availableTables.map((t) => t.name)
				: [initialShape.tableName || upload.fileName];

		for (const tableName of tableNames) {
			const tableShape =
				tableNames.length === 1 && tableName === initialShape.tableName
					? initialShape
					: await detectSourceShape({
							filePath: upload.filePath,
							fileName: upload.fileName,
							byteSize: upload.byteSize,
							forcedKind: undefined,
							preferredTable: tableName,
						});

			const sourceKey =
				tableNames.length === 1 && tableName === upload.fileName
					? upload.fileName
					: `${upload.fileName}#${tableName}`;
			const entityKind = inferEntityKindFromTableAndColumns(
				sourceKey,
				tableShape.columns,
			);

			let rowCount = 0;
			const moneyColumn =
				tableShape.columns.find((c) =>
					/(amount|sum|total|oplat|сумм|оплат)/i.test(c),
				) ?? null;
			const moneyAcc = new StreamingSourceMoneyAccumulator(moneyColumn);

			for await (const batch of streamSourceRows({
				filePath: upload.filePath,
				fileName: upload.fileName,
				shape: tableShape,
			})) {
				rowCount += batch.rows.length;
				moneyAcc.addBatch(batch.columns, batch.rows);
			}

			const finalizedMoney = moneyAcc.finalize();
			const profile = buildAnonymizedSourceProfile({
				sourceKey,
				rowCount,
				columns: tableShape.columns,
				sampleRows: tableShape.sampleRows,
				entityKind,
				loadOrder: 100,
			});

			sourcesToRegister.push({
				sourceKey,
				sourceKind: "table",
				detectedEntityKind: entityKind,
				estimatedRows: rowCount,
				columns: tableShape.columns,
				profile,
				uploadPath: upload.filePath,
				sha256: upload.fingerprint,
				legacySourceKind: tableShape.sourceKind,
				sourceMoneyTotalKopecks: finalizedMoney.meta.sourceMoneyTotalKopecks,
			});
		}
	}

	return registerBundleSources({
		bundleId: input.bundleId,
		organizationId: input.organizationId,
		startedByUserId: input.startedByUserId,
		sources: sourcesToRegister,
		createRuns: true,
	});
}

async function setBundleStatus(
	bundleId: string,
	organizationId: string,
	status: MigrationBundleStatus,
	syncMode?: MigrationSyncMode,
	clarificationAnswers?: ExecuteBundleBody["clarificationAnswers"],
): Promise<void> {
	await withTenantWriteCtx(organizationId, async (tx) => {
		await tx
			.update(migrationBundles)
			.set({
				status,
				...(syncMode ? { syncMode } : {}),
				...(clarificationAnswers
					? { clarificationAnswersJson: clarificationAnswers }
					: {}),
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(migrationBundles.id, bundleId),
					eq(migrationBundles.organizationId, organizationId),
				),
			);
	});
}

/**
 * Выполняет все табличные источники пакета строго в топологическом порядке `load_order`,
 * обновляя `migration_delta_watermarks` для каждого выполненного источника.
 */
export async function executeMigrationBundle(
	input: ExecuteBundleBody & {
		bundleId: string;
		organizationId: string;
	},
): Promise<{
	detail: MigrationBundleDetailResponse;
	executedRunIds: string[];
}> {
	const detail = await getMigrationBundleDetail(
		input.bundleId,
		input.organizationId,
	);
	if (!detail) {
		throw new MigrationBundleNotFoundError("Пакет миграции не найден в этой организации.");
	}
	const effectiveSyncMode = input.syncMode ?? detail.bundle.syncMode;

	const bundleSpecRow = await withTenantReadCtx(input.organizationId, async (tx) => {
		const [row] = await tx
			.select({ specJson: migrationBundles.specJson })
			.from(migrationBundles)
			.where(
				and(
					eq(migrationBundles.id, input.bundleId),
					eq(migrationBundles.organizationId, input.organizationId),
				),
			);
		return row?.specJson ?? null;
	});

	await setBundleStatus(
		input.bundleId,
		input.organizationId,
		"running",
		effectiveSyncMode,
		input.clarificationAnswers,
	);

	const orderedSources = [...detail.sources].sort((a, b) =>
		a.loadOrder !== b.loadOrder
			? a.loadOrder - b.loadOrder
			: a.sourceKey.localeCompare(b.sourceKey),
	);
	const tableSources = orderedSources.filter(
		(s) => Boolean(s.runId) && s.sourceKind === "table",
	);
	const totalTables = tableSources.length;
	const totalRows = tableSources.reduce(
		(sum, s) => sum + Math.max(0, s.estimatedRows),
		0,
	);
	let completedTables = 0;
	let processedRows = 0;

	emitBundleProgress({
		bundleId: input.bundleId,
		type: "phase",
		status: "running",
		phaseTitle: "Подготовка таблиц к переносу",
		completedTables: 0,
		totalTables,
		processedRows: 0,
		totalRows,
		currentSourceKey: null,
		percent: 2,
		balanced: null,
		errorMessage: null,
		emittedAtIso: new Date().toISOString(),
	});

	const executedRunIds: string[] = [];
	let anyQuarantined = false;
	let anyFailed = false;
	const bundleSourceSystem =
		detail.bundle.detectedVendorCode ?? `bundle:${detail.bundle.id}`;
	const sharedResolver = await MigrationLinkResolver.create(
		input.organizationId,
		bundleSourceSystem,
	);
	const allowLlmForBundle = bundleSpecRow?.allowLlm ?? false;

	for (const source of tableSources) {
		if (!source.runId || source.sourceKind !== "table") continue;
		const sourceRunId = source.runId;
		if (!isValidUuid(sourceRunId)) {
			anyFailed = true;
			completedTables += 1;
			logger.warn(
				{
					bundleId: input.bundleId,
					sourceKey: source.sourceKey,
					runId: sourceRunId,
				},
				"[bundleEngine] Skipping source with invalid runId UUID",
			);
			continue;
		}

		try {
			const runDetails = await withTenantReadCtx(input.organizationId, async (tx) => {
				const [found] = await tx
					.select()
					.from(migrationRuns)
					.where(
						and(
							eq(migrationRuns.id, sourceRunId),
							eq(migrationRuns.organizationId, input.organizationId),
						),
					);
				return found ?? null;
			});
			if (!runDetails || !runDetails.uploadPath) continue;

			const sourceSystem = bundleSourceSystem;
			const sourceOverride = bundleSpecRow?.tableOverrides?.find(
				(o) => o.sourceKey === source.sourceKey,
			);
			const requestedEntityKind = sourceOverride?.entityKind
				? toRunEntityKind(sourceOverride.entityKind)
				: toRunEntityKind(source.detectedEntityKind);
			const mappingOverrides = sourceOverride?.columns ?? [];
			const hashIdx = source.sourceKey.indexOf("#");
			const preferredTable =
				hashIdx >= 0 ? source.sourceKey.slice(hashIdx + 1) : undefined;

			emitBundleProgress({
				bundleId: input.bundleId,
				type: "table_progress",
				status: "running",
				phaseTitle: `Разбор и сопоставление: ${source.sourceKey}`,
				completedTables,
				totalTables,
				processedRows,
				totalRows,
				currentSourceKey: source.sourceKey,
				percent: totalTables > 0 ? Math.min(95, Math.round((completedTables / totalTables) * 90) + 5) : 10,
				balanced: null,
				errorMessage: null,
				emittedAtIso: new Date().toISOString(),
			});

			const mapped = await mapRunPhase({
				runId: runDetails.id,
				organizationId: input.organizationId,
				sourceSystem,
				...(preferredTable ? { preferredTable } : {}),
				requestedEntityKind:
					requestedEntityKind === "unknown" ? undefined : requestedEntityKind,
				requestedVendorProfile: detail.bundle.detectedVendorCode ?? undefined,
				allowLlm: allowLlmForBundle,
				mappingOverrides,
			});

			const staged = await stageRunPhase({
				runId: runDetails.id,
				organizationId: input.organizationId,
				sourceSystem,
				allowLlm: allowLlmForBundle,
				mappingOverrides,
			});

			await updateRun(runDetails.id, input.organizationId, {
				dryRun: input.dryRun,
				syncMode: effectiveSyncMode,
			});

			await executeRunPhase({
				runId: runDetails.id,
				organizationId: input.organizationId,
				sourceSystem,
				sourceName: runDetails.sourceName,
				dryRun: input.dryRun,
				allowLlm: allowLlmForBundle,
				mappingOverrides,
				bundleEntityKind: sourceOverride?.entityKind ?? source.detectedEntityKind,
				resolver: sharedResolver,
			});

			const reconciliation = await finishRunPhase({
				runId: runDetails.id,
				organizationId: input.organizationId,
				dryRun: input.dryRun,
				sourceMoneyTotalKopecks: staged.sourceMoneyTotalKopecks,
			});

			executedRunIds.push(runDetails.id);
			if (staged.quarantinedRows > 0) anyQuarantined = true;
			if (!reconciliation.balanced) anyFailed = true;
			completedTables += 1;
			processedRows += Math.max(0, staged.stagedRows);

			emitBundleProgress({
				bundleId: input.bundleId,
				type: "table_progress",
				status: "running",
				phaseTitle: `Обработана таблица: ${source.sourceKey}`,
				completedTables,
				totalTables,
				processedRows,
				totalRows,
				currentSourceKey: source.sourceKey,
				percent: totalTables > 0 ? Math.min(96, Math.round((completedTables / totalTables) * 92) + 4) : 95,
				balanced: null,
				errorMessage: null,
				emittedAtIso: new Date().toISOString(),
			});

			if (!input.dryRun) {
				await upsertDeltaWatermark({
					organizationId: input.organizationId,
					sourceSystem,
					sourceTable: source.sourceKey,
					entityKind: mapped.mapping.entityKind,
					lastBundleId: detail.bundle.id,
					highWatermarkTs: new Date(),
					syncedRowCountDelta: staged.stagedRows,
				});
			}
		} catch (error) {
			anyFailed = true;
			completedTables += 1;
			emitBundleProgress({
				bundleId: input.bundleId,
				type: "error",
				status: "running",
				phaseTitle: `Ошибка в таблице ${source.sourceKey}`,
				completedTables,
				totalTables,
				processedRows,
				totalRows,
				currentSourceKey: source.sourceKey,
				percent: totalTables > 0 ? Math.min(95, Math.round((completedTables / totalTables) * 90) + 4) : 50,
				balanced: false,
				errorMessage: error instanceof Error ? error.message : String(error),
				emittedAtIso: new Date().toISOString(),
			});
			logger.error(
				{
					err: safeLogError(error),
					bundleId: input.bundleId,
					sourceKey: source.sourceKey,
				},
				"[bundleEngine] Source execution failed inside bundle",
			);
		}
	}

	const finalStatus: MigrationBundleStatus = anyFailed
		? "failed"
		: input.dryRun
			? "ready_for_commit"
			: anyQuarantined
				? "completed_with_quarantine"
				: "completed";

	await setBundleStatus(input.bundleId, input.organizationId, finalStatus);

	const finalDetail = await getMigrationBundleDetail(
		input.bundleId,
		input.organizationId,
	);
	if (!finalDetail) {
		throw new MigrationBundleNotFoundError("Пакет миграции не найден после выполнения.");
	}

	emitBundleProgress({
		bundleId: input.bundleId,
		type: "completed",
		status: finalStatus,
		phaseTitle:
			finalStatus === "completed"
				? "Перенос завершён, сверка сошлась"
				: finalStatus === "completed_with_quarantine"
					? "Перенос завершён, есть записи для разбора"
					: finalStatus === "ready_for_commit"
						? "Пробный прогон завершён"
						: "Перенос завершён с замечаниями",
		completedTables,
		totalTables,
		processedRows,
		totalRows,
		currentSourceKey: null,
		percent: 100,
		balanced: !anyFailed,
		errorMessage: anyFailed ? "Часть проверок сверки не сошлась." : null,
		emittedAtIso: new Date().toISOString(),
	});
	return { detail: finalDetail, executedRunIds };
}

/**
 * Откатывает пакет миграции строго в обратном топологическом порядке (`desc load_order`),
 * чтобы дочерние записи удалялись раньше родительских.
 */
export async function rollbackMigrationBundle(input: {
	bundleId: string;
	organizationId: string;
	actorUserId: string | null;
}): Promise<{
	bundleId: string;
	status: "rolled_back";
	rolledBackRunIds: string[];
}> {
	const detail = await getMigrationBundleDetail(
		input.bundleId,
		input.organizationId,
	);
	if (!detail) {
		throw new MigrationBundleNotFoundError("Пакет миграции не найден в этой организации.");
	}

	const reverseSources = [...detail.sources].sort((a, b) =>
		b.loadOrder !== a.loadOrder
			? b.loadOrder - a.loadOrder
			: b.sourceKey.localeCompare(a.sourceKey),
	);

	const rolledBackRunIds: string[] = [];
	for (const source of reverseSources) {
		if (!source.runId || source.runStatus === "rolled_back") continue;
		const sourceRunId = source.runId;
		if (!isValidUuid(sourceRunId)) {
			throw new Error(
				`Источник «${source.sourceKey}» не удалось откатить: повреждённая ссылка на прогон переноса.`,
			);
		}
		const run = await withTenantReadCtx(input.organizationId, async (tx) => {
			const [found] = await tx
				.select({ dryRun: migrationRuns.dryRun, status: migrationRuns.status })
				.from(migrationRuns)
				.where(
					and(
						eq(migrationRuns.id, sourceRunId),
						eq(migrationRuns.organizationId, input.organizationId),
					),
				);
			return found ?? null;
		});
		if (!run || run.dryRun || run.status === "rolled_back") continue;

		await rollbackRun({
			organizationId: input.organizationId,
			runId: sourceRunId,
			actorUserId: input.actorUserId,
		});
		rolledBackRunIds.push(sourceRunId);
	}

	await setBundleStatus(input.bundleId, input.organizationId, "rolled_back");
	return {
		bundleId: input.bundleId,
		status: "rolled_back",
		rolledBackRunIds,
	};
}
