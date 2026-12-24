/**
 * fraudAuditAccess.ts — SSOT-правила доступа, сводки «Контроль дня» и прямой навигации по сигналам контроля.
 *
 * Инварианты:
 * - Матрица ролей 1:1 совпадает с серверным `ROLE_PERMISSIONS` (`analytics.fraud_audit`):
 *   `owner`, `director`, `head_doctor`, `manager`, `accountant` (+ алиасы `chief`, `finance`, `bookkeeper`).
 * - Для `solo_doctor` контроль аудита персонала всегда скрыт (`0px`, Мандат 8n).
 * - Для `admin`, `senior_admin`, `administrator`, `registrar`, `doctor`, `curator`, `assistant`, `marketer`
 *   контроль скрыт (`0px`) и фоновые запросы в `/api/analytics/fraud-audit/*` не отправляются (`0` ответов `403`).
 */

import type { ClinicHashRouteTargetObject } from "../../router/hashRouteBus";
import type { FraudAuditAlert } from "../../services/analyticsApiSchemas";

const FRAUD_AUDIT_ALLOWED_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"director",
	"chief",
	"head_doctor",
	"manager",
	"accountant",
	"finance",
	"bookkeeper",
]);

/**
 * Проверяет, имеет ли роль серверное право `analytics.fraud_audit` и не находится ли клиника в режиме `solo_doctor`.
 */
export function canAccessFraudAudit(
	role: string | null | undefined,
	isSoloDoctor: boolean,
): boolean {
	if (isSoloDoctor) return false;
	if (!role) return false;
	const normalized = role.trim().toLowerCase();
	if (!normalized) return false;
	return FRAUD_AUDIT_ALLOWED_ROLES.has(normalized);
}

export interface FraudAlertNavigationAction {
	readonly label: string;
	readonly target: ClinicHashRouteTargetObject;
}

/**
 * Определяет каноническую кнопку прямого перехода для карточки риска (`navigateClinicHash`).
 */
export function resolveFraudAlertNavigationAction(
	alert: FraudAuditAlert,
): FraudAlertNavigationAction | null {
	const patientId = alert.patientId?.trim() || undefined;
	const visitId = alert.visitId?.trim() || undefined;
	const invoiceId = alert.invoiceId?.trim() || undefined;
	const shiftId = alert.shiftId?.trim() || undefined;

	switch (alert.entityType) {
		case "visit":
		case "appointment": {
			if (!patientId) return null;
			return {
				label: "Открыть карту",
				target: {
					view: "patients",
					patientId,
					...(visitId ? { visitId } : {}),
				},
			};
		}
		case "invoice_item":
		case "payment": {
			if (patientId) {
				return {
					label: "Открыть счёт",
					target: {
						view: "finance",
						patientId,
						...(invoiceId ? { params: { invoiceId } } : {}),
					},
				};
			}
			return {
				label: "Открыть оплаты",
				target: {
					view: "finance",
					...(invoiceId ? { params: { invoiceId } } : {}),
				},
			};
		}
		case "cash_box_shift":
		case "acquiring_shift_reconciliation":
		case "cash_refund_window": {
			return {
				label: "Открыть смену",
				target: {
					view: "finance",
					...(shiftId ? { params: { shiftId } } : {}),
				},
			};
		}
		case "inventory_transaction": {
			if (patientId) {
				return {
					label: "Открыть карту",
					target: {
						view: "patients",
						patientId,
						...(visitId ? { visitId } : {}),
					},
				};
			}
			return {
				label: "Открыть склад",
				target: { view: "inventory" },
			};
		}
		case "organization_ledger": {
			return {
				label: "Открыть оплаты",
				target: { view: "finance" },
			};
		}
		default: {
			if (patientId) {
				return {
					label: "Открыть карту",
					target: { view: "patients", patientId },
				};
			}
			return null;
		}
	}
}

type RussianPluralForms = readonly [one: string, few: string, many: string];

function formatRuCount(count: number, forms: RussianPluralForms): string {
	const abs = Math.abs(Math.trunc(count));
	const mod100 = abs % 100;
	const mod10 = abs % 10;
	let word = forms[2];
	if (mod100 < 11 || mod100 > 14) {
		if (mod10 === 1) word = forms[0];
		else if (mod10 >= 2 && mod10 <= 4) word = forms[1];
	}
	return `${abs} ${word}`;
}

const RULE_PLURAL_FORMS: Readonly<Record<string, RussianPluralForms>> = {
	completed_visit_zero_billing: [
		"визит без счёта",
		"визита без счёта",
		"визитов без счёта",
	],
	ghost_visit_with_clinical_trace: [
		"отменённый приём со следом",
		"отменённых приёма со следом",
		"отменённых приёмов со следом",
	],
	shift_cash_discrepancy: [
		"расхождение в смене",
		"расхождения в сменах",
		"расхождений в сменах",
	],
	acquiring_zreport_mismatch: [
		"расхождение терминала",
		"расхождения терминала",
		"расхождений терминала",
	],
	price_override_abuse: [
		"крупная скидка",
		"крупные скидки",
		"крупных скидок",
	],
	off_hours_financial_mutation: [
		"ночная операция",
		"ночные операции",
		"ночных операций",
	],
	unattributed_implant_writeoff: [
		"списание импланта",
		"списания имплантов",
		"списаний имплантов",
	],
	cash_refund_spike: [
		"всплеск возвратов",
		"всплеска возвратов",
		"всплесков возвратов",
	],
	ledger_drift_detected: [
		"расхождение по счетам",
		"расхождения по счетам",
		"расхождений по счетам",
	],
};

const FALLBACK_PLURAL: RussianPluralForms = ["сигнал", "сигнала", "сигналов"];

export interface DailyRisksSummaryItem {
	readonly ruleCode: string;
	readonly count: number;
	readonly label: string;
}

export interface DailyRisksSummaryModel {
	readonly totalCount: number;
	readonly totalExposureKopecks: number;
	readonly hasCritical: boolean;
	readonly items: readonly DailyRisksSummaryItem[];
	readonly extraCount: number;
}

/**
 * Группирует открытые алерты в компактную 1-строчную сводку для полосы «Контроль дня».
 */
export function buildDailyRisksSummary(
	alerts: readonly FraudAuditAlert[],
	maxVisibleGroups = 3,
): DailyRisksSummaryModel {
	const countsByRule = new Map<string, number>();
	let totalExposureKopecks = 0;
	let hasCritical = false;

	for (const alert of alerts) {
		countsByRule.set(alert.ruleCode, (countsByRule.get(alert.ruleCode) ?? 0) + 1);
		if (Number.isFinite(alert.estimatedExposureKopecks) && alert.estimatedExposureKopecks > 0) {
			totalExposureKopecks += Math.trunc(alert.estimatedExposureKopecks);
		}
		if (alert.severity === "critical") {
			hasCritical = true;
		}
	}

	const sortedEntries = Array.from(countsByRule.entries()).sort((a, b) => b[1] - a[1]);
	const visibleEntries = sortedEntries.slice(0, maxVisibleGroups);
	const extraCount = sortedEntries
		.slice(maxVisibleGroups)
		.reduce((sum, [, c]) => sum + c, 0);

	const items: DailyRisksSummaryItem[] = visibleEntries.map(([ruleCode, count]) => ({
		ruleCode,
		count,
		label: formatRuCount(count, RULE_PLURAL_FORMS[ruleCode] ?? FALLBACK_PLURAL),
	}));

	return {
		totalCount: alerts.length,
		totalExposureKopecks,
		hasCritical,
		items,
		extraCount,
	};
}

/**
 * Формирует человекочитаемый клинический промпт для разбора аномалии в живом ИИ-ассистенте
 * (без UUID и технического жаргона).
 */
export function buildFraudAlertCopilotPrompt(params: {
	readonly alert: FraudAuditAlert;
	readonly ruleTitle: string;
	readonly formattedExposure: string;
	readonly formattedOccurredAt?: string | null | undefined;
}): string {
	const parts: string[] = [
		`Помоги разобрать сигнал контроля: «${params.ruleTitle}».`,
	];
	if (params.alert.patientName) {
		parts.push(`Пациент: ${params.alert.patientName}.`);
	}
	if (params.alert.doctorName) {
		parts.push(`Сотрудник: ${params.alert.doctorName}.`);
	}
	if (params.alert.entityTitle) {
		parts.push(`Детали: ${params.alert.entityTitle}.`);
	}
	if (params.formattedOccurredAt && params.formattedOccurredAt !== "—") {
		parts.push(`Время: ${params.formattedOccurredAt}.`);
	}
	if (params.alert.estimatedExposureKopecks > 0) {
		parts.push(`Оценка риска: ${params.formattedExposure}.`);
	}
	parts.push(
		"Проверь связанные приёмы, счета и оплаты, подскажи причину расхождения и что сделать для закрытия.",
	);
	return parts.join(" ");
}
