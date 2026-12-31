import type { Appointment } from "@dental/shared";
import type { ClinicalBadgeItem, PatientBadgeData } from "./types";
import { isAppointmentCito } from "../appointmentCardHelpers";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";

function readBadgeProp2(obj: unknown, key: string): unknown {
	return isPlainRecord(obj) ? obj[key] : undefined;
}

export function resolveBadgesPart2(
	appointment: Appointment,
	patient: PatientBadgeData | null | undefined,
): ClinicalBadgeItem[] {
	const badges: ClinicalBadgeItem[] = [];
	const reason = (appointment?.reason || "").toLowerCase();
	const planNumber = readOptionalStringProp(appointment, "planNumber");

	// 9. schi-9: Treatment plan
	if (Boolean(appointment?.treatmentPlanId) || Boolean(planNumber)) {
		badges.push({
			id: "plan",
			schiCode: "schi-9",
			icon: "FileSpreadsheet",
			labelRu: "План",
			title: `Прикреплён активный план лечения: ${planNumber || "План"}`,
			badgeClass: "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-border)]",
		});
	}

	// 10. schi-10: Radiology / X-Ray / CBCT
	if (
		Boolean(patient?.hasXrays) ||
		Boolean((patient?.radiologyStudiesCount ?? 0) > 0) ||
		Boolean(readBadgeProp2(appointment, "hasXray")) ||
		/снимок|рентген|кт|cbct|оптг/i.test(reason)
	) {
		badges.push({
			id: "radiology",
			schiCode: "schi-10",
			icon: "Camera",
			labelRu: "Снимки КТ",
			title: "В карте пациента имеются рентген-снимки / 3D КТ",
			badgeClass: "bg-[var(--violet-50)] text-[var(--violet-700)] border-[var(--violet-200)]",
		});
	}

	// 11. schi-11: Messenger confirmation
	if (Boolean(readBadgeProp2(appointment, "confirmedViaMessenger")) || Boolean(readBadgeProp2(appointment, "whatsappConfirmed"))) {
		badges.push({
			id: "chat_confirmed",
			schiCode: "schi-11",
			icon: "MessageSquare",
			labelRu: "WhatsApp подтверждён",
			title: "Визит подтверждён пациентом в мессенджере WhatsApp/Telegram",
			badgeClass: "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]",
		});
	}

	// 12. schi-12: DMS insurance policy
	if (Boolean(patient?.insurancePolicy) || Boolean(readBadgeProp2(appointment, "isDms")) || /дмс|страхов/i.test(reason)) {
		badges.push({
			id: "dms_insurance",
			schiCode: "schi-12",
			icon: "Shield",
			labelRu: "ДМС",
			title: "Приём по полису добровольного медицинского страхования (ДМС)",
			badgeClass: "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-border)]",
		});
	}

	// 13. schi-13: Emergency (Срочно)
	if (isAppointmentCito(appointment)) {
		badges.push({
			id: "cito_emergency",
			schiCode: "schi-13",
			icon: "Zap",
			labelRu: "Срочно",
			title: "Срочный приём (острая боль, экстренный приоритет)",
			badgeClass: "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)] font-black",
		});
	}

	return badges;
}
