/**
 * patientFieldRequirements.ts — Single Source of Truth (SSOT) for patient card field requirements (Фича №35).
 * Harmonizes marketing routes, patient validation schemas, and web settings.
 */

import { z } from "zod";

export const patientFieldRequirementsSchema = z.object({
	requirePhone: z.boolean().default(true),
	requireAdvertisingSource: z.boolean().default(false),
	requireSnils: z.boolean().default(false),
	requireBirthDate: z.boolean().default(false),
	requireIdentityDocument: z.boolean().default(false),
}).strict();

export type PatientFieldRequirements = z.infer<
	typeof patientFieldRequirementsSchema
>;

export const DEFAULT_PATIENT_FIELD_REQUIREMENTS: PatientFieldRequirements = {
	requirePhone: true,
	requireAdvertisingSource: false,
	requireSnils: false,
	requireBirthDate: false,
	requireIdentityDocument: false,
};

export const PATIENT_FIELD_REQUIREMENTS_STORAGE_KEY =
	"dental_crm_patient_field_requirements_v1";

export interface PatientFieldRequirementsEvaluationInput {
	readonly fullName: string;
	readonly phone?: string | null | undefined;
	readonly advertisingSource?: string | null | undefined;
	readonly snils?: string | null | undefined;
	readonly birthDate?: string | null | undefined;
	readonly identityDocument?: string | null | undefined;
	readonly isAnonymous?: boolean | null | undefined;
	readonly isEmergencyOrPrimary?: boolean | null | undefined;
}

export interface PatientFieldRequirementViolation {
	readonly requirementKey: keyof PatientFieldRequirements;
	readonly label: string;
	readonly message: string;
}

export interface PatientFieldRequirementsEvaluation {
	readonly satisfied: boolean;
	readonly violations: readonly PatientFieldRequirementViolation[];
}

function isFieldFilled(value: string | null | undefined): boolean {
	return Boolean(value && value.trim().length > 0);
}

/**
 * Evaluates configured patient card field requirements.
 * Anonymous, emergency, and solo_doctor intakes stay unblocked (Mandates 8e / 8n).
 */
export function evaluatePatientFieldRequirements(
	draft: PatientFieldRequirementsEvaluationInput,
	requirements: PatientFieldRequirements = DEFAULT_PATIENT_FIELD_REQUIREMENTS,
	options?: { readonly isSoloDoctor?: boolean | undefined },
): PatientFieldRequirementsEvaluation {
	if (draft.isAnonymous === true || draft.isEmergencyOrPrimary === true || options?.isSoloDoctor === true) {
		return { satisfied: true, violations: [] };
	}

	const violations: PatientFieldRequirementViolation[] = [];
	if (requirements.requirePhone && !isFieldFilled(draft.phone)) {
		violations.push({
			requirementKey: "requirePhone",
			label: "Телефон",
			message: "Телефон обязателен для регистрации карты",
		});
	}
	if (requirements.requireAdvertisingSource && !isFieldFilled(draft.advertisingSource)) {
		violations.push({
			requirementKey: "requireAdvertisingSource",
			label: "Рекламный источник",
			message: "Укажите рекламный источник обращения",
		});
	}
	if (requirements.requireSnils && !isFieldFilled(draft.snils)) {
		violations.push({
			requirementKey: "requireSnils",
			label: "СНИЛС",
			message: "СНИЛС обязателен по настройкам клиники",
		});
	}
	if (requirements.requireBirthDate && !isFieldFilled(draft.birthDate)) {
		violations.push({
			requirementKey: "requireBirthDate",
			label: "Дата рождения",
			message: "Дата рождения обязательна по настройкам клиники",
		});
	}
	if (requirements.requireIdentityDocument && !isFieldFilled(draft.identityDocument)) {
		violations.push({
			requirementKey: "requireIdentityDocument",
			label: "Паспорт",
			message: "Паспортные данные обязательны по настройкам клиники",
		});
	}
	return { satisfied: violations.length === 0, violations };
}
