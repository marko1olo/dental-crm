import {
	kopecksToRubles,
	shiftCalendarDay,
	todayDateKeyInTimeZone,
	tomorrowDateKeyInTimeZone,
} from "@dental/shared";
import { and, eq, gte, inArray, lt } from "drizzle-orm";
import { requireSafeKopecksNumber } from "../../../../core/safeJson.js";
import type { TenantDb } from "../../../../db/client.js";
import {
	appointments,
	chairs,
	patients,
	payments,
	revenueAttributionEvents,
	users,
} from "../../../../db/schema.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../../../reports/managerReports/timezone.js";
import type {
	DigestAppointmentView,
	ExecutiveEveningMetrics,
} from "./digestFormatters.pure.js";
import {
	COCKPIT_UUID_REGEX,
	formatTimeInZone,
	mustWallClockUtc,
	toBigIntKopecksSafe,
} from "./digestTimeAndKeyboard.pure.js";

export async function resolveClinicDayWindowInTx(
	tx: TenantDb,
	organizationId: string,
	dateKey?: string | undefined,
	isTomorrow = false,
): Promise<{
	readonly resolvedZone: string;
	readonly targetDate: string;
	readonly dayStart: Date;
	readonly dayEndExclusive: Date;
}> {
	const resolvedZone =
		(await clinicTimeZone(organizationId, tx)) || DEFAULT_CLINIC_TIME_ZONE;
	const targetDate =
		dateKey ||
		(isTomorrow
			? tomorrowDateKeyInTimeZone(resolvedZone)
			: todayDateKeyInTimeZone(resolvedZone));
	const dayStart = mustWallClockUtc(targetDate, 0, 0, resolvedZone);
	const nextDayKey = shiftCalendarDay(targetDate, 1);
	const dayEndExclusive = mustWallClockUtc(nextDayKey, 0, 0, resolvedZone);
	return { resolvedZone, targetDate, dayStart, dayEndExclusive };
}

export async function fetchDoctorMorningScheduleInTx(
	tx: TenantDb,
	input: {
		readonly organizationId: string;
		readonly doctorUserId: string;
		readonly doctorName?: string | undefined;
		readonly dateKey?: string | undefined;
		readonly isTomorrow: boolean;
		readonly includeAllDoctors: boolean;
		readonly onInvalidTimeZone: (err: unknown, tz: string) => void;
	},
): Promise<{
	readonly targetDate: string;
	readonly doctorName: string;
	readonly appointmentList: DigestAppointmentView[];
}> {
	const { resolvedZone, targetDate, dayStart, dayEndExclusive } =
		await resolveClinicDayWindowInTx(
			tx,
			input.organizationId,
			input.dateKey,
			input.isTomorrow,
		);

	let doctorName = input.doctorName || "Доктор";
	const hasValidDoctorUuid = COCKPIT_UUID_REGEX.test(input.doctorUserId);
	if (!input.doctorName && hasValidDoctorUuid) {
		const [docUser] = await tx
			.select({ fullName: users.fullName })
			.from(users)
			.where(
				and(
					eq(users.id, input.doctorUserId),
					eq(users.organizationId, input.organizationId),
				),
			)
			.limit(1);
		if (docUser?.fullName) doctorName = docUser.fullName;
	}

	let appointmentList: DigestAppointmentView[] = [];
	if (hasValidDoctorUuid || input.includeAllDoctors) {
		const rows = await tx
			.select({
				id: appointments.id,
				startsAt: appointments.startsAt,
				patientFullName: patients.fullName,
				chairName: chairs.name,
				status: appointments.status,
				comment: appointments.comment,
				reason: appointments.reason,
			})
			.from(appointments)
			.leftJoin(patients, eq(appointments.patientId, patients.id))
			.leftJoin(chairs, eq(appointments.chairId, chairs.id))
			.where(
				and(
					eq(appointments.organizationId, input.organizationId),
					...(!input.includeAllDoctors && hasValidDoctorUuid
						? [eq(appointments.doctorUserId, input.doctorUserId)]
						: []),
					gte(appointments.startsAt, dayStart),
					lt(appointments.startsAt, dayEndExclusive),
				),
			)
			.orderBy(appointments.startsAt);

		appointmentList = rows.map((r) => ({
			id: r.id,
			time: formatTimeInZone(
				r.startsAt,
				resolvedZone,
				input.onInvalidTimeZone,
			),
			patientName: r.patientFullName?.trim() || "",
			chairName: r.chairName || "Кабинет 1",
			notes: [r.reason, r.comment].filter(Boolean).join(". "),
			status: r.status,
		}));
	}

	return { targetDate, doctorName, appointmentList };
}

export async function fetchExecutiveEveningMetricsInTx(
	tx: TenantDb,
	input: {
		readonly organizationId: string;
		readonly dateKey?: string | undefined;
	},
): Promise<{
	readonly targetDate: string;
	readonly metrics: ExecutiveEveningMetrics;
}> {
	const { targetDate, dayStart, dayEndExclusive } =
		await resolveClinicDayWindowInTx(tx, input.organizationId, input.dateKey);

	const paymentRows = await tx
		.select({
			amountKopecks: payments.amountKopecks,
			method: payments.method,
			status: payments.status,
			note: payments.note,
		})
		.from(payments)
		.where(
			and(
				eq(payments.organizationId, input.organizationId),
				inArray(payments.status, ["paid", "refunded"]),
				gte(payments.paidAt, dayStart),
				lt(payments.paidAt, dayEndExclusive),
			),
		);

	let totalKopecks = 0n;
	let refundedKopecks = 0n;
	let cashKopecks = 0n;
	let cardKopecks = 0n;
	let sbpKopecks = 0n;
	for (const p of paymentRows) {
		const rawKop = toBigIntKopecksSafe(p.amountKopecks);
		if (rawKop === null) continue;
		if (p.status === "refunded" || rawKop < 0n) {
			refundedKopecks += rawKop < 0n ? -rawKop : rawKop;
			continue;
		}
		totalKopecks += rawKop;
		const noteLower = (p.note || "").toLowerCase();
		if (p.method === "cash") {
			cashKopecks += rawKop;
		} else if (
			p.method === "online" ||
			noteLower.includes("сбп") ||
			noteLower.includes("qr")
		) {
			sbpKopecks += rawKop;
		} else {
			cardKopecks += rawKop;
		}
	}
	const netKopecks =
		totalKopecks > refundedKopecks ? totalKopecks - refundedKopecks : 0n;

	const attrRows = await tx
		.select({
			grossAmountKopecks: revenueAttributionEvents.grossAmountKopecks,
			refundedKopecks: revenueAttributionEvents.refundedKopecks,
		})
		.from(revenueAttributionEvents)
		.where(
			and(
				eq(revenueAttributionEvents.organizationId, input.organizationId),
				gte(revenueAttributionEvents.attributedAt, dayStart),
				lt(revenueAttributionEvents.attributedAt, dayEndExclusive),
			),
		);

	let attrNetKop = 0n;
	for (const a of attrRows) {
		const gRaw = toBigIntKopecksSafe(a.grossAmountKopecks);
		const rRaw = toBigIntKopecksSafe(a.refundedKopecks);
		if (gRaw === null || rRaw === null) continue;
		const g = gRaw > 0n ? gRaw : 0n;
		const r = rRaw > 0n ? rRaw : 0n;
		attrNetKop += g > r ? g - r : 0n;
	}

	const chairRows = await tx
		.select({ id: chairs.id })
		.from(chairs)
		.where(eq(chairs.organizationId, input.organizationId));

	const appRows = await tx
		.select({
			id: appointments.id,
			startsAt: appointments.startsAt,
			endsAt: appointments.endsAt,
			status: appointments.status,
		})
		.from(appointments)
		.where(
			and(
				eq(appointments.organizationId, input.organizationId),
				gte(appointments.startsAt, dayStart),
				lt(appointments.startsAt, dayEndExclusive),
			),
		);

	let confirmedAppointments = 0;
	let completedAppointments = 0;
	let cancelledAppointments = 0;
	let bookedMinutes = 0;

	for (const a of appRows) {
		if (
			a.status === "confirmed" ||
			a.status === "arrived" ||
			a.status === "in_treatment"
		) {
			confirmedAppointments += 1;
		} else if (a.status === "completed") {
			confirmedAppointments += 1;
			completedAppointments += 1;
		} else if (a.status === "cancelled" || a.status === "no_show") {
			cancelledAppointments += 1;
		}

		if (a.status !== "cancelled") {
			const durMs =
				new Date(a.endsAt).getTime() - new Date(a.startsAt).getTime();
			bookedMinutes += Math.max(0, durMs / (1000 * 60));
		}
	}

	return {
		targetDate,
		metrics: {
			totalRevenue: kopecksToRubles(
				requireSafeKopecksNumber(totalKopecks, "digest.metrics.total_revenue_kopecks"),
			),
			cashRevenue: kopecksToRubles(
				requireSafeKopecksNumber(cashKopecks, "digest.metrics.cash_revenue_kopecks"),
			),
			cardRevenue: kopecksToRubles(
				requireSafeKopecksNumber(cardKopecks, "digest.metrics.card_revenue_kopecks"),
			),
			sbpRevenue: kopecksToRubles(
				requireSafeKopecksNumber(sbpKopecks, "digest.metrics.sbp_revenue_kopecks"),
			),
			refundedRub: kopecksToRubles(
				requireSafeKopecksNumber(refundedKopecks, "digest.metrics.refunded_kopecks"),
			),
			netCashRub: kopecksToRubles(
				requireSafeKopecksNumber(netKopecks, "digest.metrics.net_cash_kopecks"),
			),
			autopilotAttributedRub: kopecksToRubles(
				requireSafeKopecksNumber(attrNetKop, "digest.metrics.autopilot_attributed_kopecks"),
			),
			totalAppointments: appRows.length,
			confirmedAppointments,
			completedAppointments,
			cancelledAppointments,
			totalChairs: chairRows.length,
			bookedMinutes,
		},
	};
}
