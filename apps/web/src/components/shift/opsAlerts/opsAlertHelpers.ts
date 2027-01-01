/**
 * opsAlertHelpers.ts — Человекочитаемые русские подписи, приоритизация,
 * форматирование дат строго в `clinicTimezone` и маршрутизация к решению задач смены.
 *
 * Переиспользует `formatAlertDomainRu` и `sanitizeAlertMessageForClinicMode`
 * из `patientReplyAlerts.ts` (`Mandate 8bs` — zero duplicate helpers).
 */

import { hasPermission } from "@dental/shared";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import type { ClinicHashRouteTargetObject } from "../../../router/hashRouteBus";
import type { ClinicalOpsAlertDto } from "../../../services/clinicalOpsAlertsApi";
import {
	formatAlertDomainRu,
	sanitizeAlertMessageForClinicMode,
} from "../../notifications/patientReplyAlerts";

const B_START = "(?<![A-Za-zА-Яа-яЁё0-9_])";
const B_END = "(?![A-Za-zА-Яа-яЁё0-9_])";

const LEGACY_TOKEN_REPLACEMENTS: readonly (readonly [RegExp, string])[] = [
	[new RegExp(`${B_START}unmatched_imaging${B_END}`, "gi"), "непривязанный снимок"],
	[new RegExp(`${B_START}emr_savior${B_END}`, "gi"), "незаполненный дневник"],
	[new RegExp(`${B_START}ztl_lookahead${B_END}`, "gi"), "работа лаборатории"],
	[new RegExp(`${B_START}sanpin_inventory${B_END}`, "gi"), "остатки и сверка склада"],
	[new RegExp(`${B_START}duplicate_payment_conflict${B_END}`, "gi"), "повторная оплата"],
	[new RegExp(`${B_START}weekly_retention${B_END}`, "gi"), "незавершённые планы"],
	[new RegExp(`${B_START}unbilled_completed_visit${B_END}`, "gi"), "приём без счёта"],
	[new RegExp(`${B_START}missing_emr_diary${B_END}`, "gi"), "дневник приёма"],
	[new RegExp(`${B_START}ztl_overdue${B_END}`, "gi"), "наряд лаборатории"],
	[new RegExp(`${B_START}refund_spike${B_END}`, "gi"), "рост возвратов"],
	[new RegExp(`${B_START}no_show_spike${B_END}`, "gi"), "рост неявок"],
	[new RegExp(`${B_START}conversion_drop${B_END}`, "gi"), "снижение записи"],
	[new RegExp(`${B_START}lost_handoff_sla${B_END}`, "gi"), "передача между врачами"],
	[new RegExp(`${B_START}post_op_care${B_END}`, "gi"), "контроль после приёма"],
	[new RegExp(`${B_START}implant_osseointegration${B_END}`, "gi"), "этап имплантации"],
	[new RegExp(`${B_START}backup_restore_drill${B_END}`, "gi"), "резервные копии"],
	[new RegExp(`${B_START}fleet_health${B_END}`, "gi"), "рабочие места"],
	[new RegExp(`${B_START}acknowledge(?:d)?${B_END}`, "gi"), "закрыта"],
	[new RegExp(`${B_START}UUID${B_END}`, "gi"), "код"],
	[new RegExp(`${B_START}API${B_END}`, "gi"), "сервер"],
];

const RAW_SYSTEM_CODE_RE = /\b[A-Z][A-Z0-9]+(?:_[A-Z0-9]+){1,}\b/g;

export function sanitizeOpsAlertCopy(
	raw: string | null | undefined,
	isSoloDoctor: boolean,
): string {
	let cleaned = sanitizeAlertMessageForClinicMode(raw, isSoloDoctor);
	if (!cleaned) return "";
	for (const [pattern, replacement] of LEGACY_TOKEN_REPLACEMENTS) {
		cleaned = cleaned.replace(pattern, replacement);
	}
	cleaned = cleaned.replace(RAW_SYSTEM_CODE_RE, "служебный код");
	return cleaned.replace(/\s{2,}/g, " ").trim();
}

export function resolveOpsAlertDisplayTitle(
	item: ClinicalOpsAlertDto,
	isSoloDoctor: boolean,
): string {
	const taskCode = item.taskCode?.trim().toUpperCase() ?? "";
	if (taskCode === "UNMATCHED_IMAGING") return "Снимок ждёт привязки к пациенту";
	if (taskCode === "MISSING_EMR_DIARY") {
		return item.escalationLevel === "overdue_24h"
			? "Просрочена медкарта приёма"
			: "Заполните дневник приёма";
	}
	if (taskCode === "UNBILLED_COMPLETED_VISIT") {
		return item.hasTreatmentItems === false
			? "Приём завершён без услуг и счёта"
			: "Приём завершён без счёта";
	}
	if (taskCode === "ZTL_OVERDUE") {
		return item.severity === "critical"
			? "Просрочена работа лаборатории"
			: "Проверьте готовность наряда";
	}

	const sanitized = sanitizeOpsAlertCopy(item.title, isSoloDoctor);
	if (sanitized && sanitized !== "задача") {
		return sanitized;
	}
	return formatAlertDomainRu(item.alertDomain);
}

export function resolveOpsAlertCategoryLabel(item: ClinicalOpsAlertDto): string {
	const taskCode = item.taskCode?.trim().toUpperCase() ?? "";
	if (taskCode === "UNMATCHED_IMAGING") return "Снимки";
	if (taskCode === "MISSING_EMR_DIARY") return "Медкарта";
	if (taskCode === "UNBILLED_COMPLETED_VISIT") return "Касса";
	if (taskCode === "ZTL_OVERDUE") return "Лаборатория";
	return formatAlertDomainRu(item.alertDomain);
}

export function resolveOpsAlertSeverityMeta(severity: ClinicalOpsAlertDto["severity"]): {
	readonly label: string;
	readonly dotClass: string;
	readonly railClass: string;
} {
	if (severity === "critical") {
		return {
			label: "Срочно",
			dotClass: "bg-[var(--bad-fg)]",
			railClass: "border-l-[var(--bad-fg)]",
		};
	}
	if (severity === "warning") {
		return {
			label: "Проверить",
			dotClass: "bg-[var(--warn-fg)]",
			railClass: "border-l-[var(--warn-fg)]",
		};
	}
	return {
		label: "К сведению",
		dotClass: "bg-[var(--info-fg,var(--primary-text))]",
		railClass: "border-l-[var(--line)]",
	};
}

export function formatOpsAlertTimestamp(
	isoString: string | null | undefined,
	clinicTimezone: string | null | undefined,
): string {
	if (!isoString) return "";
	const parsed = new Date(isoString);
	if (Number.isNaN(parsed.getTime())) return "";
	const tz = resolveClinicTimeZone(clinicTimezone);
	return formatInClinicTz(parsed, tz, "DD.MM.YYYY HH:mm");
}

export function formatOpsTaskCountRu(count: number): string {
	const abs = Math.abs(count);
	const mod100 = abs % 100;
	const mod10 = abs % 10;
	if (mod100 >= 11 && mod100 <= 14) return `${count} задач`;
	if (mod10 === 1) return `${count} задача`;
	if (mod10 >= 2 && mod10 <= 4) return `${count} задачи`;
	return `${count} задач`;
}

export function formatOpsMoreTasksLabelRu(count: number): string {
	const abs = Math.abs(count);
	const mod100 = abs % 100;
	const mod10 = abs % 10;
	if (mod100 >= 11 && mod100 <= 14) return `Показать ещё ${count} задач`;
	if (mod10 === 1) return `Показать ещё ${count} задачу`;
	if (mod10 >= 2 && mod10 <= 4) return `Показать ещё ${count} задачи`;
	return `Показать ещё ${count} задач`;
}

export interface OpsAlertNavigationAction {
	readonly target: ClinicHashRouteTargetObject;
	readonly label: string;
	readonly patientId: string | null;
}

export function resolveOpsAlertNavigationAction(
	item: ClinicalOpsAlertDto,
	userRole: string | null | undefined,
	isSoloDoctor: boolean,
): OpsAlertNavigationAction | null {
	const roleStr = (userRole ?? "").trim().toLowerCase() || "doctor";
	const canOpenCashier =
		isSoloDoctor ||
		hasPermission(roleStr, "finance.cashier_operations", "full", {
			isSoloDoctor,
		});
	const patientId = item.patientId?.trim() || null;
	const visitId = item.visitId?.trim() || null;
	const actionKind = item.actionKind?.trim().toLowerCase() ?? "";
	const taskCode = item.taskCode?.trim().toUpperCase() ?? "";

	if (
		actionKind === "open_imaging_bind_drawer" ||
		taskCode === "UNMATCHED_IMAGING" ||
		item.alertDomain === "unmatched_imaging"
	) {
		return {
			target: {
				view: "imaging",
				preserveParams: true,
				...(patientId ? { patientId } : {}),
				...(item.studyId ? { params: { studyId: item.studyId } } : {}),
			},
			label: "Открыть снимки",
			patientId,
		};
	}

	if (actionKind === "open_visit_diary" || taskCode === "MISSING_EMR_DIARY") {
		return {
			target: {
				view: "visit",
				preserveParams: true,
				...(patientId ? { patientId } : {}),
				...(visitId ? { visitId } : {}),
			},
			label: "Открыть дневник",
			patientId,
		};
	}

	if (actionKind === "open_visit_billing" || taskCode === "UNBILLED_COMPLETED_VISIT") {
		return {
			target: {
				view: canOpenCashier ? "finance" : "visit",
				preserveParams: true,
				...(patientId ? { patientId } : {}),
				...(visitId ? { visitId } : {}),
			},
			label: canOpenCashier ? "Выставить счёт" : "Открыть приём",
			patientId,
		};
	}

	if (
		actionKind === "open_lab_order" ||
		taskCode === "ZTL_OVERDUE" ||
		item.alertDomain === "ztl_lookahead"
	) {
		return {
			target: {
				view: "lab",
				preserveParams: true,
				...(patientId ? { patientId } : {}),
				...(item.labOrderId ? { params: { orderId: item.labOrderId } } : {}),
			},
			label: "Проверить наряд",
			patientId,
		};
	}

	if (item.alertDomain === "sanpin_inventory") {
		return {
			target: {
				view: "warehouse",
				preserveParams: true,
			},
			label: "Открыть склад",
			patientId: null,
		};
	}

	if (
		item.alertDomain === "duplicate_payment_conflict" ||
		item.alertDomain === "refund_spike"
	) {
		return {
			target: {
				view: canOpenCashier ? "finance" : "shift",
				preserveParams: true,
				...(patientId ? { patientId } : {}),
			},
			label: "Проверить кассу",
			patientId,
		};
	}

	if (
		item.alertDomain === "weekly_retention" ||
		item.alertDomain === "no_show_spike" ||
		item.alertDomain === "conversion_drop"
	) {
		return {
			target: {
				view: "patients",
				preserveParams: true,
				...(patientId ? { patientId } : {}),
			},
			label: "Открыть пациентов",
			patientId,
		};
	}

	if (patientId) {
		return {
			target: {
				view: "patients",
				preserveParams: true,
				patientId,
			},
			label: "Открыть карту",
			patientId,
		};
	}

	return null;
}

const SEVERITY_ORDER: Readonly<Record<ClinicalOpsAlertDto["severity"], number>> = {
	critical: 0,
	warning: 1,
	info: 2,
};

export function sortOpsAlertsByPriority(
	items: readonly ClinicalOpsAlertDto[],
): ClinicalOpsAlertDto[] {
	return [...items].sort((a, b) => {
		const rankDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
		if (rankDiff !== 0) return rankDiff;
		const aImaging = a.taskCode === "UNMATCHED_IMAGING" || a.alertDomain === "unmatched_imaging" ? 0 : 1;
		const bImaging = b.taskCode === "UNMATCHED_IMAGING" || b.alertDomain === "unmatched_imaging" ? 0 : 1;
		if (aImaging !== bImaging) return aImaging - bImaging;
		return Date.parse(b.createdAt) - Date.parse(a.createdAt);
	});
}
