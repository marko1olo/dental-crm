/**
 * useCampaignSegments.ts — Live CRM Patient Segments Calculation Hook.
 * Governed by Mandate 8b (<= 120 lines), Mandate 8e & 8n (Solo Doctor & Quiet Clinic Operations).
 */

import { useMemo } from "react";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { isProfessionalHygieneProcedure } from "../recalls/recallClinicalTriggers";
import { computeSixMonthsAgoDate } from "./launchCampaignService";
import type { PatientSegmentOption } from "./marketingTypes";
import { DEFAULT_PATIENT_SEGMENTS } from "./marketingPresets";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext.js";

export interface ComputeCampaignSegmentsInput {
	readonly patients: ReadonlyArray<{ readonly id: string }>;
	readonly appointments: ReadonlyArray<{
		readonly patientId?: string | null | undefined;
		readonly startsAt?: string | null | undefined;
		readonly serviceName?: string | undefined;
		readonly title?: string | undefined;
	}>;
	readonly treatmentPlanItems: ReadonlyArray<{
		readonly patientId: string;
		readonly status?: string | undefined;
	}>;
	readonly now?: Date | string | number | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

export function computeCampaignSegments(
	input: ComputeCampaignSegmentsInput,
): readonly PatientSegmentOption[] {
	const { patients: livePatients, appointments, treatmentPlanItems, now, clinicTimezone } = input;
	if (!livePatients.length) {
		return DEFAULT_PATIENT_SEGMENTS;
	}

	const sixMonthsAgoMs = computeSixMonthsAgoDate(now, clinicTimezone).getTime();

	const latestAppointmentByPatient = new Map<string, number>();
	const hadHygieneAppointment = new Set<string>();

	for (const appt of appointments) {
		if (!appt.patientId) continue;
		const apptTime = appt.startsAt ? new Date(appt.startsAt).getTime() : 0;
		const currentLatest = latestAppointmentByPatient.get(appt.patientId) ?? 0;
		if (apptTime > currentLatest) {
			latestAppointmentByPatient.set(appt.patientId, apptTime);
		}
		const serviceName = (appt.serviceName || appt.title || "").toLowerCase();
		if (
			serviceName.includes("гигиен") ||
			serviceName.includes("воздушно-абразив") ||
			serviceName.includes("чистк") ||
			isProfessionalHygieneProcedure({ name: serviceName })
		) {
			hadHygieneAppointment.add(appt.patientId);
		}
	}

	let noVisit6mCount = 0;
	let missedHygieneCount = 0;
	const orthoTherapyPatientIds = new Set<string>();

	for (const plan of treatmentPlanItems) {
		const planStatus = plan.status;
		if (
			planStatus === "in_progress" ||
			planStatus === "active" ||
			planStatus === "draft" ||
			!planStatus
		) {
			orthoTherapyPatientIds.add(plan.patientId);
		}
	}

	for (const pt of livePatients) {
		const lastVisitTime = latestAppointmentByPatient.get(pt.id);
		if (lastVisitTime !== undefined) {
			if (lastVisitTime < sixMonthsAgoMs) {
				noVisit6mCount++;
				if (hadHygieneAppointment.has(pt.id)) {
					missedHygieneCount++;
				}
			}
		} else {
			noVisit6mCount++;
		}
	}

	return [
		{
			id: "no_visit_6m",
			name: "Пациенты без визита > 6 мес.",
			count: noVisit6mCount,
			description:
				"Прошли лечение более полугода назад, требуется контрольный осмотр и гигиена",
		},
		{
			id: "missed_hygiene",
			name: "Пропустили регулярную гигиену",
			count: missedHygieneCount,
			description:
				"Индивидуальный график профгигиены нарушен более чем на 2 месяца",
		},
		{
			id: "ortho_therapy",
			name: "Ортодонтия и терапия",
			count: orthoTherapyPatientIds.size,
			description:
				"Пациенты с активными или незавершенными планами терапевтического лечения",
		},
		{
			id: "all_active",
			name: "Вся активная база клиники",
			count: livePatients.length,
			description:
				"Все пациенты с заполненными контактными данными и согласием на информирование",
		},
	];
}

export function useCampaignSegments(): readonly PatientSegmentOption[] {
	const appLogic = useOptionalAppLogicContext();
	const clinicTimezone = useEffectiveClinicTimezone();

	return useMemo(
		() =>
			computeCampaignSegments({
				patients: appLogic?.dashboard?.patients ?? [],
				appointments: appLogic?.dashboard?.appointments ?? [],
				treatmentPlanItems: appLogic?.dashboard?.treatmentPlanItems ?? [],
				clinicTimezone,
			}),
		[
			appLogic?.dashboard?.patients,
			appLogic?.dashboard?.appointments,
			appLogic?.dashboard?.treatmentPlanItems,
			clinicTimezone,
		],
	);
}
