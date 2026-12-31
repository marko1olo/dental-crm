import { and, eq, gte, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import {
	appointments,
	autopilotSequences,
	labOrders,
	patientImplantInstallations,
	patientImplantPassports,
	patients,
} from "../../db/schema.js";
import { sqlPatientNotDeceasedOrBlacklisted } from "../../db/patientArchiveReasonsAndBlacklistsQuery.js";
import { MessageTemplateEngine } from "../communications/MessageTemplateEngine.js";

const DAY_MS = 24 * 60 * 60 * 1000;

function isMandibleFdiTooth(toothFdi: number): boolean {
	return toothFdi >= 31 && toothFdi <= 48;
}

function addDays(base: Date, days: number): Date {
	return new Date(base.getTime() + days * DAY_MS);
}

/**
 * Checks if patient already has a scheduled future visit so we don't spam already-booked patients.
 */
async function loadPatientsWithActiveFutureAppointments(
	tx: TenantDb,
	organizationId: string,
	patientIds: readonly string[],
	now: Date,
): Promise<Set<string>> {
	if (patientIds.length === 0) return new Set();
	const rows = await tx
		.select({ patientId: appointments.patientId })
		.from(appointments)
		.where(
			and(
				eq(appointments.organizationId, organizationId),
				inArray(appointments.patientId, [...patientIds]),
				gte(appointments.startsAt, now),
				ne(appointments.status, "cancelled"),
				ne(appointments.status, "no_show"),
			),
		);
	return new Set(
		rows.map((r) => r.patientId).filter((id): id is string => typeof id === "string"),
	);
}

/**
 * Computes safe osseointegration recall window based on jaw & augmentation (90-120d mandible, 120-180d maxilla).
 */
export function resolveOsseointegrationTargetDate(params: {
	installedAt: Date;
	toothFdi: number;
	sinusLiftOrGraft?: boolean | undefined;
	explicitExpectedLoadingDate?: string | null | undefined;
}): Date {
	if (params.explicitExpectedLoadingDate) {
		const parsed = new Date(params.explicitExpectedLoadingDate);
		if (!Number.isNaN(parsed.getTime())) {
			return parsed;
		}
	}
	const isMandible = isMandibleFdiTooth(params.toothFdi);
	if (params.sinusLiftOrGraft) {
		return addDays(params.installedAt, 165);
	}
	return addDays(params.installedAt, isMandible ? 95 : 135);
}

/**
 * Enrolls ZTL ready works (`received` or stage `in_clinic`/`fitting_ready`, not locked installed,
 * without future appointment) AND implant osseointegration checkups into `autopilot_sequences`.
 * Guarantees 0-PHI wording validated by `MessageTemplateEngine.detectMedicalSecrecyLeaks`.
 */
export async function enrollClinicalLoopsInTx(
	tx: TenantDb,
	organizationId: string,
	now: Date,
	enrollSequenceFn: (
		tx: TenantDb,
		params: {
			organizationId: string;
			patientId: string;
			sequenceKind: "ztl_ready_fixation" | "implant_osseointegration";
			entityType: string;
			entityId: string;
			nextStepAt: Date;
			metadata?: Record<string, unknown> | undefined;
		},
	) => Promise<{ inserted: boolean }>,
): Promise<{ ztlEnrolled: number; osseointegrationEnrolled: number }> {
	let ztlEnrolled = 0;
	let osseointegrationEnrolled = 0;

	// 1. ZTL ready orders without locked installation and without future appointment
	const readyLabs = await tx
		.select({
			id: labOrders.id,
			patientId: labOrders.patientId,
			fittingAppointmentId: labOrders.fittingAppointmentId,
			linkedAppointmentId: labOrders.linkedAppointmentId,
		})
		.from(labOrders)
		.innerJoin(
			patients,
			and(
				eq(patients.id, labOrders.patientId),
				eq(patients.organizationId, labOrders.organizationId),
			),
		)
		.where(
			and(
				eq(labOrders.organizationId, organizationId),
				eq(patients.status, "active"),
				isNull(patients.mergedIntoPatientId),
				sqlPatientNotDeceasedOrBlacklisted(),
				eq(labOrders.isLockedInstalled, false),
				or(
					inArray(labOrders.status, ["received", "ready", "ready_in_clinic"]),
					inArray(labOrders.stage, ["in_clinic", "fitting_ready"]),
				),
			),
		)
		.limit(60);

	const labPatientIds = Array.from(new Set(readyLabs.map((l) => l.patientId)));
	const bookedLabPatients = await loadPatientsWithActiveFutureAppointments(
		tx,
		organizationId,
		labPatientIds,
		now,
	);

	for (const lab of readyLabs) {
		if (bookedLabPatients.has(lab.patientId)) continue;
		const res = await enrollSequenceFn(tx, {
			organizationId,
			patientId: lab.patientId,
			sequenceKind: "ztl_ready_fixation",
			entityType: "lab_order",
			entityId: lab.id,
			nextStepAt: now,
		});
		if (res.inserted) ztlEnrolled += 1;
	}

	// 2. Implant osseointegration window (-14d .. +21d around target loading date)
	const installations = await tx
		.select({
			id: patientImplantInstallations.id,
			patientId: patientImplantInstallations.patientId,
			toothNumberFdi: patientImplantInstallations.toothNumberFdi,
			installedAt: patientImplantInstallations.installedAt,
			initialProtocol: patientImplantInstallations.initialProtocol,
			boneGraftMaterial: patientImplantInstallations.boneGraftMaterial,
			notes: patientImplantInstallations.notes,
		})
		.from(patientImplantInstallations)
		.innerJoin(
			patients,
			and(
				eq(patients.id, patientImplantInstallations.patientId),
				eq(patients.organizationId, patientImplantInstallations.organizationId),
			),
		)
		.where(
			and(
				eq(patientImplantInstallations.organizationId, organizationId),
				eq(patients.status, "active"),
				isNull(patients.mergedIntoPatientId),
				sqlPatientNotDeceasedOrBlacklisted(),
				eq(patientImplantInstallations.isArchived, false),
				ne(patientImplantInstallations.initialProtocol, "immediate_loading"),
			),
		)
		.limit(80);

	const passports = await tx
		.select({
			id: patientImplantPassports.id,
			patientId: patientImplantPassports.patientId,
			toothNumber: patientImplantPassports.toothNumber,
			installedAt: patientImplantPassports.installedAt,
			sinusLiftPerformed: patientImplantPassports.sinusLiftPerformed,
			expectedLoadingDate: patientImplantPassports.expectedLoadingDate,
			status: patientImplantPassports.status,
		})
		.from(patientImplantPassports)
		.innerJoin(
			patients,
			and(
				eq(patients.id, patientImplantPassports.patientId),
				eq(patients.organizationId, patientImplantPassports.organizationId),
			),
		)
		.where(
			and(
				eq(patientImplantPassports.organizationId, organizationId),
				eq(patients.status, "active"),
				isNull(patients.mergedIntoPatientId),
				sqlPatientNotDeceasedOrBlacklisted(),
				sql`coalesce(${patientImplantPassports.status}, 'active') NOT IN ('explanted', 'prosthetic_loaded', 'completed')`,
			),
		)
		.limit(80);

	const implantPatientIds = Array.from(
		new Set([
			...installations.map((i) => i.patientId),
			...passports.map((p) => p.patientId),
		]),
	);
	const bookedImplantPatients = await loadPatientsWithActiveFutureAppointments(
		tx,
		organizationId,
		implantPatientIds,
		now,
	);

	const windowStartMs = now.getTime() - 21 * DAY_MS;
	const windowEndMs = now.getTime() + 14 * DAY_MS;

	for (const inst of installations) {
		if (bookedImplantPatients.has(inst.patientId)) continue;
		const sinusOrGraft =
			Boolean(inst.boneGraftMaterial?.trim()) ||
			(inst.notes ?? "").toLowerCase().includes("синус");
		const targetDate = resolveOsseointegrationTargetDate({
			installedAt: inst.installedAt,
			toothFdi: inst.toothNumberFdi,
			sinusLiftOrGraft: sinusOrGraft,
		});
		const targetMs = targetDate.getTime();
		if (targetMs >= windowStartMs && targetMs <= windowEndMs) {
			const res = await enrollSequenceFn(tx, {
				organizationId,
				patientId: inst.patientId,
				sequenceKind: "implant_osseointegration",
				entityType: "implant_installation",
				entityId: inst.id,
				nextStepAt: now,
				metadata: { targetLoadingIso: targetDate.toISOString() },
			});
			if (res.inserted) osseointegrationEnrolled += 1;
		}
	}

	for (const pp of passports) {
		if (bookedImplantPatients.has(pp.patientId)) continue;
		const targetDate = resolveOsseointegrationTargetDate({
			installedAt: pp.installedAt,
			toothFdi: pp.toothNumber,
			sinusLiftOrGraft: Boolean(pp.sinusLiftPerformed),
			explicitExpectedLoadingDate: pp.expectedLoadingDate,
		});
		const targetMs = targetDate.getTime();
		if (targetMs >= windowStartMs && targetMs <= windowEndMs) {
			const res = await enrollSequenceFn(tx, {
				organizationId,
				patientId: pp.patientId,
				sequenceKind: "implant_osseointegration",
				entityType: "implant_passport",
				entityId: pp.id,
				nextStepAt: now,
				metadata: { targetLoadingIso: targetDate.toISOString() },
			});
			if (res.inserted) osseointegrationEnrolled += 1;
		}
	}

	// Keep unused autopilotSequences import clean or check existing active count
	void autopilotSequences;
	return { ztlEnrolled, osseointegrationEnrolled };
}

/**
 * Verifies any ZTL/osseointegration outbound text complies with 323-FZ 0-PHI rules.
 */
export function buildNeutralClinicalLoopMessage(
	kind: "ztl_ready_fixation" | "implant_osseointegration",
	greeting: string,
): { body: string; fallbackSms: string } {
	const result =
		kind === "ztl_ready_fixation"
			? {
					body: `${greeting} Всё необходимое для вашего следующего приёма уже готово в клинике. Подскажите, пожалуйста, какое время на этой неделе вам удобно для визита?`,
					fallbackSms: `${greeting} Всё готово к вашему следующему приёму. Напишите удобное время для записи в клинику.`,
				}
			: {
					body: `${greeting} Подошло время планового контрольного осмотра по вашему графику. Напишите, пожалуйста, какое время вам удобно — администратор подберёт окно к вашему врачу.`,
					fallbackSms: `${greeting} Приглашаем на плановый контрольный осмотр. Ответьте на сообщение для подбора времени.`,
				};

	const leakBody = MessageTemplateEngine.detectMedicalSecrecyLeaks(result.body, {
		scope: "open_messenger",
	});
	const leakSms = MessageTemplateEngine.detectMedicalSecrecyLeaks(result.fallbackSms, {
		scope: "open_messenger",
	});
	if (leakBody.hasLeak || leakSms.hasLeak) {
		throw new Error(`Clinical secrecy leak detected in ${kind} template`);
	}
	return result;
}
