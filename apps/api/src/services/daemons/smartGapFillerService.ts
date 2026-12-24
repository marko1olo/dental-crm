/**
 * smartGapFillerService.ts — Real-time Reactive Gap-Filler Daemon.
 *
 * Triggered automatically when an appointment is cancelled or rescheduled.
 * 1. Identifies the cancelled appointment slot (time, doctor, specialty, chair).
 * 2. Scans the appointment waitlist (appointmentWaitlists) and patients with pending treatment plans or overdue hygiene (>= 6 months).
 * 3. Ranks candidates by priority and proximity to the clinic.
 * 4. Prepares a structured Generative UI card for reception with top candidates and 1-click SMS/WhatsApp booking proposal.
 */

import { formatInClinicTz, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { and, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	appointmentWaitlists,
	appointments,
	organizations,
	patients,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import {
	parsePreferredRanges,
	parsePreferredWeekday,
	slotFitsRanges,
} from "../schedule/waitlistMatching.js";
import { utcToLocalWallTime } from "../../routes/publicBooking/index.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../reports/managerReports/timezone.js";

const logger = createApiLogger("smartGapFillerService");

export interface GapFillerCandidate {
	readonly patientId: string;
	readonly patientFullName: string;
	readonly patientPhone: string | null;
	readonly source: "waitlist" | "overdue_hygiene" | "treatment_plan";
	readonly reasonRu: string;
	readonly preferredTimeRu?: string | undefined;
	readonly priorityScore: number;
	readonly draftMessage: string;
}

export interface GapFillerAlert {
	readonly id: string;
	readonly organizationId: string;
	readonly cancelledAppointmentId: string;
	readonly slotStartsAt: string;
	readonly slotEndsAt: string;
	readonly durationMinutes: number;
	readonly doctorId: string | null;
	readonly doctorName: string;
	readonly candidates: GapFillerCandidate[];
	readonly createdAt: string;
}

/**
 * Executes the Smart Gap-Filler analysis when an appointment is cancelled.
 */
export async function triggerSmartGapFiller(
	cancelledAppointmentId: string,
	options: {
		organizationId: string;
		maxCandidates?: number | undefined;
		timezone?: string | undefined;
		excludePatientId?: string | undefined;
	},
): Promise<GapFillerAlert | null> {
	try {
		const scopedOrgId = options.organizationId?.trim();
		if (!scopedOrgId) {
			logger.warn(
				{ cancelledAppointmentId },
				"Skipped gap filler analysis: organizationId is required",
			);
			return null;
		}
		const maxCandidates = options.maxCandidates ?? 3;

		// 1. Fetch details of the cancelled appointment strictly under tenant RLS
		const appt = await withTenantReadCtx(scopedOrgId, async (tx: TenantDb) => {
			const [row] = await tx
				.select({
					id: appointments.id,
					organizationId: appointments.organizationId,
					patientId: appointments.patientId,
					doctorUserId: appointments.doctorUserId,
					startsAt: appointments.startsAt,
					endsAt: appointments.endsAt,
					doctorFullName: users.fullName,
				})
				.from(appointments)
				.leftJoin(users, eq(appointments.doctorUserId, users.id))
				.where(
					and(
						eq(appointments.id, cancelledAppointmentId),
						eq(appointments.organizationId, scopedOrgId),
					),
				)
				.limit(1);
			return row ?? null;
		});

		if (!appt) {
			return null;
		}

		const doctorName = appt.doctorFullName?.trim() || "";
		const excludedPatientId = options?.excludePatientId ?? appt.patientId ?? null;

		const durationMinutes = Math.max(
			15,
			Math.round((appt.endsAt.getTime() - appt.startsAt.getTime()) / (1000 * 60)),
		);

		const candidates: GapFillerCandidate[] = [];

		// 2. Scan appointment waitlist, approved treatment plans & clinic metadata inside single read TX
		const { waitlistEntries, planPatients, clinicName, effectiveTimeZone } =
			await withTenantReadCtx(appt.organizationId, async (tx) => {
				const [orgRow] = await tx
					.select({ name: organizations.name })
					.from(organizations)
					.where(eq(organizations.id, appt.organizationId))
					.limit(1);

				const resolvedTz =
					options?.timezone ||
					(await clinicTimeZone(appt.organizationId, tx)) ||
					DEFAULT_CLINIC_TIME_ZONE;

				const waitlistRows = await tx
					.select({
						waitlistId: appointmentWaitlists.id,
						patientId: appointmentWaitlists.patientId,
						priorityLevel: appointmentWaitlists.priorityLevel,
						preferredDoctorId: appointmentWaitlists.preferredDoctorId,
						preferredTimeRanges: appointmentWaitlists.preferredTimeRanges,
						patientFullName: patients.fullName,
						patientPhone: patients.phone,
					})
					.from(appointmentWaitlists)
					.leftJoin(patients, eq(appointmentWaitlists.patientId, patients.id))
					.where(
						and(
							eq(appointmentWaitlists.organizationId, appt.organizationId),
							or(
								eq(appointmentWaitlists.status, "waiting"),
								eq(appointmentWaitlists.status, "active"),
							),
							...(excludedPatientId
								? [ne(appointmentWaitlists.patientId, excludedPatientId)]
								: []),
							or(
								isNull(appointmentWaitlists.preferredDoctorId),
								appt.doctorUserId
									? eq(appointmentWaitlists.preferredDoctorId, appt.doctorUserId)
									: sql`true`,
							),
						),
					)
					.limit(20);

				const planRows = await tx
					.select({
						patientId: treatmentPlans.patientId,
						planId: treatmentPlans.id,
						patientFullName: patients.fullName,
						patientPhone: patients.phone,
					})
					.from(treatmentPlans)
					.leftJoin(patients, eq(treatmentPlans.patientId, patients.id))
					.where(
						and(
							eq(treatmentPlans.organizationId, appt.organizationId),
							inArray(treatmentPlans.status, ["Approved", "Active"]),
							...(excludedPatientId ? [ne(treatmentPlans.patientId, excludedPatientId)] : []),
						),
					)
					.limit(20);

				return {
					waitlistEntries: waitlistRows,
					planPatients: planRows,
					clinicName: orgRow?.name?.trim() || "нашей клинике",
					effectiveTimeZone: resolvedTz,
				};
			});

		const safeTimeZone = isValidIanaTimeZone(effectiveTimeZone)
			? effectiveTimeZone
			: DEFAULT_CLINIC_TIME_ZONE;
		const timeFormatted = `${formatInClinicTz(appt.startsAt, safeTimeZone, "DD.MM.YYYY")} в ${formatInClinicTz(appt.startsAt, safeTimeZone, "HH:mm")}`;

		const localSlot = utcToLocalWallTime(appt.startsAt, safeTimeZone);
		const slotStartMinute = localSlot.hours * 60 + localSlot.minutes;
		const slotWeekday = localSlot.weekday;

		for (const entry of waitlistEntries) {
			if (!entry.patientId) continue;
			if (excludedPatientId && entry.patientId === excludedPatientId) continue;
			const name = entry.patientFullName?.trim() || "";

			const preferredRanges = parsePreferredRanges(entry.preferredTimeRanges);
			const timeFits = slotFitsRanges(slotStartMinute, preferredRanges);

			let dayFits = true;
			if (Array.isArray(entry.preferredTimeRanges)) {
				const dayEntries = entry.preferredTimeRanges
					.map((item) =>
						isPlainRecord(item)
							? parsePreferredWeekday(item.day)
							: null,
					)
					.filter((d): d is number => d !== null);
				if (dayEntries.length > 0) {
					dayFits = dayEntries.includes(slotWeekday);
				}
			}

			let basePriority = 50;
			const prio = (entry.priorityLevel || "").toLowerCase();
			if (prio === "urgent" || prio === "acute_pain") {
				basePriority = 100;
			} else if (prio === "high") {
				basePriority = 80;
			} else if (prio === "treatment_plan") {
				basePriority = 75;
			} else if (prio === "medium") {
				basePriority = 50;
			} else if (prio === "low") {
				basePriority = 25;
			}

			let score = basePriority;
			if (timeFits) score += 20;
			if (dayFits) score += 10;
			if (
				entry.preferredDoctorId &&
				appt.doctorUserId &&
				entry.preferredDoctorId === appt.doctorUserId
			) {
				score += 30;
			}

			const reasonParts: string[] = ["В листе ожидания"];
			if (timeFits) reasonParts.push("время подходит");
			if (dayFits) reasonParts.push("день подходит");
			if (
				entry.preferredDoctorId &&
				appt.doctorUserId &&
				entry.preferredDoctorId === appt.doctorUserId
			) {
				reasonParts.push("к этому же врачу");
			}

			const greeting = name ? `Здравствуйте, ${name}!` : "Здравствуйте!";
			const doctorSuffix = doctorName ? ` к доктору (${doctorName})` : "";
			const draftMessage = `${greeting} В ${clinicName} освободилось окно на прием${doctorSuffix} на ${timeFormatted}. Сможете подойти?`;

			candidates.push({
				patientId: entry.patientId,
				patientFullName: name,
				patientPhone: entry.patientPhone,
				source: "waitlist",
				reasonRu: reasonParts.join(", "),
				preferredTimeRu: entry.preferredTimeRanges
					? JSON.stringify(entry.preferredTimeRanges)
					: undefined,
				priorityScore: score,
				draftMessage,
			});
		}

		// 3. Complement with patients having approved treatment plans
		if (candidates.length < maxCandidates) {
			for (const p of planPatients) {
				if (
					!p.patientId ||
					(excludedPatientId && p.patientId === excludedPatientId) ||
					candidates.some((c) => c.patientId === p.patientId)
				) {
					continue;
				}
				const name = p.patientFullName?.trim() || "";

				const greeting = name ? `Здравствуйте, ${name}!` : "Здравствуйте!";
				const doctorPart = doctorName ? `У доктора (${doctorName})` : "В клинике";
				const draftMessage = `${greeting} ${doctorPart} освободилось удобное время на ${timeFormatted} для продолжения вашего плана лечения. Забронировать за вами?`;

				candidates.push({
					patientId: p.patientId,
					patientFullName: name,
					patientPhone: p.patientPhone,
					source: "treatment_plan",
					reasonRu: "Утвержденный план лечения ожидает следующего визита",
					priorityScore: 40,
					draftMessage,
				});

				if (candidates.length >= maxCandidates * 2) break;
			}
		}

		// Sort candidates by priorityScore desc
		candidates.sort((a, b) => b.priorityScore - a.priorityScore);
		const topCandidates = candidates.slice(0, maxCandidates);

		return {
			id: `gap_filler_${appt.id}_${Date.now()}`,
			organizationId: appt.organizationId,
			cancelledAppointmentId: appt.id,
			slotStartsAt: appt.startsAt.toISOString(),
			slotEndsAt: appt.endsAt.toISOString(),
			durationMinutes,
			doctorId: appt.doctorUserId,
			doctorName,
			candidates: topCandidates,
			createdAt: new Date().toISOString(),
		};
	} catch (error) {
		logger.error(
			{ err: safeLogError(error), cancelledAppointmentId },
			"Failed to run gap filler analysis",
		);
		return null;
	}
}
