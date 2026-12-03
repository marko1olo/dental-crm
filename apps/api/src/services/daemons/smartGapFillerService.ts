/**
 * smartGapFillerService.ts — Real-time Reactive Gap-Filler Daemon.
 *
 * Triggered automatically when an appointment is cancelled or rescheduled.
 * 1. Identifies the cancelled appointment slot (time, doctor, specialty, chair).
 * 2. Scans the appointment waitlist (appointmentWaitlists) and patients with pending treatment plans or overdue hygiene (>= 6 months).
 * 3. Ranks candidates by priority and proximity to the clinic.
 * 4. Prepares a structured Generative UI card for reception with top candidates and 1-click SMS/WhatsApp booking proposal.
 */

import { and, eq, isNull, or, sql } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { findInActiveOrganizations } from "../../db/tenantIterator.js";
import {
	appointmentWaitlists,
	appointments,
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
	options?: { organizationId?: string | undefined; maxCandidates?: number | undefined; timezone?: string | undefined },
): Promise<GapFillerAlert | null> {
	try {
		const maxCandidates = options?.maxCandidates ?? 3;
		const effectiveTimeZone = options?.timezone || "Europe/Samara";

		// 1. Fetch details of the cancelled appointment
		const selectAppointment = async (tx: TenantDb, scopeOrgId: string) => {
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
						eq(appointments.organizationId, scopeOrgId),
					),
				)
				.limit(1);
			return row ?? null;
		};

		const scopedOrgId = options?.organizationId;
		const appt = scopedOrgId
			? await withTenantReadCtx(scopedOrgId, (tx) =>
					selectAppointment(tx, scopedOrgId),
				)
			: await findInActiveOrganizations((orgId, tx) =>
					selectAppointment(tx, orgId),
				);

		if (!appt) {
			return null;
		}

		const doctorName = appt.doctorFullName || "Врач клиники";

		const durationMinutes = Math.max(
			15,
			Math.round((appt.endsAt.getTime() - appt.startsAt.getTime()) / (1000 * 60)),
		);

		const timeFormatted = `${appt.startsAt.toLocaleDateString("ru-RU", { timeZone: effectiveTimeZone })} в ${appt.startsAt.toLocaleTimeString("ru-RU", { timeZone: effectiveTimeZone, hour: "2-digit", minute: "2-digit" })}`;

		const candidates: GapFillerCandidate[] = [];

		// 2. Scan appointment waitlist and approved treatment plans inside single read TX
		const { waitlistEntries, planPatients } = await withTenantReadCtx(
			appt.organizationId,
			async (tx) => {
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
							or(
								isNull(appointmentWaitlists.preferredDoctorId),
								appt.doctorUserId ? eq(appointmentWaitlists.preferredDoctorId, appt.doctorUserId) : sql`true`,
							),
						),
					)
					.limit(10);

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
							eq(treatmentPlans.status, "Approved"),
						),
					)
					.limit(10);

				return { waitlistEntries: waitlistRows, planPatients: planRows };
			},
		);

		const localSlot = utcToLocalWallTime(appt.startsAt, effectiveTimeZone);
		const slotStartMinute = localSlot.hours * 60 + localSlot.minutes;
		const slotWeekday = localSlot.weekday;

		for (const entry of waitlistEntries) {
			if (!entry.patientId) continue;
			const name = entry.patientFullName || "Пациент";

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

			const draftMessage = `Здравствуйте, ${name}! В клинике DENTE освободилось окно на прием к доктору (${doctorName}) на ${timeFormatted}. Сможете подойти?`;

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
				if (!p.patientId || candidates.some((c) => c.patientId === p.patientId)) {
					continue;
				}
				const name = p.patientFullName || "Пациент";

				const draftMessage = `Здравствуйте, ${name}! У доктора (${doctorName}) освободилось удобное время на ${timeFormatted} для продолжения вашего плана лечения. Забронировать за вами?`;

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
