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

// ─── ЕДИНЫЙ ИСТОЧНИК ПРАВИЛ (SSOT) ──────────────────────────────────────────
//
// Сервер (POST /api/patients → 422) и клиентская форма создания пациента
// обязаны выносить ОДИНАКОВЫЙ вердикт по обязательности полей. Раньше сервер
// не применял требования вовсе (R34 FR-1), а клиент блокировал только ФИО и
// телефон (R34 FR-2) — подпись «Блокирует сохранение» в настройках врала.
//
// Исключения зеркалятся на обеих сторонах:
// - анонимная карта (isAnonymous) — контактные и паспортные поля неприменимы;
// - экстренный приём (isEmergencyOrPrimary) — МАНДАТ 8e/8n: быстрый интейк
//   в 1 клик не блокируется ничем, кроме ФИО.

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
	/** Ключ требований, например "requireSnils". */
	readonly requirementKey: keyof PatientFieldRequirements;
	/** Человекочитаемый ярлык поля, например "СНИЛС". */
	readonly label: string;
	/** Сообщение для показа оператору. */
	readonly message: string;
}

export interface PatientFieldRequirementsEvaluation {
	/** true = все включённые тумблерами поля заполнены (с учётом исключений). */
	readonly satisfied: boolean;
	/** Список незаполненных обязательных полей (пуст при satisfied). */
	readonly violations: readonly PatientFieldRequirementViolation[];
}

function isFilled(value: string | null | undefined): boolean {
	return Boolean(value && value.trim().length > 0);
}

export function evaluatePatientFieldRequirements(
	draft: PatientFieldRequirementsEvaluationInput,
	requirements: PatientFieldRequirements = DEFAULT_PATIENT_FIELD_REQUIREMENTS,
): PatientFieldRequirementsEvaluation {
	const isAnonymous = draft.isAnonymous === true;
	const isEmergency = draft.isEmergencyOrPrimary === true;
	const exempt = isAnonymous || isEmergency;

	if (exempt) {
		return { satisfied: true, violations: [] };
	}

	const violations: PatientFieldRequirementViolation[] = [];

	if (requirements.requirePhone && !isFilled(draft.phone)) {
		violations.push({
			requirementKey: "requirePhone",
			label: "Телефон",
			message: "Телефон обязателен для регистрации карты",
		});
	}
	if (requirements.requireAdvertisingSource && !isFilled(draft.advertisingSource)) {
		violations.push({
			requirementKey: "requireAdvertisingSource",
			label: "Рекламный источник",
			message: "Укажите рекламный источник обращения",
		});
	}
	if (requirements.requireSnils && !isFilled(draft.snils)) {
		violations.push({
			requirementKey: "requireSnils",
			label: "СНИЛС",
			message: "СНИЛС обязателен по настройкам клиники",
		});
	}
	if (requirements.requireBirthDate && !isFilled(draft.birthDate)) {
		violations.push({
			requirementKey: "requireBirthDate",
			label: "Дата рождения",
			message: "Дата рождения обязательна по настройкам клиники",
		});
	}
	if (requirements.requireIdentityDocument && !isFilled(draft.identityDocument)) {
		violations.push({
			requirementKey: "requireIdentityDocument",
			label: "Паспорт",
			message: "Паспортные данные обязательны по настройкам клиники",
		});
	}

	return { satisfied: violations.length === 0, violations };
}
