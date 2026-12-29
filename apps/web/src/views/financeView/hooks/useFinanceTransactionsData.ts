import type { Dashboard, Payment } from "@dental/shared";
import { formatShortEntityCode, kopecksToRubles, resolveTaxDeductionCategoryShared } from "@dental/shared";
import { useMemo } from "react";
import type {
	ClinicalRuleEvaluation,
	TaxDeductionPayment,
	TreatmentPlanItem,
	TreatmentPlanScenario,
} from "../types.js";

export interface UseFinanceTransactionsDataParams {
	readonly activePayments: Payment[];
	readonly activeTreatmentPlanItems: TreatmentPlanItem[];
	readonly activeTreatmentPlanScenarios: TreatmentPlanScenario[];
	readonly clinicalRuleEvaluations: ClinicalRuleEvaluation[];
	readonly clinicalRuleSummary: Dashboard["clinicalRuleSummary"];
}

function readOptionalString(record: object, key: string): string | undefined {
	const value: unknown = Reflect.get(record, key);
	return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function readOptionalNumber(record: object, key: string): number | undefined {
	const value: unknown = Reflect.get(record, key);
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function resolveTaxCode(
	record: object,
	serviceName: string,
): "1" | "2" {
	const explicit = readOptionalString(record, "taxDeductionCode") ?? readOptionalString(record, "taxCode");
	if (explicit === "2") return "2";
	if (explicit === "1") return "1";
	return resolveTaxDeductionCategoryShared(serviceName) === "2" ? "2" : "1";
}

/**
 * useFinanceTransactionsData — Агрегация данных транзакций, планов лечения и налоговых вычетов.
 */
export function useFinanceTransactionsData(params: UseFinanceTransactionsDataParams) {
	const {
		activePayments,
		activeTreatmentPlanItems,
		activeTreatmentPlanScenarios,
		clinicalRuleEvaluations,
		clinicalRuleSummary,
	} = params;

	const taxDeductionPayments: TaxDeductionPayment[] = useMemo(() => {
		return (activePayments ?? []).map((p) => {
			const fiscalFd = readOptionalString(p, "fiscalFd");
			const fiscalFpd = readOptionalString(p, "fiscalFpd");
			const fiscalReceipt = readOptionalString(p, "fiscalReceiptNumber");
			const serviceName =
				readOptionalString(p, "serviceName") ??
				readOptionalString(p, "description") ??
				"Медицинские стоматологические услуги";
			const amountKopecks = readOptionalNumber(p, "amountKopecks");
			const rawAmountRub = readOptionalNumber(p, "amountRub");
			const amountRubRaw =
				rawAmountRub !== undefined
					? rawAmountRub
					: amountKopecks !== undefined
						? kopecksToRubles(amountKopecks)
						: 0;
			return {
				id: p.id,
				receiptNumber: fiscalReceipt || formatShortEntityCode(p.id, 8),
				fiscalDocumentNumber: fiscalFd || fiscalReceipt || "",
				fiscalSign: fiscalFpd || "",
				serviceName,
				dateIso: p.paidAt || p.createdAt || new Date().toISOString(),
				amountRub: Number(amountRubRaw),
				taxCode: resolveTaxCode(p, serviceName),
			};
		});
	}, [activePayments]);

	const hasActiveClinicalRules = Boolean(
		(clinicalRuleSummary &&
			((clinicalRuleSummary.unresolved ?? 0) > 0 ||
				(clinicalRuleSummary.activeRules ?? 0) > 0)) ||
			(clinicalRuleEvaluations && clinicalRuleEvaluations.length > 0),
	);

	return {
		activePayments,
		activeTreatmentPlanItems,
		activeTreatmentPlanScenarios,
		hasActiveClinicalRules,
		taxDeductionPayments,
	};
}
