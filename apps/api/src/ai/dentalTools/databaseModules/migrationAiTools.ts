/**
 * @file migrationAiTools.ts
 * @description 7 строгих AI-инструментов переноса данных (`Omni-Migrator 2.0`, 08Z `MIG-GAP-5`):
 * - `migration_discover_sources` (read-only, `desktop_native` — поиск реальных БД/выгрузок по magic bytes)
 * - `migration_probe_readonly` (read-only — схема, FK и счётчики, 0 сырых строк/ФИО/телефонов/паспортов)
 * - `migration_prepare_bundle_plan` (draft — vendorProfiles -> FK-граф -> Zero-PII LLM / квиз)
 * - `migration_apply_clarification` (draft — ответ врача в MigrationBundleSpec)
 * - `migration_dry_run_reconcile` (read-only/staging — Акт сверки 0,00 ₽ и карантин)
 * - `migration_commit_bundle` (HARD_LOCK + Idempotency-Key + RBAC owner/admin)
 * - `migration_delta_cutover` (HARD_LOCK + Idempotency-Key + 3-way delta watermark check)
 *
 * Архитектурный контракт:
 * - Не раздувают побайтово замороженный Frozen Core (`24 / 25 / 38`): доступны через
 *   `dentalToolsRegistry` и динамический каталог `crm_discover` / `crm_call` (`settings_ops`),
 *   сохраняя 100% стабильность KV-кэша.
 * - Во ВСЕХ вызовах миграции принудительно действует `forceMaskPii = true` (152-ФЗ Zero-PII);
 *   при `privacyMode === "rf_only"` → 0 запросов в зарубежные LLM (только локальные словари и квиз).
 */

import path from "node:path";
import { clarificationAnswerSubmissionSchema } from "@dental/shared";
import { z } from "zod";
import {
	executeMigrationBundle,
	getMigrationBundleDetail,
} from "../../../migration/bundleEngine.js";
import {
	clarifyMigrationBundle,
	probeMigrationBundle,
} from "../../../migration/bundleInteractiveService.js";
import {
	discoverLocalSources,
	summarizeDiscovery,
} from "../../../migration/discovery.js";
import { listDeltaWatermarks } from "../../../migration/deltaWatermarkStore.js";
import { reconcileBundle } from "../../../migration/reconcile.js";
import {
	containsPersonalDataPattern,
	buildAnonymizedColumnProfile,
} from "../../../migration/piiAnonymizer.js";
import type { ColumnProfile } from "../../../migration/columnProfile.js";
import {
	getActiveAiPrivacyContext,
	runWithAiPrivacyContext,
} from "../../privacy/aiPrivacyFirewall.js";
import { isPathSafeAsync } from "../desktopModules/desktopSecurity.js";
import {
	buildNotFoundOutcome,
	buildValidationOutcome,
	checkOwnerOrAdminPermission,
	checkToolPermissionWithOverrides,
	checkTwoPhaseConfirmation,
	createMutationIdempotencyKey,
} from "../databaseModules/domainToolGuards.js";
import {
	createOpenAIToolDefinition,
	type AnyDentalToolEntry,
	type DentalToolContext,
	type DentalToolEntry,
} from "../types.js";

export interface MigrationAiToolDeps {
	readonly discoverSourcesFn?: typeof discoverLocalSources | undefined;
	readonly getBundleDetailFn?: typeof getMigrationBundleDetail | undefined;
	readonly probeBundleFn?: typeof probeMigrationBundle | undefined;
	readonly clarifyBundleFn?: typeof clarifyMigrationBundle | undefined;
	readonly executeBundleFn?: typeof executeMigrationBundle | undefined;
	readonly reconcileBundleFn?: typeof reconcileBundle | undefined;
	readonly listWatermarksFn?: typeof listDeltaWatermarks | undefined;
	readonly isPathSafeFn?: typeof isPathSafeAsync | undefined;
}

const DEFAULT_MIGRATION_DEPS: Required<MigrationAiToolDeps> = {
	discoverSourcesFn: discoverLocalSources,
	getBundleDetailFn: getMigrationBundleDetail,
	probeBundleFn: probeMigrationBundle,
	clarifyBundleFn: clarifyMigrationBundle,
	executeBundleFn: executeMigrationBundle,
	reconcileBundleFn: reconcileBundle,
	listWatermarksFn: listDeltaWatermarks,
	isPathSafeFn: isPathSafeAsync,
};

let activeMigrationDepsOverride: MigrationAiToolDeps | null = null;

/**
 * Тестовый DI-хук (никогда не используется в проде, сброс через `setMigrationAiToolDeps(null)`).
 */
export function setMigrationAiToolDeps(deps: MigrationAiToolDeps | null): void {
	activeMigrationDepsOverride = deps;
}

function createFallbackColumnProfile(columnName: string): ColumnProfile {
	return {
		name: columnName,
		index: 0,
		totalRows: 0,
		nonEmptyCount: 0,
		distinctCount: 0,
		minLength: 0,
		maxLength: 0,
		averageLength: 0,
		parseRates: {
			date: 0,
			phone: 0,
			money: 0,
			email: 0,
			personName: 0,
			gender: 0,
			toothCode: 0,
			integer: 0,
			icd10: 0,
			order804n: 0,
			formulaRuCompact: 0,
			snilsRu: 0,
			innRu: 0,
			passportRu: 0,
			signedMoney: 0,
			rtfOrHtmlBlob: 0,
		},
		composition: {
			digitRatio: 0,
			cyrillicRatio: 0,
			latinRatio: 0,
		},
		valueShapes: [],
		looksLikePrimaryKey: false,
		dateHint: { order: "unknown", rationale: "нет образцов", coverage: 0 },
		toothNotationHint: "fdi",
		inferredKind: "text",
		negativeMoneyCount: 0,
	};
}

function getDeps(): Required<MigrationAiToolDeps> {
	if (!activeMigrationDepsOverride) return DEFAULT_MIGRATION_DEPS;
	return {
		discoverSourcesFn: activeMigrationDepsOverride.discoverSourcesFn ?? discoverLocalSources,
		getBundleDetailFn: activeMigrationDepsOverride.getBundleDetailFn ?? getMigrationBundleDetail,
		probeBundleFn: activeMigrationDepsOverride.probeBundleFn ?? probeMigrationBundle,
		clarifyBundleFn: activeMigrationDepsOverride.clarifyBundleFn ?? clarifyMigrationBundle,
		executeBundleFn: activeMigrationDepsOverride.executeBundleFn ?? executeMigrationBundle,
		reconcileBundleFn: activeMigrationDepsOverride.reconcileBundleFn ?? reconcileBundle,
		listWatermarksFn: activeMigrationDepsOverride.listWatermarksFn ?? listDeltaWatermarks,
		isPathSafeFn: activeMigrationDepsOverride.isPathSafeFn ?? isPathSafeAsync,
	};
}

function resolveMigrationPrivacyMode(
	context: DentalToolContext,
): "disabled" | "rf_only" | "anonymized_cloud" {
	const active = getActiveAiPrivacyContext()?.privacyMode;
	if (active) return active;
	const envMode = (process.env.DENTE_AI_PRIVACY_MODE ?? "").trim().toLowerCase();
	if (envMode === "disabled" || envMode === "rf_only" || envMode === "anonymized_cloud") {
		return envMode;
	}
	if (context.untrustedDataTainted) {
		return "rf_only";
	}
	return "anonymized_cloud";
}

function isLlmAllowedForMigration(requestedAllowLlm: boolean, context: DentalToolContext): boolean {
	if (!requestedAllowLlm) return false;
	const mode = resolveMigrationPrivacyMode(context);
	return mode !== "rf_only" && mode !== "disabled";
}

function desktopDeniedForMigration() {
	return {
		success: false as const,
		code: "DESKTOP_DENIED" as const,
		error:
			"Поиск локальных баз и папок снимков на диске ПК доступен только в настольной версии DENTE Desktop (Windows / macOS / Linux).",
		availableInWeb: false,
		availableInAndroid: false,
		recoverable: true as const,
	};
}

function sanitizeColumnListForZeroPii(rawText: string): string {
	return containsPersonalDataPattern(rawText) ? "[pii_masked]" : rawText;
}

const zeroPiiMeta = (context: DentalToolContext) => {
	const privacyMode = resolveMigrationPrivacyMode(context);
	return {
		forceMaskPii: true as const,
		privacyMode,
		externalLlmBlocked: privacyMode === "rf_only" || privacyMode === "disabled",
	};
};

/**
 * 1. migration_discover_sources (read-only, desktop_native)
 */
export const migrationDiscoverSourcesSchema = z
	.object({
		roots: z.array(z.string().trim().min(1).max(400)).min(1).max(8).optional(),
		maxDepth: z.number().int().min(1).max(6).default(4),
	})
	.strict();

export async function handleMigrationDiscoverSources(
	args: z.infer<typeof migrationDiscoverSourcesSchema>,
	context: DentalToolContext,
) {
	if (context.runtimeMode !== "desktop_native") {
		return desktopDeniedForMigration();
	}
	const rbacDenied = await checkToolPermissionWithOverrides(context, "settings.write", {
		allowSoloDoctorOverride: true,
	});
	if (rbacDenied) return rbacDenied;

	const deps = getDeps();
	const safeRoots: string[] = [];
	for (const rawRoot of args.roots ?? []) {
		const normalized = path.normalize(rawRoot);
		const isSafe = await (deps.isPathSafeFn?.(normalized) ?? isPathSafeAsync(normalized));
		if (!isSafe) {
			return {
				success: false,
				code: "PATH_FORBIDDEN",
				error: `Отказ безопасности: каталог «${rawRoot}» недоступен для сканирования.`,
				recoverable: true,
			};
		}
		safeRoots.push(normalized);
	}

	const discoverFn = deps.discoverSourcesFn ?? discoverLocalSources;
	const result = await discoverFn({
		...(args.roots && args.roots.length > 0 ? { roots: safeRoots } : {}),
		maxDepth: args.maxDepth,
	});
	const summary = summarizeDiscovery(result);
	return {
		success: true,
		...zeroPiiMeta(context),
		roots: result.roots,
		summary,
		sources: result.sources.slice(0, 50).map((s) => ({
			filePath: s.filePath,
			fileName: s.fileName,
			byteSize: s.byteSize,
			formatId: s.format.id,
			formatTitle: s.format.title,
			readable: s.format.readable,
			details: s.details.slice(0, 5).map(sanitizeColumnListForZeroPii),
		})),
		imagingFoldersCount: result.imagingFolders.length,
		warnings: result.warnings.slice(0, 10),
	};
}

export const migrationDiscoverSourcesTool: DentalToolEntry<typeof migrationDiscoverSourcesSchema> = {
	name: "migration_discover_sources",
	description:
		"Поиск реальных баз старых МИС (MS SQL/Firebird/SQLite/DBF/XLSX/CSV) и папок снимков на дисках ПК по сигнатурам файлов (только DENTE Desktop).",
	titleRu: "Поиск локальных баз для переноса",
	schema: migrationDiscoverSourcesSchema,
	destructive: false,
	supportedModes: ["desktop_native"],
	definition: createOpenAIToolDefinition(
		"migration_discover_sources",
		"Поиск файлов баз и выгрузок старых МИС на дисках ПК по magic bytes (read-only, только desktop_native).",
		migrationDiscoverSourcesSchema,
	),
	handler: handleMigrationDiscoverSources,
};

/**
 * 2. migration_probe_readonly (read-only, Zero-PII: 0 сырых строк!)
 */
export const migrationProbeReadonlySchema = z
	.object({
		bundleId: z.string().uuid("Укажите корректный идентификатор пакета переноса."),
	})
	.strict();

export async function handleMigrationProbeReadonly(
	args: z.infer<typeof migrationProbeReadonlySchema>,
	context: DentalToolContext,
) {
	const rbacDenied = await checkToolPermissionWithOverrides(context, "settings.read", {
		allowSoloDoctorOverride: true,
	});
	if (rbacDenied) return rbacDenied;

	const deps = getDeps();
	const getBundleDetailFn = deps.getBundleDetailFn ?? getMigrationBundleDetail;
	const detail = await getBundleDetailFn(args.bundleId, context.organizationId);
	if (!detail) {
		return buildNotFoundOutcome("Пакет переноса не найден в этой организации.");
	}

	// Strictly structural schema, FK edges, and row counters — NEVER emit raw patient rows/samples.
	return {
		success: true,
		...zeroPiiMeta(context),
		rawRowsIncluded: false as const,
		bundle: {
			id: detail.bundle.id,
			title: detail.bundle.title,
			detectedVendorCode: detail.bundle.detectedVendorCode,
			connectorKind: detail.bundle.connectorKind,
			syncMode: detail.bundle.syncMode,
			status: detail.bundle.status,
		},
		fkEdges: detail.bundle.fkGraph?.edges ?? [],
		topologicalOrder: detail.bundle.fkGraph?.topologicalOrder ?? [],
		sources: detail.sources.map((src) => ({
			sourceKey: src.sourceKey,
			sourceKind: src.sourceKind,
			detectedEntityKind: src.detectedEntityKind,
			loadOrder: src.loadOrder,
			estimatedRows: src.estimatedRows,
			columns: (src.profile?.columns ?? []).map((col) => {
				// Defensive Zero-PII projection: never forward sample values, always re-mask PII hints.
				if ("piiRedacted" in col) {
					return {
						columnName: col.columnName,
						dataType: col.dataType,
						nonNullCount: col.nonNullCount,
						uniqueCount: col.uniqueCount,
						piiRedacted: col.piiRedacted,
						detectedRoleHint: col.detectedRoleHint,
					};
				}
				return buildAnonymizedColumnProfile(
					createFallbackColumnProfile(String(Reflect.get(col, "columnName") ?? "")),
				);
			}),
		})),
	};
}

export const migrationProbeReadonlyTool: DentalToolEntry<typeof migrationProbeReadonlySchema> = {
	name: "migration_probe_readonly",
	description:
		"Безопасная read-only интроспекция схемы пакета переноса: таблицы, FK-связи, счётчики строк и обезличенный профиль колонок (0 сырых строк пациентов).",
	titleRu: "Осмотр схемы пакета переноса",
	schema: migrationProbeReadonlySchema,
	destructive: false,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"migration_probe_readonly",
		"Осмотр схемы таблиц, FK-графа и счётчиков строк пакета переноса без чтения сырых строк пациентов (Zero-PII).",
		migrationProbeReadonlySchema,
	),
	handler: handleMigrationProbeReadonly,
};

/**
 * 3. migration_prepare_bundle_plan (reversible draft, forced Zero-PII + rf_only gate)
 */
export const migrationPrepareBundlePlanSchema = z
	.object({
		bundleId: z.string().uuid(),
		preferredVendorCode: z.string().trim().min(1).max(64).optional(),
		allowLlm: z.boolean().default(true),
	})
	.strict();

export async function handleMigrationPrepareBundlePlan(
	args: z.infer<typeof migrationPrepareBundlePlanSchema>,
	context: DentalToolContext,
) {
	const rbacDenied = await checkToolPermissionWithOverrides(context, "settings.write", {
		allowSoloDoctorOverride: true,
	});
	if (rbacDenied) return rbacDenied;

	const privacyMode = resolveMigrationPrivacyMode(context);
	const effectiveAllowLlm = isLlmAllowedForMigration(args.allowLlm, context);
	const deps = getDeps();
	const probeBundleFn = deps.probeBundleFn ?? probeMigrationBundle;

	const probe = await runWithAiPrivacyContext(
		{
			organizationId: context.organizationId,
			userId: context.userId,
			privacyMode,
			feature: "migration_prepare_bundle_plan",
		},
		() =>
			probeBundleFn({
				bundleId: args.bundleId,
				organizationId: context.organizationId,
				allowLlm: effectiveAllowLlm,
				...(args.preferredVendorCode ? { preferredVendorCode: args.preferredVendorCode } : {}),
			}),
	);

	// Zero-PII response: strip sampleRows and sampleValues before returning to chat/LLM context.
	return {
		success: true,
		...zeroPiiMeta(context),
		llmUsedForMapping: effectiveAllowLlm,
		bundleId: probe.bundle.id,
		detectedVendorName: probe.detectedVendorName,
		confidenceRoute: probe.confidenceRoute,
		overallConfidence: probe.overallConfidence,
		sourcesSummary: probe.sourcesPreview.map((s) => ({
			sourceKey: s.sourceKey,
			detectedEntityKind: s.detectedEntityKind,
			estimatedRows: s.estimatedRows,
			mappedColumns: s.columns.map((c) => ({
				sourceColumn: c.sourceColumn,
				targetField: c.targetField,
				confidence: c.confidence,
				decidedBy: c.decidedBy,
			})),
		})),
		pendingQuestions: probe.clarificationSession.pendingQuestions.map((q) => ({
			questionId: q.questionId,
			kind: q.kind,
			sourceTable: q.sourceTable,
			sourceColumn: q.sourceColumn,
			titleRu: q.titleTemplateRu,
			explanationRu: q.explanationRu,
			impactRowsCount: q.impactRowsCount,
			options: q.options.map((o) => ({
				optionId: o.optionId,
				labelRu: o.labelRu,
				isRecommended: o.isRecommended,
				isSafeDontKnow: o.isSafeDontKnow,
			})),
		})),
		autoApprovedCount: probe.clarificationSession.autoApprovedCount,
		message:
			effectiveAllowLlm
				? "План переноса подготовлен с жёсткой маской ПДн."
				: "План переноса подготовлен локально по словарям без обращения к зарубежным языковым моделям.",
	};
}

export const migrationPrepareBundlePlanTool: DentalToolEntry<
	typeof migrationPrepareBundlePlanSchema
> = {
	name: "migration_prepare_bundle_plan",
	description:
		"Построение плана переноса: определение профиля МИС, связей таблиц и обезличенного сопоставления колонок (в режиме «только РФ» — без зарубежных облачных моделей).",
	titleRu: "Подготовка плана переноса",
	schema: migrationPrepareBundlePlanSchema,
	destructive: true,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"migration_prepare_bundle_plan",
		"Подготовка чернового плана переноса (vendorProfiles -> FK-граф -> Zero-PII маппер -> список вопросов).",
		migrationPrepareBundlePlanSchema,
	),
	handler: handleMigrationPrepareBundlePlan,
};

/**
 * 4. migration_apply_clarification (reversible draft)
 */
export const migrationApplyClarificationSchema = z
	.object({
		bundleId: z.string().uuid(),
		answer: clarificationAnswerSubmissionSchema,
	})
	.strict();

export async function handleMigrationApplyClarification(
	args: z.infer<typeof migrationApplyClarificationSchema>,
	context: DentalToolContext,
) {
	const rbacDenied = await checkToolPermissionWithOverrides(context, "settings.write", {
		allowSoloDoctorOverride: true,
	});
	if (rbacDenied) return rbacDenied;

	const deps = getDeps();
	const clarifyBundleFn = deps.clarifyBundleFn ?? clarifyMigrationBundle;
	const result = await clarifyBundleFn({
		bundleId: args.bundleId,
		organizationId: context.organizationId,
		answer: args.answer,
	});

	return {
		success: true,
		...zeroPiiMeta(context),
		bundleId: result.bundle.id,
		status: result.bundle.status,
		deducedCount: result.deducedCount,
		readyForAutopilot: result.readyForAutopilot,
		remainingQuestionsCount: result.clarificationSession.pendingQuestions.length,
		remainingQuestions: result.clarificationSession.pendingQuestions.slice(0, 5).map((q) => ({
			questionId: q.questionId,
			kind: q.kind,
			sourceTable: q.sourceTable,
			titleRu: q.titleTemplateRu,
		})),
	};
}

export const migrationApplyClarificationTool: DentalToolEntry<
	typeof migrationApplyClarificationSchema
> = {
	name: "migration_apply_clarification",
	description:
		"Сохранение ответа владельца на уточняющий вопрос квиза переноса и автоматический вывод зависимых правил в MigrationBundleSpec.",
	titleRu: "Применение ответа квиза переноса",
	schema: migrationApplyClarificationSchema,
	destructive: true,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"migration_apply_clarification",
		"Запись ответа на уточняющий вопрос по колонке или балансу в черновик спецификации переноса.",
		migrationApplyClarificationSchema,
	),
	handler: handleMigrationApplyClarification,
};

/**
 * 5. migration_dry_run_reconcile (read-only/staging — Акт сверки 0,00 ₽ и карантин)
 */
export const migrationDryRunReconcileSchema = z
	.object({
		bundleId: z.string().uuid(),
		runDryRun: z.boolean().default(true),
	})
	.strict();

export async function handleMigrationDryRunReconcile(
	args: z.infer<typeof migrationDryRunReconcileSchema>,
	context: DentalToolContext,
) {
	const requiredPermission = args.runDryRun ? "settings.write" : "settings.read";
	const rbacDenied = await checkToolPermissionWithOverrides(context, requiredPermission, {
		allowSoloDoctorOverride: true,
	});
	if (rbacDenied) return rbacDenied;

	const deps = getDeps();
	const executeBundleFn = deps.executeBundleFn ?? executeMigrationBundle;
	const reconcileBundleFn = deps.reconcileBundleFn ?? reconcileBundle;
	const privacyMode = resolveMigrationPrivacyMode(context);

	if (args.runDryRun) {
		await runWithAiPrivacyContext(
			{
				organizationId: context.organizationId,
				userId: context.userId,
				privacyMode,
				feature: "migration_dry_run_reconcile",
			},
			() =>
				executeBundleFn({
					bundleId: args.bundleId,
					organizationId: context.organizationId,
					dryRun: true,
				}),
		);
	}

	const report = await reconcileBundleFn({
		bundleId: args.bundleId,
		organizationId: context.organizationId,
	});

	return {
		success: true,
		...zeroPiiMeta(context),
		dryRun: true as const,
		bundleId: report.bundleId,
		balanced: report.balanced,
		sourceMoneyTotalKopecks: report.sourceMoneyTotalKopecks,
		loadedMoneyTotalKopecks: report.loadedMoneyTotalKopecks,
		quarantinedMoneyTotalKopecks: report.quarantinedMoneyTotalKopecks,
		sourceAdvancesKopecks: report.sourceAdvancesKopecks,
		loadedAdvancesKopecks: report.loadedAdvancesKopecks,
		sourceDebtsKopecks: report.sourceDebtsKopecks,
		loadedDebtsKopecks: report.loadedDebtsKopecks,
		runsCount: report.runReports.length,
		failedChecks: report.runReports.flatMap((r) =>
			r.checks.filter((c) => !c.passed).map((c) => ({ runId: r.runId, code: c.code, title: c.title })),
		),
	};
}

export const migrationDryRunReconcileTool: DentalToolEntry<typeof migrationDryRunReconcileSchema> = {
	name: "migration_dry_run_reconcile",
	description:
		"Теневой прогон переноса и формирование Акта сверки (расхождение по авансам и долгам в копейках, карантин битых строк) без записи в боевые таблицы.",
	titleRu: "Пробная сверка переноса",
	schema: migrationDryRunReconcileSchema,
	destructive: false,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"migration_dry_run_reconcile",
		"Теневой dry-run и Акт сверки пакета переноса в копейках без боевого commit.",
		migrationDryRunReconcileSchema,
	),
	handler: handleMigrationDryRunReconcile,
};

/**
 * 6. migration_commit_bundle (HARD_LOCK + Idempotency-Key + owner/admin RBAC!)
 */
export const migrationCommitBundleSchema = z
	.object({
		bundleId: z.string().uuid(),
		confirmed: z.boolean().optional(),
		idempotencyKey: z.string().trim().min(8).max(120).optional(),
	})
	.strict();

function parseKopecksBigInt(raw: string | null | undefined): bigint | null {
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	if (!/^-?\d+$/.test(trimmed)) return null;
	return BigInt(trimmed);
}

function collectReconciliationWarnings(
	report: Awaited<ReturnType<typeof reconcileBundle>>,
	phaseLabel: "Перед записью" | "После записи",
): string[] {
	const warnings: string[] = [];
	const srcMoney = parseKopecksBigInt(report.sourceMoneyTotalKopecks);
	const loadedMoney = parseKopecksBigInt(report.loadedMoneyTotalKopecks);
	const quarantinedMoney = parseKopecksBigInt(report.quarantinedMoneyTotalKopecks);
	const srcAdvances = parseKopecksBigInt(report.sourceAdvancesKopecks);
	const loadedAdvances = parseKopecksBigInt(report.loadedAdvancesKopecks);
	const srcDebts = parseKopecksBigInt(report.sourceDebtsKopecks);
	const loadedDebts = parseKopecksBigInt(report.loadedDebtsKopecks);

	if (!report.balanced) {
		warnings.push(`${phaseLabel}: акт сверки не сошёлся — проверьте расхождения и карантин перед закрытием переезда.`);
	}
	if (srcMoney !== null && loadedMoney !== null && srcMoney !== loadedMoney) {
		warnings.push(
			`${phaseLabel}: расхождение общей суммы (источник: ${srcMoney.toString()} коп., загружено: ${loadedMoney.toString()} коп., разница: ${(loadedMoney - srcMoney).toString()} коп.).`,
		);
	}
	if (srcAdvances !== null && loadedAdvances !== null && srcAdvances !== loadedAdvances) {
		warnings.push(
			`${phaseLabel}: расхождение авансов (источник: ${srcAdvances.toString()} коп., загружено: ${loadedAdvances.toString()} коп., разница: ${(loadedAdvances - srcAdvances).toString()} коп.).`,
		);
	}
	if (srcDebts !== null && loadedDebts !== null && srcDebts !== loadedDebts) {
		warnings.push(
			`${phaseLabel}: расхождение долгов (источник: ${srcDebts.toString()} коп., загружено: ${loadedDebts.toString()} коп., разница: ${(loadedDebts - srcDebts).toString()} коп.).`,
		);
	}
	if (quarantinedMoney !== null && quarantinedMoney > 0n) {
		warnings.push(`${phaseLabel}: в карантине осталось ${quarantinedMoney.toString()} коп. — разберите спорные строки.`);
	}
	return warnings;
}

export async function handleMigrationCommitBundle(
	args: z.infer<typeof migrationCommitBundleSchema>,
	context: DentalToolContext,
) {
	const rbacDenied = checkOwnerOrAdminPermission(context, "Боевой перенос базы клиники");
	if (rbacDenied) return rbacDenied;

	if (args.confirmed !== true) {
		return checkTwoPhaseConfirmation(
			args.confirmed,
			{ ...context, requireConfirmation: true },
			`боевой перенос пакета ${args.bundleId} в базу клиники после проверки Акта сверки`,
		);
	}

	const idempotencyKey = createMutationIdempotencyKey(args.idempotencyKey);
	const deps = getDeps();
	const executeBundleFn = deps.executeBundleFn ?? executeMigrationBundle;
	const reconcileBundleFn = deps.reconcileBundleFn ?? reconcileBundle;
	const privacyMode = resolveMigrationPrivacyMode(context);

	const preReconciliation = await reconcileBundleFn({
		bundleId: args.bundleId,
		organizationId: context.organizationId,
	});
	const preWarnings = collectReconciliationWarnings(preReconciliation, "Перед записью");

	const execution = await runWithAiPrivacyContext(
		{
			organizationId: context.organizationId,
			userId: context.userId,
			privacyMode,
			feature: "migration_commit_bundle",
		},
		() =>
			executeBundleFn({
				bundleId: args.bundleId,
				organizationId: context.organizationId,
				dryRun: false,
				syncMode: "initial",
			}),
	);

	const reconciliation = await reconcileBundleFn({
		bundleId: args.bundleId,
		organizationId: context.organizationId,
	});
	const postWarnings = collectReconciliationWarnings(reconciliation, "После записи");
	const reconciliationWarnings = [...preWarnings, ...postWarnings];

	return {
		success: true,
		...zeroPiiMeta(context),
		idempotencyKey,
		bundleId: execution.detail.bundle.id,
		status: execution.detail.bundle.status,
		executedRunIds: execution.executedRunIds,
		dryRunBalanced: preReconciliation.balanced,
		balanced: reconciliation.balanced,
		reconciliationWarnings,
		loadedAdvancesKopecks: reconciliation.loadedAdvancesKopecks,
		loadedDebtsKopecks: reconciliation.loadedDebtsKopecks,
	};
}

export const migrationCommitBundleTool: DentalToolEntry<typeof migrationCommitBundleSchema> = {
	name: "migration_commit_bundle",
	description:
		"Боевой пакетный перенос данных в базу клиники с проверкой Акта сверки (HARD_LOCK: всегда требует явного подтверждения владельца и ключа идемпотентности).",
	titleRu: "Боевой перенос базы клиники",
	schema: migrationCommitBundleSchema,
	destructive: true,
	isHardLockedForArgs: () => true,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"migration_commit_bundle",
		"Боевая запись пакета переноса в PG18 (HARD_LOCK, требует подтверждения владельца и idempotencyKey).",
		migrationCommitBundleSchema,
	),
	handler: handleMigrationCommitBundle,
};

/**
 * 7. migration_delta_cutover (HARD_LOCK + Idempotency-Key + owner/admin RBAC!)
 */
export const migrationDeltaCutoverSchema = z
	.object({
		bundleId: z.string().uuid(),
		sourceSystem: z.string().trim().min(1).max(120).optional(),
		confirmed: z.boolean().optional(),
		idempotencyKey: z.string().trim().min(8).max(120).optional(),
	})
	.strict();

export async function handleMigrationDeltaCutover(
	args: z.infer<typeof migrationDeltaCutoverSchema>,
	context: DentalToolContext,
) {
	const rbacDenied = checkOwnerOrAdminPermission(context, "Финальное дозаполнение дельты переноса");
	if (rbacDenied) return rbacDenied;

	if (args.confirmed !== true) {
		return checkTwoPhaseConfirmation(
			args.confirmed,
			{ ...context, requireConfirmation: true },
			`финальное дельта-переключение пакета ${args.bundleId} (только изменившиеся записи с прошлой выгрузки)`,
		);
	}

	const deps = getDeps();
	const getBundleDetailFn = deps.getBundleDetailFn ?? getMigrationBundleDetail;
	const listWatermarksFn = deps.listWatermarksFn ?? listDeltaWatermarks;
	const executeBundleFn = deps.executeBundleFn ?? executeMigrationBundle;
	const reconcileBundleFn = deps.reconcileBundleFn ?? reconcileBundle;
	const detail = await getBundleDetailFn(args.bundleId, context.organizationId);
	if (!detail) {
		return buildNotFoundOutcome("Пакет переноса не найден в этой организации.");
	}
	const resolvedSourceSystem =
		args.sourceSystem ?? detail.bundle.detectedVendorCode ?? `bundle:${detail.bundle.id}`;
	const watermarks = await listWatermarksFn(context.organizationId, resolvedSourceSystem);
	if (watermarks.length === 0) {
		return buildValidationOutcome(
			"Для этого источника ещё нет первичного среза (watermark). Сначала выполните полный перенос через migration_commit_bundle.",
		);
	}

	const idempotencyKey = createMutationIdempotencyKey(args.idempotencyKey);
	const privacyMode = resolveMigrationPrivacyMode(context);

	const execution = await runWithAiPrivacyContext(
		{
			organizationId: context.organizationId,
			userId: context.userId,
			privacyMode,
			feature: "migration_delta_cutover",
		},
		() =>
			executeBundleFn({
				bundleId: args.bundleId,
				organizationId: context.organizationId,
				dryRun: false,
				syncMode: "delta_cutover",
			}),
	);

	const reconciliation = await reconcileBundleFn({
		bundleId: args.bundleId,
		organizationId: context.organizationId,
	});

	return {
		success: true,
		...zeroPiiMeta(context),
		idempotencyKey,
		bundleId: execution.detail.bundle.id,
		status: execution.detail.bundle.status,
		syncMode: "delta_cutover" as const,
		watermarksUsed: watermarks.length,
		executedRunIds: execution.executedRunIds,
		balanced: reconciliation.balanced,
	};
}

export const migrationDeltaCutoverTool: DentalToolEntry<typeof migrationDeltaCutoverSchema> = {
	name: "migration_delta_cutover",
	description:
		"Финальная дельта-синхронизация (переключает только записи, изменившиеся после первичного среза, по watermark). HARD_LOCK: требует подтверждения владельца.",
	titleRu: "Финальное дельта-переключение базы",
	schema: migrationDeltaCutoverSchema,
	destructive: true,
	isHardLockedForArgs: () => true,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"migration_delta_cutover",
		"Финальный delta-cutover пакета переноса по watermark (HARD_LOCK, требует подтверждения владельца и idempotencyKey).",
		migrationDeltaCutoverSchema,
	),
	handler: handleMigrationDeltaCutover,
};

/**
 * 8. migration_get_reconciliation (read-only — читает готовый Акт сверки без запуска dry-run)
 */
export const migrationGetReconciliationSchema = z
	.object({
		bundleId: z.string().uuid(),
	})
	.strict();

export async function handleMigrationGetReconciliation(
	args: z.infer<typeof migrationGetReconciliationSchema>,
	context: DentalToolContext,
) {
	const rbacDenied = await checkToolPermissionWithOverrides(context, "settings.read", {
		allowSoloDoctorOverride: true,
	});
	if (rbacDenied) return rbacDenied;

	const deps = getDeps();
	const getBundleDetailFn = deps.getBundleDetailFn ?? getMigrationBundleDetail;
	const reconcileBundleFn = deps.reconcileBundleFn ?? reconcileBundle;
	const detail = await getBundleDetailFn(args.bundleId, context.organizationId);
	if (!detail) {
		return buildNotFoundOutcome("Пакет переноса не найден в этой организации.");
	}
	const reconciliation = await reconcileBundleFn({
		bundleId: args.bundleId,
		organizationId: context.organizationId,
	});
	return {
		success: true,
		...zeroPiiMeta(context),
		bundleId: args.bundleId,
		dryRunExecuted: false as const,
		balanced: reconciliation.balanced,
		reconciliation,
	};
}

export const migrationGetReconciliationTool: DentalToolEntry<typeof migrationGetReconciliationSchema> = {
	name: "migration_get_reconciliation",
	description:
		"Читает готовый Акт сверки авансов, долгов и карантина пакета переноса без запуска dry-run (read-only, Zero-PII).",
	titleRu: "Чтение Акта сверки переноса",
	schema: migrationGetReconciliationSchema,
	destructive: false,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"migration_get_reconciliation",
		"Read-only чтение готового Акта сверки пакета переноса (без запуска dry-run, Zero-PII).",
		migrationGetReconciliationSchema,
	),
	handler: handleMigrationGetReconciliation,
};

/**
 * 9. migration_list_watermarks (read-only — читает текущие watermark дельта-переноса)
 */
export const migrationListWatermarksSchema = z
	.object({
		sourceSystem: z.string().trim().min(1).max(120).optional(),
	})
	.strict();

export async function handleMigrationListWatermarks(
	args: z.infer<typeof migrationListWatermarksSchema>,
	context: DentalToolContext,
) {
	const rbacDenied = await checkToolPermissionWithOverrides(context, "settings.read", {
		allowSoloDoctorOverride: true,
	});
	if (rbacDenied) return rbacDenied;

	const deps = getDeps();
	const listWatermarksFn = deps.listWatermarksFn ?? listDeltaWatermarks;
	const watermarks = await listWatermarksFn(context.organizationId, args.sourceSystem);
	return {
		success: true,
		...zeroPiiMeta(context),
		sourceSystem: args.sourceSystem ?? null,
		count: watermarks.length,
		watermarks,
	};
}

export const migrationListWatermarksTool: DentalToolEntry<typeof migrationListWatermarksSchema> = {
	name: "migration_list_watermarks",
	description:
		"Читает текущие водяные знаки (watermarks) дельта-переноса по источнику клиники без изменения данных (read-only).",
	titleRu: "Список водяных знаков переноса",
	schema: migrationListWatermarksSchema,
	destructive: false,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"migration_list_watermarks",
		"Read-only список watermark-срезов дельта-переноса по источнику клиники.",
		migrationListWatermarksSchema,
	),
	handler: handleMigrationListWatermarks,
};

export const migrationAiToolsRegistry: readonly AnyDentalToolEntry[] = [
	migrationDiscoverSourcesTool,
	migrationProbeReadonlyTool,
	migrationPrepareBundlePlanTool,
	migrationApplyClarificationTool,
	migrationDryRunReconcileTool,
	migrationGetReconciliationTool,
	migrationCommitBundleTool,
	migrationDeltaCutoverTool,
	migrationListWatermarksTool,
] as const;
