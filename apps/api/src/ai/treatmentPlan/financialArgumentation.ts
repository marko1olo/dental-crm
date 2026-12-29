/**
 * financialArgumentation.ts — Deterministic Financial Calculations (Configurable Tax Profile, Installments & Stages)
 */

import {
	ANNUAL_TAX_DEDUCTION_LIMIT_RUB,
	formatKopecksWholeRubRu,
	kopecksToRubles,
	percentageOfKopecks,
	rublesToKopecks,
	splitKopecks,
	type TreatmentPlanValidationStage,
	type TreatmentPlanValidateAndCommentResponse,
} from "@dental/shared";

export interface TaxDeductionProfileConfig {
	readonly profileId: string;
	readonly rateBasisPoints: number;
	readonly code01AnnualLimitRub: number;
	readonly locale: string;
	readonly currencyCode: string;
	readonly legalReferenceLabel: string;
	readonly expensiveCodePrefixes: readonly string[];
	readonly expensiveKeywordPattern: RegExp;
	readonly expensiveStagePattern: RegExp;
	readonly installTermsMonths: readonly number[];
}

export const DEFAULT_RU_TAX_DEDUCTION_PROFILE: TaxDeductionProfileConfig = {
	profileId: "RU_NK_219",
	rateBasisPoints: 1300,
	code01AnnualLimitRub: ANNUAL_TAX_DEDUCTION_LIMIT_RUB,
	locale: "ru-RU",
	currencyCode: "RUB",
	legalReferenceLabel: "ст. 219 НК РФ",
	expensiveCodePrefixes: ["A16.07.054", "A16.07.041", "A16.07.042", "A16.07.043"],
	expensiveKeywordPattern: /имплант|синус|костн.*пласт|all-on-4|all-on-6|балочн/i,
	expensiveStagePattern: /имплант|синус|костн.*пласт|all-on-4|all-on-6|хирург/i,
	installTermsMonths: [3, 6, 12, 24],
};

export function formatTaxProfileMoney(
	amountRub: number,
	profile: TaxDeductionProfileConfig = DEFAULT_RU_TAX_DEDUCTION_PROFILE,
): string {
	if (profile.currencyCode === "RUB" && profile.locale === "ru-RU") {
		return formatKopecksWholeRubRu(rublesToKopecks(amountRub));
	}
	return new Intl.NumberFormat(profile.locale, {
		style: "currency",
		currency: profile.currencyCode,
		maximumFractionDigits: 0,
	}).format(amountRub);
}

export function formatTaxRatePercent(rateBasisPoints: number): string {
	const pct = rateBasisPoints / 100;
	return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(1)}%`;
}

export function calculateDeterministicFinancialArgumentation(
	stages: readonly TreatmentPlanValidationStage[],
	_installmentMonths = 12,
	profile: TaxDeductionProfileConfig = DEFAULT_RU_TAX_DEDUCTION_PROFILE,
): TreatmentPlanValidateAndCommentResponse["financialArgumentation"] {
	const allItems = stages.flatMap((s) => s.items);
	const stageTotals = stages.map(
		(s) =>
			s.totalRub ||
			s.items.reduce((acc, it) => acc + (it.priceRub || 0), 0),
	);
	const totalRub = stageTotals.reduce((sum, val) => sum + val, 0);

	// Разделение по кодам налогового вычета из профиля юрисдикции:
	// Код 02 (дорогостоящее лечение без годового лимита) vs Код 01 (обычное лечение в пределах лимита)
	let code02AmountRub = 0;
	let code01AmountRub = 0;

	if (allItems.length > 0) {
		for (const item of allItems) {
			const code = (item.code804n || "").trim().toUpperCase();
			const isExpensive =
				profile.expensiveCodePrefixes.some((prefix) => code.startsWith(prefix)) ||
				profile.expensiveKeywordPattern.test(item.name);

			if (isExpensive) {
				code02AmountRub += item.priceRub || 0;
			} else {
				code01AmountRub += item.priceRub || 0;
			}
		}
	} else if (stages.length > 0 && totalRub > 0) {
		// Честный анализ названий этапов вместо слепого stageNumber === 2
		for (let i = 0; i < stages.length; i++) {
			const st = stages[i];
			const stTotal = stageTotals[i] ?? 0;
			const isExpensiveStage = profile.expensiveStagePattern.test(st?.title ?? "");
			if (isExpensiveStage) {
				code02AmountRub += stTotal;
			} else {
				code01AmountRub += stTotal;
			}
		}
	}

	const code01Eligible = Math.min(code01AmountRub, profile.code01AnnualLimitRub);
	const code01RefundRub = kopecksToRubles(
		percentageOfKopecks(rublesToKopecks(code01Eligible), profile.rateBasisPoints),
	);
	const code02RefundRub = kopecksToRubles(
		percentageOfKopecks(rublesToKopecks(code02AmountRub), profile.rateBasisPoints),
	);
	const maxCode01RefundRub = kopecksToRubles(
		percentageOfKopecks(rublesToKopecks(profile.code01AnnualLimitRub), profile.rateBasisPoints),
	);
	const totalRefundRub = code01RefundRub + code02RefundRub;
	const netPriceWithRefundRub = Math.max(0, totalRub - totalRefundRub);
	const rateLabel = formatTaxRatePercent(profile.rateBasisPoints);
	const fmt = (amountRub: number) => formatTaxProfileMoney(amountRub, profile);

	const ndflExplanation =
		`Государственный налоговый вычет ${rateLabel} (${profile.legalReferenceLabel}): вы вернете ${fmt(totalRefundRub)}. ` +
		(code02AmountRub > 0
			? `Дорогостоящее лечение (Код 02: имплантация, хирургический этап) дает возврат ${rateLabel} со всей суммы без ограничений (${fmt(code02RefundRub)}), обычное лечение (Код 01) — ${fmt(code01RefundRub)}.`
			: `По обычному лечению (Код 01) возврат составляет ${rateLabel} (до ${fmt(maxCode01RefundRub)} в год).`);

	// Рассрочка 0% без переплат (по срокам из профиля)
	const totalKop = rublesToKopecks(totalRub);
	const installments: Record<
		string,
		{
			months: number;
			monthlyPaymentRub: number;
			totalPaymentRub: number;
			overpaymentRub: 0;
		}
	> = {};
	for (const m of profile.installTermsMonths) {
		const splits = totalRub > 0 ? splitKopecks(totalKop, m) : [0];
		const monthly = totalRub > 0 ? kopecksToRubles(splits[0] ?? 0) : 0;
		installments[String(m)] = {
			months: m,
			monthlyPaymentRub: monthly,
			totalPaymentRub: totalRub,
			overpaymentRub: 0,
		};
	}

	// Честная динамическая генерация этапов по реальным услугам плана
	let stage1AdvanceRub = 0;
	let stage2SurgicalRub = 0;
	let stage3FinalRub = 0;
	let stagedExplanation = "";

	if (stages.length === 1) {
		stage1AdvanceRub = stageTotals[0] ?? totalRub;
		stage2SurgicalRub = 0;
		stage3FinalRub = 0;
		const stageName = stages[0]?.title || "Основной этап";
		stagedExplanation = `Оплата производится по факту завершения этапа «${stageName}»: ${fmt(stage1AdvanceRub)}.`;
	} else if (stages.length === 2) {
		stage1AdvanceRub = stageTotals[0] ?? 0;
		stage2SurgicalRub = stageTotals[1] ?? 0;
		stage3FinalRub = 0;
		const name1 = stages[0]?.title || "1 этап";
		const name2 = stages[1]?.title || "2 этап";
		stagedExplanation = `Оплата разделена на 2 клинических этапа: «${name1}» (${fmt(stage1AdvanceRub)}) и «${name2}» (${fmt(stage2SurgicalRub)}).`;
	} else if (stages.length === 3) {
		stage1AdvanceRub = stageTotals[0] ?? 0;
		stage2SurgicalRub = stageTotals[1] ?? 0;
		stage3FinalRub = stageTotals[2] ?? 0;
		const name1 = stages[0]?.title || "1 этап";
		const name2 = stages[1]?.title || "2 этап";
		const name3 = stages[2]?.title || "3 этап";
		stagedExplanation = `Оплата разделена на 3 клинических этапа: «${name1}» (${fmt(stage1AdvanceRub)}), «${name2}» (${fmt(stage2SurgicalRub)}) и «${name3}» (${fmt(stage3FinalRub)}).`;
	} else if (stages.length > 3) {
		stage1AdvanceRub = stageTotals[0] ?? 0;
		stage2SurgicalRub = stageTotals.slice(1, -1).reduce((sum, v) => sum + v, 0);
		stage3FinalRub = stageTotals[stages.length - 1] ?? 0;
		const name1 = stages[0]?.title || "Начальный этап";
		const nameLast = stages[stages.length - 1]?.title || "Завершающий этап";
		stagedExplanation = `Оплата разделена на ${stages.length} этапов: «${name1}» (${fmt(stage1AdvanceRub)}), промежуточные процедуры (${fmt(stage2SurgicalRub)}) и «${nameLast}» (${fmt(stage3FinalRub)}).`;
	} else {
		// Резервный случай для плана без этапов
		stage1AdvanceRub = kopecksToRubles(percentageOfKopecks(totalKop, 3000));
		stage2SurgicalRub = kopecksToRubles(percentageOfKopecks(totalKop, 4000));
		stage3FinalRub = Math.max(0, totalRub - stage1AdvanceRub - stage2SurgicalRub);
		stagedExplanation = `Оплата распределяется поэтапно по мере выполнения манипуляций: авансовый платёж 30% (${fmt(stage1AdvanceRub)}), основной этап 40% (${fmt(stage2SurgicalRub)}) и окончательный расчёт 30% (${fmt(stage3FinalRub)}).`;
	}

	return {
		totalRub,
		ndflDeduction: {
			code01AmountRub,
			code01RefundRub,
			code02AmountRub,
			code02RefundRub,
			totalRefundRub,
			netPriceWithRefundRub,
			explanation: ndflExplanation,
		},
		installments,
		stagedPaymentSchedule: {
			stage1AdvanceRub,
			stage2SurgicalRub,
			stage3FinalRub,
			explanation: stagedExplanation,
		},
	};
}
