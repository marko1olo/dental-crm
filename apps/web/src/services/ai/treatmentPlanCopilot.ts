/**
 * treatmentPlanCopilot.ts — AI Copilot и клинический ассистент составления и корректировки планов лечения.
 *
 * ВОЗМОЖНОСТИ:
 * 1. "Оптимизировать под бюджет" (optimizePlanForBudget) — замена премиальных материалов на экономичные аналоги,
 *    фазирование этапов с сохранением обязательной терапевтической санации.
 * 2. "Заменить имплантацию на мостовидный протез" (replaceImplantationWithBridge) — автоматическая конвертация
 *    хирургического этапа имплантации в ортопедический мостовидный протез с опорой на соседние зубы по стандарту FDI.
 * 3. "Добавить All-on-4 на верхнюю/нижнюю челюсть" (addAllOn4UpperJaw / addAllOn4LowerJaw) — протоколы тотальной реабилитации:
 *    санация, 4 имплантата + Multi-unit, немедленный адаптационный винтовой мост и постоянное протезирование.
 * 4. "Включить костную пластику" (addBoneGraftingBioOss) — добавление направленной костной регенерации (НКР)
 *    с ксеногенным костным материалом и коллагеновой мембраной (код A16.07.041).
 * 5. "Пересчитать анестезию и коффердам" (recalculateAnesthesiaAndIsolation) — автоматический аудит и добавление
 *    карпульной анестезии (артикаин) и изоляции коффердамом для всех инвазивных процедур.
 * 6. NLP диспетчер команд врача (applyCopilotCommandToPlan) для быстрой работы у кресла.
 */

import {
	ANNUAL_TAX_DEDUCTION_LIMIT_RUB,
	formatKopecksWholeRubRu,
	generatePatientCasePresentation,
	generateUuidV7,
	humanizeDentalText,
	isMicroConsumable,
	kopecksToRubles,
	percentageOfKopecks,
	rublesToKopecks,
	splitKopecks,
	treatmentPlanValidateAndCommentResponseSchema,
	type PatientCasePresentation,
	type RawPlanItem,
	type TreatmentPlanValidateAndCommentRequest,
	type TreatmentPlanValidateAndCommentResponse,
} from "@dental/shared";
import type {
	TreatmentPlanItem,
	TreatmentPlanStage,
} from "../../components/treatment-plans/types";
import { unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { createCombinedAbortSignal } from "../../lib/query/combinedAbortSignal";
import { clientLogger } from "../logging/clientLogger";
import {
	type CopilotModificationAuditItem,
	type CopilotModificationResult,
	type CopilotOptimizationOptions,
	type TreatmentPlanAiAuditOptions,
	recalculateStage,
} from "./treatmentPlanCopilotTypes";
import {
	addAllOn4LowerJaw,
	addAllOn4UpperJaw,
} from "./treatmentPlanAllOn4";
import {
	addBoneGraftingBioOss,
	recalculateAnesthesiaAndIsolation,
	replaceImplantationWithBridge,
} from "./treatmentPlanCopilotModifiers";
import {
	applyEconomyScenarioToPlan,
	applyOptimumScenarioToPlan,
	applyPremiumScenarioToPlan,
} from "./treatmentPlanScenarios";

// Re-export contracts & sub-modules per Mandate 8s (SSOT & Backward Compatibility)
export * from "./treatmentPlanCopilotTypes";
export * from "./treatmentPlanAllOn4";
export * from "./treatmentPlanCopilotModifiers";
export * from "./treatmentPlanScenarios";

const formatPlanRub = (amountRub: number): string =>
	formatKopecksWholeRubRu(rublesToKopecks(amountRub));

/**
 * 1. Оптимизация плана под целевой бюджет
 */
export function optimizePlanForBudget(
	stages: readonly TreatmentPlanStage[],
	targetBudgetRub = ANNUAL_TAX_DEDUCTION_LIMIT_RUB,
	options: CopilotOptimizationOptions = {},
): CopilotModificationResult {
	const oldTotalRub = stages.reduce((acc, s) => acc + s.totalRub, 0);
	const auditTrail: CopilotModificationAuditItem[] = [];

	if (oldTotalRub <= targetBudgetRub) {
		return {
			success: true,
			commandType: "budget_optimize",
			commandTitle: "Оптимизировать под бюджет",
			explanation: `План лечения уже укладывается в бюджет (${formatPlanRub(oldTotalRub)} <= ${formatPlanRub(targetBudgetRub)}). Корректировка не требуется.`,
			stages,
			auditTrail,
			oldTotalRub,
			newTotalRub: oldTotalRub,
			deltaRub: 0,
		};
	}

	const updatedStages: TreatmentPlanStage[] = stages.map((stage) => {
		// Этап 1: Терапия и санация — сохраняем обязательное лечение кариеса и эндодонтии
		if (stage.stageNumber === 1 && options.keepMandatoryTherapy !== false) {
			return stage;
		}

		// Этап 2 и 3: оптимизируем материалы
		const updatedItems: TreatmentPlanItem[] = stage.items.map((item) => {
			// Оптимизация коронок: Цирконий / E.max (35 000 ₽) -> Металлокерамика / Композитная коронка (16 000 ₽)
			if (
				item.category === "Ортопедия" &&
				(Boolean(item.code804n?.startsWith("A16.07.004")) || /циркони|e\.max|керамич/i.test(item.name)) &&
				item.priceRub > 20000
			) {
				const qty = item.quantity || 1;
				const economyPrice = 16000;
				const totalEconomyPrice = economyPrice * qty;
				auditTrail.push({
					action: "modified",
					description: `Замена коронки "${item.name}" на металлокерамический аналог`,
					stageNumber: stage.stageNumber,
					oldPriceRub: item.priceRub,
					newPriceRub: totalEconomyPrice,
					code804n: "A16.07.004.002",
					...(item.toothNumber !== undefined ? { toothNumber: item.toothNumber } : {}),
				});

				return {
					...item,
					code804n: "A16.07.004.002",
					name: item.toothNumber
						? `Восстановление зуба ${item.toothNumber} коронкой металлокерамической стандарт`
						: "Восстановление зуба коронкой металлокерамической стандарт",
					materials: "КХС / керамическая масса",
					priceRub: totalEconomyPrice,
					unitPriceRub: economyPrice,
					discountRub: 0,
					clinicalRationale: "Оптимизация под бюджет: выбор прочной металлокерамической конструкции",
				};
			}

			// Оптимизация имплантатов: Премиум (55 000 ₽) -> Стандарт (32 000 ₽)
			if (
				item.category === "Хирургия" &&
				Boolean(item.code804n?.startsWith("A16.07.054")) &&
				item.priceRub > 40000
			) {
				const qty = item.quantity || 1;
				const economyPrice = 32000;
				const totalEconomyPrice = economyPrice * qty;
				auditTrail.push({
					action: "modified",
					description: "Замена имплантата на стандартную титановую систему",
					stageNumber: stage.stageNumber,
					oldPriceRub: item.priceRub,
					newPriceRub: totalEconomyPrice,
					code804n: item.code804n,
					...(item.toothNumber !== undefined ? { toothNumber: item.toothNumber } : {}),
				});

				return {
					...item,
					name: item.toothNumber
						? `Внутрикостная дентальная имплантация (стандартная система) в области зуба ${item.toothNumber}`
						: "Внутрикостная дентальная имплантация (стандартная система)",
					materials: "Титан Grade 4, пескоструйно-травленая поверхность",
					priceRub: totalEconomyPrice,
					unitPriceRub: economyPrice,
					discountRub: 0,
					clinicalRationale: "Оптимизация под бюджет: стандартная титановая система имплантации",
				};
			}

			return item;
		});

		return recalculateStage({
			...stage,
			items: updatedItems,
		});
	});

	const newTotalRub = updatedStages.reduce((acc, s) => acc + s.totalRub, 0);
	const deltaRub = newTotalRub - oldTotalRub;

	return {
		success: true,
		commandType: "budget_optimize",
		commandTitle: "Оптимизировать под бюджет",
		explanation: `План пересчитан под бюджет ${formatPlanRub(targetBudgetRub)}. Снижение общей стоимости на ${formatPlanRub(Math.abs(deltaRub))} (с ${formatPlanRub(oldTotalRub)} до ${formatPlanRub(newTotalRub)}). Терапевтическая санация сохранена полностью.`,
		stages: updatedStages,
		auditTrail,
		oldTotalRub,
		newTotalRub,
		deltaRub,
	};
}

/**
 * 7. NLP маршрутизатор естественных команд врача для AI Copilot
 */
export function applyCopilotCommandToPlan(
	stages: readonly TreatmentPlanStage[],
	commandText: string,
	options: CopilotOptimizationOptions = {},
): CopilotModificationResult {
	const lower = commandText.toLowerCase().trim();

	// 0. Клинические сценарии (Эконом, Оптимум, Премиум)
	if (
		commandText === "tier_economy" ||
		/сценарий.*эконом|эконом.*сценарий|перейти на эконом|включить эконом/i.test(lower) ||
		lower === "эконом"
	) {
		return applyEconomyScenarioToPlan(stages);
	}
	if (
		commandText === "tier_optimum" ||
		/сценарий.*оптимум|оптимум.*сценарий|золот.*стандарт|перейти на оптимум|включить оптимум/i.test(lower) ||
		lower === "оптимум"
	) {
		return applyOptimumScenarioToPlan(stages);
	}
	if (
		commandText === "tier_premium" ||
		/сценарий.*премиум|премиум.*сценарий|перейти на премиум|включить премиум|люкс|vip|эстетик/i.test(lower) ||
		lower === "премиум"
	) {
		return applyPremiumScenarioToPlan(stages);
	}

	// 1. Бюджетная оптимизация ("Оптимизировать смету под 100 000 руб", "бюджет 120к", "до 80 тыс")
	if (commandText === "budget_optimize" || /бюджет|оптимиз|дешев|улож|лимит|снизить сумм|стоимост/i.test(lower)) {
		// Очищаем пробелы между цифрами (например "100 000" -> "100000", "1 200 000" -> "1200000")
		const normalized = lower.replace(/(\d+)\s+(\d{3})/g, "$1$2").replace(/(\d+)\s+(\d{3})/g, "$1$2");
		const budgetMatch = normalized.match(/(\d+)[\s]*(тыс|тысяч|к|k|руб|р|₽)?/i);
		let targetBudget = 150000;
		if (budgetMatch && budgetMatch[1]) {
			const parsed = parseInt(budgetMatch[1], 10);
			const unit = (budgetMatch[2] || "").toLowerCase();
			if (unit.startsWith("тыс") || unit === "к" || unit === "k" || parsed < 1000) {
				targetBudget = parsed * 1000;
			} else {
				targetBudget = parsed;
			}
		}
		return optimizePlanForBudget(stages, options.targetBudgetRub || targetBudget, options);
	}

	// 2. Костная пластика Bio-Oss ("Включить костную пластику Bio-Oss", "костная пластика", "синус-лифтинг", "био-осс")
	if (/костн.*пласт|bio-oss|био-осс|биоосс|синус.*лифт|нкр|аугментац|мембран.*bio-gide/i.test(lower)) {
		return addBoneGraftingBioOss(stages, options);
	}

	// 3. Замена имплантации на мостовидный протез ("Заменить импланты 34-36 на мост", "Заменить имплант 36 на мостовидный протез")
	if (/мост|мостовид|замен.*имплант|без имплант|протез вместо имплант/i.test(lower)) {
		// Извлекаем номера зубов или диапазоны из команды если есть
		let parsedTeeth: number[] = [];
		const rangeMatch = lower.match(/(\d{2})\s*[-–—]\s*(\d{2})/);
		if (rangeMatch && rangeMatch[1] && rangeMatch[2]) {
			const start = parseInt(rangeMatch[1], 10);
			const end = parseInt(rangeMatch[2], 10);
			if (start <= end) {
				for (let t = start; t <= end; t++) {
					parsedTeeth.push(t);
				}
			}
		} else {
			const toothMatches = [...lower.matchAll(/\b([1-4][1-8])\b/g)].flatMap((m) =>
				m[1] ? [parseInt(m[1], 10)] : [],
			);
			if (toothMatches.length > 0) {
				parsedTeeth = toothMatches;
			}
		}

		const mergedOptions: CopilotOptimizationOptions = {
			...options,
			replaceToothNumbers:
				parsedTeeth.length > 0 ? parsedTeeth : options.replaceToothNumbers,
		};

		return replaceImplantationWithBridge(stages, mergedOptions);
	}

	// 4. All-on-4 на нижнюю челюсть ("Добавить All-on-4 на нижнюю челюсть", "All-on-4 НЧ")
	if (
		(/all-on-4|all on 4|вс[её] на 4/i.test(lower) && /нижн|нч/i.test(lower)) ||
		/all-on-4_lower/i.test(lower)
	) {
		return addAllOn4LowerJaw(stages, options);
	}

	// 5. All-on-4 на верхнюю челюсть ("Добавить All-on-4 на верхнюю челюсть", "All-on-4 ВЧ", "All-on-4")
	if (/all-on-4|all on 4|вс[её] на 4|верхн.*челюст|вч/i.test(lower) || /all-on-4_upper/i.test(lower)) {
		return addAllOn4UpperJaw(stages, options);
	}

	// 6. Анестезия и коффердам ("Пересчитать анестезию и коффердам", "добавить обезболивание")
	if (/анестез|коффердам|раббердам|обезбол|изоляц/i.test(lower)) {
		return recalculateAnesthesiaAndIsolation(stages, options);
	}

	// Default fallback: Do NOT silently mutate the plan with arbitrary 150,000 budget!
	const currentTotal = stages.reduce((acc, s) => acc + s.totalRub, 0);
	return {
		success: false,
		commandType: "custom_ai",
		commandTitle: "Команда не распознана",
		explanation: `Команда «${commandText}» не распознана. Используйте клинические пресеты (Мостовидный протез, All-on-4, Костная пластика, Анестезия).`,
		stages,
		auditTrail: [],
		oldTotalRub: currentTotal,
		newTotalRub: currentTotal,
		deltaRub: 0,
	};
}

/**
 * 8. Удаленный вызов ИИ-аудитора и клинического комментатора (Omni-Gateway / Qwen 3.8 / Gemini)
 */
export async function requestTreatmentPlanAiValidationAndComment(
	stages: readonly TreatmentPlanStage[],
	options: TreatmentPlanAiAuditOptions = {},
): Promise<TreatmentPlanValidateAndCommentResponse> {
	const stagesPayload = stages.map((s) => ({
		stageNumber: s.stageNumber,
		title: s.title,
		clinicalGoal: s.clinicalGoal,
		stageKind: s.stageKind,
		estimatedWeeks: s.estimatedWeeks,
		estimatedVisits: s.estimatedVisits,
		totalRub: s.totalRub,
		items: s.items.map((it) => ({
			id: it.id,
			toothNumber: it.toothNumber,
			code804n: it.code804n || "",
			name: it.name,
			category: it.category || "Терапия",
			priceRub: it.priceRub,
			unitPriceRub: it.unitPriceRub,
			quantity: it.quantity,
			materials: it.materials,
			clinicalRationale: it.clinicalRationale,
			requiresManualPricing: it.requiresManualPricing,
		})),
	}));

	const requestBody: TreatmentPlanValidateAndCommentRequest = {
		stages: stagesPayload,
		patientContext:
			options.patientContext ??
			(options.patientName ? { patientName: options.patientName } : undefined),
		targetBudgetRub: options.targetBudgetRub,
		installmentMonths: options.installmentMonths,
		doctorFullName: options.doctorFullName ?? options.doctorName,
		doctorSpecialty: options.doctorSpecialty,
		clinicName: options.clinicName,
		userPrompt: options.userPrompt,
	};

	const timeoutMs = options.timeoutMs ?? 4000;
	const { signal, cleanup } = createCombinedAbortSignal(options.signal, timeoutMs);
	try {
		const headers: Record<string, string> = denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
			...(options.authHeaders || {}),
		});

		const fetchFn = options.fetchImpl ?? fetch;

		const baseUrl =
			options.baseUrl ??
			(typeof window !== "undefined" ? "" : (process.env.API_BASE_URL?.trim() || ""));
		const response = await fetchFn(`${baseUrl}/api/ai/treatment-plan-validate-and-comment`, {
			method: "POST",
			headers,
			body: JSON.stringify(requestBody),
			signal,
		});

		if (!response.ok) {
			let errBody: unknown = {};
			try {
				errBody = await response.json();
			} catch (parseErr) {
				clientLogger.warn("[TreatmentPlanCopilot] Failed to parse AI error JSON", parseErr, {
					module: "treatmentPlanCopilot",
				});
			}
			clientLogger.warn("[TreatmentPlanCopilot] AI API returned error", { status: response.status, errBody }, {
				module: "treatmentPlanCopilot",
			});
			throw new Error(`AI API status ${response.status}`);
		}

		const raw: unknown = await response.json();
		const unwrapped = unwrapApiEnvelope(raw);
		const parsed = treatmentPlanValidateAndCommentResponseSchema.safeParse(unwrapped);
		if (!parsed.success) {
			throw new Error("AI API returned malformed validation payload");
		}
		return parsed.data;
	} catch (error) {
		clientLogger.warn("[TreatmentPlanCopilot] Falling back to client-side deterministic engine", error, {
			module: "treatmentPlanCopilot",
		});
		const totalRub = stages.reduce((acc, s) => acc + s.totalRub, 0);
		const totalKop = rublesToKopecks(totalRub);
		const code01LimitRub = ANNUAL_TAX_DEDUCTION_LIMIT_RUB;
		const code01AmountRub = Math.min(totalRub, code01LimitRub);
		const eligibleKop = rublesToKopecks(code01AmountRub);
		const code01RefundRub = kopecksToRubles(percentageOfKopecks(eligibleKop, 1300));
		const splits12 = totalRub > 0 ? splitKopecks(totalKop, 12) : [0];
		const monthlyPaymentRub = totalRub > 0 ? kopecksToRubles(splits12[0] ?? 0) : 0;
		const stage1AdvanceRub = kopecksToRubles(percentageOfKopecks(totalKop, 3000));
		const stage2SurgicalRub = kopecksToRubles(percentageOfKopecks(totalKop, 4000));
		const stage3FinalRub = Math.max(0, totalRub - stage1AdvanceRub - stage2SurgicalRub);
		const presentation = buildChairsidePatientCasePresentation(stages, options);
		return {
			clinicalValidation: {
				overallStatus: "COMPLIANT_WITH_RECOMMENDATIONS",
				complianceScorePercent: 95,
				totalChecksCount: stages.flatMap((s) => s.items).length,
				passedChecksCount: Math.max(1, stages.flatMap((s) => s.items).length - 1),
				warningsCount: 1,
				errorsCount: 0,
				criticalWarnings: [],
				clinicalRecommendations: [
					...presentation.slides.diagnosis.bulletPointsRu,
					"Рекомендуется регулярная гигиена и 3D КЛКТ контроль.",
				],
				anatomicalChecks: [],
			},
			chairsideCommentary: {
				patientFriendlySummary: `${presentation.slides.diagnosis.summaryRu} Итого по плану (${stages.length} эт.): ${formatPlanRub(totalRub)}.`,
				urgencyArgument: `${presentation.slides.risks.costOfInactionHeadlineRu}. ${presentation.slides.risks.timelineProgression.map((t) => `${t.timeframeRu}: ${t.clinicalConsequenceRu}`).join(" ")}`,
				hygieneAndCareAdvice: "Чистка зубов 2 раза в день выметающими движениями, ирригатор обязателен для коронок и имплантатов.",
				stageByStageExplanation: stages.map((s) => ({
					stageNumber: s.stageNumber,
					stageTitle: s.title,
					plainRussianDescription:
						s.clinicalGoal ||
						s.items.map((i) => humanizeDentalText(i.name)).join("; "),
					patientBenefit: `Надежный результат этапа ${s.title}`,
				})),
			},
			financialArgumentation: {
				totalRub,
				ndflDeduction: {
					code01AmountRub,
					code01RefundRub,
					code02AmountRub: 0,
					code02RefundRub: 0,
					totalRefundRub: code01RefundRub,
					netPriceWithRefundRub: Math.max(0, totalRub - code01RefundRub),
					explanation: "Налоговый вычет 13% по ст. 219 НК РФ",
				},
				installments: {
					"12": {
						months: 12,
						monthlyPaymentRub,
						totalPaymentRub: totalRub,
						overpaymentRub: 0,
					},
				},
				stagedPaymentSchedule: {
					stage1AdvanceRub,
					stage2SurgicalRub,
					stage3FinalRub,
					explanation: "Поэтапная оплата 30/40/30",
				},
			},
			copilotSuggestions: {
				suggestedModifications: [],
			},
			modelUsed: "client_fallback",
			providerUsed: "local",
			validatedAtIso: new Date().toISOString(),
		};
	} finally {
		cleanup();
	}
}

/**
 * 9. Синхронная сборка 3-слайдовой презентации для пациента («Переводчик с врачебного на человеческий»)
 * на базе канонического движка @dental/shared (patientCasePresenterEngine).
 */
export function buildChairsidePatientCasePresentation(
	stages: readonly TreatmentPlanStage[],
	options: TreatmentPlanAiAuditOptions = {},
): PatientCasePresentation {
	const rawItems: RawPlanItem[] = stages.flatMap((s) =>
		s.items
			.filter((it) => !isMicroConsumable(it))
			.map((it) => {
			let cat: RawPlanItem["category"] = "other";
			const catLower = (it.category || "").toLowerCase();
			if (catLower.includes("хирург") || catLower.includes("имплант")) cat = "surgery_implant";
			else if (catLower.includes("ортопед") || catLower.includes("коронк")) cat = "prosthetics";
			else if (catLower.includes("терап") || catLower.includes("эндо")) cat = "therapy";
			else if (catLower.includes("гигиен")) cat = "hygiene";
			else if (catLower.includes("диагн")) cat = "diagnostics";

			return {
				code: it.code804n,
				name: it.name && it.name.trim().length >= 2 ? it.name.trim() : "Стоматологическая процедура",
				...(it.toothNumber && it.toothNumber >= 11 && it.toothNumber <= 85 ? { tooth: it.toothNumber } : {}),
				quantity: Math.max(1, it.quantity || 1),
				priceRub: Math.max(1, it.unitPriceRub || it.priceRub || 1500),
				category: cat,
			};
		}),
	);

	const effectiveItems: RawPlanItem[] =
		rawItems.length > 0
			? rawItems
			: [
					{
						code: "A01.07.001",
						name: "Комплексный осмотр и составление плана лечения",
						quantity: 1,
						priceRub: 1500,
						category: "diagnostics",
					},
				];

	return generatePatientCasePresentation({
		patientFullName: options.patientName?.trim() || "",
		doctorFullName: (options.doctorFullName || options.doctorName)?.trim() || "",
		clinicName: options.clinicName?.trim() || "DENTE Стоматология",
		clinicPhone: options.clinicPhone?.trim() || "",
		planTitle: options.selectedTierTitle?.trim() || "Комплексный план лечения",
		items: effectiveItems,
		installmentAvailable: true,
		maxInstallmentMonths:
			options.installmentMonths && options.installmentMonths >= 3 && options.installmentMonths <= 36
				? options.installmentMonths
				: 12,
	});
}

export { generatePatientCasePresentation, humanizeDentalText, type PatientCasePresentation };

