import type { RecallCycleType } from "./recallCycleTypes";
import { addCalendarMonthsSafe, addWeeksSafe, formatIsoDateOnly, toRecallCalendarYmd } from "./recallDateMath";

export function calculateHygieneRecallDate(
	lastVisitDate: Date | string,
	isPeriodontalRisk = false,
	customMonths?: number | undefined,
	clinicTimezone?: string | null | undefined,
): { nextDueDate: Date; formattedDueDate: string; intervalMonths: number; cycleType: RecallCycleType } {
	const cycleType: RecallCycleType = isPeriodontalRisk ? "periodontal_maintenance" : "standard_prophylaxis";
	const defaultInterval = isPeriodontalRisk ? 3 : 6;
	const intervalMonths = customMonths && customMonths > 0 ? customMonths : defaultInterval;
	const nextDueDate = addCalendarMonthsSafe(lastVisitDate, intervalMonths, clinicTimezone);
	return { nextDueDate, formattedDueDate: formatIsoDateOnly(nextDueDate, clinicTimezone), intervalMonths, cycleType };
}

export function calculateImplantRecallMilestones(
	surgeryDate: Date | string,
	referenceDate: Date | string = new Date(),
	clinicTimezone?: string | null | undefined,
): {
	milestones: readonly { month: number; dueDate: Date; formattedDueDate: string; isPassed: boolean; isCurrent: boolean }[];
	nextMilestoneMonth: number;
	nextDueDate: Date;
	formattedNextDueDate: string;
} {
	const milestoneMonths = [1, 3, 6, 12] as const;
	const refIso = toRecallCalendarYmd(referenceDate, clinicTimezone) ?? formatIsoDateOnly(new Date(), clinicTimezone);

	let foundNext = false;
	let nextMilestoneMonth = 12;
	let nextDueDate = addCalendarMonthsSafe(surgeryDate, 12, clinicTimezone);

	const milestones = milestoneMonths.map((m) => {
		const dueDate = addCalendarMonthsSafe(surgeryDate, m, clinicTimezone);
		const formatted = formatIsoDateOnly(dueDate, clinicTimezone);
		const isPassed = formatted < refIso;
		let isCurrent = false;

		if (!isPassed && !foundNext) {
			foundNext = true;
			nextMilestoneMonth = m;
			nextDueDate = dueDate;
			isCurrent = true;
		}

		return { month: m, dueDate, formattedDueDate: formatted, isPassed, isCurrent };
	});

	if (!foundNext) {
		nextMilestoneMonth = 24;
		nextDueDate = addCalendarMonthsSafe(surgeryDate, 24, clinicTimezone);
	}

	return { milestones, nextMilestoneMonth, nextDueDate, formattedNextDueDate: formatIsoDateOnly(nextDueDate, clinicTimezone) };
}

export function calculateOrthoRecallDate(
	lastAdjustmentDate: Date | string,
	deviceType: "braces" | "aligners" | "retainer",
	customWeeksOrMonths?: number | undefined,
	clinicTimezone?: string | null | undefined,
): { nextDueDate: Date; formattedDueDate: string; intervalDescription: string; cycleType: RecallCycleType } {
	if (deviceType === "braces") {
		const weeks = customWeeksOrMonths && customWeeksOrMonths > 0 ? customWeeksOrMonths : 4;
		const nextDueDate = addWeeksSafe(lastAdjustmentDate, weeks, clinicTimezone);
		return { nextDueDate, formattedDueDate: formatIsoDateOnly(nextDueDate, clinicTimezone), intervalDescription: `${weeks} нед. (${weeks * 7} дн.)`, cycleType: "orthodontic_braces" };
	}
	if (deviceType === "aligners") {
		const weeks = customWeeksOrMonths && customWeeksOrMonths > 0 ? customWeeksOrMonths : 6;
		const nextDueDate = addWeeksSafe(lastAdjustmentDate, weeks, clinicTimezone);
		return { nextDueDate, formattedDueDate: formatIsoDateOnly(nextDueDate, clinicTimezone), intervalDescription: `${weeks} нед. (${weeks * 7} дн.)`, cycleType: "orthodontic_aligners" };
	}
	const months = customWeeksOrMonths && customWeeksOrMonths > 0 ? customWeeksOrMonths : 3;
	const nextDueDate = addCalendarMonthsSafe(lastAdjustmentDate, months, clinicTimezone);
	return { nextDueDate, formattedDueDate: formatIsoDateOnly(nextDueDate, clinicTimezone), intervalDescription: `${months} мес.`, cycleType: "orthodontic_retention" };
}

export function calculatePediatricRecallDate(
	lastVisitDate: Date | string,
	isHighRisk = true,
	customMonths?: number | undefined,
	clinicTimezone?: string | null | undefined,
): { nextDueDate: Date; formattedDueDate: string; intervalMonths: number; cycleType: RecallCycleType } {
	const defaultInterval = isHighRisk ? 3 : 6;
	const intervalMonths = customMonths && customMonths > 0 ? customMonths : defaultInterval;
	const nextDueDate = addCalendarMonthsSafe(lastVisitDate, intervalMonths, clinicTimezone);
	return { nextDueDate, formattedDueDate: formatIsoDateOnly(nextDueDate, clinicTimezone), intervalMonths, cycleType: "pediatric_fluoridation" };
}
