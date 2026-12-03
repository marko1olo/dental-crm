import { z } from "zod";
import {
	migrationEntityKindSchema,
	migrationQuarantineReasonSchema,
	migrationQuarantineResolutionSchema,
	migrationReconciliationReportSchema,
	migrationRunStatusSchema,
	migrationSourceKindSchema,
	migrationTargetFieldSchema,
} from "../migration.js";
import {
	clarificationAnswerSubmissionSchema,
	clarificationSessionStateSchema,
} from "./humanClarification.js";

export const migrationConnectorKindSchema = z.enum([
	"file_bundle",
	"mssql_ro",
	"firebird_ro",
	"postgres_ro",
	"mysql_ro",
	"odata_1c",
	"cloud_api",
]);
export type MigrationConnectorKind = z.infer<
	typeof migrationConnectorKindSchema
>;

export const migrationSyncModeSchema = z.enum(["initial", "delta_cutover"]);
export type MigrationSyncMode = z.infer<typeof migrationSyncModeSchema>;

export const migrationConfidenceRouteSchema = z.enum([
	"autopilot",
	"human_quiz",
	"expert_table",
]);
export type MigrationConfidenceRoute = z.infer<
	typeof migrationConfidenceRouteSchema
>;

export const migrationBundleStatusSchema = z.enum([
	"draft",
	"analyzing",
	"needs_clarification",
	"ready_for_commit",
	"running",
	"completed",
	"completed_with_quarantine",
	"failed",
	"rolled_back",
]);
export type MigrationBundleStatus = z.infer<typeof migrationBundleStatusSchema>;

export const migrationBundleSourceKindSchema = z.enum([
	"table",
	"imaging_study",
	"document_blob",
]);
export type MigrationBundleSourceKind = z.infer<
	typeof migrationBundleSourceKindSchema
>;

export const migrationBundleEntityKindSchema = z.enum([
	"clinics",
	"branches",
	"doctors",
	"services",
	"family_groups",
	"patients",
	"appointments",
	"visits",
	"tooth_states",
	"treatment_plans",
	"invoices",
	"payments",
	"inventory_items",
	"patient_documents",
	"dicom_studies",
	"unknown",
]);
export type MigrationBundleEntityKind = z.infer<
	typeof migrationBundleEntityKindSchema
>;

export const fkGraphEdgeSchema = z
	.object({
		fromSourceKey: z.string().min(1),
		fromColumn: z.string().min(1),
		toSourceKey: z.string().min(1),
		toColumn: z.string().min(1),
		toEntityKind: migrationBundleEntityKindSchema.optional(),
		confidence: z.number().min(0).max(1),
		evidence: z.enum([
			"explicit_fk",
			"column_naming",
			"value_overlap",
			"vendor_profile",
		]),
	})
	.strict();
export type FkGraphEdge = z.infer<typeof fkGraphEdgeSchema>;

export const fkGraphSnapshotSchema = z
	.object({
		edges: z.array(fkGraphEdgeSchema),
		topologicalOrder: z.array(z.string()),
		unresolvedCycles: z.array(z.array(z.string())),
	})
	.strict();
export type FkGraphSnapshot = z.infer<typeof fkGraphSnapshotSchema>;

export const anonymizedColumnProfileSchema = z
	.object({
		columnName: z.string().min(1),
		dataType: z.enum([
			"string",
			"integer",
			"decimal",
			"date",
			"datetime",
			"boolean",
			"uuid",
			"phone",
			"money",
			"unknown",
		]),
		nonNullCount: z.number().int().nonnegative(),
		uniqueCount: z.number().int().nonnegative(),
		minLength: z.number().int().nonnegative().nullable(),
		maxLength: z.number().int().nonnegative().nullable(),
		piiRedacted: z.boolean(),
		detectedRoleHint: z.string().nullable(),
	})
	.strict();
export type AnonymizedColumnProfile = z.infer<
	typeof anonymizedColumnProfileSchema
>;

export const anonymizedTableProfileSchema = z
	.object({
		sourceKey: z.string().min(1),
		rowCount: z.number().int().nonnegative(),
		columns: z.array(anonymizedColumnProfileSchema),
		moneyColumnsDetected: z.array(z.string()),
		inferredEntityKind: migrationBundleEntityKindSchema,
		inferredLoadOrder: z.number().int().min(0),
	})
	.strict();
export type AnonymizedTableProfile = z.infer<
	typeof anonymizedTableProfileSchema
>;

export const bundleColumnOverrideSchema = z
	.object({
		sourceColumn: z.string().min(1).max(200),
		targetField: migrationTargetFieldSchema,
	})
	.strict();
export type BundleColumnOverride = z.infer<typeof bundleColumnOverrideSchema>;

export const bundleTableMappingOverrideSchema = z
	.object({
		sourceKey: z.string().min(1).max(500),
		entityKind: migrationBundleEntityKindSchema.optional(),
		columns: z.array(bundleColumnOverrideSchema).max(250),
	})
	.strict();
export type BundleTableMappingOverride = z.infer<
	typeof bundleTableMappingOverrideSchema
>;

export const migrationOpeningBalancesPolicySchema = z.enum([
	"import_as_deposit_and_debt",
	"skip_balances",
	"notes_only",
]);
export type MigrationOpeningBalancesPolicy = z.infer<
	typeof migrationOpeningBalancesPolicySchema
>;

export const migrationBundleSpecSchema = z
	.object({
		version: z.literal(2),
		vendorCode: z.string().nullable(),
		sourceOrder: z.array(z.string()).default([]),
		notes: z.string().nullable().optional(),
		allowLlm: z.boolean().optional(),
		openingBalancesPolicy: migrationOpeningBalancesPolicySchema.optional(),
		tableOverrides: z.array(bundleTableMappingOverrideSchema).optional(),
		clarificationSession: clarificationSessionStateSchema.optional(),
	})
	.strict();
export type MigrationBundleSpec = z.infer<typeof migrationBundleSpecSchema>;

export const migrationBundleLlmTelemetrySchema = z
	.object({
		model: z.string().nullable(),
		levelsUsed: z.array(z.enum(["L1_schema", "L2_dictionary", "L3_quiz"])),
		totalTokens: z.number().int().nonnegative(),
		rejectedHypotheses: z.number().int().nonnegative(),
	})
	.strict();
export type MigrationBundleLlmTelemetry = z.infer<
	typeof migrationBundleLlmTelemetrySchema
>;

export const migrationBundleClarificationAnswersSchema = z.record(
	z.string(),
	z.union([z.string(), z.number(), z.boolean(), z.null()]),
);
export type MigrationBundleClarificationAnswers = z.infer<
	typeof migrationBundleClarificationAnswersSchema
>;

export const createMigrationBundleBodySchema = z
	.object({
		title: z.string().trim().min(1, "Укажите название пакета переноса").max(200),
		connectorKind: migrationConnectorKindSchema.default("file_bundle"),
		detectedVendorCode: z.string().trim().min(1).max(80).nullable().optional(),
		syncMode: migrationSyncModeSchema.default("initial"),
		parentBundleId: z.string().uuid().nullable().optional(),
	})
	.strict();
export type CreateMigrationBundleBody = z.infer<
	typeof createMigrationBundleBodySchema
>;

export const bundleSourceForeignKeyHintSchema = z
	.object({
		fromColumn: z.string().min(1),
		toSourceKey: z.string().min(1),
		toColumn: z.string().min(1),
		confidence: z.number().min(0).max(1).optional(),
	})
	.strict();
export type BundleSourceForeignKeyHint = z.infer<
	typeof bundleSourceForeignKeyHintSchema
>;

const kopecksStringSchema = z.string().regex(/^-?\d+$/, {
	message: "Сумма в копейках должна передаваться целым строковым значением",
});

export const registerBundleSourceInputSchema = z
	.object({
		sourceKey: z.string().trim().min(1).max(500),
		sourceKind: migrationBundleSourceKindSchema.default("table"),
		detectedEntityKind: migrationBundleEntityKindSchema.default("unknown"),
		estimatedRows: z.number().int().nonnegative().default(0),
		columns: z.array(z.string()).default([]),
		foreignKeyHints: z.array(bundleSourceForeignKeyHintSchema).optional(),
		profile: anonymizedTableProfileSchema.optional(),
		uploadPath: z.string().nullable().optional(),
		sha256: z.string().nullable().optional(),
		legacySourceKind: migrationSourceKindSchema.optional(),
		sourceMoneyTotalKopecks: kopecksStringSchema.nullable().optional(),
		sourceAdvancesKopecks: kopecksStringSchema.nullable().optional(),
		sourceDebtsKopecks: kopecksStringSchema.nullable().optional(),
	})
	.strict();
export type RegisterBundleSourceInput = z.infer<
	typeof registerBundleSourceInputSchema
>;

export const registerBundleSourcesBodySchema = z
	.object({
		sources: z.array(registerBundleSourceInputSchema).min(1).max(200),
		createRuns: z.boolean().default(true),
	})
	.strict();
export type RegisterBundleSourcesBody = z.infer<
	typeof registerBundleSourcesBodySchema
>;

export const executeBundleBodySchema = z
	.object({
		dryRun: z.boolean().default(false),
		syncMode: migrationSyncModeSchema.optional(),
		clarificationAnswers: migrationBundleClarificationAnswersSchema.optional(),
	})
	.strict();
export type ExecuteBundleBody = z.infer<typeof executeBundleBodySchema>;

export const rollbackBundleBodySchema = z
	.object({
		confirm: z.literal(true),
	})
	.strict();
export type RollbackBundleBody = z.infer<typeof rollbackBundleBodySchema>;

export const migrationBundleIdParamsSchema = z
	.object({
		bundleId: z.string().uuid(),
	})
	.strict();
export type MigrationBundleIdParams = z.infer<
	typeof migrationBundleIdParamsSchema
>;

export const migrationDeltaWatermarkSummarySchema = z
	.object({
		id: z.string().uuid(),
		sourceSystem: z.string(),
		sourceTable: z.string(),
		entityKind: z.string(),
		lastBundleId: z.string().uuid().nullable(),
		highWatermarkTs: z.string().nullable(),
		highWatermarkId: z.string().nullable(),
		syncedRowCount: z.number().int().nonnegative(),
		updatedAt: z.string(),
	})
	.strict();
export type MigrationDeltaWatermarkSummary = z.infer<
	typeof migrationDeltaWatermarkSummarySchema
>;

export const migrationBundleSourceSummarySchema = z
	.object({
		id: z.string().uuid(),
		bundleId: z.string().uuid(),
		runId: z.string().uuid().nullable(),
		runStatus: migrationRunStatusSchema.nullable(),
		sourceKey: z.string(),
		sourceKind: migrationBundleSourceKindSchema,
		detectedEntityKind: migrationBundleEntityKindSchema,
		loadOrder: z.number().int(),
		estimatedRows: z.number().int(),
		profile: anonymizedTableProfileSchema.nullable(),
		sha256: z.string().nullable(),
		sourceMoneyTotalKopecks: kopecksStringSchema.nullable(),
		sourceAdvancesKopecks: kopecksStringSchema.nullable(),
		sourceDebtsKopecks: kopecksStringSchema.nullable(),
		createdAt: z.string(),
	})
	.strict();
export type MigrationBundleSourceSummary = z.infer<
	typeof migrationBundleSourceSummarySchema
>;

export const migrationBundleSummarySchema = z
	.object({
		id: z.string().uuid(),
		title: z.string(),
		detectedVendorCode: z.string().nullable(),
		connectorKind: migrationConnectorKindSchema,
		syncMode: migrationSyncModeSchema,
		parentBundleId: z.string().uuid().nullable(),
		confidenceRoute: migrationConfidenceRouteSchema,
		overallConfidence: z.number(),
		status: migrationBundleStatusSchema,
		fkGraph: fkGraphSnapshotSchema.nullable(),
		createdAt: z.string(),
		updatedAt: z.string(),
	})
	.strict();
export type MigrationBundleSummary = z.infer<
	typeof migrationBundleSummarySchema
>;

export const migrationBundleDetailResponseSchema = z
	.object({
		bundle: migrationBundleSummarySchema,
		sources: z.array(migrationBundleSourceSummarySchema),
		watermarks: z.array(migrationDeltaWatermarkSummarySchema),
	})
	.strict();
export type MigrationBundleDetailResponse = z.infer<
	typeof migrationBundleDetailResponseSchema
>;

export const deltaSyncDecisionSchema = z.enum([
	"insert",
	"update",
	"skip_unchanged",
	"delta_conflict",
]);
export type DeltaSyncDecision = z.infer<typeof deltaSyncDecisionSchema>;

export const deltaSyncCheckItemSchema = z
	.object({
		entityKind: migrationEntityKindSchema,
		sourceSystem: z.string().min(1),
		sourceEntityId: z.string().min(1),
		rawHash: z.string().min(1),
	})
	.strict();
export type DeltaSyncCheckItem = z.infer<typeof deltaSyncCheckItemSchema>;

// ---------------------------------------------------------------------------
// M5 Interactive Bundle Contracts: Probe, Clarify, Spec, SSE, Quarantine, Act
// ---------------------------------------------------------------------------

export const bundleProbeBodySchema = z
	.object({
		allowLlm: z.boolean().default(true),
		preferredVendorCode: z.string().trim().min(1).max(80).nullable().optional(),
	})
	.strict();
export type BundleProbeBody = z.infer<typeof bundleProbeBodySchema>;

export const bundlePreviewColumnMappingSchema = z
	.object({
		sourceColumn: z.string(),
		targetField: migrationTargetFieldSchema,
		confidence: z.number().min(0).max(1),
		decidedBy: z.enum([
			"vendor_profile",
			"deterministic",
			"inferred",
			"llm",
			"manual",
		]),
		sampleValues: z.array(z.string()).max(5).default([]),
	})
	.strict();
export type BundlePreviewColumnMapping = z.infer<
	typeof bundlePreviewColumnMappingSchema
>;

export const bundlePreviewSourceSchema = z
	.object({
		sourceKey: z.string(),
		runId: z.string().uuid().nullable(),
		detectedEntityKind: migrationBundleEntityKindSchema,
		estimatedRows: z.number().int().nonnegative(),
		columns: z.array(bundlePreviewColumnMappingSchema),
		sampleRows: z.array(z.record(z.string(), z.string())).max(10).default([]),
	})
	.strict();
export type BundlePreviewSource = z.infer<typeof bundlePreviewSourceSchema>;

export const bundleProbeDryRunSummarySchema = z
	.object({
		estimatedPatients: z.number().int().nonnegative(),
		estimatedDoctors: z.number().int().nonnegative(),
		estimatedServices: z.number().int().nonnegative(),
		estimatedVisits: z.number().int().nonnegative(),
		estimatedInvoicesAndPayments: z.number().int().nonnegative(),
		estimatedDocumentsAndImages: z.number().int().nonnegative(),
		sourceMoneyTotalKopecks: kopecksStringSchema,
		sourceAdvancesKopecks: kopecksStringSchema,
		sourceDebtsKopecks: kopecksStringSchema,
	})
	.strict();
export type BundleProbeDryRunSummary = z.infer<
	typeof bundleProbeDryRunSummarySchema
>;

export const bundleProbeResponseSchema = z
	.object({
		bundle: migrationBundleSummarySchema,
		detectedVendorName: z.string().nullable(),
		confidenceRoute: migrationConfidenceRouteSchema,
		overallConfidence: z.number().min(0).max(1),
		dryRunPreview: bundleProbeDryRunSummarySchema,
		clarificationSession: clarificationSessionStateSchema,
		sourcesPreview: z.array(bundlePreviewSourceSchema),
		spec: migrationBundleSpecSchema,
	})
	.strict();
export type BundleProbeResponse = z.infer<typeof bundleProbeResponseSchema>;

export const bundleClarifyBodySchema = z
	.object({
		answer: clarificationAnswerSubmissionSchema,
	})
	.strict();
export type BundleClarifyBody = z.infer<typeof bundleClarifyBodySchema>;

export const bundleClarifyResponseSchema = z
	.object({
		bundle: migrationBundleSummarySchema,
		clarificationSession: clarificationSessionStateSchema,
		deducedCount: z.number().int().nonnegative(),
		readyForAutopilot: z.boolean(),
	})
	.strict();
export type BundleClarifyResponse = z.infer<typeof bundleClarifyResponseSchema>;

export const bundleSpecUpdateBodySchema = z
	.object({
		vendorCode: z.string().trim().min(1).max(80).nullable().optional(),
		allowLlm: z.boolean().optional(),
		openingBalancesPolicy: migrationOpeningBalancesPolicySchema.optional(),
		notes: z.string().max(1000).nullable().optional(),
		tableOverrides: z.array(bundleTableMappingOverrideSchema).max(200),
	})
	.strict();
export type BundleSpecUpdateBody = z.infer<typeof bundleSpecUpdateBodySchema>;

export const bundleQuarantineListQuerySchema = z
	.object({
		limit: z.coerce.number().int().min(1).max(100).default(50),
		cursor: z.string().max(200).optional(),
		onlyOpen: z.coerce.boolean().default(true),
	})
	.strict();
export type BundleQuarantineListQuery = z.infer<
	typeof bundleQuarantineListQuerySchema
>;

export const bundleQuarantineItemSchema = z
	.object({
		id: z.string().uuid(),
		runId: z.string().uuid(),
		stagingRecordId: z.string().uuid().nullable(),
		entityKind: migrationEntityKindSchema,
		reason: migrationQuarantineReasonSchema,
		blocking: z.boolean(),
		fieldPath: z.string().nullable(),
		message: z.string(),
		suggestedFix: z.string().nullable(),
		resolution: migrationQuarantineResolutionSchema,
		sourceRowNumber: z.number().int().nullable(),
		sourceTable: z.string().nullable(),
		rawPreview: z.record(z.string(), z.string()).nullable(),
	})
	.strict();
export type BundleQuarantineItem = z.infer<
	typeof bundleQuarantineItemSchema
>;

export const bundleQuarantineListResponseSchema = z
	.object({
		bundleId: z.string().uuid(),
		items: z.array(bundleQuarantineItemSchema),
		nextCursor: z.string().nullable(),
		openCount: z.number().int().nonnegative(),
	})
	.strict();
export type BundleQuarantineListResponse = z.infer<
	typeof bundleQuarantineListResponseSchema
>;

export const bundleQuarantineResolveActionSchema = z.enum([
	"patch_and_retry",
	"keep_dente",
	"accept_source",
	"discard",
]);
export type BundleQuarantineResolveAction = z.infer<
	typeof bundleQuarantineResolveActionSchema
>;

export const bundleQuarantineResolveBodySchema = z
	.object({
		items: z
			.array(
				z
					.object({
						quarantineId: z.string().uuid(),
						action: bundleQuarantineResolveActionSchema,
						patchedFields: z
							.record(z.string().min(1).max(120), z.string().max(1000))
							.optional(),
					})
					.strict(),
			)
			.min(1)
			.max(100),
	})
	.strict();
export type BundleQuarantineResolveBody = z.infer<
	typeof bundleQuarantineResolveBodySchema
>;

export const bundleQuarantineResolveResponseSchema = z
	.object({
		bundleId: z.string().uuid(),
		resolvedCount: z.number().int().nonnegative(),
		importedCount: z.number().int().nonnegative(),
		discardedCount: z.number().int().nonnegative(),
		remainingOpenCount: z.number().int().nonnegative(),
		bundleStatus: migrationBundleStatusSchema,
	})
	.strict();
export type BundleQuarantineResolveResponse = z.infer<
	typeof bundleQuarantineResolveResponseSchema
>;

export const bundleReconciliationResponseSchema = z
	.object({
		bundleId: z.string().uuid(),
		balanced: z.boolean(),
		sourceMoneyTotalKopecks: kopecksStringSchema,
		loadedMoneyTotalKopecks: kopecksStringSchema,
		quarantinedMoneyTotalKopecks: kopecksStringSchema,
		sourceAdvancesKopecks: kopecksStringSchema,
		sourceDebtsKopecks: kopecksStringSchema,
		loadedAdvancesKopecks: kopecksStringSchema,
		loadedDebtsKopecks: kopecksStringSchema,
		runReports: z.array(migrationReconciliationReportSchema),
	})
	.strict();
export type BundleReconciliationResponse = z.infer<
	typeof bundleReconciliationResponseSchema
>;

export const bundleProgressEventSchema = z
	.object({
		bundleId: z.string().uuid(),
		type: z.enum([
			"snapshot",
			"phase",
			"table_progress",
			"reconciliation_ready",
			"completed",
			"error",
		]),
		status: migrationBundleStatusSchema,
		phaseTitle: z.string(),
		completedTables: z.number().int().nonnegative(),
		totalTables: z.number().int().nonnegative(),
		processedRows: z.number().int().nonnegative(),
		totalRows: z.number().int().nonnegative(),
		currentSourceKey: z.string().nullable().optional(),
		percent: z.number().min(0).max(100),
		balanced: z.boolean().nullable().optional(),
		errorMessage: z.string().nullable().optional(),
		emittedAtIso: z.string(),
	})
	.strict();
export type BundleProgressEvent = z.infer<typeof bundleProgressEventSchema>;
