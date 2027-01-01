/**
 * chairDoctorOccupancyTally.ts — Fast daily chair and doctor occupancy statistics and revenue tally.
 */

import { kopecksToRubles, rublesToKopecks, type Appointment } from "@dental/shared";
import { formatDateIsoInTimeZone, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import type {
	ChairDailyOccupancyStats,
	DailyScheduleTallySummary,
	DoctorDailyOccupancyStats,
} from "./freeSlotsTypes";

export interface TallyInvoiceInput {
	readonly appointmentId?: string | null | undefined;
	readonly totalKopecks?: bigint | number | null | undefined;
	readonly amountKopecks?: bigint | number | null | undefined;
	readonly totalRub?: number | null | undefined;
	readonly amountRub?: number | null | undefined;
	readonly status?: string | null | undefined;
}

const YMD_DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

function resolveInvoiceAmountKopecks(inv: TallyInvoiceInput): bigint {
	const rawKop = inv.totalKopecks ?? inv.amountKopecks;
	if (typeof rawKop === "bigint") return rawKop;
	if (typeof rawKop === "number" && Number.isFinite(rawKop)) return BigInt(Math.round(rawKop));
	const rawRub = inv.totalRub ?? inv.amountRub;
	if (typeof rawRub === "number" && Number.isFinite(rawRub)) return BigInt(rublesToKopecks(rawRub));
	return 0n;
}

function resolveAppointmentDateKeyInTz(rawStartsAt: string, resolvedTz: string): string {
	const trimmed = rawStartsAt.trim();
	if (!trimmed) return "";
	if (YMD_DATE_ONLY_RE.test(trimmed)) return trimmed;
	const parsed = new Date(trimmed);
	if (Number.isNaN(parsed.getTime())) return "";
	return formatDateIsoInTimeZone(parsed, resolvedTz);
}

export function calculateDailyChairDoctorTally(params: {
	dateKey: string;
	appointments: readonly Appointment[];
	chairs: readonly { id: string; name: string; active?: boolean | undefined }[];
	doctors?: readonly { id: string; fullName?: string | undefined; name?: string | undefined }[] | undefined;
	invoices?: readonly TallyInvoiceInput[] | undefined;
	clinicTimezone?: string | null | undefined;
	clinicStartHour?: number | undefined;
	clinicEndHour?: number | undefined;
}): DailyScheduleTallySummary {
	const {
		dateKey,
		appointments,
		chairs,
		doctors = [],
		invoices = [],
		clinicTimezone,
		clinicStartHour = 9,
		clinicEndHour = 20,
	} = params;

	const resolvedTz = resolveClinicTimeZone(clinicTimezone);
	const activeChairs = chairs.filter((c) => c.active !== false);
	const totalOperatingHours = Math.max(1, clinicEndHour - clinicStartHour);
	const maxChairCapacityMinutes = totalOperatingHours * 60;
	const totalClinicCapacityMinutes = Math.max(1, activeChairs.length * maxChairCapacityMinutes);

	const dayAppts = appointments.filter((a) => {
		const rawDate = typeof a.startsAt === "string" ? a.startsAt : "";
		const apptDate = resolveAppointmentDateKeyInTz(rawDate, resolvedTz);
		return apptDate === dateKey && a.status !== "cancelled" && a.status !== "no_show";
	});

	const invoiceRevenueKopByAppt = new Map<string, bigint>();
	for (const inv of invoices) {
		if (inv.appointmentId && inv.status !== "voided" && inv.status !== "cancelled") {
			const currentKop = invoiceRevenueKopByAppt.get(inv.appointmentId) ?? 0n;
			invoiceRevenueKopByAppt.set(inv.appointmentId, currentKop + resolveInvoiceAmountKopecks(inv));
		}
	}

	let totalAppointmentsCount = 0;
	let totalDurationMinutes = 0;
	let totalRevenueKop = 0n;

	const doctorsMap = new Map<string, (typeof doctors)[number]>();
	for (const doc of doctors) {
		if (doc.id) doctorsMap.set(doc.id, doc);
	}

	const apptsByChair = new Map<string, typeof dayAppts>();
	for (const a of dayAppts) {
		const cId = a.chairId || "";
		let list = apptsByChair.get(cId);
		if (!list) {
			list = [];
			apptsByChair.set(cId, list);
		}
		list.push(a);
	}

	const chairStats: ChairDailyOccupancyStats[] = activeChairs.map((chair) => {
		const chairAppts = apptsByChair.get(chair.id) || [];
		let chairDurationMin = 0;
		let chairRevenueKop = 0n;
		let completedCount = 0;
		const docIdSet = new Set<string>();

		for (const a of chairAppts) {
			const sMs = new Date(a.startsAt).getTime();
			const eMs = a.endsAt && !Number.isNaN(new Date(a.endsAt).getTime()) ? new Date(a.endsAt).getTime() : sMs + 30 * 60000;
			const durMin = Math.max(0, Math.round((eMs - sMs) / 60000));
			chairDurationMin += durMin;
			if (a.doctorUserId) docIdSet.add(a.doctorUserId);
			if (a.status === "completed") completedCount++;
			const invKop = invoiceRevenueKopByAppt.get(a.id);
			if (invKop !== undefined) chairRevenueKop += invKop;
		}

		totalAppointmentsCount += chairAppts.length;
		totalDurationMinutes += chairDurationMin;
		totalRevenueKop += chairRevenueKop;

		return {
			chairId: chair.id,
			chairName: chair.name,
			appointmentsCount: chairAppts.length,
			completedCount,
			totalDurationMinutes: chairDurationMin,
			occupancyPercent: Math.min(100, Math.round((chairDurationMin / maxChairCapacityMinutes) * 100)),
			totalRevenueRub: kopecksToRubles(chairRevenueKop),
			activeDoctorIds: Array.from(docIdSet),
			activeDoctorNames: Array.from(docIdSet).map((dId) => doctorsMap.get(dId)?.fullName || doctorsMap.get(dId)?.name || dId),
		};
	});

	const doctorStatsMap = new Map<string, { count: number; durMin: number; revenueKop: bigint; chairs: Set<string> }>();
	for (const a of dayAppts) {
		const dId = a.doctorUserId || "unassigned";
		const current = doctorStatsMap.get(dId) || { count: 0, durMin: 0, revenueKop: 0n, chairs: new Set() };
		const sMs = new Date(a.startsAt).getTime();
		const eMs = a.endsAt && !Number.isNaN(new Date(a.endsAt).getTime()) ? new Date(a.endsAt).getTime() : sMs + 30 * 60000;
		const durMin = Math.max(0, Math.round((eMs - sMs) / 60000));
		current.count++;
		current.durMin += durMin;
		if (a.chairId) current.chairs.add(a.chairId);
		const invKop = invoiceRevenueKopByAppt.get(a.id);
		if (invKop !== undefined) current.revenueKop += invKop;
		doctorStatsMap.set(dId, current);
	}

	const doctorStats: DoctorDailyOccupancyStats[] = Array.from(doctorStatsMap.entries()).map(([dId, data]) => ({
		doctorId: dId,
		doctorName: doctorsMap.get(dId)?.fullName || doctorsMap.get(dId)?.name || (dId === "unassigned" ? "Не назначен" : dId),
		appointmentsCount: data.count,
		totalDurationMinutes: data.durMin,
		occupancyPercent: Math.min(100, Math.round((data.durMin / maxChairCapacityMinutes) * 100)),
		totalRevenueRub: kopecksToRubles(data.revenueKop),
		chairsUsed: Array.from(data.chairs),
	}));

	return {
		date: dateKey,
		totalAppointmentsCount,
		totalDurationMinutes,
		totalClinicCapacityMinutes,
		clinicOccupancyPercent: Math.min(100, Math.round((totalDurationMinutes / totalClinicCapacityMinutes) * 100)),
		clinicWorkdayLabel: `${String(clinicStartHour).padStart(2, "0")}:00–${String(clinicEndHour).padStart(2, "0")}:00`,
		totalRevenueRub: kopecksToRubles(totalRevenueKop),
		chairs: chairStats,
		doctors: doctorStats,
	};
}
