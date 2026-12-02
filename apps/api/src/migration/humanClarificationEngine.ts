/**
 * apps/api/src/migration/humanClarificationEngine.ts
 *
 * Stage 3: Confidence Routing Policy (>= 0.92 Autopilot vs < 0.92 Quiz),
 * Level-3 Zero-PII Template Question Generator, AdaptiveQuestionDeductionEngine,
 * and ZeroLossUnmappedPolicy archiving into legacyMetadata.
 */

import { z } from "zod";
import {
	type ClarificationAnswerSubmission,
	type ClarificationDeductionResolution,
	type ClarificationFullRowPeek,
	type ClarificationOption,
	type ClarificationQuestionCard,
	type ClarificationQuestionKind,
	type ClarificationSessionState,
	type ConfidenceRoutingPolicy,
	DEFAULT_CONFIDENCE_ROUTING_POLICY,
	type LlmPrivacyBarrierAudit,
} from "@dental/shared";
import {
	type MigrationLlmGatewayAdapter,
	isLlmAvailable,
	requestLlmJson,
} from "./llmClient.js";
import { renderClarificationTemplateLocally } from "./piiAnonymizer.js";

export interface ClarificationCandidateSignal {
	id: string;
	kind: ClarificationQuestionKind;
	sourceTable: string;
	sourceColumn?: string | undefined;
	confidence: number;
	impactRowsCount: number;
	isCriticalTrigger?: boolean | undefined;
	/** Local-only real sample values — NEVER sent to LLM! */
	localSamples?: readonly string[] | undefined;
	/** Local-only first row context — NEVER sent to LLM! */
	localFullRowPeek?: ClarificationFullRowPeek | undefined;
	suggestedOptions: ClarificationOption[];
}

export interface BuildClarificationSessionInput {
	signals: readonly ClarificationCandidateSignal[];
	policy?: Partial<ConfidenceRoutingPolicy> | undefined;
	allowLlm?: boolean | undefined;
	knownPiiWatchlist?: readonly string[] | undefined;
	gateway?: MigrationLlmGatewayAdapter | undefined;
}

export interface BuildClarificationSessionOutput {
	state: ClarificationSessionState;
	privacyAudits: LlmPrivacyBarrierAudit[];
}

const llmTemplateResponseSchema = z
	.object({
		cards: z.array(
			z
				.object({
					questionId: z.string(),
					titleTemplateRu: z.string().min(4).max(240),
					explanationRu: z.string().min(4).max(600),
				})
				.strict(),
		),
	})
	.strict();

function defaultTemplateForKind(signal: ClarificationCandidateSignal): {
	titleTemplateRu: string;
	explanationRu: string;
} {
	switch (signal.kind) {
		case "money_unit":
			return {
				titleTemplateRu:
					"В колонке «{{columnName}}» таблицы {{tableName}} суммы в рублях или копейках?",
				explanationRu:
					"От этого зависит точность всех оплат и счетов. Примеры значений из файла: {{sample1}}, {{sample2}}.",
			};
		case "negative_amount_semantics":
			return {
				titleTemplateRu:
					"Что означают отрицательные суммы в «{{columnName}}» ({{tableName}})?",
				explanationRu:
					"Отрицательные числа могут быть возвратами средств, долгами пациента или списанием аванса. Например: {{sample1}}.",
			};
		case "tooth_notation":
			return {
				titleTemplateRu:
					"Какая нумерация зубов использована в колонке «{{columnName}}» ({{tableName}})?",
				explanationRu:
					"Номера 11–32 совпадают в FDI и Universal 1–32. Примеры из вашей базы: {{sample1}}, {{sample2}}.",
			};
		case "table_role":
			return {
				titleTemplateRu: "Какие данные хранятся в таблице {{tableName}}?",
				explanationRu:
					"Укажите сущность, чтобы система связала строки с пациентами, визитами или оплатами.",
			};
		case "fk_relationship":
			return {
				titleTemplateRu:
					"С какой таблицей связана колонка «{{columnName}}» в {{tableName}}?",
				explanationRu:
					"Уточнение связи нужно для корректного привязывания записей и счетов.",
			};
		case "dictionary_value":
			return {
				titleTemplateRu:
					"Какому статусу соответствует значение «{{sample1}}» в колонке «{{columnName}}»?",
				explanationRu:
					"Выберите канонический статус DENTE или сохраните в архив карточки.",
			};
		case "unmapped_column_disposition":
		case "column_mapping":
		default:
			return {
				titleTemplateRu:
					"Куда перенести колонку «{{columnName}}» из таблицы {{tableName}}?",
				explanationRu:
					"Примеры из файла: {{sample1}}, {{sample2}}. Если сомневаетесь — выберите безопасный архив без потери данных.",
			};
	}
}

function ensureSafeDontKnowOption(
	options: readonly ClarificationOption[],
): ClarificationOption[] {
	const list = [...options];
	const hasDontKnow = list.some((opt) => opt.isSafeDontKnow);
	if (!hasDontKnow && list.length < 8) {
		list.push({
			optionId: "dont_know_safe_archive",
			labelRu: "Не знаю — сохранить в архив карточки (legacyMetadata)",
			hintRu: "Данные не потеряются и будут доступны в архивных полях карты.",
			isRecommended: false,
			isSafeDontKnow: true,
			effect: {
				unmappedHandling: "archive_to_legacy_metadata",
			},
		});
	}
	return list.slice(0, 8);
}

/**
 * Computes ConfidenceRoutingPolicy decisions (>= 0.92 auto vs < 0.92 quiz, or < 0.95 for critical triggers)
 * and uses Level-3 Zero-PII LLM only on structural placeholders ({{tableName}}, {{columnName}}, {{sample1}}).
 */
export async function buildClarificationSession(
	input: BuildClarificationSessionInput,
): Promise<BuildClarificationSessionOutput> {
	const policy: ConfidenceRoutingPolicy = {
		...DEFAULT_CONFIDENCE_ROUTING_POLICY,
		...(input.policy ?? {}),
	};
	const privacyAudits: LlmPrivacyBarrierAudit[] = [];

	let autoApprovedCount = 0;
	const pendingSignals: ClarificationCandidateSignal[] = [];

	for (const signal of input.signals) {
		const threshold = signal.isCriticalTrigger
			? policy.criticalFieldThreshold
			: policy.autoApproveThreshold;
		if (signal.confidence >= threshold) {
			autoApprovedCount++;
		} else {
			pendingSignals.push(signal);
		}
	}

	const sortedSignals = [...pendingSignals]
		.sort((a, b) => {
			const critDiff = Number(Boolean(b.isCriticalTrigger)) - Number(Boolean(a.isCriticalTrigger));
			if (critDiff !== 0) return critDiff;
			const impactDiff = b.impactRowsCount - a.impactRowsCount;
			if (impactDiff !== 0) return impactDiff;
			return a.confidence - b.confidence;
		})
		.slice(0, policy.maxQuestionsPerSession);

	// Optional Level-3 LLM phrasing strictly using placeholders (Zero PII!).
	const llmTemplatesById = new Map<
		string,
		{ titleTemplateRu: string; explanationRu: string }
	>();
	if (
		sortedSignals.length > 0 &&
		input.allowLlm !== false &&
		isLlmAvailable({ gateway: input.gateway })
	) {
		const structuralDescriptors = sortedSignals.map((sig) => ({
			questionId: sig.id,
			kind: sig.kind,
			tableName: sig.sourceTable,
			columnName: sig.sourceColumn ?? "{{columnName}}",
			placeholdersAvailable: ["{{tableName}}", "{{columnName}}", "{{sample1}}", "{{sample2}}"],
			optionIds: sig.suggestedOptions.map((o) => o.optionId),
		}));

		const systemPrompt = [
			"Ты — редактор коротких понятных вопросов для администратора стоматологии.",
			"Переформулируй технические вопросы на живом русском языке без жаргона.",
			"ОБЯЗАТЕЛЬНО используй плейсхолдеры {{tableName}}, {{columnName}}, {{sample1}}, {{sample2}} в тексте.",
			"Никаких реальных ФИО, телефонов или придуманных данных.",
		].join(" ");

		const llmResult = await requestLlmJson({
			systemPrompt,
			userPrompt: JSON.stringify({ questions: structuralDescriptors }),
			schema: llmTemplateResponseSchema,
			tier: "fast",
			level: "level3_clarification_template",
			knownPiiWatchlist: input.knownPiiWatchlist,
			gateway: input.gateway,
		});

		if (llmResult.privacyAudit) {
			privacyAudits.push(llmResult.privacyAudit);
		}
		if (llmResult.ok && llmResult.value) {
			for (const card of llmResult.value.cards) {
				llmTemplatesById.set(card.questionId, {
					titleTemplateRu: card.titleTemplateRu,
					explanationRu: card.explanationRu,
				});
			}
		}
	}

	const pendingQuestions: ClarificationQuestionCard[] = sortedSignals.map((sig) => {
		const llmTpl = llmTemplatesById.get(sig.id);
		const baseTpl = llmTpl ?? defaultTemplateForKind(sig);
		const localSamples = [...(sig.localSamples ?? [])].slice(0, 5);

		const titleRu = renderClarificationTemplateLocally(baseTpl.titleTemplateRu, {
			tableName: sig.sourceTable,
			columnName: sig.sourceColumn,
			samples: localSamples,
		});
		const explanationRu = renderClarificationTemplateLocally(baseTpl.explanationRu, {
			tableName: sig.sourceTable,
			columnName: sig.sourceColumn,
			samples: localSamples,
		});

		return {
			questionId: sig.id,
			kind: sig.kind,
			sourceTable: sig.sourceTable,
			...(sig.sourceColumn !== undefined ? { sourceColumn: sig.sourceColumn } : {}),
			priorityScore: Number(
				(sig.impactRowsCount * (1.2 - sig.confidence)).toFixed(2),
			),
			impactRowsCount: sig.impactRowsCount,
			modelConfidence: sig.confidence,
			isCriticalTrigger: Boolean(sig.isCriticalTrigger),
			titleTemplateRu: baseTpl.titleTemplateRu,
			titleRu,
			explanationRu,
			inlineExamples: localSamples,
			...(sig.localFullRowPeek !== undefined
				? { fullRowPeek: sig.localFullRowPeek }
				: {}),
			options: ensureSafeDontKnowOption(sig.suggestedOptions),
			dependsOnQuestionIds: [],
			llmFormatted: Boolean(llmTpl),
		};
	});

	return {
		state: {
			policy,
			totalDetectedItems: input.signals.length,
			autoApprovedCount,
			pendingQuestions,
			resolvedQuestions: [],
			deductionLog: [],
			legacyMetadataColumns: [],
		},
		privacyAudits,
	};
}

/**
 * AdaptiveQuestionDeductionEngine: applies one operator answer and immediately prunes
 * any subsequent dependent questions whose answer is now logically determined.
 */
export function applyClarificationAnswerAndDeduce(
	state: ClarificationSessionState,
	submission: ClarificationAnswerSubmission,
): ClarificationSessionState {
	const answeredCard = state.pendingQuestions.find(
		(q) => q.questionId === submission.questionId,
	);
	if (!answeredCard) return state;

	const selectedOption = answeredCard.options.find(
		(opt) => opt.optionId === submission.selectedOptionId,
	);
	if (!selectedOption) return state;

	const resolvedQuestions = [...state.resolvedQuestions];
	const deductionLog: ClarificationDeductionResolution[] = [...state.deductionLog];
	const legacySet = new Set<string>(state.legacyMetadataColumns);

	const isArchiveChoice =
		selectedOption.isSafeDontKnow ||
		selectedOption.effect.unmappedHandling === "archive_to_legacy_metadata";
	const legacyKey = answeredCard.sourceColumn
		? `${answeredCard.sourceTable}.${answeredCard.sourceColumn}`
		: answeredCard.sourceTable;

	if (isArchiveChoice) {
		legacySet.add(legacyKey);
	}

	resolvedQuestions.push({
		questionId: answeredCard.questionId,
		selectedOptionId: selectedOption.optionId,
		deduced: false,
		archivedToLegacyMetadata: isArchiveChoice,
		...(isArchiveChoice ? { legacyKey } : {}),
	});

	const deducedKinds = new Set<ClarificationQuestionKind>(
		selectedOption.effect.deducesQuestionKinds ?? [],
	);
	// Implicit deductive rules by answered question kind:
	if (answeredCard.kind === "tooth_notation" && selectedOption.effect.toothNotation) {
		deducedKinds.add("tooth_notation");
	}
	if (answeredCard.kind === "money_unit" && selectedOption.effect.moneyUnit) {
		deducedKinds.add("money_unit");
	}
	if (
		answeredCard.kind === "negative_amount_semantics" &&
		selectedOption.effect.negativeAmountSemantics
	) {
		deducedKinds.add("negative_amount_semantics");
	}

	const remainingPending: ClarificationQuestionCard[] = [];
	for (const candidate of state.pendingQuestions) {
		if (candidate.questionId === answeredCard.questionId) continue;

		const dependsOnAnswered = candidate.dependsOnQuestionIds.includes(
			answeredCard.questionId,
		);
		const sameTable = candidate.sourceTable === answeredCard.sourceTable;
		const sameSemanticKind = deducedKinds.has(candidate.kind);

		const matchesPattern = selectedOption.effect.deducesColumnsPattern
			? new RegExp(selectedOption.effect.deducesColumnsPattern, "i").test(
					candidate.sourceColumn ?? candidate.sourceTable,
				)
			: false;

		if (
			dependsOnAnswered ||
			matchesPattern ||
			(sameSemanticKind && (sameTable || candidate.kind === "tooth_notation"))
		) {
			const matchingOpt =
				candidate.options.find((opt) => opt.optionId === selectedOption.optionId) ??
				candidate.options.find((opt) => opt.isRecommended) ??
				candidate.options[0];
			if (!matchingOpt) {
				remainingPending.push(candidate);
				continue;
			}

			resolvedQuestions.push({
				questionId: candidate.questionId,
				selectedOptionId: matchingOpt.optionId,
				deduced: true,
				archivedToLegacyMetadata: Boolean(matchingOpt.isSafeDontKnow),
			});
			deductionLog.push({
				autoResolvedQuestionId: candidate.questionId,
				resolvedByQuestionId: answeredCard.questionId,
				inferredOptionId: matchingOpt.optionId,
				reasonRu: `Автоматически выведено из ответа на «${answeredCard.titleRu}»`,
			});
			continue;
		}

		remainingPending.push(candidate);
	}

	return {
		policy: state.policy,
		totalDetectedItems: state.totalDetectedItems,
		autoApprovedCount: state.autoApprovedCount,
		pendingQuestions: remainingPending,
		resolvedQuestions,
		deductionLog,
		legacyMetadataColumns: [...legacySet],
	};
}
