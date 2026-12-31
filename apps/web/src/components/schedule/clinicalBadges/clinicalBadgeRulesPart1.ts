import type { Appointment, AppointmentLabStatusInfo } from "@dental/shared";
import type { ClinicalBadgeItem, PatientBadgeData } from "./types";
import { resolveAppointmentLabStatus } from "./labStatusResolver";
import { isPlainRecord } from "../../../utils/typeGuards";

export function resolveLabOrderSemanticBadgeClass(
	state: AppointmentLabStatusInfo["state"] | null | undefined,
): string {
	switch (state) {
		case "ready_in_clinic":
			return "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]";
		case "overdue":
			return "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]";
		case "in_transit":
			return "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-border)]";
		default:
			return "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]";
	}
}

function readBadgeProp(obj: unknown, key: string): unknown {
	return isPlainRecord(obj) ? obj[key] : undefined;
}

export function resolveBadgesPart1(
	appointment: Appointment,
	patient: PatientBadgeData | null | undefined,
	balance: number | null | undefined,
	allergyAlert: string | null | undefined,
	explicitLabOrder?: AppointmentLabStatusInfo | Record<string, unknown> | null | undefined,
	clinicTimezone?: string | undefined,
	referenceDate?: Date | string | undefined,
): ClinicalBadgeItem[] {
	const badges: ClinicalBadgeItem[] = [];
	const reason = (appointment?.reason || "").toLowerCase();
	const anamnesisAllergies = readBadgeProp(readBadgeProp(patient, "anamnesis"), "allergies");

	if (allergyAlert || patient?.allergies || anamnesisAllergies) {
		badges.push({
			id: "somatic_allergy",
			schiCode: "schi-1",
			icon: "AlertTriangle",
			labelRu: "Аллергия / Соматика",
			title: allergyAlert || "Соматический статус или аллергологический анамнез пациента",
			badgeClass: "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-border)]",
		});
	}

	const isPrimary =
		Boolean(readBadgeProp(appointment, "isPrimary")) || Boolean(readBadgeProp(appointment, "isFirstVisit")) ||
		reason.includes("первичн") || reason.includes("консультац");
	if (isPrimary) {
		badges.push({
			id: "primary",
			schiCode: "schi-2",
			icon: "Star",
			labelRu: "Первичный",
			title: "Первичный пациент / консультационный приём",
			badgeClass: "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]",
		});
	}

	if (Boolean(patient?.contractSigned) || Boolean(readBadgeProp(appointment, "contractSigned"))) {
		badges.push({
			id: "contract",
			schiCode: "schi-3",
			icon: "FileText",
			labelRu: "Договор",
			title: "Медицинский договор с клиникой подписан",
			badgeClass: "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-border)]",
		});
	}

	const hasConsent =
		Boolean(patient?.hasInformedConsent) ||
		Boolean((patient?.consents?.length ?? 0) > 0) ||
		Boolean(readBadgeProp(appointment, "hasConsent"));
	if (hasConsent) {
		badges.push({
			id: "consent",
			schiCode: "schi-4",
			icon: "ClipboardCheck",
			labelRu: "ИДС",
			title: "Информированное добровольное согласие (ИДС) подписано",
			badgeClass: "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)]",
		});
	}

	if (balance !== null && balance !== undefined && balance > 0) {
		badges.push({
			id: "deposit",
			schiCode: "schi-5",
			icon: "Wallet",
			labelRu: `+${balance.toLocaleString("ru-RU")} ₽`,
			title: `Депозит / аванс на балансе: +${balance.toLocaleString("ru-RU")} ₽`,
			badgeClass: "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]",
		});
	}

	if (balance !== null && balance !== undefined && balance < 0) {
		badges.push({
			id: "debt",
			schiCode: "schi-6",
			icon: "AlertCircle",
			labelRu: `Долг ${Math.abs(balance).toLocaleString("ru-RU")} ₽`,
			title: `Задолженность по счетам: ${Math.abs(balance).toLocaleString("ru-RU")} ₽`,
			badgeClass: "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]",
		});
	}

	if (
		Boolean(patient?.hasInstallment) ||
		Boolean(readBadgeProp(appointment, "hasInstallment")) ||
		Boolean(readBadgeProp(appointment, "isSplitPayment"))
	) {
		badges.push({
			id: "installment",
			schiCode: "schi-7",
			icon: "Scissors",
			labelRu: "Рассрочка",
			title: "Оплата в рассрочку / согласованный график платежей",
			badgeClass: "bg-[var(--violet-50)] text-[var(--violet-700)] border-[var(--violet-200)]",
		});
	}

	const labStatus = resolveAppointmentLabStatus(
		appointment,
		explicitLabOrder,
		referenceDate,
		clinicTimezone,
	);
	if (labStatus) {
		badges.push({
			id: "lab_order",
			schiCode: "schi-8",
			icon: labStatus.isOverdue ? "AlertTriangle" : labStatus.state === "ready_in_clinic" ? "CheckCircle2" : "Clock",
			labelRu: labStatus.isOverdue ? `ЗТЛ: +${labStatus.daysOverdue}д!` : labStatus.shortLabelRu,
			title: `ЗТЛ: ${labStatus.labelRu} (${labStatus.orderNumber || "Наряд"}). ${
				labStatus.workTypeRu ? `Изделие: ${labStatus.workTypeRu}. ` : ""
			}${labStatus.colorVita ? `Цвет VITA: ${labStatus.colorVita}. ` : ""}${
				labStatus.dueDateIso ? `Срок: ${labStatus.dueDateIso.slice(0, 10)}` : ""
			}`.trim(),
			badgeClass: resolveLabOrderSemanticBadgeClass(labStatus.state),
		});
	}

	return badges;
}
