/**
 * waitlistCandidateRanker.ts — 4-пуловый подбор и ранжирование кандидатов на освободившееся окно (`R3`).
 *
 * Пулы:
 * 1. `waitlist` (`appointment_waitlists` + срочные `urgent_schedule_requests`)
 * 2. `move_earlier` (записи к этому врачу в ближайшие 7 дней, с Lab-Dependency Guard по `lab_orders`)
 * 3. `treatment_plan` (незавершённые планы лечения)
 * 4. `recall` (пациенты с просроченным профосмотром при разрешении `allowRecallPool`)
 */

import type { WaitlistCandidatePool } from "@dental/shared";
import { and, asc, desc, eq, gt, gte, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import { computePatientNoShowRisk } from "../../../db/patientNoShowRiskQuery.js";
import { toPlainRecordOrNull } from "../../../lib/safeHttpJson.js";
import {
	appointments,
	appointmentWaitlists,
	labOrders,
	patientArchiveReasonsAndBlacklists,
	patients,
	treatmentPlans,
	urgentScheduleRequests,
	waitlistSlotOfferClaims,
} from "../../../db/schema.js";
import { findRecallCandidates } from "../../patients/recallCandidates.js";

export interface RankedGapCandidate {
	readonly patientId: string;
	readonly patientName: string;
	readonly patientPhone: string | null;
	readonly candidatePool: WaitlistCandidatePool;
	readonly priorityScore: number;
	readonly waitlistEntryId?: string | null | undefined;
	readonly moveFromAppointmentId?: string | null | undefined;
	readonly isUrgent: boolean;
}

const ACTIVE_LAB_BLOCKING_STATUSES = new Set([
	"draft",
	"pending",
	"sent",
	"accepted",
	"in_production",
	"in_progress",
	"rework",
]);

function isPatientProfileBlocked(adminProfile: unknown): boolean {
	const rec = toPlainRecordOrNull(adminProfile);
	if (!rec) return false;
	return rec.isBlacklisted === true || rec.blacklisted === true;
}

export async function rankWaitlistCandidatesForOffer(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly offerId?: string | undefined;
		readonly slotStartsAt: Date;
		readonly slotEndsAt: Date;
		readonly doctorUserId: string | null;
		readonly cancelledPatientId: string | null;
		readonly allowRecallPool: boolean;
		readonly maxCandidates?: number | undefined;
		readonly now?: Date | undefined;
	},
): Promise<RankedGapCandidate[]> {
	const now = params.now ?? new Date();
	const maxCandidates = Math.max(1, Math.min(50, params.maxCandidates ?? 20));
	const slotMinutes = Math.max(
		15,
		Math.round((params.slotEndsAt.getTime() - params.slotStartsAt.getTime()) / 60_000),
	);
	const hoursUntilSlot = (params.slotStartsAt.getTime() - now.getTime()) / 3_600_000;
	const minutesUntilSlot = hoursUntilSlot * 60;
	const isUrgentWindow = hoursUntilSlot > 0 && hoursUntilSlot < 4;
	const isShortNoticeWindow = hoursUntilSlot > 0 && hoursUntilSlot < 6;

	// Уже приглашённые на этот offer пациенты исключаются
	const excludedPatientIds = new Set<string>();
	if (params.cancelledPatientId) {
		excludedPatientIds.add(params.cancelledPatientId);
	}
	if (params.offerId) {
		const existingClaims = await tx
			.select({ patientId: waitlistSlotOfferClaims.patientId })
			.from(waitlistSlotOfferClaims)
			.where(
				and(
					eq(waitlistSlotOfferClaims.organizationId, params.organizationId),
					eq(waitlistSlotOfferClaims.offerId, params.offerId),
				),
			);
		for (const c of existingClaims) excludedPatientIds.add(c.patientId);
	}

	// Заблокированные и умершие пациенты (blacklist / DECEASED)
	const blockedRows = await tx
		.select({ patientId: patientArchiveReasonsAndBlacklists.patientId })
		.from(patientArchiveReasonsAndBlacklists)
		.where(
			and(
				eq(patientArchiveReasonsAndBlacklists.organizationId, params.organizationId),
				or(
					eq(patientArchiveReasonsAndBlacklists.isBlacklisted, true),
					sql`upper(coalesce(${patientArchiveReasonsAndBlacklists.reasonCode}, '')) = 'DECEASED'`,
				),
			),
		);
	for (const b of blockedRows) {
		if (b.patientId) excludedPatientIds.add(b.patientId);
	}

	// Пациенты с записью в ±24ч от слота (исключая move_earlier позже)
	const nearbyStart = new Date(params.slotStartsAt.getTime() - 24 * 3_600_000);
	const nearbyEnd = new Date(params.slotStartsAt.getTime() + 24 * 3_600_000);
	const nearbyAppts = await tx
		.select({ patientId: appointments.patientId })
		.from(appointments)
		.where(
			and(
				eq(appointments.organizationId, params.organizationId),
				gte(appointments.startsAt, nearbyStart),
				lte(appointments.startsAt, nearbyEnd),
				inArray(appointments.status, ["planned", "confirmed", "arrived", "in_treatment"]),
			),
		);
	const nearbyPatientIds = new Set<string>();
	for (const a of nearbyAppts) {
		if (a.patientId) nearbyPatientIds.add(a.patientId);
	}

	// Срочные запросы (для слотов <4ч даём высокий буст)
	const urgentNames = new Set<string>();
	if (isUrgentWindow) {
		const urgentRows = await tx
			.select({ patientName: urgentScheduleRequests.patientName })
			.from(urgentScheduleRequests)
			.where(
				and(
					eq(urgentScheduleRequests.organizationId, params.organizationId),
					eq(urgentScheduleRequests.isResolved, false),
				),
			)
			.limit(30);
		for (const u of urgentRows) {
			urgentNames.add(u.patientName.trim().toLowerCase());
		}
	}

	type RawCandidate = {
		readonly patientId: string;
		readonly candidatePool: WaitlistCandidatePool;
		readonly baseScore: number;
		readonly waitlistEntryId?: string | null;
		readonly moveFromAppointmentId?: string | null;
		readonly isUrgent?: boolean;
	};
	const rawList: RawCandidate[] = [];

	// Пул 1: Лист ожидания (`appointment_waitlists`)
	const waitlistRows = await tx
		.select({
			id: appointmentWaitlists.id,
			patientId: appointmentWaitlists.patientId,
			preferredDoctorId: appointmentWaitlists.preferredDoctorId,
			priorityLevel: appointmentWaitlists.priorityLevel,
		})
		.from(appointmentWaitlists)
		.where(
			and(
				eq(appointmentWaitlists.organizationId, params.organizationId),
				eq(appointmentWaitlists.status, "waiting"),
			),
		)
		.orderBy(asc(appointmentWaitlists.createdAt))
		.limit(60);

	for (const w of waitlistRows) {
		if (excludedPatientIds.has(w.patientId) || nearbyPatientIds.has(w.patientId)) {
			continue;
		}
		if (
			w.preferredDoctorId &&
			params.doctorUserId &&
			w.preferredDoctorId !== params.doctorUserId
		) {
			continue;
		}
		const doctorBonus =
			params.doctorUserId && w.preferredDoctorId === params.doctorUserId ? 20 : 0;
		const urgentBonus =
			w.priorityLevel === "urgent" || w.priorityLevel === "high" ? 20 : 0;
		rawList.push({
			patientId: w.patientId,
			candidatePool: "waitlist",
			baseScore: 100 + doctorBonus + urgentBonus,
			waitlistEntryId: w.id,
			isUrgent: urgentBonus > 0,
		});
	}

	// Пул 2: Сдвиг на пораньше (`move_earlier`) + Lab-Dependency Guard
	if (params.doctorUserId) {
		const futureEnd = new Date(params.slotEndsAt.getTime() + 7 * 24 * 3_600_000);
		const moveCandidates = await tx
			.select({
				id: appointments.id,
				patientId: appointments.patientId,
				startsAt: appointments.startsAt,
				endsAt: appointments.endsAt,
			})
			.from(appointments)
			.where(
				and(
					eq(appointments.organizationId, params.organizationId),
					eq(appointments.doctorUserId, params.doctorUserId),
					gtFuture(appointments.startsAt, params.slotEndsAt),
					lte(appointments.startsAt, futureEnd),
					inArray(appointments.status, ["planned", "confirmed"]),
				),
			)
			.orderBy(asc(appointments.startsAt))
			.limit(40);

		const movePatientIds = Array.from(
			new Set(
				moveCandidates
					.map((m) => m.patientId)
					.filter((id): id is string => Boolean(id)),
			),
		);

		// Lab-Dependency Guard: если есть незавершённый заказ-наряд в ЗТЛ, пациента НЕ двигаем раньше срока!
		const blockedByLab = new Set<string>();
		if (movePatientIds.length > 0) {
			const openLabs = await tx
				.select({
					patientId: labOrders.patientId,
					status: labOrders.status,
				})
				.from(labOrders)
				.where(
					and(
						eq(labOrders.organizationId, params.organizationId),
						inArray(labOrders.patientId, movePatientIds),
					),
				);
			for (const l of openLabs) {
				if (ACTIVE_LAB_BLOCKING_STATUSES.has(l.status)) {
					blockedByLab.add(l.patientId);
				}
			}
		}

		for (const m of moveCandidates) {
			if (!m.patientId || excludedPatientIds.has(m.patientId)) continue;
			if (blockedByLab.has(m.patientId)) continue;
			const apptMinutes = Math.round(
				(m.endsAt.getTime() - m.startsAt.getTime()) / 60_000,
			);
			// Не двигаем длинную операцию (например, 120м) в короткое 30м окно (<60%)
			if (slotMinutes < Math.round(apptMinutes * 0.6)) continue;
			rawList.push({
				patientId: m.patientId,
				candidatePool: "move_earlier",
				baseScore: 85,
				moveFromAppointmentId: m.id,
			});
		}
	}

	// Пул 3: Активные планы лечения (`treatment_plan`)
	const planRows = await tx
		.select({
			patientId: treatmentPlans.patientId,
			doctorId: treatmentPlans.doctorId,
		})
		.from(treatmentPlans)
		.where(
			and(
				eq(treatmentPlans.organizationId, params.organizationId),
				inArray(treatmentPlans.status, ["Draft", "Active", "Approved"]),
			),
		)
		.orderBy(desc(treatmentPlans.updatedAt))
		.limit(40);
	for (const p of planRows) {
		if (excludedPatientIds.has(p.patientId) || nearbyPatientIds.has(p.patientId)) {
			continue;
		}
		const sameDoctorBonus =
			params.doctorUserId && p.doctorId === params.doctorUserId ? 10 : 0;
		rawList.push({
			patientId: p.patientId,
			candidatePool: "treatment_plan",
			baseScore: 70 + sameDoctorBonus,
		});
	}

	// Пул 4: Реколл / профгигиена (`recall`)
	if (params.allowRecallPool) {
		const recallReport = await findRecallCandidates(params.organizationId, { limit: 30 }, tx);
		for (const rc of recallReport.candidates) {
			if (excludedPatientIds.has(rc.patientId) || nearbyPatientIds.has(rc.patientId)) {
				continue;
			}
			rawList.push({
				patientId: rc.patientId,
				candidatePool: "recall",
				baseScore: 55,
			});
		}
	}

	if (rawList.length === 0) return [];

	// Дедупликация по patientId с сохранением наивысшего пула
	const bestByPatient = new Map<string, RawCandidate>();
	for (const item of rawList) {
		const prev = bestByPatient.get(item.patientId);
		if (!prev || item.baseScore > prev.baseScore) {
			bestByPatient.set(item.patientId, item);
		}
	}

	const uniquePatientIds = Array.from(bestByPatient.keys());
	const patientRows = await tx
		.select({
			id: patients.id,
			fullName: patients.fullName,
			phone: patients.phone,
			status: patients.status,
			mergedIntoPatientId: patients.mergedIntoPatientId,
			administrativeProfile: patients.administrativeProfile,
		})
		.from(patients)
		.where(
			and(
				eq(patients.organizationId, params.organizationId),
				inArray(patients.id, uniquePatientIds),
			),
		);
	const patientMap = new Map(patientRows.map((p) => [p.id, p]));

	const ranked: RankedGapCandidate[] = [];
	for (const [patientId, cand] of bestByPatient.entries()) {
		const pat = patientMap.get(patientId);
		if (!pat) continue;
		if (pat.status !== "active" || pat.mergedIntoPatientId !== null) continue;
		if (isPatientProfileBlocked(pat.administrativeProfile)) continue;

		const isUrgentMatch =
			Boolean(cand.isUrgent) ||
			(isUrgentWindow && urgentNames.has(pat.fullName.trim().toLowerCase()));

		// Буфер дороги (<45м остаётся до начала слота -> пропускаем несрочных)
		if (minutesUntilSlot < 45 && !isUrgentMatch) {
			continue;
		}

		// На короткие окна (<6ч) отсекаем хронических неявщиков
		if (isShortNoticeWindow) {
			const risk = await computePatientNoShowRisk(
				params.organizationId,
				patientId,
				tx,
			);
			if (
				risk.kind === "computed" &&
				(risk.risk.history.noShows >= 2 || risk.risk.noShowProbability >= 0.45)
			) {
				continue;
			}
		}

		ranked.push({
			patientId,
			patientName: pat.fullName,
			patientPhone: pat.phone,
			candidatePool: cand.candidatePool,
			priorityScore: cand.baseScore + (isUrgentMatch ? 30 : 0),
			...(cand.waitlistEntryId ? { waitlistEntryId: cand.waitlistEntryId } : {}),
			...(cand.moveFromAppointmentId
				? { moveFromAppointmentId: cand.moveFromAppointmentId }
				: {}),
			isUrgent: isUrgentMatch,
		});
	}

	return ranked
		.sort((a, b) => b.priorityScore - a.priorityScore)
		.slice(0, maxCandidates);
}

function gtFuture(col: typeof appointments.startsAt, date: Date) {
	return and(ne(appointments.status, "cancelled"), gt(col, date));
}
