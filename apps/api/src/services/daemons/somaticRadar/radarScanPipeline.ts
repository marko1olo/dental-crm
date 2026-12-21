import { formatDateRu } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicDayBoundsUtc,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { and, desc, eq, gte, inArray, lt, or } from "drizzle-orm";
import { type TenantDb, withTenantReadCtx } from "../../../db/rls.js";
import { listActiveOrganizationIds } from "../../../db/tenantIterator.js";
import { clinicTimeZone } from "../../reports/managerReports/timezone.js";
import {
	appointments,
	electronicPrescriptionItems,
	electronicPrescriptions,
	patientDrugAllergies,
	patients,
	users,
	visits,
} from "../../../db/schema.js";
import { evaluatePatientSomaticRisk } from "./riskEvaluationEngine.js";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import type {
	AppointmentSomaticContextInput,
	PatientSomaticProfileInput,
	SomaticRadarAlert,
	SomaticRadarPreShiftSummary,
} from "./types.js";

const logger = createApiLogger("somaticRadar");
const VISITS_LOOKBACK_DAYS = 365;
const BATCH_VISITS_MAX_ROWS = 2000;

// ─────────────────────────────────────────────────────────────────────────────
// DATABASE INTEGRATION & PRE-SHIFT BATCH SCANNER (LAYER 3)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Executes high-performance 07:30 AM Somatic Radar scan across today's appointments.
 * Eliminates N+1 query patterns using parallel batch requests with inArray under RLS.
 */
export async function runSomaticRadarScan(options?: {
	organizationId?: string | undefined;
	targetDate?: Date | undefined;
	now?: Date | undefined;
	timezone?: string | undefined;
}): Promise<SomaticRadarAlert[]> {
	try {
		const now = options?.now ?? new Date();
		const targetDate = options?.targetDate ?? now;
		const lookbackStart = new Date(now.getTime() - VISITS_LOOKBACK_DAYS * 86_400_000);

		const orgIdFilter = options?.organizationId;

		const orgIdsToScan = orgIdFilter
			? [orgIdFilter]
			: await listActiveOrganizationIds();

		const runScanForOrg = async (tx: TenantDb, scopeOrgId: string) => {
			// Shift boundary: clinic calendar day [startUtc, endUtc) in IANA timezone
			const rawTz =
				options?.timezone?.trim() ||
				(await clinicTimeZone(scopeOrgId, tx)) ||
				DEFAULT_CLINIC_TIMEZONE;
			const orgTz = isValidIanaTimeZone(rawTz)
				? rawTz
				: DEFAULT_CLINIC_TIMEZONE;
			const { startUtc, endUtc } = getClinicDayBoundsUtc(
				getClinicTodayYmd(orgTz, targetDate),
				orgTz,
			);

			const apptConditions = [
				eq(appointments.organizationId, scopeOrgId),
				gte(appointments.startsAt, startUtc),
				lt(appointments.startsAt, endUtc),
				or(
					eq(appointments.status, "planned"),
					eq(appointments.status, "confirmed"),
					eq(appointments.status, "arrived"),
					eq(appointments.status, "in_treatment"),
				),
			];

			// 1. Fetch all appointments scheduled for today
			const todayAppointments = await tx
				.select({
					appointmentId: appointments.id,
					organizationId: appointments.organizationId,
					patientId: appointments.patientId,
					doctorUserId: appointments.doctorUserId,
					startsAt: appointments.startsAt,
					endsAt: appointments.endsAt,
					reason: appointments.reason,
					comment: appointments.comment,
					status: appointments.status,
					patientFullName: patients.fullName,
					patientBirthDate: patients.birthDate,
					patientPhone: patients.phone,
					patientNotes: patients.notes,
					doctorFullName: users.fullName,
				})
				.from(appointments)
				.leftJoin(patients, eq(appointments.patientId, patients.id))
				.leftJoin(users, eq(appointments.doctorUserId, users.id))
				.where(and(...apptConditions))
				.orderBy(appointments.startsAt);

			if (todayAppointments.length === 0) {
				return {
					todayAppointments,
					batchAllergies: [],
					batchVisits: [],
					batchPrescriptionItems: [],
				};
			}

			// Extract unique patient IDs
			const patientIds = Array.from(
				new Set(
					todayAppointments
						.map((a) => a.patientId)
						.filter((id): id is string => Boolean(id)),
				),
			);

			if (patientIds.length === 0) {
				return {
					todayAppointments,
					batchAllergies: [],
					batchVisits: [],
					batchPrescriptionItems: [],
				};
			}

			const allergyConditions = [
				eq(patientDrugAllergies.organizationId, scopeOrgId),
				inArray(patientDrugAllergies.patientId, patientIds),
			];
			const visitConditions = [
				eq(visits.organizationId, scopeOrgId),
				inArray(visits.patientId, patientIds),
				gte(visits.createdAt, lookbackStart),
			];
			const rxConditions = [
				eq(electronicPrescriptions.organizationId, scopeOrgId),
				inArray(electronicPrescriptions.patientId, patientIds),
			];

			const visitLimit = Math.min(Math.max(patientIds.length * 10, 100), BATCH_VISITS_MAX_ROWS);

			const [batchAllergies, batchVisits, batchPrescriptionItems] = await Promise.all([
				tx
					.select({
						patientId: patientDrugAllergies.patientId,
						allergenGroup: patientDrugAllergies.allergenGroup,
						drugInnLatin: patientDrugAllergies.drugInnLatin,
						reactionSeverity: patientDrugAllergies.reactionSeverity,
						clinicalManifestations: patientDrugAllergies.clinicalManifestations,
						hasSamterTriad: patientDrugAllergies.hasSamterTriad,
						notes: patientDrugAllergies.notes,
					})
					.from(patientDrugAllergies)
					.where(and(...allergyConditions)),

				tx
					.select({
						patientId: visits.patientId,
						complaint: visits.complaint,
						anamnesis: visits.anamnesis,
						objectiveStatus: visits.objectiveStatus,
						diagnosis: visits.diagnosis,
						treatmentPlan: visits.treatmentPlan,
						doctorSummary: visits.doctorSummary,
						createdAt: visits.createdAt,
					})
					.from(visits)
					.where(and(...visitConditions))
					.orderBy(desc(visits.createdAt))
					.limit(visitLimit),

				tx
					.select({
						patientId: electronicPrescriptions.patientId,
						innLatin: electronicPrescriptionItems.innLatin,
						signatureDirectionRussian: electronicPrescriptionItems.signatureDirectionRussian,
					})
					.from(electronicPrescriptionItems)
					.innerJoin(
						electronicPrescriptions,
						eq(electronicPrescriptionItems.prescriptionId, electronicPrescriptions.id),
					)
					.where(and(...rxConditions)),
			]);

			return {
				todayAppointments,
				batchAllergies,
				batchVisits,
				batchPrescriptionItems,
			};
		};

		const orgPayloads = await Promise.all(
			orgIdsToScan.map((orgId) =>
				withTenantReadCtx(orgId, (tx) => runScanForOrg(tx, orgId)),
			),
		);
		const todayAppointments = orgPayloads.flatMap((p) => p.todayAppointments);
		const batchAllergies = orgPayloads.flatMap((p) => p.batchAllergies);
		const batchVisits = orgPayloads.flatMap((p) => p.batchVisits);
		const batchPrescriptionItems = orgPayloads.flatMap((p) => p.batchPrescriptionItems);

		if (todayAppointments.length === 0) {
			return [];
		}

		const allergiesByPatient = new Map<
			string,
			Array<{
				allergenGroup: string;
				drugInnLatin: string | null;
				reactionSeverity: string | null;
				clinicalManifestations: string | null;
				hasSamterTriad: boolean | null;
				notes: string | null;
			}>
		>();

		const pastVisitsByPatient = new Map<
			string,
			Array<{
				complaint: string | null;
				anamnesis: string | null;
				objectiveStatus: string | null;
				diagnosis: string | null;
				treatmentPlan: string | null;
				doctorSummary: string | null;
				createdAt: Date;
			}>
		>();

		const activePrescriptionsByPatient = new Map<string, string[]>();

		for (const item of batchAllergies) {
			let patientAllergies = allergiesByPatient.get(item.patientId);
			if (!patientAllergies) {
				patientAllergies = [];
				allergiesByPatient.set(item.patientId, patientAllergies);
			}
			patientAllergies.push(item);
		}

		for (const v of batchVisits) {
			if (!v.patientId) continue;
			let patientVisits = pastVisitsByPatient.get(v.patientId);
			if (!patientVisits) {
				patientVisits = [];
				pastVisitsByPatient.set(v.patientId, patientVisits);
			}
			if (patientVisits.length < 5) {
				patientVisits.push(v);
			}
		}

		for (const p of batchPrescriptionItems) {
			let rxList = activePrescriptionsByPatient.get(p.patientId);
			if (!rxList) {
				rxList = [];
				activePrescriptionsByPatient.set(p.patientId, rxList);
			}
			rxList.push(`${p.innLatin} ${p.signatureDirectionRussian}`);
		}

		const allAlerts: SomaticRadarAlert[] = [];

		for (const appt of todayAppointments) {
			if (!appt.patientId) continue;

			const allergies = allergiesByPatient.get(appt.patientId) ?? [];
			const pastVisits = pastVisitsByPatient.get(appt.patientId) ?? [];
			const activeMedications = activePrescriptionsByPatient.get(appt.patientId) ?? [];

			const anamnesisTexts: string[] = [];
			const diagnosisTexts: string[] = [];

			for (const v of pastVisits) {
				if (v.anamnesis) anamnesisTexts.push(v.anamnesis);
				if (v.complaint) anamnesisTexts.push(v.complaint);
				if (v.doctorSummary) anamnesisTexts.push(v.doctorSummary);
				if (v.diagnosis) diagnosisTexts.push(v.diagnosis);
				if (v.objectiveStatus) diagnosisTexts.push(v.objectiveStatus);
			}

			const patientProfile: PatientSomaticProfileInput = {
				patientId: appt.patientId,
				organizationId: appt.organizationId,
				fullName: appt.patientFullName || "Пациент",
				birthDate: appt.patientBirthDate,
				phone: appt.patientPhone,
				notes: appt.patientNotes,
				allergies,
				pastAnamnesisText: anamnesisTexts.join(" "),
				pastDiagnosesText: diagnosisTexts.join(" "),
				activeMedications,
			};

			const appointmentContext: AppointmentSomaticContextInput = {
				appointmentId: appt.appointmentId,
				organizationId: appt.organizationId,
				doctorId: appt.doctorUserId,
				doctorName: appt.doctorFullName || "Врач клиники",
				startsAt: appt.startsAt,
				endsAt: appt.endsAt,
				reason: appt.reason,
				comment: appt.comment,
			};

			const apptAlerts = evaluatePatientSomaticRisk(patientProfile, appointmentContext, { now });
			allAlerts.push(...apptAlerts);
		}

		return allAlerts;
	} catch (error) {
		logger.error({ err: safeLogError(error) }, "Failed to run somatic radar scan");
		throw error;
	}
}

/**
 * Compiles a pre-shift summary grouped by organization.
 */
export async function runSomaticRadarShiftSummary(options?: {
	organizationId?: string | undefined;
	targetDate?: Date | undefined;
	now?: Date | undefined;
	timezone?: string | undefined;
}): Promise<SomaticRadarPreShiftSummary[]> {
	try {
		const now = options?.now ?? new Date();
		const targetDate = options?.targetDate ?? now;
		const scanArgs: {
			organizationId?: string;
			targetDate?: Date;
			now?: Date;
			timezone?: string;
		} = {
			targetDate,
			now,
		};
		if (options?.organizationId) {
			scanArgs.organizationId = options.organizationId;
		}
		if (options?.timezone !== undefined) {
			scanArgs.timezone = options.timezone;
		}
		const alerts = await runSomaticRadarScan(scanArgs);

		const orgMap = new Map<string, SomaticRadarAlert[]>();

		for (const a of alerts) {
			const orgId = a.organizationId;
			let orgAlerts = orgMap.get(orgId);
			if (!orgAlerts) {
				orgAlerts = [];
				orgMap.set(orgId, orgAlerts);
			}
			orgAlerts.push(a);
		}

		if (options?.organizationId && !orgMap.has(options.organizationId)) {
			orgMap.set(options.organizationId, []);
		}

		const summaries: SomaticRadarPreShiftSummary[] = [];

		for (const [orgId, orgAlerts] of orgMap.entries()) {
			let critical = 0;
			let high = 0;
			let warnings = 0;
			const uniquePatients = new Set<string>();

			for (const a of orgAlerts) {
				uniquePatients.add(a.patientId);
				if (a.urgency === "CRITICAL") critical++;
				else if (a.urgency === "HIGH") high++;
				else warnings++;
			}

			const orgTz =
				options?.timezone?.trim() ||
				(await clinicTimeZone(orgId)) ||
				DEFAULT_CLINIC_TIMEZONE;

			summaries.push({
				id: `somatic_summary_${orgId}_${Date.now()}`,
				organizationId: orgId,
				shiftDate: formatDateRu(targetDate, orgTz),
				totalAppointmentsScanned: orgAlerts.length,
				totalPatientsWithRisk: uniquePatients.size,
				criticalThreatsCount: critical,
				highThreatsCount: high,
				warningsCount: warnings,
				alerts: orgAlerts,
				createdAt: now.toISOString(),
			});
		}

		return summaries;
	} catch (error) {
		logger.error({ err: safeLogError(error) }, "Failed to run somatic radar shift summary");
		throw error;
	}
}
