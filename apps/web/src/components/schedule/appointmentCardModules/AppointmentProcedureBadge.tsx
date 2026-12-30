import type { Appointment, AppointmentLabStatusInfo, LabSlaAlertDto } from "@dental/shared";
import { AlertTriangle, Check, Clock, FileText, Globe, Stethoscope } from "lucide-react";
import React from "react";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { useAppStore } from "../../../store/appStore";
import { showToast } from "../../GlobalToast";
import { formatTeethCompactLabel, formatTeethTooltip } from "../appointmentCard/nameFormatters";
import { DentalToothIcon } from "../DentalToothIcon";
import type { AppointmentProcedureBadgeProps } from "./appointmentCardTypes";
import { isPlainRecord } from "../../../utils/typeGuards";

export interface ScheduleLabBadgeDisplay {
	readonly tone: "danger" | "success" | "warning";
	readonly icon: "alert" | "check" | "clock";
	readonly label: string;
	readonly badgeClass: string;
	readonly title: string;
}

export function resolveScheduleLabBadgeDisplay(
	labStatusInfo?: AppointmentLabStatusInfo | null,
	labSlaAlert?: LabSlaAlertDto | null,
): ScheduleLabBadgeDisplay | null {
	if (!labStatusInfo && !labSlaAlert) {
		return null;
	}

	if (labSlaAlert) {
		return {
			tone: "danger",
			icon: "alert",
			label: "Задержка ЗТЛ (< 24ч)",
			badgeClass: "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40",
			title: `Задержка ЗТЛ (${labSlaAlert.orderNumber ?? "наряд"}): ${labSlaAlert.labPartnerName ?? "лаборатория"} — ${labSlaAlert.message}. Нажмите для перехода в ЗТЛ`,
		};
	}

	if (labStatusInfo?.isOverdue) {
		return {
			tone: "danger",
			icon: "alert",
			label: `Задержка ЗТЛ: +${labStatusInfo.daysOverdue} дн`,
			badgeClass: "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40",
			title: `Задержка ЗТЛ: +${labStatusInfo.daysOverdue} дн (${labStatusInfo.orderNumber || "наряд"}). Нажмите для перехода в ЗТЛ`,
		};
	}

	if (labStatusInfo?.state === "ready_in_clinic") {
		return {
			tone: "success",
			icon: "check",
			label: "Коронка в клинике",
			badgeClass:
				labStatusInfo.badgeClass ||
				"bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35",
			title: `${labStatusInfo.readinessText || `Коронка в клинике: ${labStatusInfo.workTypeRu || "Конструкция"}${labStatusInfo.toothFdi ? ` зуб ${labStatusInfo.toothFdi}` : ""}`}. Нажмите для перехода в ЗТЛ`,
		};
	}

	return {
		tone: "warning",
		icon: "clock",
		label: "В работе (ЗТЛ)",
		badgeClass:
			labStatusInfo?.badgeClass ||
			"bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35",
		title: `В работе (ЗТЛ): ${labStatusInfo?.labelRu || ""}${
			labStatusInfo?.workTypeRu ? ` (${labStatusInfo.workTypeRu})` : ""
		}${labStatusInfo?.colorVita ? ` · ${labStatusInfo.colorVita}` : ""}. Нажмите для перехода в ЗТЛ`,
	};
}

function readPlanProp(obj: unknown, key: string): unknown {
	return isPlainRecord(obj) ? obj[key] : undefined;
}

const DEFAULT_PREVIEW_APPOINTMENT: Appointment = {
	id: "preview-appt",
	organizationId: "",
	patientId: null,
	doctorUserId: null,
	chairId: null,
	status: "planned",
	startsAt: "",
	endsAt: "",
	reason: null,
	comment: null,
};

export const AppointmentProcedureBadge: React.FC<AppointmentProcedureBadgeProps> = ({
	appointment: a = DEFAULT_PREVIEW_APPOINTMENT,
	procedureLabel = "",
	teethList = [],
	docTheme = null,
	durationMin = 30,
	labStatusInfo,
	labSlaAlert,
}) => {
	const handleLabClick = (e: React.MouseEvent) => {
		e.stopPropagation();
		useAppStore.getState().setCurrentView("lab");
		navigateClinicHash({
			view: "lab",
			...(a.patientId ? { patientId: a.patientId } : {}),
			preserveParams: true,
		});
		showToast(
			`ЗТЛ: ${labStatusInfo?.labelRu || "В клинике"} (${labStatusInfo?.orderNumber || "Наряд"})`,
			"info",
		);
	};

	const rawPlanNumber = readPlanProp(a, "planNumber");
	const planNumber = typeof rawPlanNumber === "string" || typeof rawPlanNumber === "number" ? rawPlanNumber : undefined;
	const planBadgeTitle = planNumber || a.treatmentPlanId;
	const hasTreatmentPlan = Boolean(a.treatmentPlanId || planNumber);

	const labBadge = resolveScheduleLabBadgeDisplay(labStatusInfo, labSlaAlert);

	const nonDuplicateTeeth = teethList.filter(
		(tooth) => !new RegExp(`(^|[^\\d])${String(tooth).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^\\d]|$)`).test(procedureLabel),
	);

	const compactTeethBadge = formatTeethCompactLabel(nonDuplicateTeeth);
	const fullTeethTitle = formatTeethTooltip(nonDuplicateTeeth);
	const hasAnyTeeth = teethList.length > 0;

	const hasBadges = Boolean(
		compactTeethBadge ||
		docTheme ||
		hasTreatmentPlan ||
		(a?.comment && /онлайн|виджет|online|сайт/i.test(a.comment)) ||
		(a?.reason && /онлайн|виджет|online|сайт/i.test(a.reason)) ||
		labBadge
	);

	if (!procedureLabel && !hasBadges) {
		return null;
	}

	return (
		<div
			className="appointment-card-row-procedure flex flex-wrap items-center gap-1.5 min-w-0 w-full text-xs text-[var(--ink)]"
			data-testid={`appointment-card-procedure-row-${a?.id || "default"}`}
		>
			{procedureLabel && (
				<div className="flex items-center gap-1.5 min-w-0 max-w-full">
					{hasAnyTeeth ? (
						<DentalToothIcon size={12} className="shrink-0 text-[var(--primary-text)] opacity-85" />
					) : (
						<Stethoscope size={12} className="shrink-0 text-[var(--primary-text)] opacity-85" />
					)}
					<span
						className="font-medium text-xs text-[var(--ink)] truncate min-w-0 leading-tight"
						title={procedureLabel}
					>
						{procedureLabel}
					</span>
				</div>
			)}

			{hasBadges && (
				<div className="flex items-center gap-1 min-w-0 flex-wrap">
					{compactTeethBadge && (
						<span
							className="px-1.5 py-0.2 rounded-md text-[11px] leading-4 font-semibold bg-[var(--primary-soft)] text-[var(--primary-text)] border border-[var(--primary)]/25 shrink-0"
							title={fullTeethTitle}
							data-testid="appointment-teeth-badge"
						>
							{compactTeethBadge}
						</span>
					)}

					{/* Doctor Specialty Theme Badge */}
					{docTheme && (
						<span
							className={`text-[11px] leading-4 px-1.5 py-0.2 rounded-md border shrink-0 font-semibold ${docTheme.badgeClass}`}
							title={`Специализация врача: ${docTheme.label}`}
							data-testid={`card-specialty-badge-${a.id}`}
						>
							{docTheme.label}
						</span>
					)}

					{/* Treatment Plan Badge */}
					{hasTreatmentPlan && (
						<span
							className="text-[9px] px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25 font-bold shrink-0 flex items-center gap-0.5"
							title={`План лечения: ${planBadgeTitle}`}
							data-testid={`appointment-treatment-plan-badge-${a.id}`}
						>
							<FileText size={9} className="shrink-0" />
							<span>План</span>
						</span>
					)}

					{/* Online Booking Badge */}
					{Boolean(
						(a?.comment && /онлайн|виджет|online|сайт/i.test(a.comment)) ||
						(a?.reason && /онлайн|виджет|online|сайт/i.test(a.reason))
					) && (
						<span
							className="text-[9px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-800 dark:text-cyan-200 border border-cyan-500/30 font-bold shrink-0 flex items-center gap-0.5"
							title="Онлайн-запись через сайт"
							data-testid={`appointment-online-booking-badge-${a.id}`}
						>
							<Globe size={9} className="shrink-0 text-cyan-600 dark:text-cyan-400" />
							<span>Онлайн</span>
						</span>
					)}

					{/* Strictly One ZTL Lab Badge (0px when no lab order) */}
					{labBadge && (
						<span
							className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold border max-w-full min-w-0 leading-tight transition-transform hover:scale-105 cursor-pointer ${labBadge.badgeClass}`}
							title={labBadge.title}
							onClick={handleLabClick}
							data-testid={`appointment-lab-badge-${a.id}`}
						>
							{labBadge.icon === "alert" ? (
								<AlertTriangle size={10} className="shrink-0" />
							) : labBadge.icon === "check" ? (
								<Check size={10} className="shrink-0 stroke-[3]" />
							) : (
								<Clock size={10} className="shrink-0" />
							)}
							<span className="truncate">{labBadge.label}</span>
						</span>
					)}
				</div>
			)}
		</div>
	);
};
