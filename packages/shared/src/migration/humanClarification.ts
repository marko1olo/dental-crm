/**
 * packages/shared/src/migration/humanClarification.ts
 *
 * Confidence-based routing policy (>= 0.92 autopilot vs < 0.92 quiz),
 * zero-PII placeholder-safe clarification cards, and deductive dependency engine contracts.
 */

import { z } from "zod";
import {
	moneyUnitSchema,
	negativeAmountSemanticsSchema,
	toothNotationModeSchema,
	unmappedFieldHandlingSchema,
} from "./universalSpec.js";

export const confidenceRoutingPolicySchema = z
	.object({
		autoApproveThreshold: z.number().min(0.5).max(1).default(0.92),
		criticalFieldThreshold: z.number().min(0.8).max(1).default(0.95),
		maxQuestionsPerSession: z.number().int().min(1).max(20).default(7),
		zeroLossFallback: unmappedFieldHandlingSchema.default(
			"archive_to_legacy_metadata",
		),
	})
	.strict();
export type ConfidenceRoutingPolicy = z.infer<
	typeof confidenceRoutingPolicySchema
>;

export const DEFAULT_CONFIDENCE_ROUTING_POLICY: ConfidenceRoutingPolicy = {
	autoApproveThreshold: 0.92,
	criticalFieldThreshold: 0.95,
	maxQuestionsPerSession: 7,
	zeroLossFallback: "archive_to_legacy_metadata",
};

export const clarificationQuestionKindSchema = z.enum([
	"table_role",
	"column_mapping",
	"money_unit",
	"negative_amount_semantics",
	"tooth_notation",
	"dictionary_value",
	"fk_relationship",
	"unmapped_column_disposition",
]);
export type ClarificationQuestionKind = z.infer<
	typeof clarificationQuestionKindSchema
>;

export const clarificationOptionEffectSchema = z
	.object({
		targetField: z.string().max(120).optional(),
		moneyUnit: moneyUnitSchema.optional(),
		negativeAmountSemantics: negativeAmountSemanticsSchema.optional(),
		toothNotation: toothNotationModeSchema.optional(),
		unmappedHandling: unmappedFieldHandlingSchema.optional(),
		dictionaryTargetCode: z.string().max(120).optional(),
		entityRole: z.string().max(80).optional(),
		deducesQuestionKinds: z.array(clarificationQuestionKindSchema).optional(),
		deducesColumnsPattern: z.string().max(160).optional(),
	})
	.strict();
export type ClarificationOptionEffect = z.infer<
	typeof clarificationOptionEffectSchema
>;

export const clarificationOptionSchema = z
	.object({
		optionId: z.string().min(1).max(120),
		labelRu: z.string().min(1).max(240),
		hintRu: z.string().max(320).optional(),
		isRecommended: z.boolean().default(false),
		isSafeDontKnow: z.boolean().default(false),
		effect: clarificationOptionEffectSchema,
	})
	.strict();
export type ClarificationOption = z.infer<typeof clarificationOptionSchema>;

export const clarificationFullRowPeekSchema = z
	.object({
		tableName: z.string().min(1).max(200),
		rowNumber: z.number().int().min(1),
		cells: z.record(z.string(), z.string()),
	})
	.strict();
export type ClarificationFullRowPeek = z.infer<
	typeof clarificationFullRowPeekSchema
>;

export const clarificationQuestionCardSchema = z
	.object({
		questionId: z.string().min(1).max(160),
		kind: clarificationQuestionKindSchema,
		sourceTable: z.string().min(1).max(200),
		sourceColumn: z.string().max(200).optional(),
		priorityScore: z.number().min(0),
		impactRowsCount: z.number().int().min(0),
		modelConfidence: z.number().min(0).max(1),
		isCriticalTrigger: z.boolean().default(false),
		// Rendered title & prompt MUST be populated after local placeholder substitution;
		// template strings use {{tableName}} / {{columnName}} / {{sample1}} so LLM never sees real PII.
		titleTemplateRu: z.string().min(1).max(240),
		titleRu: z.string().min(1).max(240),
		explanationRu: z.string().min(1).max(600),
		inlineExamples: z.array(z.string().max(240)).max(5).default([]),
		fullRowPeek: clarificationFullRowPeekSchema.optional(),
		options: z.array(clarificationOptionSchema).min(2).max(8),
		dependsOnQuestionIds: z.array(z.string()).default([]),
		llmFormatted: z.boolean().default(false),
	})
	.strict();
export type ClarificationQuestionCard = z.infer<
	typeof clarificationQuestionCardSchema
>;

export const clarificationAnswerSubmissionSchema = z
	.object({
		questionId: z.string().min(1).max(160),
		selectedOptionId: z.string().min(1).max(120),
		customTargetField: z.string().max(120).optional(),
		answeredAtIso: z.string().max(64).optional(),
	})
	.strict();
export type ClarificationAnswerSubmission = z.infer<
	typeof clarificationAnswerSubmissionSchema
>;

export const clarificationDeductionResolutionSchema = z
	.object({
		autoResolvedQuestionId: z.string().min(1).max(160),
		resolvedByQuestionId: z.string().min(1).max(160),
		inferredOptionId: z.string().min(1).max(120),
		reasonRu: z.string().min(1).max(300),
	})
	.strict();
export type ClarificationDeductionResolution = z.infer<
	typeof clarificationDeductionResolutionSchema
>;

export const clarificationSessionStateSchema = z
	.object({
		policy: confidenceRoutingPolicySchema,
		totalDetectedItems: z.number().int().min(0),
		autoApprovedCount: z.number().int().min(0),
		pendingQuestions: z.array(clarificationQuestionCardSchema),
		resolvedQuestions: z.array(
			z
				.object({
					questionId: z.string().min(1).max(160),
					selectedOptionId: z.string().min(1).max(120),
					deduced: z.boolean().default(false),
					archivedToLegacyMetadata: z.boolean().default(false),
					legacyKey: z.string().max(240).optional(),
				})
				.strict(),
		),
		deductionLog: z.array(clarificationDeductionResolutionSchema).default([]),
		legacyMetadataColumns: z.array(z.string().max(240)).default([]),
	})
	.strict();
export type ClarificationSessionState = z.infer<
	typeof clarificationSessionStateSchema
>;
