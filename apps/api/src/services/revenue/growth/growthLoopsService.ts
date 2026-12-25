import crypto from "node:crypto";
import {
	formatDateKeyInTimeZone,
	type CreateClinicalHandoffBody,
} from "@dental/shared";
import { getClinicDayBoundsUtc } from "@dental/shared/time/clinicTime";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, sql } from "drizzle-orm";
import { withTenantWriteCtx, type TenantDb } from "../../../db/rls.js";
import {
	autopilotSequences,
	clinics,
	internalClinicalHandoffs,
	organizations,
	patientCommunicationConsents,
	patients,
	payments,
	treatmentPlans,
	users,
	warrantyCertificates,
} from "../../../db/schema.js";
import { executeBonusAccrual } from "../../../routes/loyaltyModules/bonusBalanceService.js";
import { clinicTimeZone, DEFAULT_CLINIC_TIME_ZONE } from "../../reports/managerReports/timezone.js";
import { normalizePhoneNumber } from "../../telephony/telephonySecurity.js";
import { enrollAutopilotSequenceInTx } from "../planHunter/planHunterEngine.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const NDFL_ELIGIBILITY_MIN_KOPECKS = 3_000_000; // 30 000 RUB

export interface GrowthTickSummary {
	readonly warrantyRecallsEnrolled: number;
	readonly ndflCampaignsEnrolled: number;
	readonly birthdayCongratsEnrolled: number;
	readonly overdueHandoffsMarkedLost: number;
}

export function buildYearlySequenceEntityUuid(
	entityType: "ndfl_year" | "birthday_year",
	year: number,
	patientId: string,
): string {
	const hex = crypto
		.createHash("sha256")
		.update(`${entityType}:${year}:${patientId}`)
		.digest("hex");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function resolveCalendarMonthDayInZone(
	date: Date,
	timeZone: string,
): { year: number; month: number; day: number; key: string } {
	const key = formatDateKeyInTimeZone(date, timeZone);
	const parts = key.split("-").map((s) => Number.parseInt(s, 10));
	return {
		year: parts[0] || date.getUTCFullYear(),
		month: parts[1] || date.getUTCMonth() + 1,
		day: parts[2] || date.getUTCDate(),
		key,
	};
}

function isLeapYear(year: number): boolean {
	return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function parseBirthMonthDay(birthDate: string | null | undefined): { month: number; day: number } | null {
	if (!birthDate) return null;
	const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(birthDate.trim());
	if (!m) return null;
	const month = Number.parseInt(m[2] ?? "0", 10);
	const day = Number.parseInt(m[3] ?? "0", 10);
	if (month < 1 || month > 12 || day < 1 || day > 31) return null;
	return { month, day };
}

/**
 * R5 Growth Loops Tick:
 * 1. Warranty extended checkups (`warranty_certificates.next_recall_date` within 14d; statutory base warranty untouched)
 * 2. Tax deduction 13% КНД 1151156 invitations (Jan-Mar for payers >= 30 000 RUB in prior year)
 * 3. Birthday points (14d burn in clinicTimezone, marketing consent, Feb 29 -> Mar 1, family phone dedupe)
 * 4. Overdue internal clinical handoffs -> marked `'lost'` for radar alert
 */
export async function runGrowthLoopsTickInTx(
	tx: TenantDb,
	organizationId: string,
	options?: {
		readonly now?: Date | undefined;
		readonly includeWarrantyRecall?: boolean | undefined;
		readonly includeNdfl13?: boolean | undefined;
		readonly includeBirthdays?: boolean | undefined;
		readonly includeHandoffs?: boolean | undefined;
	},
): Promise<GrowthTickSummary> {
	const now = options?.now ?? new Date();
	const includeWarranty = options?.includeWarrantyRecall ?? true;
	const includeNdfl = options?.includeNdfl13 ?? true;
	const includeBirthdays = options?.includeBirthdays ?? true;
	const includeHandoffs = options?.includeHandoffs ?? true;

	const [org] = await tx
		.select({
			clinicMode: organizations.clinicMode,
		})
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);

	const timeZone =
		(await clinicTimeZone(organizationId, tx)) || DEFAULT_CLINIC_TIME_ZONE;
	const cal = resolveCalendarMonthDayInZone(now, timeZone);

	let warrantyRecallsEnrolled = 0;
	let ndflCampaignsEnrolled = 0;
	let birthdayCongratsEnrolled = 0;
	let overdueHandoffsMarkedLost = 0;

	// 1. Extended Warranty Recall (14 days before next_recall_date; does not cancel statutory base warranty)
	if (includeWarranty) {
		const horizon = new Date(now.getTime() + 14 * DAY_MS);
		const certs = await tx
			.select({
				id: warrantyCertificates.id,
				patientId: warrantyCertificates.patientId,
			})
			.from(warrantyCertificates)
			.innerJoin(
				patients,
				and(
					eq(patients.id, warrantyCertificates.patientId),
					eq(patients.organizationId, warrantyCertificates.organizationId),
				),
			)
			.where(
				and(
					eq(warrantyCertificates.organizationId, organizationId),
					eq(patients.status, "active"),
					isNull(patients.mergedIntoPatientId),
					eq(warrantyCertificates.status, "active"),
					isNotNull(warrantyCertificates.nextRecallDate),
					lte(warrantyCertificates.nextRecallDate, horizon),
					gte(warrantyCertificates.expiresAt, now),
				),
			)
			.limit(50);

		for (const cert of certs) {
			const res = await enrollAutopilotSequenceInTx(tx, {
				organizationId,
				patientId: cert.patientId,
				sequenceKind: "warranty_recall",
				entityType: "warranty_certificate",
				entityId: cert.id,
				nextStepAt: now,
			});
			if (res.inserted) warrantyRecallsEnrolled += 1;
		}
	}

	// 2. Tax deduction 13% КНД 1151156 (active in Jan-Mar for prior year payments >= 30 000 RUB)
	if (includeNdfl && cal.month >= 1 && cal.month <= 3) {
		const prevYear = cal.year - 1;
		const yearStart = getClinicDayBoundsUtc(`${prevYear}-01-01`, timeZone).startUtc;
		const yearEnd = getClinicDayBoundsUtc(`${cal.year}-01-01`, timeZone).startUtc;

		const eligiblePayers = await tx
			.select({
				patientId: payments.patientId,
				paidSumKop: sql<number>`sum(${payments.amountKopecks})::bigint`,
			})
			.from(payments)
			.innerJoin(
				patients,
				and(
					eq(patients.id, payments.patientId),
					eq(patients.organizationId, payments.organizationId),
				),
			)
			.where(
				and(
					eq(payments.organizationId, organizationId),
					eq(payments.status, "paid"),
					eq(patients.status, "active"),
					isNull(patients.mergedIntoPatientId),
					gte(payments.paidAt, yearStart),
					lt(payments.paidAt, yearEnd),
				),
			)
			.groupBy(payments.patientId)
			.having(sql`sum(${payments.amountKopecks}) >= ${NDFL_ELIGIBILITY_MIN_KOPECKS}`)
			.limit(80);

		for (const payer of eligiblePayers) {
			const res = await enrollAutopilotSequenceInTx(tx, {
				organizationId,
				patientId: payer.patientId,
				sequenceKind: "tax_deduction_13",
				entityType: "ndfl_year",
				entityId: buildYearlySequenceEntityUuid("ndfl_year", prevYear, payer.patientId),
				nextStepAt: now,
				metadataJson: {
					taxYear: prevYear,
					paidKopecks: Number(payer.paidSumKop ?? 0),
				},
			});
			if (res.inserted) ndflCampaignsEnrolled += 1;
		}
	}

	// 3. Birthday Congrats + 14d Gift Points (marketing consent, phone dedupe across family, Feb 29 -> Mar 1)
	if (includeBirthdays) {
		const isNonLeapMarch1 = !isLeapYear(cal.year) && cal.month === 3 && cal.day === 1;
		const activePatients = await tx
			.select({
				id: patients.id,
				phone: patients.phone,
				birthDate: patients.birthDate,
			})
			.from(patients)
			.innerJoin(
				patientCommunicationConsents,
				and(
					eq(patientCommunicationConsents.patientId, patients.id),
					eq(patientCommunicationConsents.organizationId, patients.organizationId),
				),
			)
			.where(
				and(
					eq(patients.organizationId, organizationId),
					eq(patients.status, "active"),
					isNull(patients.mergedIntoPatientId),
					eq(patientCommunicationConsents.scope, "marketing"),
					eq(patientCommunicationConsents.state, "granted"),
					isNotNull(patients.birthDate),
				),
			)
			.limit(500);

		const seenPhones = new Set<string>();
		const expiresAt14d = new Date(now.getTime() + 14 * DAY_MS);
		const burnReminderAt = new Date(now.getTime() + 11 * DAY_MS);

		for (const p of activePatients) {
			const md = parseBirthMonthDay(p.birthDate);
			if (!md) continue;
			const matchesToday =
				(md.month === cal.month && md.day === cal.day) ||
				(isNonLeapMarch1 && md.month === 2 && md.day === 29);
			if (!matchesToday) continue;

			const digits = normalizePhoneNumber(p.phone).cleanDigits.replace(/\D/g, "");
			const phoneKey = digits.length >= 10 ? digits.slice(-10) : digits;
			if (phoneKey && seenPhones.has(phoneKey)) {
				continue;
			}
			if (phoneKey) seenPhones.add(phoneKey);

			const res = await enrollAutopilotSequenceInTx(tx, {
				organizationId,
				patientId: p.id,
				sequenceKind: "birthday_congrats",
				entityType: "birthday_year",
				entityId: buildYearlySequenceEntityUuid("birthday_year", cal.year, p.id),
				nextStepAt: now,
				metadataJson: {
					birthdayYear: cal.year,
				},
			});

			if (res.inserted) {
				birthdayCongratsEnrolled += 1;
				await executeBonusAccrual(
					{
						orgId: organizationId,
						patientId: p.id,
						amountPoints: 1000,
						txType: "birthday_gift",
						description: `Подарок ко дню рождения (${cal.key}, действуют 14 дней)`,
						expiresAt: expiresAt14d,
						clientMutationId: `bday_gift:${cal.year}:${p.id}`,
					},
					tx,
				);

				await enrollAutopilotSequenceInTx(tx, {
					organizationId,
					patientId: p.id,
					sequenceKind: "birthday_gift_burn",
					entityType: "birthday_burn_year",
					entityId: `${cal.year}:${p.id}`,
					nextStepAt: burnReminderAt,
				});
			}
		}
	}

	// 4. Overdue clinical handoffs -> radar alert `'lost'` (only when not solo_doctor)
	if (includeHandoffs && org?.clinicMode !== "solo_doctor") {
		const updated = await tx
			.update(internalClinicalHandoffs)
			.set({
				status: "lost",
				updatedAt: now,
			})
			.where(
				and(
					eq(internalClinicalHandoffs.organizationId, organizationId),
					inArray(internalClinicalHandoffs.status, ["pending"]),
					isNotNull(internalClinicalHandoffs.slaDueAt),
					lte(internalClinicalHandoffs.slaDueAt, now),
				),
			)
			.returning({ id: internalClinicalHandoffs.id });
		overdueHandoffsMarkedLost = updated.length;
	}

	void ne;
	void autopilotSequences;
	return {
		warrantyRecallsEnrolled,
		ndflCampaignsEnrolled,
		birthdayCongratsEnrolled,
		overdueHandoffsMarkedLost,
	};
}

export async function runGrowthLoopsTick(
	organizationId: string,
	options?: Parameters<typeof runGrowthLoopsTickInTx>[2],
): Promise<GrowthTickSummary> {
	return withTenantWriteCtx(organizationId, (tx) =>
		runGrowthLoopsTickInTx(tx, organizationId, options),
	);
}

export class GrowthLoopDomainError extends Error {
	readonly statusCode: number;
	readonly code: string;

	constructor(statusCode: number, code: string, message: string) {
		super(message);
		this.name = "GrowthLoopDomainError";
		this.statusCode = statusCode;
		this.code = code;
	}
}

export async function createClinicalHandoffInTx(
	tx: TenantDb,
	organizationId: string,
	input: CreateClinicalHandoffBody,
) {
	const [org] = await tx
		.select({ clinicMode: organizations.clinicMode })
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);

	if (org?.clinicMode === "solo_doctor") {
		throw new Error("SOLO_DOCTOR_HANDOFFS_DISABLED");
	}

	const [patientRow] = await tx
		.select({ id: patients.id })
		.from(patients)
		.where(and(eq(patients.organizationId, organizationId), eq(patients.id, input.patientId)))
		.limit(1);
	if (!patientRow) {
		throw new GrowthLoopDomainError(404, "PatientNotFound", "Пациент не найден в текущей организации.");
	}

	if (input.clinicId) {
		const [clinicRow] = await tx
			.select({ id: clinics.id })
			.from(clinics)
			.where(and(eq(clinics.organizationId, organizationId), eq(clinics.id, input.clinicId)))
			.limit(1);
		if (!clinicRow) {
			throw new GrowthLoopDomainError(404, "ClinicNotFound", "Филиал не найден в текущей организации.");
		}
	}

	if (input.treatmentPlanId) {
		const [planRow] = await tx
			.select({ id: treatmentPlans.id })
			.from(treatmentPlans)
			.where(
				and(
					eq(treatmentPlans.organizationId, organizationId),
					eq(treatmentPlans.id, input.treatmentPlanId),
					eq(treatmentPlans.patientId, input.patientId),
				),
			)
			.limit(1);
		if (!planRow) {
			throw new GrowthLoopDomainError(404, "TreatmentPlanNotFound", "План лечения не найден для этого пациента.");
		}
	}

	const [fromDoc] = await tx
		.select({ id: users.id })
		.from(users)
		.where(and(eq(users.organizationId, organizationId), eq(users.id, input.fromDoctorId)))
		.limit(1);
	if (!fromDoc) {
		throw new GrowthLoopDomainError(404, "FromDoctorNotFound", "Направляющий врач не найден в текущей организации.");
	}

	if (input.toDoctorId) {
		const [toDoc] = await tx
			.select({ id: users.id })
			.from(users)
			.where(and(eq(users.organizationId, organizationId), eq(users.id, input.toDoctorId)))
			.limit(1);
		if (!toDoc) {
			throw new GrowthLoopDomainError(404, "ToDoctorNotFound", "Принимающий врач не найден в текущей организации.");
		}
	}

	const slaDueAt = new Date(Date.now() + input.slaHours * 3600_000);
	const [created] = await tx
		.insert(internalClinicalHandoffs)
		.values({
			organizationId,
			clinicId: input.clinicId ?? null,
			patientId: input.patientId,
			treatmentPlanId: input.treatmentPlanId ?? null,
			fromDoctorId: input.fromDoctorId,
			toDoctorId: input.toDoctorId ?? null,
			targetSpecialty: input.targetSpecialty,
			urgency: input.urgency,
			reason: input.reason,
			status: "pending",
			slaDueAt,
		})
		.returning();
	return created;
}

export async function listClinicalHandoffsInTx(
	tx: TenantDb,
	organizationId: string,
	filters?: { status?: string | undefined; toDoctorId?: string | undefined; limit?: number | undefined },
) {
	const conditions = [eq(internalClinicalHandoffs.organizationId, organizationId)];
	if (
		filters?.status === "pending" ||
		filters?.status === "scheduled" ||
		filters?.status === "completed" ||
		filters?.status === "declined" ||
		filters?.status === "lost"
	) {
		conditions.push(eq(internalClinicalHandoffs.status, filters.status));
	}
	if (filters?.toDoctorId) {
		conditions.push(eq(internalClinicalHandoffs.toDoctorId, filters.toDoctorId));
	}
	return tx
		.select()
		.from(internalClinicalHandoffs)
		.where(and(...conditions))
		.orderBy(desc(internalClinicalHandoffs.createdAt))
		.limit(filters?.limit ?? 50);
}
