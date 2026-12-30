import crypto from "node:crypto";
import {
	calculatePrescriptionExpiration,
	formatDateKeyInTimeZone,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { db } from "../../db/client.js";
import type { TenantDb } from "../../db/rls.js";
import { type patients, users } from "../../db/schema.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { isValidUuid } from "../../utils/httpIdempotency.js";

type PatientRow = typeof patients.$inferSelect;

export function calculatePrescriptionValidityAndNumber(
	formType: string,
	validityPeriod: string,
	now: Date,
	timeZone?: string | null,
) {
	const validityDaysNum =
		validityPeriod === "days_15"
			? 15
			: validityPeriod === "days_30"
				? 30
				: validityPeriod === "year_1"
					? 365
					: 60;

	const todayKey = formatDateKeyInTimeZone(now, resolveValidIanaTimeZone(timeZone));
	const expiresAtIso = calculatePrescriptionExpiration(todayKey, validityDaysNum);
	const expiresAt = new Date(expiresAtIso);

	const year = todayKey.slice(0, 4);
	let prefix = "107-1У";
	let numPrefix = "RX-107";
	if (formType === "form_148_1_u_88") {
		prefix = "148-1У-88";
		numPrefix = "ПКУ-88";
	} else if (formType === "form_148_1_u_04_l") {
		prefix = "148-1У-04Л";
		numPrefix = "ЛЬГ-04";
	}
	const prescriptionNumber = `${numPrefix}-${year}-${crypto.randomInt(100000, 999999)}`;

	return { validityDaysNum, expiresAt, prefix, prescriptionNumber };
}

export function isAnonymousOmsPatient(patient: PatientRow, patientOmsPolicy?: string | null, benefitCode?: string | null) {
	const rawProfile = patient.administrativeProfile;
	const isAdminAnon =
		typeof rawProfile === "object" &&
		rawProfile !== null &&
		"isAnonymous" in rawProfile &&
		rawProfile.isAnonymous === true;
	const isAnon =
		Boolean(patient.fullName?.startsWith("UUID_ANON")) ||
		Boolean(patient.fullName?.toLowerCase().includes("аноним")) ||
		isAdminAnon;
	return isAnon && Boolean(patientOmsPolicy || benefitCode);
}

export async function findPrescribingDoctor(
	orgId: string,
	doctorId?: string | null,
	currentUserId?: string | null,
	txDb: TenantDb = db,
) {
	const explicitDoctorId =
		typeof doctorId === "string" && doctorId.trim().length > 0
			? doctorId.trim()
			: null;
	const targetDoctorId =
		explicitDoctorId ??
		(typeof currentUserId === "string" && currentUserId.trim().length > 0
			? currentUserId.trim()
			: null);
	if (!targetDoctorId || !isValidUuid(targetDoctorId)) {
		return null;
	}

	const [doctor] = await txDb
		.select()
		.from(users)
		.where(and(eq(users.id, targetDoctorId), eq(users.organizationId, orgId)))
		.limit(1);

	if (!doctor || !doctor.isActive || doctor.isMedicalWorker === false) {
		return null;
	}

	const specialties = Array.isArray(doctor.specialties)
		? doctor.specialties.filter((s): s is string => typeof s === "string")
		: null;
	const access = evaluateClinicalAccess(doctor.role, {
		canSignMedicalRecords: doctor.canSignMedicalRecords,
		specialties,
		isMedicalWorker: doctor.isMedicalWorker,
	});
	if (!access.hasClinicalAccess) {
		return null;
	}

	return doctor;
}
