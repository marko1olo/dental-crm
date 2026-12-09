import type { Appointment, Dashboard, Patient } from "@dental/shared";
import {
	AlertTriangle,
	Armchair,
	Check,
	ChevronRight as ChevronRightIcon,
	Clock,
	CreditCard,
	Phone,
	Plus,
	Stethoscope,
	User,
} from "lucide-react";
import React from "react";
import { usePatientStore } from "../../../store/patientStore";
import { showToast } from "../../GlobalToast";
import { openVisitWithBackendSync } from "../appointmentCardActions/visitSyncHelper";
import { formatDoctorShortName, formatPatientDisplayFio } from "../appointmentCardHelpers";
import { buildLabOrderLookupMaps, findLabOrderO1 } from "../appointmentCard/labOrderLookup";
import { resolveScheduleLabBadgeDisplay } from "../appointmentCardModules/AppointmentProcedureBadge";
import { resolveAppointmentLabStatus } from "../clinicalBadges/labStatusResolver";
import { useLabSlaAlertsQuery } from "../../lab/exchange/useLabExchangeApi";
import { useAppStore } from "../../../store/appStore";
import type { QuickBookingSlotInfo } from "../QuickBookingDrawer";
import {
	extractToothBadge,
	getStatusTheme,
	resolveMobileAllergyBadge,
	type StatusTheme,
	type TimelineItem,
} from "./scheduleMobileAgendaTypes";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

export interface ScheduleMobileTimelineRowProps {
	item: TimelineItem;
	effectiveDateKey: string;
	selectedDoctorId: string | null;
	selectedChairId: string | null;
	dashboard: Pick<Dashboard, "patients"> & {
		readonly clinicSettings?:
			| {
					readonly staff?: Dashboard["clinicSettings"]["staff"] | undefined;
					readonly chairs?: Dashboard["clinicSettings"]["chairs"] | undefined;
			  }
			| undefined;
		readonly labOrders?: Dashboard["labOrders"] | undefined;
	};
	patientName: (patients: Patient[], id: string | null) => string;
	appointmentLabels: Record<Appointment["status"], string>;
	onSlotClick?: ((slot: QuickBookingSlotInfo) => void) | undefined;
	onSelectMobileAppt: (appt: Appointment) => void;
	onQuickStatusChange?:
		| ((appointmentId: string, status: Appointment["status"]) => void)
		| undefined;
	onOpenVisit?: ((appointment?: Appointment) => void) | undefined;
}

/**
 * ScheduleMobileTimelineRow — Canonical SSOT for Mobile Agenda Timeline Rows.
 * Conforms to Apple iOS HIG: 44x44px touch targets, Natural Thumb Zone,
 * 1-tap call button, 1-tap chair/visit/checkout actions, and 0px horizontal drift.
 */
export const ScheduleMobileTimelineRow: React.FC<
	ScheduleMobileTimelineRowProps
> = ({
	item,
	effectiveDateKey,
	selectedDoctorId,
	selectedChairId,
	dashboard,
	patientName,
	appointmentLabels,
	onSlotClick,
	onSelectMobileAppt,
	onQuickStatusChange,
	onOpenVisit,
}) => {
	if (item.type === "gap") {
		return (
			<div
				className="schedule-mobile-gap-row min-h-[44px] border border-dashed border-[var(--teal,#0d9488)]/40 hover:border-[var(--teal,#0d9488)] rounded-xl p-3 flex items-center justify-between cursor-pointer transition-all active:scale-[0.99] select-none"
				onClick={() => {
					if (onSlotClick) {
						onSlotClick({
							dateKey: effectiveDateKey,
							startsAt: item.startsAt,
							endsAt: item.endsAt,
							doctorUserId: selectedDoctorId || null,
							chairId: selectedChairId || null,
							durationMinutes: item.durationMinutes,
						});
					}
				}}
				role="button"
				tabIndex={0}
				aria-label={`Свободное окно: ${item.durationMinutes} мин с ${item.startsAtLocal} до ${item.endsAtLocal}`}
			>
				<div className="flex items-center gap-2 text-xs font-semibold text-[var(--muted)]">
					<Clock size={14} className="text-[var(--teal,#0d9488)] shrink-0" />
					<span>
						Свободно ({item.durationMinutes} мин) · <span className="whitespace-nowrap">{item.startsAtLocal}–{item.endsAtLocal}</span>
					</span>
				</div>
				<span className="text-[var(--teal,#0d9488)] font-bold text-xs flex items-center gap-1 min-h-[44px] min-w-[44px] items-center justify-center">
					<Plus size={15} /> Записать
				</span>
			</div>
		);
	}

	const appt = item.appointment;
	const pat = dashboard?.patients?.find((p) => p.id === appt.patientId);
	const fullPatientName = patientName(
		dashboard?.patients ?? [],
		appt.patientId,
	);
	const pName = (() => {
		const formatted = formatPatientDisplayFio(fullPatientName);
		if (formatted.length > 18 && fullPatientName.trim().split(/\s+/).length >= 3) {
			return formatDoctorShortName(fullPatientName);
		}
		return formatted;
	})();
	const doc = dashboard?.clinicSettings?.staff?.find(
		(s) => s.id === appt.doctorUserId,
	);
	const chair = dashboard?.clinicSettings?.chairs?.find(
		(c) => c.id === appt.chairId,
	);
	const statusTheme: StatusTheme = getStatusTheme(
		appt.status,
		appointmentLabels,
	);
	const toothBadge = extractToothBadge(appt);
	const allergyText = resolveMobileAllergyBadge(appt, pat);
	const labOrdersRaw =
		"labOrders" in dashboard && Array.isArray(dashboard.labOrders)
			? dashboard.labOrders
			: undefined;
	const labLookup = React.useMemo(
		() => buildLabOrderLookupMaps(labOrdersRaw),
		[labOrdersRaw],
	);
	const matchedLabOrder = findLabOrderO1(labLookup, appt.id, undefined, appt.patientId);
	const labStatusInfo = resolveAppointmentLabStatus(appt, matchedLabOrder);
	const slaAlertsQuery = useLabSlaAlertsQuery(24, Boolean(appt.patientId));
	const matchedSlaAlert = React.useMemo(() => {
		const alerts = slaAlertsQuery.data?.alerts;
		if (!alerts || alerts.length === 0) return null;
		return (
			alerts.find(
				(alert) =>
					alert.appointmentId === appt.id ||
					(matchedLabOrder?.id && alert.labOrderId === matchedLabOrder.id),
			) ?? null
		);
	}, [appt.id, matchedLabOrder?.id, slaAlertsQuery.data?.alerts]);
	const labBadge = resolveScheduleLabBadgeDisplay(labStatusInfo, matchedSlaAlert);
	const rawBal = pat?.balanceRub;
	const balance =
		typeof rawBal === "number" && Number.isFinite(rawBal)
			? rawBal
			: null;
	let patientPhone: string | null = pat?.phone ?? null;
	if (!patientPhone && "patientPhone" in appt) {
		const candidatePhone = Reflect.get(appt, "patientPhone");
		if (typeof candidatePhone === "string") {
			patientPhone = candidatePhone;
		}
	}

	const handleStartTreatment = async (e: React.MouseEvent) => {
		e.stopPropagation();
		if (onQuickStatusChange) onQuickStatusChange(appt.id, "in_treatment");
		await openVisitWithBackendSync(
			appt,
			pat,
			onOpenVisit ? () => onOpenVisit(appt) : undefined,
		);
		showToast(`Пациент «${pName}» в кресле: открыта медкарта`, "success");
	};

	const handleOpenActiveVisit = async (e: React.MouseEvent) => {
		e.stopPropagation();
		await openVisitWithBackendSync(
			appt,
			pat,
			onOpenVisit ? () => onOpenVisit(appt) : undefined,
		);
	};

	const handleOpenCheckout = (e: React.MouseEvent) => {
		e.stopPropagation();
		const pid = pat?.id || appt.patientId;
		if (pid) usePatientStore.getState().setSelectedPatientId(pid);
		emitClinicEvent("cashbox:open", { mode: "checkout", patientId: pid, patientName: pName });
	};

	return (
		<div className="schedule-mobile-appt-row flex gap-2 items-start w-full min-w-0 max-w-full">
			{/* Left Time Column (Prominent 09:30 - 10:30) */}
			<div className="schedule-mobile-time-col flex flex-col items-center justify-start shrink-0 w-12 pt-1 font-mono">
				<span className="text-[13px] font-bold text-[var(--ink)] leading-snug">
					{item.startsAtLocal}
				</span>
				<span className="text-[11px] font-medium text-[var(--muted)] mt-0.5 opacity-75 leading-snug">
					{item.endsAtLocal}
				</span>
			</div>

			{/* Main Visit Card */}
			<div
				className="schedule-mobile-card flex-1 min-w-0 bg-[var(--paper)] border border-[var(--line)] rounded-2xl p-2.5 relative overflow-hidden shadow-xs cursor-pointer active:scale-[0.99] transition-all"
				data-testid="schedule-mobile-appt-card"
				onClick={() => onSelectMobileAppt(appt)}
				role="button"
				tabIndex={0}
				aria-label={`Приём: ${fullPatientName}, ${item.startsAtLocal}, статус: ${statusTheme.label}`}
			>
				{/* 3px Status Stripe */}
				<div
					className={`schedule-mobile-status-stripe absolute top-0 left-0 bottom-0 w-[3px] ${statusTheme.stripe} rounded-l-2xl`}
				/>

				<div
					className="schedule-mobile-card-content flex flex-col gap-1.5 pl-1.5 min-w-0 flex-1"
					data-testid={`appointment-card-clickable-${appt.id}`}
				>
					{/* Header: Patient Name + Tooth Badge + Status Badge */}
					<div className="schedule-mobile-card-header flex items-start justify-between gap-1.5 min-w-0">
						<div className="flex items-center gap-1.5 min-w-0 flex-1 flex-wrap">
							<span
								className="text-[14px] font-bold text-[var(--ink)] break-words leading-tight"
								title={fullPatientName}
							>
								{pName}
							</span>
							{toothBadge && (
								<span className="schedule-mobile-tooth-badge px-1.5 py-0.5 rounded text-[11px] font-mono font-bold bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink)] shrink-0">
									{toothBadge}
								</span>
							)}
						</div>

						<div className="flex items-center gap-1 shrink-0 pt-0.5">
							<span
								className={`schedule-mobile-status-badge text-[11px] font-bold px-2 py-0.5 rounded-lg ${statusTheme.badgeBg} whitespace-nowrap`}
							>
								{statusTheme.label}
							</span>
							<ChevronRightIcon
								size={15}
								className="text-[var(--muted)] opacity-60 shrink-0"
							/>
						</div>
					</div>

					{/* Procedure / Reason */}
					<div className="text-[12px] text-[var(--muted)] font-normal line-clamp-2 min-w-0">
						{appt.reason || "Первичный осмотр / консультация"}
					</div>

					{/* Meta Chips: Doctor, Chair, Balance, Allergy (Full Width, Zero Clipping) */}
					<div className="flex items-center gap-2 text-[11px] text-[var(--muted)] min-w-0 w-full flex-wrap pt-0.5">
						{doc && (
							<span className="flex items-center gap-1 shrink-0">
								<User size={11} className="shrink-0 text-[var(--teal,#0d9488)]" />
								<span className="font-medium text-[var(--ink)]">{formatDoctorShortName(doc.fullName)}</span>
							</span>
						)}
						{chair && (
							<span className="flex items-center gap-1 shrink-0">
								<Armchair size={11} className="shrink-0 text-[var(--muted)]" />
								<span>{chair.name.replace(/\s*\([^)]*\)/g, "")}</span>
							</span>
						)}
						{balance !== null && balance !== 0 && (
							<span
								className={`font-mono font-bold text-[10px] px-1.5 py-0.5 rounded shrink-0 ${
									balance > 0
										? "text-[var(--success-ink)] bg-[var(--success-soft)] border border-[var(--success-line,var(--line))]"
										: "text-[var(--danger-ink)] bg-[var(--danger-soft)] border border-[var(--danger-line,var(--line))]"
								}`}
							>
								{balance > 0 ? `+${balance.toLocaleString("ru-RU")} ₽` : `${balance.toLocaleString("ru-RU")} ₽`}
							</span>
						)}
						{allergyText && (
							<span className="flex items-center gap-0.5 text-rose-600 dark:text-rose-400 font-bold text-[10px] shrink-0">
								<AlertTriangle size={10} /> {allergyText}
							</span>
						)}
						{labBadge && (
							<span
								className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold border max-w-full min-w-0 cursor-pointer ${labBadge.badgeClass}`}
								title={labBadge.title}
								onClick={(e) => {
									e.stopPropagation();
									useAppStore.getState().setCurrentView("lab");
									if (typeof window !== "undefined") window.location.hash = "#lab";
								}}
								data-testid={`mobile-appointment-lab-badge-${appt.id}`}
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

					{/* Footer: 1-Tap Touch Actions (Call Button + Status Transition CTA) */}
					<div className="schedule-mobile-card-footer flex items-center justify-end gap-2 pt-1.5 border-t border-[var(--line)]/50 mt-1 min-w-0 w-full">
						{patientPhone && (
							<a
								href={`tel:${patientPhone.replace(/[^\d+]/g, "")}`}
								onClick={(e) => e.stopPropagation()}
								className="min-h-[44px] min-w-[44px] w-11 h-11 shrink-0 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink)] flex items-center justify-center hover:bg-[var(--paper-hover)] active:scale-95 transition-all"
								title={`Позвонить пациенту: ${patientPhone}`}
								aria-label={`Позвонить пациенту ${pName}`}
							>
								<Phone size={15} className="text-[var(--teal,#0d9488)]" />
							</a>
						)}

						{appt.status === "in_treatment" ? (
							<button
								type="button"
								className="schedule-mobile-chair-action-btn btn-active-visit min-h-[44px] px-3.5 rounded-xl bg-[var(--paper-soft)] hover:bg-[var(--paper)] border border-[var(--line)] text-[var(--ink)] font-bold text-xs flex items-center gap-1.5 active:scale-95 transition-all"
								onClick={handleOpenActiveVisit}
								title="Открыть карту приёма"
								data-testid={`mobile-chair-btn-${appt.id}`}
							>
								<Stethoscope size={15} className="text-[var(--teal,#0d9488)]" />
								<span>В приём</span>
							</button>
						) : appt.status === "completed" ? (
							<button
								type="button"
								className="schedule-mobile-chair-action-btn btn-pay min-h-[44px] px-3.5 rounded-xl bg-[var(--success-soft)] border border-[var(--success-line,var(--line))] text-[var(--success-ink)] font-semibold text-xs flex items-center gap-1.5 active:scale-95 transition-all"
								onClick={handleOpenCheckout}
								title="Принять оплату / Касса"
								data-testid={`mobile-pay-btn-${appt.id}`}
							>
								<CreditCard size={15} />
								<span>Чек</span>
							</button>
						) : (
							<button
								type="button"
								className="schedule-mobile-chair-action-btn btn-chair min-h-[44px] px-3.5 rounded-xl bg-[var(--paper-soft)] hover:bg-[var(--paper)] border border-[var(--line)] text-[var(--ink)] font-semibold text-xs flex items-center gap-1.5 active:scale-95 transition-all"
								onClick={handleStartTreatment}
								title="Пациент в кресле (Начать приём)"
								data-testid={`mobile-chair-btn-${appt.id}`}
							>
								<Stethoscope size={15} className="text-[var(--teal,#0d9488)]" />
								<span>В кресло</span>
							</button>
						)}
					</div>
				</div>
			</div>
		</div>
	);
};
