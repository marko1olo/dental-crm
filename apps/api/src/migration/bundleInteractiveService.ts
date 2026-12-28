/**
 * apps/api/src/migration/bundleInteractiveService.ts
 *
 * Interactive Omni-Migrator 2.0 backend operations:
 * - probeMigrationBundle (vendor fingerprint, mapRunPhase preview, Zero-PII Quiz generation)
 * - clarifyMigrationBundle (AdaptiveQuestionDeductionEngine + spec persistence)
 * - updateBundleExpertSpec (manual overrides + opening balances policy)
 * - re-exports listBundleQuarantine / resolveBundleQuarantine from bundleQuarantineService
 */

import {
	type BundleClarifyResponse,
	type BundlePreviewColumnMapping,
	type BundlePreviewSource,
	type BundleProbeResponse,
	type BundleSpecUpdateBody,
	type ClarificationAnswerSubmission,
	type ClarificationSessionState,
	type MigrationBundleDetailResponse,
	type MigrationBundleSpec,
	type MigrationBundleStatus,
	type MigrationConfidenceRoute,
	migrationTargetFieldSchema,
} from "@dental/shared";
import { and, eq, inArray } from "drizzle-orm";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import { migrationBundles, migrationRuns } from "../db/schema.js";
import {
	MigrationBundleNotFoundError,
	getMigrationBundleDetail,
} from "./bundleEngine.js";
import { MigrationBundleValidationError } from "./bundleQuarantineService.js";
import { toRunEntityKind } from "./bundleDependencyGraph.js";
import {
	buildSignalsForBundleSource,
	collectBundleSourceShapes,
	summarizeDryRunFromDetail,
	toColumnSampleRecord,
} from "./bundleProbeSignals.js";
import {
	type ClarificationCandidateSignal,
	applyClarificationAnswerAndDeduce,
	buildClarificationSession,
} from "./humanClarificationEngine.js";
import { mapRunPhase } from "./phases.js";
import { matchBundleVendorProfile } from "./vendorProfiles/bundleMatcher.js";
import { VENDOR_PROFILES } from "./vendorProfiles/profiles/allProfiles.js";

export {
	MigrationBundleValidationError,
	listBundleQuarantine,
	resolveBundleQuarantine,
} from "./bundleQuarantineService.js";

export async function probeMigrationBundle(input: {
	bundleId: string;
	organizationId: string;
	allowLlm: boolean;
	preferredVendorCode?: string | null | undefined;
}): Promise<BundleProbeResponse> {
	const initialDetail = await getMigrationBundleDetail(
		input.bundleId,
		input.organizationId,
	);
	if (!initialDetail) {
		throw new MigrationBundleNotFoundError(
			"Пакет миграции не найден в этой организации.",
		);
	}

	const existingSpec = await withTenantReadCtx(
		input.organizationId,
		async (tx) => {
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
		},
	);

	const runIds = initialDetail.sources
		.map((s) => s.runId)
		.filter((id): id is string => Boolean(id));
	const runRowsMap = new Map<string, typeof migrationRuns.$inferSelect>();

	if (runIds.length > 0) {
		const runRows = await withTenantReadCtx(input.organizationId, async (tx) =>
			tx
				.select()
				.from(migrationRuns)
				.where(
					and(
						eq(migrationRuns.organizationId, input.organizationId),
						inArray(migrationRuns.id, runIds),
					),
				),
		);
		for (const r of runRows) runRowsMap.set(r.id, r);
	}

	const { fingerprints, shapesBySourceKey } = await collectBundleSourceShapes({
		sources: initialDetail.sources,
		runRowsMap,
	});

	const preferredVendor = input.preferredVendorCode
		? (VENDOR_PROFILES.find((p) => p.code === input.preferredVendorCode) ?? null)
		: null;
	const matchedVendor =
		preferredVendor ??
		matchBundleVendorProfile(fingerprints)?.profile ??
		(initialDetail.bundle.detectedVendorCode
			? (VENDOR_PROFILES.find(
					(p) => p.code === initialDetail.bundle.detectedVendorCode,
				) ?? null)
			: null);

	const bundleSourceSystem =
		matchedVendor?.code ?? `bundle:${initialDetail.bundle.id}`;
	const probeStartMs = Date.now();
	const allowLlmWithinBudget = (): boolean =>
		input.allowLlm && Date.now() - probeStartMs < 8_000;
	const sourcesPreview: BundlePreviewSource[] = [];
	const allSignals: ClarificationCandidateSignal[] = [];
	let totalConfidenceSum = 0;
	let totalMappedColumns = 0;

	for (const source of initialDetail.sources) {
		if (!source.runId || source.sourceKind !== "table") continue;
		const run = runRowsMap.get(source.runId);
		const shapeData = shapesBySourceKey.get(source.sourceKey);
		const override = existingSpec?.tableOverrides?.find(
			(o) => o.sourceKey === source.sourceKey,
		);
		const requestedEntityKind = override?.entityKind
			? toRunEntityKind(override.entityKind)
			: toRunEntityKind(source.detectedEntityKind);

		let mappedCols: BundlePreviewColumnMapping[] = [];
		if (run?.uploadPath) {
			const hashIdx = source.sourceKey.indexOf("#");
			const preferredTable =
				hashIdx >= 0 ? source.sourceKey.slice(hashIdx + 1) : undefined;
			const mapResult = await mapRunPhase({
				runId: run.id,
				organizationId: input.organizationId,
				sourceSystem: bundleSourceSystem,
				...(preferredTable ? { preferredTable } : {}),
				requestedEntityKind:
					requestedEntityKind === "unknown" ? undefined : requestedEntityKind,
				requestedVendorProfile: matchedVendor?.code ?? undefined,
				allowLlm: allowLlmWithinBudget(),
				mappingOverrides: override?.columns ?? [],
			});
			mappedCols = mapResult.mapping.columns.map((col) => ({
				sourceColumn: col.sourceColumn,
				targetField: col.targetField,
				confidence: col.confidence,
				decidedBy: col.decidedBy,
				sampleValues: col.sampleValues,
			}));
		}

		for (const col of mappedCols) {
			totalConfidenceSum += col.confidence;
			totalMappedColumns += 1;
		}

		const sampleRecords = (shapeData?.sampleRows ?? [])
			.slice(0, 10)
			.map((row) => toColumnSampleRecord(shapeData?.columns ?? [], row));

		sourcesPreview.push({
			sourceKey: source.sourceKey,
			runId: source.runId,
			detectedEntityKind: override?.entityKind ?? source.detectedEntityKind,
			estimatedRows: source.estimatedRows,
			columns: mappedCols,
			sampleRows: sampleRecords,
		});

		if (shapeData) {
			allSignals.push(
				...buildSignalsForBundleSource({
					sourceKey: source.sourceKey,
					tableName: shapeData.tableName,
					columns: shapeData.columns,
					sampleRows: shapeData.sampleRows,
					estimatedRows: source.estimatedRows,
					mappedColumns: mappedCols,
				}),
			);
		}
	}

	const clarificationResult = await buildClarificationSession({
		signals: allSignals,
		allowLlm: allowLlmWithinBudget(),
	});
	const overallConfidence =
		totalMappedColumns > 0
			? Number((totalConfidenceSum / totalMappedColumns).toFixed(3))
			: initialDetail.bundle.overallConfidence;
	const pendingCount = clarificationResult.state.pendingQuestions.length;
	const confidenceRoute: MigrationConfidenceRoute =
		pendingCount > 0
			? "human_quiz"
			: overallConfidence >= 0.85
				? "autopilot"
				: "expert_table";
	const nextStatus: MigrationBundleStatus =
		pendingCount > 0 ? "needs_clarification" : "ready_for_commit";

	const nextSpec: MigrationBundleSpec = {
		version: 2,
		vendorCode: matchedVendor?.code ?? null,
		sourceOrder: initialDetail.sources.map((s) => s.sourceKey),
		notes: existingSpec?.notes ?? null,
		allowLlm: input.allowLlm,
		openingBalancesPolicy:
			existingSpec?.openingBalancesPolicy ?? "import_as_deposit_and_debt",
		tableOverrides: existingSpec?.tableOverrides ?? [],
		clarificationSession: clarificationResult.state,
	};

	await withTenantWriteCtx(input.organizationId, async (tx) => {
		await tx
			.update(migrationBundles)
			.set({
				detectedVendorCode: matchedVendor?.code ?? null,
				confidenceRoute,
				overallConfidence,
				status: nextStatus,
				specJson: nextSpec,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(migrationBundles.id, input.bundleId),
					eq(migrationBundles.organizationId, input.organizationId),
				),
			);
	});

	const refreshedDetail = await getMigrationBundleDetail(
		input.bundleId,
		input.organizationId,
	);
	if (!refreshedDetail) {
		throw new MigrationBundleNotFoundError(
			"Пакет миграции не найден после анализа.",
		);
	}

	return {
		bundle: refreshedDetail.bundle,
		detectedVendorName: matchedVendor?.title ?? null,
		confidenceRoute,
		overallConfidence,
		dryRunPreview: summarizeDryRunFromDetail(refreshedDetail),
		clarificationSession: clarificationResult.state,
		sourcesPreview,
		spec: nextSpec,
	};
}

export async function clarifyMigrationBundle(input: {
	bundleId: string;
	organizationId: string;
	answer: ClarificationAnswerSubmission;
	tx?: TenantDb | undefined;
}): Promise<BundleClarifyResponse> {
	const runClarifyTx = async (tx: TenantDb): Promise<BundleClarifyResponse> => {
		const [bundleRow] = await tx
			.select()
			.from(migrationBundles)
			.where(
				and(
					eq(migrationBundles.id, input.bundleId),
					eq(migrationBundles.organizationId, input.organizationId),
				),
			);
		if (!bundleRow) {
			throw new MigrationBundleNotFoundError("Пакет миграции не найден.");
		}

		const spec = bundleRow.specJson;
		const prevSession: ClarificationSessionState | undefined =
			spec?.clarificationSession;
		if (!prevSession || !spec) {
			throw new MigrationBundleValidationError(
				"Сессия уточнений для этого пакета ещё не сформирована.",
			);
		}

		const answeredCard = prevSession.pendingQuestions.find(
			(q) => q.questionId === input.answer.questionId,
		);
		const chosenOption = answeredCard?.options.find(
			(o) => o.optionId === input.answer.selectedOptionId,
		);

		const nextSession = applyClarificationAnswerAndDeduce(
			prevSession,
			input.answer,
		);
		const deducedCount = Math.max(
			0,
			nextSession.deductionLog.length - prevSession.deductionLog.length,
		);

		const nextOverrides = [...(spec.tableOverrides ?? [])];
		if (answeredCard?.sourceColumn && chosenOption) {
			const targetFieldValue =
				input.answer.customTargetField ?? chosenOption.effect.targetField;
			const parsedTargetField = targetFieldValue
				? migrationTargetFieldSchema.safeParse(targetFieldValue)
				: null;
			if (parsedTargetField?.success) {
				const tableIdx = nextOverrides.findIndex(
					(t) => t.sourceKey === answeredCard.sourceTable,
				);
				const colEntry = {
					sourceColumn: answeredCard.sourceColumn,
					targetField: parsedTargetField.data,
				};
				if (tableIdx >= 0 && nextOverrides[tableIdx]) {
					const existing = nextOverrides[tableIdx];
					const filtered = existing.columns.filter(
						(c) => c.sourceColumn !== answeredCard.sourceColumn,
					);
					nextOverrides[tableIdx] = {
						...existing,
						columns: [...filtered, colEntry],
					};
				} else {
					nextOverrides.push({
						sourceKey: answeredCard.sourceTable,
						columns: [colEntry],
					});
				}
			}
		}

		const nextAnswers: Record<string, string | number | boolean | null> = {
			...(bundleRow.clarificationAnswersJson ?? {}),
			[input.answer.questionId]: input.answer.selectedOptionId,
		};

		const readyForAutopilot = nextSession.pendingQuestions.length === 0;
		const nextRoute: MigrationConfidenceRoute = readyForAutopilot
			? "autopilot"
			: "human_quiz";
		const nextStatus: MigrationBundleStatus = readyForAutopilot
			? "ready_for_commit"
			: "needs_clarification";
		const nextSpec: MigrationBundleSpec = {
			...spec,
			tableOverrides: nextOverrides,
			clarificationSession: nextSession,
		};

		await tx
			.update(migrationBundles)
			.set({
				confidenceRoute: nextRoute,
				status: nextStatus,
				clarificationAnswersJson: nextAnswers,
				specJson: nextSpec,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(migrationBundles.id, input.bundleId),
					eq(migrationBundles.organizationId, input.organizationId),
				),
			);

		const detail = await getMigrationBundleDetail(
			input.bundleId,
			input.organizationId,
			tx,
		);
		if (!detail) {
			throw new MigrationBundleNotFoundError(
				"Пакет миграции не найден после сохранения ответа.",
			);
		}

		return {
			bundle: detail.bundle,
			clarificationSession: nextSession,
			deducedCount,
			readyForAutopilot,
		};
	};

	return input.tx
		? runClarifyTx(input.tx)
		: withTenantWriteCtx(input.organizationId, runClarifyTx);
}

export async function updateBundleExpertSpec(input: {
	bundleId: string;
	organizationId: string;
	body: BundleSpecUpdateBody;
	tx?: TenantDb | undefined;
}): Promise<{ detail: MigrationBundleDetailResponse; spec: MigrationBundleSpec }> {
	const runSpecTx = async (
		tx: TenantDb,
	): Promise<{ detail: MigrationBundleDetailResponse; spec: MigrationBundleSpec }> => {
		const [existing] = await tx
			.select()
			.from(migrationBundles)
			.where(
				and(
					eq(migrationBundles.id, input.bundleId),
					eq(migrationBundles.organizationId, input.organizationId),
				),
			);
		if (!existing) {
			throw new MigrationBundleNotFoundError("Пакет миграции не найден.");
		}

		const nextVendor =
			input.body.vendorCode !== undefined
				? input.body.vendorCode
				: existing.detectedVendorCode;
		const nextSpec: MigrationBundleSpec = {
			version: 2,
			vendorCode: nextVendor ?? null,
			sourceOrder: existing.specJson?.sourceOrder ?? [],
			notes:
				input.body.notes !== undefined
					? input.body.notes
					: (existing.specJson?.notes ?? null),
			allowLlm: input.body.allowLlm ?? existing.specJson?.allowLlm ?? true,
			openingBalancesPolicy:
				input.body.openingBalancesPolicy ??
				existing.specJson?.openingBalancesPolicy ??
				"import_as_deposit_and_debt",
			tableOverrides: input.body.tableOverrides,
			...(existing.specJson?.clarificationSession
				? { clarificationSession: existing.specJson.clarificationSession }
				: {}),
		};

		const nextStatus: MigrationBundleStatus =
			existing.status === "draft" || existing.status === "needs_clarification"
				? "ready_for_commit"
				: existing.status;

		await tx
			.update(migrationBundles)
			.set({
				detectedVendorCode: nextVendor ?? null,
				confidenceRoute: "expert_table",
				status: nextStatus,
				specJson: nextSpec,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(migrationBundles.id, input.bundleId),
					eq(migrationBundles.organizationId, input.organizationId),
				),
			);

		const detail = await getMigrationBundleDetail(
			input.bundleId,
			input.organizationId,
			tx,
		);
		if (!detail) {
			throw new MigrationBundleNotFoundError(
				"Пакет миграции не найден после сохранения карты полей.",
			);
		}
		return { detail, spec: nextSpec };
	};

	return input.tx
		? runSpecTx(input.tx)
		: withTenantWriteCtx(input.organizationId, runSpecTx);
}
