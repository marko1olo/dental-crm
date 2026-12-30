import { Calendar, Clock, X, Zap } from "lucide-react";
import React from "react";
import { DenteButton } from "../ui/DenteButton";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import {
	extractWallTimePartsInTimeZone,
	shiftCalendarDay,
	todayDateKeyInTimeZone,
	wallClockToUtcInTimeZone,
	type Appointment,
} from "@dental/shared";
import { findNearestAvailableSlot, type ResourceCollisionOptions } from "../../utils/scheduleCollisionUtils";

export type QuickSlotType = "today_urgent" | "today_standard" | "tomorrow" | "today_cito";

export interface QuickBookingDashboardLike {
	todayIso?: string | undefined;
	appointments?: readonly Appointment[] | Appointment[] | undefined;
	clinicSettings?: {
		profile?: { timezone?: string | undefined } | undefined;
		staff?: ResourceCollisionOptions["staff"] | undefined;
		chairs?: ResourceCollisionOptions["chairs"] | undefined;
	} | undefined;
}

export interface QuickSlotOption {
	type: QuickSlotType;
	title: string;
	subtitle: string;
	time: string;
	badgeClass: string;
	buttonClass: string;
}

export const QUICK_SLOT_PRESETS: QuickSlotOption[] = [
	{
		type: "today_urgent",
		title: "Сегодня 10:00",
		subtitle: "Острая боль",
		time: "10:00",
		badgeClass: "text-[var(--primary-text)]",
		buttonClass:
			"bg-[var(--paper-soft)] hover:bg-[var(--paper)] border border-[var(--line)] hover:border-[var(--primary)] text-[var(--ink)]",
	},
	{
		type: "today_standard",
		title: "Сегодня 14:30",
		subtitle: "Консультация",
		time: "14:30",
		badgeClass: "text-[var(--primary-text)]",
		buttonClass:
			"bg-[var(--paper-soft)] hover:bg-[var(--paper)] border border-[var(--line)] hover:border-[var(--primary)] text-[var(--ink)]",
	},
	{
		type: "tomorrow",
		title: "Завтра 11:00",
		subtitle: "Плановый",
		time: "11:00",
		badgeClass: "text-[var(--ink-muted)]",
		buttonClass:
			"bg-[var(--paper-soft)] hover:bg-[var(--paper)] border border-[var(--line)] hover:border-[var(--primary)] text-[var(--ink)]",
	},
];

export function computeQuickBookingSlots(
	dashboard: QuickBookingDashboardLike | null | undefined,
	resolvedPatientId?: string | null | undefined,
): {
	slots: QuickSlotOption[];
	getSlotInterval: (slotType: QuickSlotType) => { startsAt: string; endsAt: string };
} {
	const clinicTz = dashboard?.clinicSettings?.profile?.timezone || DEFAULT_CLINIC_TIMEZONE;
	const todayIso = dashboard?.todayIso || todayDateKeyInTimeZone(clinicTz);
	const appointments = dashboard?.appointments || [];
	const activeStaff = dashboard?.clinicSettings?.staff?.filter((s) => s.active && (s.role === "doctor" || s.role === "owner")) || [];
	const defaultDoctorId = activeStaff[0]?.id || dashboard?.clinicSettings?.staff?.[0]?.id || null;
	const activeChairs = dashboard?.clinicSettings?.chairs?.filter((c) => c.active) || [];
	const defaultChairId = activeChairs[0]?.id || dashboard?.clinicSettings?.chairs?.[0]?.id || "";
	const ctx: ResourceCollisionOptions = { staff: dashboard?.clinicSettings?.staff, chairs: dashboard?.clinicSettings?.chairs };

	const now = new Date();
	const roundedNow = new Date(Math.ceil(now.getTime() / (15 * 60 * 1000)) * (15 * 60 * 1000));
	const roundedNowWall = extractWallTimePartsInTimeZone(roundedNow, clinicTz);

	// 1. Urgent slot today
	const today9am = wallClockToUtcInTimeZone(todayIso, 9, 0, clinicTz) ?? new Date(`${todayIso}T09:00:00`);
	const earliestUrgent =
		roundedNow.getTime() > today9am.getTime() && roundedNowWall?.dateKey === todayIso
			? roundedNow
			: today9am;
	const urgentStartIso = earliestUrgent.toISOString();
	const urgentEndIso = new Date(earliestUrgent.getTime() + 30 * 60 * 1000).toISOString();
	const urgentNearest = findNearestAvailableSlot(
		{ startsAt: urgentStartIso, endsAt: urgentEndIso, doctorUserId: defaultDoctorId, chairId: defaultChairId, patientId: resolvedPatientId || null },
		appointments, ctx,
	);
	const urgentInterval = { startsAt: urgentNearest ? urgentNearest.startsAt : urgentStartIso, endsAt: urgentNearest ? urgentNearest.endsAt : urgentEndIso };
	const urgentTimeDisplay = urgentNearest ? urgentNearest.timeDisplay : (extractWallTimePartsInTimeZone(earliestUrgent, clinicTz)?.hm ?? "09:00");

	// 2. Standard slot today
	const candidateStandard = new Date(roundedNow.getTime() + 60 * 60 * 1000);
	const candidateWall = extractWallTimePartsInTimeZone(candidateStandard, clinicTz);
	let standardStartIso: string;
	if (!candidateWall || candidateWall.dateKey !== todayIso || candidateWall.hours >= 20) {
		const fallback = wallClockToUtcInTimeZone(todayIso, 14, 0, clinicTz) ?? new Date(`${todayIso}T14:00:00`);
		standardStartIso = fallback.toISOString();
	} else {
		standardStartIso = candidateStandard.toISOString();
	}
	const standardEndIso = new Date(new Date(standardStartIso).getTime() + 30 * 60 * 1000).toISOString();
	const standardNearest = findNearestAvailableSlot(
		{ startsAt: standardStartIso, endsAt: standardEndIso, doctorUserId: defaultDoctorId, chairId: defaultChairId, patientId: resolvedPatientId || null },
		appointments, ctx,
	);
	const standardInterval = { startsAt: standardNearest ? standardNearest.startsAt : standardStartIso, endsAt: standardNearest ? standardNearest.endsAt : standardEndIso };
	const standardTimeDisplay = standardNearest ? standardNearest.timeDisplay : (extractWallTimePartsInTimeZone(standardStartIso, clinicTz)?.hm ?? "14:00");

	// 3. Tomorrow slot
	const tomorrowIso = shiftCalendarDay(todayIso, 1);
	const dTomorrow = wallClockToUtcInTimeZone(tomorrowIso, 10, 0, clinicTz) ?? new Date(`${tomorrowIso}T10:00:00`);
	const tomorrowStartIso = dTomorrow.toISOString();
	const tomorrowEndIso = new Date(dTomorrow.getTime() + 30 * 60 * 1000).toISOString();
	const tomorrowNearest = findNearestAvailableSlot(
		{ startsAt: tomorrowStartIso, endsAt: tomorrowEndIso, doctorUserId: defaultDoctorId, chairId: defaultChairId, patientId: resolvedPatientId || null },
		appointments, ctx,
	);
	const tomorrowInterval = { startsAt: tomorrowNearest ? tomorrowNearest.startsAt : tomorrowStartIso, endsAt: tomorrowNearest ? tomorrowNearest.endsAt : tomorrowEndIso };
	const tomorrowTimeDisplay = tomorrowNearest ? tomorrowNearest.timeDisplay : (extractWallTimePartsInTimeZone(tomorrowStartIso, clinicTz)?.hm ?? "10:00");

	const slots: QuickSlotOption[] = [
		{
			type: "today_urgent",
			title: `Сегодня ${urgentTimeDisplay}`,
			subtitle: "Острая боль",
			time: urgentTimeDisplay,
			badgeClass: "text-[var(--primary-text)]",
			buttonClass:
				"bg-[var(--paper-soft)] hover:bg-[var(--paper)] border border-[var(--line)] hover:border-[var(--primary)] text-[var(--ink)]",
		},
		{
			type: "today_standard",
			title: `Сегодня ${standardTimeDisplay}`,
			subtitle: "Консультация",
			time: standardTimeDisplay,
			badgeClass: "text-[var(--primary-text)]",
			buttonClass:
				"bg-[var(--paper-soft)] hover:bg-[var(--paper)] border border-[var(--line)] hover:border-[var(--primary)] text-[var(--ink)]",
		},
		{
			type: "tomorrow",
			title: `Завтра ${tomorrowTimeDisplay}`,
			subtitle: "Плановый",
			time: tomorrowTimeDisplay,
			badgeClass: "text-[var(--ink-muted)]",
			buttonClass:
				"bg-[var(--paper-soft)] hover:bg-[var(--paper)] border border-[var(--line)] hover:border-[var(--primary)] text-[var(--ink)]",
		},
	];

	return {
		slots,
		getSlotInterval: (slotType: QuickSlotType) => {
			if (slotType === "today_urgent" || slotType === "today_cito") return urgentInterval;
			if (slotType === "tomorrow") return tomorrowInterval;
			return standardInterval;
		},
	};
}

export interface IncomingCallQuickBookingProps {
	onSelectSlot: (slotType: QuickSlotType) => void;
	slots?: readonly QuickSlotOption[] | undefined;
	className?: string | undefined;
	onClose?: (() => void) | undefined;
}

export function IncomingCallQuickBooking({
	onSelectSlot,
	slots,
	className = "",
	onClose,
}: IncomingCallQuickBookingProps) {
	const displaySlots = slots && slots.length > 0 ? slots : QUICK_SLOT_PRESETS;
	return (
		<div
			className={`p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2 animate-in fade-in ${className}`}
			data-testid="incoming-call-quick-booking-slots"
		>
			<div className="flex items-center justify-between text-xs font-semibold text-[var(--primary-text)] mb-1">
				<div className="flex items-center gap-1.5">
					<Calendar size={13} />
					<span>Быстрая запись</span>
				</div>
				{onClose && (
					<DenteButton
						variant="ghost"
						size="sm"
						type="button"
						onClick={onClose}
						className="h-7 w-7 min-h-0 px-0 rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink)]"
						title="Закрыть выбор слотов"
						aria-label="Закрыть быструю запись"
					>
						<X size={14} />
					</DenteButton>
				)}
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
				{displaySlots.map((slot) => (
					<DenteButton
						key={slot.type}
						variant="secondary"
						size="md"
						type="button"
						onClick={() => onSelectSlot(slot.type)}
						className={`w-full h-auto min-h-[48px] p-2.5 rounded-xl border text-left flex-col items-stretch justify-between hover:scale-[1.02] active:scale-[0.98] ${slot.buttonClass}`}
						data-testid={`quick-slot-${slot.type}`}
					>
						<div className="flex items-center justify-between w-full">
							<span className={`text-[10px] font-semibold flex items-center gap-1 ${slot.badgeClass}`}>
								{slot.type === "today_urgent" ? <Zap size={11} className="text-[var(--primary-text)]" /> : <Clock size={11} />}
								<span>{slot.subtitle}</span>
							</span>
							<span className="text-[11px] font-mono font-bold">{slot.time}</span>
						</div>
						<span className="text-xs font-bold mt-1 block truncate text-[var(--ink)]">{slot.title}</span>
					</DenteButton>
				))}
			</div>
		</div>
	);
}

export default IncomingCallQuickBooking;
