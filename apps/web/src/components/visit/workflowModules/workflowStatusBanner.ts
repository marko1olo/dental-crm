import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { getEffectiveClinicTimezoneFromStore } from "../../../lib/effectiveClinicTimezone";
import type { ClinicalVisitStatus } from "./clinicalWorkflowTypes";

function formatRescheduledDateLabel(
	rescheduledDateIso: string | undefined,
	clinicTimezone?: string | null | undefined,
): string {
	if (!rescheduledDateIso) return "согласованную дату";
	const trimmed = rescheduledDateIso.trim();
	if (!trimmed) return "согласованную дату";
	const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
	if (dateOnly) {
		return `${dateOnly[3]}.${dateOnly[2]}.${dateOnly[1]}`;
	}
	const parsed = new Date(trimmed);
	if (Number.isNaN(parsed.getTime())) return "согласованную дату";
	const resolvedTz = getEffectiveClinicTimezoneFromStore({ explicitTimezone: clinicTimezone });
	return formatInClinicTz(parsed, resolvedTz, "DD.MM.YYYY");
}

export function buildWorkflowStatusAndBanner(
	completionMode: string | undefined,
	totalNet: number,
	interruptionReason?: string,
	rescheduledDateIso?: string,
	clinicTimezone?: string | null | undefined,
): { status: ClinicalVisitStatus; statusBannerText: string } {
	if (completionMode === "aborted") {
		return {
			status: "aborted",
			statusBannerText: `Приём прерван: ${interruptionReason || "По клиническим показаниям"} • Протокол зафиксирован (без обязательных полей)`,
		};
	}
	if (completionMode === "rescheduled") {
		const dateStr = formatRescheduledDateLabel(rescheduledDateIso, clinicTimezone);
		return {
			status: "rescheduled",
			statusBannerText: `Приём перенесен на ${dateStr}: ${interruptionReason || "По согласованию"} • Черновик сохранён`,
		};
	}
	if (completionMode === "emergency_interrupted") {
		return {
			status: "emergency_interrupted",
			statusBannerText: `Экстренное завершение: ${interruptionReason || "Неотложное состояние"} • Данные ЭМК зафиксированы`,
		};
	}
	if (totalNet === 0) {
		return {
			status: "completed",
			statusBannerText: "Гарантийный прием / 100% скидка • Оплачено (скидка 100%)",
		};
	}
	return {
		status: "ready_for_payment",
		statusBannerText: `Смета сформирована: ${totalNet.toLocaleString("ru-RU")} ₽ • Чек передан на кассу / готов к оплате`,
	};
}
