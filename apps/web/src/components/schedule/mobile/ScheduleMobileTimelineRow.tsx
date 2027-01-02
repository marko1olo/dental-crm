import { sanitizeTelHref, type Appointment, type Dashboard, type LabSlaAlertDto, type Patient } from "@dental/shared";
import {
	AlertTriangle,
	Check,
	ChevronRight as ChevronRightIcon,
	Clock,
	CreditCard,
	Phone,
	Plus,
	Stethoscope,
	User,
	UserCheck,
} from "lucide-react";
import React from "react";
import { playIntercomChime } from "../../../lib/intercomSound";
import { usePatientStore } from "../../../store/patientStore";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { openVisitWithBackendSync } from "../appointmentCardActions/visitSyncHelper";
import {
	formatDoctorShortName,
	formatPatientDisplayFio,
	formatProcedureAndTeethDisplay,
	getCanonicalScheduleQuickAction,
} from "../appointmentCardHelpers";
import { formatMinutesForHumans } from "../scheduleDayGrouping";
import {
	buildLabOrderLookupMaps,
	findLabOrderO1,
	type LabOrderLookupMaps,
} from "../appointmentCard/labOrderLookup";
import { resolveScheduleLabBadgeDisplay } from "../appointmentCardModules/AppointmentProcedureBadge";
import {
	AppointmentAdvanceChip,
	AppointmentAllergyChip,
	AppointmentCardChip,
	AppointmentDebtChip,
} from "../appointmentCardModules/AppointmentCardChips";
import { resolveAppointmentLabStatus } from "../clinicalBadges/labStatusResolver";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { useAppStore } from "../../../store/appStore";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import type { QuickBookingSlotInfo } from "../QuickBookingDrawer";
import {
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
		| ((appointmentId: string, status: Appointment["status"]) => void | Promise<unknown>)
		| undefined;
	onOpenVisit?: ((appointment?: Appointment) => void) | undefined;
	labOrderLookup?: LabOrderLookupMaps | undefined;
	matchedSlaAlert?: LabSlaAlertDto | null | undefined;
	showLabBadges?: boolean | undefined;
	isSoloDoctor?: boolean | undefined;
	timezone?: string | null | undefined;
}

/**
 * ScheduleMobileTimelineRow — Canonical SSOT for Mobile Agenda Timeline Rows.
 * Conforms to Apple iOS HIG: 44x44px touch targets, Natural Thumb Zone,
 * 1-tap call button, 1-tap chair/visit/checkout actions, and 0px horizontal drift.
 */
export const ScheduleMobileTimelineRow: React.FC<
	ScheduleMobileTimelineRowProps
> = React.memo(function ScheduleMobileTimelineRow({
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
	labOrderLookup,
	matchedSlaAlert = null,
	showLabBadges = true,
	isSoloDoctor = false,
	timezone,
}) {
	const activeClinicId =
		useAppStore((s) => s.activeClinicId) ?? useAppStore.getState().activeClinicId;
	const effectiveClinicTimezone = useEffectiveClinicTimezone(
		timezone ??
			(activeClinicId && activeClinicId !== "all"
				? undefined
				: (dashboard.clinicSettings && "profile" in dashboard.clinicSettings
						? dashboard.clinicSettings.profile?.timezone
						: undefined)),
	);
	if (item.type === "gap") {
		const triggerGapBooking = () => {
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
		};
		return (
			<div
				className="schedule-mobile-scroll-item schedule-mobile-gap-row min-h-[44px] h-11 border border-dashed border-[var(--teal)]/40 hover:border-[var(--teal)] rounded-xl px-3 py-0 flex items-center justify-between gap-2 cursor-pointer transition-all active:scale-[0.99] select-none"
				onClick={triggerGapBooking}
				onKeyDown={(e) => {
					if (e.key === "Enter" || e.key === " ") {
						e.preventDefault();
						triggerGapBooking();
					}
				}}
				role="button"
				tabIndex={0}
				aria-label={`Свободно ${item.durationMinutes} мин, ${item.startsAtLocal}–${item.endsAtLocal}`}
			>
				<div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--muted)] min-w-0 truncate">
					<Clock size={13} className="text-[var(--teal-text)] shrink-0" />
					<span className="truncate">
						Свободно {formatMinutesForHumans(item.durationMinutes)} · <span className="font-mono whitespace-nowrap">{item.startsAtLocal}–{item.endsAtLocal}</span>
					</span>
				</div>
				<span className="text-[var(--teal-text)] font-bold text-xs flex items-center gap-1 min-h-[44px] shrink-0 whitespace-nowrap justify-center">
					<Plus size={14} /> Записать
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
			return formatDoctorShortName(fullPatientName).replace(/\.([А-ЯЁA-Z]\.)/gu, ". $1");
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
	const {
		procedureLabel: displayMobileReason,
		compactTeethBadge: toothBadge,
		fullTeethTitle,
	} = formatProcedureAndTeethDisplay(appt);
	const allergyText = resolveMobileAllergyBadge(appt, pat);
	const labOrdersRaw =
		showLabBadges && "labOrders" in dashboard && Array.isArray(dashboard.labOrders)
			? dashboard.labOrders
			: undefined;
	const resolvedLabLookup = showLabBadges
		? (labOrderLookup ?? buildLabOrderLookupMaps(labOrdersRaw))
		: undefined;
	const matchedLabOrder = resolvedLabLookup
		? findLabOrderO1(resolvedLabLookup, appt.id, undefined, undefined)
		: undefined;
	const labStatusInfo = showLabBadges
		? resolveAppointmentLabStatus(
				appt,
				matchedLabOrder,
				effectiveDateKey || (appt.startsAt ? new Date(appt.startsAt) : new Date()),
				effectiveClinicTimezone,
			)
		: null;
	const labBadge = showLabBadges
		? resolveScheduleLabBadgeDisplay(labStatusInfo, matchedSlaAlert)
		: null;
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
	const patientTelHref = sanitizeTelHref(patientPhone);

	const handleArrived = async (e: React.MouseEvent) => {
		e.stopPropagation();
		try {
			if (onQuickStatusChange) {
				const result = await onQuickStatusChange(appt.id, "arrived");
				if (result === false) {
					return;
				}
			}
			playIntercomChime("urgent");
			showToast(`Пациент «${pName}» прибыл в холл`, "info");
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Проверьте связь и попробуйте снова";
			showToast(`Не удалось отметить приход: ${msg}`, "error");
		}
	};

	const handleStartTreatment = async (e: React.MouseEvent) => {
		e.stopPropagation();
		try {
			if (onQuickStatusChange) {
				const result = await onQuickStatusChange(appt.id, "in_treatment");
				if (result === false) {
					return;
				}
			}
			await openVisitWithBackendSync(
				appt,
				pat,
				onOpenVisit ? () => onOpenVisit(appt) : undefined,
			);
			showToast(`Пациент «${pName}» в кресле: открыта медкарта`, "success");
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Проверьте связь и попробуйте снова";
			showToast(`Не удалось перевести приём в кресло: ${msg}`, "error");
		}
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

	const quickAction = getCanonicalScheduleQuickAction(appt.status, true);

	return (
		<div className="schedule-mobile-scroll-item schedule-mobile-appt-row flex w-full min-w-0 max-w-full">
			{/* Main Visit Card */}
			<article
				className="schedule-mobile-card flex-1 min-w-0 bg-[var(--paper)] border border-[var(--line)] rounded-2xl p-2 relative overflow-hidden shadow-xs cursor-pointer active:scale-[0.99] transition-all"
				data-testid="schedule-mobile-appt-card"
				onClick={() => onSelectMobileAppt(appt)}
				aria-label={`Приём: ${fullPatientName}, ${item.startsAtLocal}, статус: ${statusTheme.label}`}
			>
				{/* 3px Status Stripe */}
				<div
					className={`schedule-mobile-status-stripe absolute top-0 left-0 bottom-0 w-[3px] ${statusTheme.stripe} rounded-l-2xl`}
				/>

				<div
					className="schedule-mobile-card-content flex flex-col gap-0.5 pl-1.5 min-w-0 flex-1"
					data-testid={`appointment-card-clickable-${appt.id}`}
				>
					{/* Row 1: Single-line Time Range + Duration + Status Badge */}
					<div className="schedule-mobile-card-header flex items-center justify-between gap-2 min-w-0">
						<div className="flex items-center gap-1.5 min-w-0">
							<span className="schedule-mobile-time-col font-sans text-[13px] font-semibold text-[var(--primary-text)] whitespace-nowrap tabular-nums">
								{item.startsAtLocal}–{item.endsAtLocal}
							</span>
							<span className="text-[11px] font-sans tabular-nums text-[var(--ink-muted)] whitespace-nowrap">
								· {formatMinutesForHumans(item.durationMinutes)}
							</span>
						</div>

						<div className="flex items-center shrink-0">
							<span
								className={`schedule-mobile-status-badge text-[11px] font-semibold px-2 py-0.5 rounded-lg ${statusTheme.badgeBg} whitespace-nowrap`}
							>
								{statusTheme.label}
							</span>
						</div>
					</div>

					{/* Row 2: Full Patient Name (100% width, zero clipping) + Tooth Badge + Card Navigation Chevron */}
					<div className="schedule-mobile-card-row flex items-center justify-between gap-2 min-w-0">
						<div className="flex items-center gap-1.5 min-w-0 flex-wrap flex-1">
							<span
								className="text-[15px] font-bold text-[var(--ink)] break-words leading-snug"
								title={fullPatientName}
							>
								{pName}
							</span>
							{toothBadge && (
								<AppointmentCardChip
									tone="neutral"
									tabularNums
									title={fullTeethTitle}
									className="schedule-mobile-tooth-badge border-0"
								>
									{toothBadge}
								</AppointmentCardChip>
							)}
						</div>
						<ChevronRightIcon
							size={16}
							aria-hidden="true"
							className="text-[var(--ink-muted)] opacity-70 shrink-0"
						/>
					</div>

					{/* Procedure / Reason */}
					{displayMobileReason && (
						<div className="schedule-mobile-card-row schedule-mobile-procedure-text min-w-0">
							{displayMobileReason}
						</div>
					)}

					{/* Clinical Alerts (only rendered when allergy, balance, or lab order exists — 0px noise for 99% normal visits) */}
					{((balance !== null && balance !== 0) || Boolean(allergyText) || Boolean(labBadge)) && (
						<div className="flex items-center gap-1.5 text-[11px] text-[var(--muted)] min-w-0 w-full flex-wrap pt-0.5">
							{allergyText && (
								<AppointmentAllergyChip allergyAlert={allergyText} appointmentId={appt.id} />
							)}
							{balance !== null && balance > 0 && (
								<AppointmentAdvanceChip balanceRub={balance} appointmentId={appt.id} />
							)}
							{balance !== null && balance < 0 && (
								<AppointmentDebtChip balanceRub={balance} appointmentId={appt.id} />
							)}
							{labBadge && (
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									className={`min-h-[44px] md:min-h-[24px] md:h-6 gap-1 px-2.5 md:px-1.5 rounded-lg md:rounded-md text-[11px] leading-none font-medium border max-w-full min-w-0 cursor-pointer no-underline ${labBadge.badgeClass}`}
									title={labBadge.title}
									onClick={(e) => {
										e.stopPropagation();
										useAppStore.getState().setCurrentView("lab");
										navigateClinicHash({
											view: "lab",
											...(appt.patientId ? { patientId: appt.patientId } : {}),
											preserveParams: true,
										});
									}}
									data-testid={`mobile-appointment-lab-badge-${appt.id}`}
								>
									{labBadge.icon === "alert" ? (
										<AlertTriangle size={12} className="shrink-0" />
									) : labBadge.icon === "check" ? (
										<Check size={12} className="shrink-0 stroke-[3]" />
									) : (
										<Clock size={12} className="shrink-0" />
									)}
									<span>{labBadge.label}</span>
								</DenteButton>
							)}
						</div>
					)}

					{/* Footer: Doctor · Chair on left | 1-Tap Call + Action CTA on right (0px wasted blank bar) */}
					<div className="schedule-mobile-card-footer flex items-center justify-between gap-2 pt-1 border-t border-[var(--line)]/50 min-w-0 w-full flex-nowrap">
						<div className="flex items-center gap-1 min-w-0 flex-1 text-[11.5px] leading-tight truncate">
							{!isSoloDoctor && doc && (
								<span className="inline-flex items-center gap-1 font-medium text-[var(--ink)] truncate">
									<User size={11} className="shrink-0 text-[var(--teal-text)]" />
									<span className="truncate">{formatDoctorShortName(doc.fullName).replace(/\.([А-ЯЁA-Z]\.)/gu, ". $1")}</span>
								</span>
							)}
							{!isSoloDoctor && chair && (
								<span className="text-[var(--muted)] truncate">
									{doc ? " · " : ""}
									{chair.name.replace(/\s*\([^)]*\)/g, "")}
								</span>
							)}
						</div>

						<div className="flex items-center gap-1.5 shrink-0">
							{patientTelHref && (
								<a
									href={patientTelHref}
									onClick={(e) => e.stopPropagation()}
									className="min-h-[44px] min-w-[44px] w-11 h-11 shrink-0 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink)] flex items-center justify-center hover:bg-[var(--paper-hover)] active:scale-95 transition-all"
									title={`Позвонить пациенту: ${patientPhone}`}
									aria-label={`Позвонить пациенту ${pName}`}
								>
									<Phone size={15} className="text-[var(--teal-text)]" />
								</a>
							)}

							{quickAction.kind === "arrived" ? (
								<DenteButton
									variant="secondary"
									size="sm"
									className="schedule-mobile-chair-action-btn btn-chair"
									onClick={handleArrived}
									title={quickAction.title}
									data-testid={`mobile-chair-btn-${appt.id}`}
									leftIcon={<UserCheck />}
								>
									{quickAction.label}
								</DenteButton>
							) : quickAction.kind === "start_visit" ? (
								<DenteButton
									variant="secondary"
									size="sm"
									className="schedule-mobile-chair-action-btn btn-chair"
									onClick={handleStartTreatment}
									title={quickAction.title}
									data-testid={`mobile-chair-btn-${appt.id}`}
									leftIcon={<Stethoscope />}
								>
									{quickAction.label}
								</DenteButton>
							) : quickAction.kind === "visit" ? (
								<DenteButton
									variant="secondary"
									size="sm"
									className="schedule-mobile-chair-action-btn btn-active-visit"
									onClick={handleOpenActiveVisit}
									title={quickAction.title}
									data-testid={`mobile-chair-btn-${appt.id}`}
									leftIcon={<Stethoscope />}
								>
									{quickAction.label}
								</DenteButton>
							) : quickAction.kind === "pay" ? (
								<DenteButton
									variant="secondary"
									size="sm"
									className="schedule-mobile-chair-action-btn btn-pay bg-[var(--success-soft)] border-[var(--success-line)] text-[var(--success-ink)]"
									onClick={handleOpenCheckout}
									title={quickAction.title}
									data-testid={`mobile-pay-btn-${appt.id}`}
									leftIcon={<CreditCard />}
								>
									{quickAction.label}
								</DenteButton>
							) : null}
						</div>
					</div>
				</div>
			</article>
		</div>
	);
});
