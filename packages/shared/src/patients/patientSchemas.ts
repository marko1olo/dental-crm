/**
 * packages/shared/src/patients/patientSchemas.ts
 *
 * DENTE Dental CRM — Canonical Patient Entity Contracts & Zod Schemas.
 * Single Source of Truth (SSOT) for Patient Profiles, Administrative Profiles,
 * Creation/Update DTOs, and Clinical Insights.
 *
 * Compliant with:
 * - Order of Minzdrav RF 804n & Form 043/u
 * - Federal Law 152-FZ & 323-FZ (Medical Confidentiality & Payload Stripping)
 * - Anonymous Patient Protocol (Rules of 2026)
 * - Exact Kopecks Money Arithmetic (moneyRubSchema)
 */

import { z } from "zod";
import { curatorFunnelStageSchema } from "../curator/index.js";
import {
	clockTimeSchema,
	clockTimeToMinutes,
	isPastOrTodayDateOnlyString,
	normalizeDateOnlyString,
	weekdayIndexSchema,
} from "../datetime/index.js";
import { documentKindSchema } from "../documents/documentKind.js";
import { moneyRubSchema, nonNegativeMoneyRubSchema } from "../money.js";
import { normalizePhone } from "../telephony/index.js";

// ─── 1. STATUS & GENDER ──────────────────────────────────────────────────────

export const CLINIC_LOCALE_CODES = [
	"ru-RU",
	"en-US",
	"kk-KZ",
	"uz-Latn-UZ",
	"de-DE",
	"ar-AE",
] as const;

export const clinicLocaleCodeSchema = z.enum(CLINIC_LOCALE_CODES);
export type ClinicLocaleCode = z.infer<typeof clinicLocaleCodeSchema>;

export const patientStatusSchema = z.enum(["active", "archived"]);
export type PatientStatus = z.infer<typeof patientStatusSchema>;

// ─── 2. INPUT VALIDATORS (PHONE & BIRTH DATE) ────────────────────────────────

export const birthDateInputSchema = z
	.string()
	.trim()
	.max(20)
	.refine((value) => !value || isPastOrTodayDateOnlyString(value), {
		message:
			"Дата рождения должна быть реальной датой не позже сегодняшнего дня в формате ГГГГ-ММ-ДД или ДД.ММ.ГГГГ.",
	})
	.transform((value) =>
		value ? (normalizeDateOnlyString(value) ?? value) : value,
	)
	.nullable()
	.optional();

export const patientPhoneInputSchema = z
	.string()
	.trim()
	.max(80)
	.refine((value) => !value || value.replace(/\D/g, "").length >= 5, {
		message:
			"Телефон пациента должен содержать не меньше 5 цифр или быть пустым.",
	})
	.transform((value) => (value ? (normalizePhone(value) ?? value) : value))
	.nullable()
	.optional();

export const patientAdministrativeTextSchema = z
	.string()
	.trim()
	.max(500)
	.nullable()
	.default(null);

// ─── 3. ADMINISTRATIVE PROFILE ───────────────────────────────────────────────

export const patientAdministrativeProfileBaseSchema = z.object({
	identityDocument: z.string().trim().max(240).nullable().default(null),
	taxpayerInn: z
		.string()
		.trim()
		.refine((value) => !value || /^\d{10}$|^\d{12}$/.test(value), {
			message: "ИНН должен состоять из 10 или 12 цифр",
		})
		.transform((v) => (v === "" ? null : v))
		.nullable()
		.default(null),
	registrationAddress: patientAdministrativeTextSchema,
	residentialAddress: patientAdministrativeTextSchema,
	insurancePolicyNumber: z.string().trim().max(120).nullable().default(null),
	dmsInsuranceCompany: z.string().trim().max(240).nullable().optional(),
	dmsPolicyNumber: z.string().trim().max(120).nullable().optional(),
	dmsGuaranteeLetterNumber: z.string().trim().max(120).nullable().optional(),
	dmsCoverageLimitKopecks: z.number().int().nonnegative().nullable().optional(),
	// dmsCoverageLimitRub снесён (ROT-030, S54): канон — только целые копейки.
	snils: z.string().trim().max(40).nullable().default(null),
	legalRepresentativeFullName: z
		.string()
		.trim()
		.max(240)
		.nullable()
		.default(null),
	legalRepresentativeRelationship: z
		.string()
		.trim()
		.max(120)
		.nullable()
		.default(null),
	legalRepresentativeIdentityDocument: z
		.string()
		.trim()
		.max(240)
		.nullable()
		.default(null),
	legalRepresentativePhone: z.string().trim().max(80).nullable().default(null),
	familyRelation: z.string().trim().max(120).nullable().optional(),
	preferredDocumentRecipient: z
		.string()
		.trim()
		.max(240)
		.nullable()
		.default(null),
	preferredLocale: clinicLocaleCodeSchema.nullable().optional(),
	preferredAppointmentWeekdays: z.array(weekdayIndexSchema).max(7).default([]),
	preferredAppointmentStart: clockTimeSchema.nullable().default(null),
	preferredAppointmentEnd: clockTimeSchema.nullable().default(null),
	preferredAppointmentNote: patientAdministrativeTextSchema,
	dataProcessingBasisNote: patientAdministrativeTextSchema,
	orthodonticProgress: z.union([z.string().trim().max(10000), z.record(z.unknown())]).nullable().optional().default(null),
	/*
	 * Уровень лояльности (ручной выбор администратором).
	 */
	loyaltyTier: z
		.enum(["standard", "silver", "gold", "platinum"])
		.nullable()
		.optional()
		.default(null),
	/*
	 * Закрепление куратора лечения за пациентом (Фича #27)
	 */
	curatorId: z.string().uuid().nullable().optional().default(null),
	curatorFullName: z.string().trim().max(240).nullable().optional().default(null),
	curatorAssignedAt: z.string().nullable().optional().default(null),
	curatorFunnelStage: curatorFunnelStageSchema.nullable().optional().default(null),
	curatorCommissionPercent: z.number().min(0).max(100).nullable().optional().default(null),
	curatorNotes: z.string().trim().max(2000).nullable().optional().default(null),
	curatorNextContactDate: z.string().nullable().optional().default(null),
	curatorStageUpdatedAt: z.string().nullable().optional().default(null),
	curatorPlanStages: z
		.record(
			z.object({
				stage: curatorFunnelStageSchema,
				updatedAt: z.string(),
				notes: z.string().nullable().optional(),
				curatorId: z.string().nullable().optional(),
			}).strict(),
		)
		.nullable()
		.optional()
		.default(null),
	/*
	 * Режим «Анонимный пациент»
	 */
	isAnonymous: z.boolean().nullable().optional(),
	anonymousCode: z.string().trim().max(80).nullable().optional(),
	consentSignatures: z.record(z.unknown()).nullable().optional(),
	clinicalSafetyProfile: z.record(z.unknown()).nullable().optional(),
	gender: z.enum(["male", "female", "other"]).nullable().optional().default(null),
	insuranceContractId: z.string().uuid().nullable().optional().default(null),
	utmSource: z.string().trim().max(240).nullable().optional(),
	utmMedium: z.string().trim().max(240).nullable().optional(),
	utmCampaign: z.string().trim().max(240).nullable().optional(),
	utmContent: z.string().trim().max(240).nullable().optional(),
	utmTerm: z.string().trim().max(240).nullable().optional(),
	leadSource: z.string().trim().max(240).nullable().optional(),
	advertisingSource: z.string().trim().max(240).nullable().optional(),
	telegramUserId: z.string().trim().max(80).nullable().optional(),
	telegramUsername: z.string().trim().max(120).nullable().optional(),
	portalSessionRevokedAt: z.string().nullable().optional(),
	selectedTreatmentTier: z.string().nullable().optional(),
	treatmentTierSelectedAt: z.string().nullable().optional(),
	treatmentPlanApprovals: z.record(z.unknown()).nullable().optional(),
	somaticQuestionnaire: z.record(z.unknown()).nullable().optional(),
	somaticRiskProfile: z.record(z.unknown()).nullable().optional(),
	somaticAlerts: z.array(z.unknown()).nullable().optional(),
	somaticRiskLevel: z.string().nullable().optional(),
	somaticUpdatedAt: z.string().nullable().optional(),
	legacyExternalId: z.string().trim().max(240).nullable().optional(),
	legacyCardNumber: z.string().trim().max(120).nullable().optional(),
	legacyMetadata: z.record(z.string(), z.string()).nullable().optional(),
	discountPercent: z.number().min(0).max(100).nullable().optional(),
	referralSource: z.string().trim().max(240).nullable().optional(),
	allergies: z.string().trim().max(2000).nullable().optional(),
	chronicConditions: z.string().trim().max(2000).nullable().optional(),
	needsProfileCompletion: z.boolean().nullable().optional(),
}).strict();

export const patientAdministrativeProfileSchema =
	patientAdministrativeProfileBaseSchema.superRefine((value, context) => {
		if (
			value.preferredAppointmentStart &&
			value.preferredAppointmentEnd &&
			clockTimeToMinutes(String(value.preferredAppointmentEnd)) <=
				clockTimeToMinutes(String(value.preferredAppointmentStart))
		) {
			context.addIssue({
				code: "custom",
				path: ["preferredAppointmentEnd"],
				message: "Конец удобного времени приема должен быть позже начала",
			});
		}
	});

export type PatientAdministrativeProfile = z.infer<
	typeof patientAdministrativeProfileSchema
>;

export const updatePatientAdministrativeProfileSchema =
	patientAdministrativeProfileBaseSchema
		.partial()
		.superRefine((value, context) => {
			if (
				(value.preferredAppointmentStart && !value.preferredAppointmentEnd) ||
				(!value.preferredAppointmentStart && value.preferredAppointmentEnd)
			) {
				context.addIssue({
					code: "custom",
					path: value.preferredAppointmentStart
						? ["preferredAppointmentEnd"]
						: ["preferredAppointmentStart"],
					message:
						"Начало и конец удобного времени приема нужно указывать вместе",
				});
			}
			if (
				value.preferredAppointmentStart &&
				value.preferredAppointmentEnd &&
				clockTimeToMinutes(String(value.preferredAppointmentEnd)) <=
					clockTimeToMinutes(String(value.preferredAppointmentStart))
			) {
				context.addIssue({
					code: "custom",
					path: ["preferredAppointmentEnd"],
					message: "Конец удобного времени приема должен быть позже начала",
				});
			}
		});

export type UpdatePatientAdministrativeProfileInput = z.infer<
	typeof updatePatientAdministrativeProfileSchema
>;

// ─── 4. CORE PATIENT SCHEMA ──────────────────────────────────────────────────

export const patientSchema = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	status: patientStatusSchema,
	fullName: z.string().min(1),
	birthDate: z.string().nullable(),
	gender: z.enum(["male", "female", "other"]).nullable().optional().default(null),
	phone: z.string().nullable(),
	phoneMasked: z.string().nullable().optional(),
	phoneRevealed: z.boolean().optional(),
	email: z.string().email().nullable(),
	notes: z.string().nullable(),
	weightKg: z.number().positive().max(500).nullable().optional(),
	isAnonymous: z.boolean().nullable().optional(),
	anonymousCode: z.string().nullable().optional(),
	administrativeProfile: patientAdministrativeProfileSchema
		.nullable()
		.default(null),
	/*
	 * Баланс пациента: оплачено минус запланировано.
	 * Отрицательное значение — долг (moneyRubSchema).
	 * balanceKopecks: канонический целочисленный баланс в копейках (Мандат 8d / BILLING_AND_FINANCE.md).
	 */
	balanceRub: moneyRubSchema.default(0),
	balanceKopecks: z.number().int().default(0),
	debtRub: moneyRubSchema.optional(),
	debtKopecks: z.number().int().optional(),
	/*
	 * Привязка пациента к семейной группе (общий кошелёк).
	 */
	familyGroupId: z.string().uuid().nullable().optional(),
	mergedIntoPatientId: z.string().uuid().nullable().optional(),
	/*
	 * 152-ФЗ / 323-ФЗ ст. 13: Врачебная тайна и клинические диагнозы.
	 * Доступны ТОЛЬКО врачам и клиническому персоналу.
	 */
	diagnosis: z.string().nullable().optional(),
	emr_records: z.array(z.unknown()).nullable().optional(),
	odontogram: z.record(z.unknown()).nullable().optional(),
	clinicalNotes: z.string().nullable().optional(),
	mkb10: z.string().nullable().optional(),
	allergies: z.union([z.array(z.string()), z.string()]).nullable().optional(),
	somaticNotes: z.string().nullable().optional(),
	createdAt: z.string(),
	updatedAt: z.string(),
}).strict();

export type Patient = z.infer<typeof patientSchema>;

// ─── 5. PATIENT INSIGHTS ─────────────────────────────────────────────────────

export const patientInsightRiskSchema = z.enum(["low", "watch", "high"]);
export type PatientInsightRisk = z.infer<typeof patientInsightRiskSchema>;

export const patientInsightSchema = z.object({
	patientId: z.string().uuid(),
	riskLevel: patientInsightRiskSchema,
	riskReasons: z.array(z.string()),
	nextBestAction: z.string(),
	recallDueAt: z.string().nullable(),
	balanceDueRub: nonNegativeMoneyRubSchema,
	openTasks: z.number().int().nonnegative(),
	missingDocumentKinds: z.array(documentKindSchema),
	clinicalFlags: z.array(z.string()),
	adminFlags: z.array(z.string()),
	lastActivityAt: z.string().nullable(),
}).strict();

export type PatientInsight = z.infer<typeof patientInsightSchema>;

// ─── 6. DTO SCHEMAS (CREATE & UPDATE) ─────────────────────────────────────────

export const createPatientSchema = z.object({
	fullName: z.string().trim().min(1).max(240),
	birthDate: birthDateInputSchema,
	phone: patientPhoneInputSchema,
	email: z.string().trim().email().nullable().optional(),
	notes: z.string().trim().max(1000).nullable().optional(),
	weightKg: z.number().positive().max(500).nullable().optional(),
	isAnonymous: z.boolean().optional().default(false),
	anonymousCode: z.string().trim().max(80).optional().nullable(),
	allergies: z.union([z.array(z.string()), z.string()]).nullable().optional(),
	somaticNotes: z.string().nullable().optional(),
	clinicalSafetyProfile: z.record(z.unknown()).nullable().optional(),
	administrativeProfile: patientAdministrativeProfileSchema
		.nullable()
		.optional(),
	snils: z.string().trim().max(32).nullable().optional(),
	allowDuplicate: z.boolean().optional(),
	/**
	 * Флаг экстренного/первичного приёма (МАНДАТ 8e/8n). Только для серверной
	 * enforce обязательных полей: экстренный интейк не блокируется тумблерами
	 * (зеркалит клиентское исключение в evaluatePatientFieldRequirements).
	 * Zod-only: в БД не пишется, drizzle-миграция не требуется.
	 */
	isEmergencyOrPrimary: z.boolean().optional(),
}).strict();

export type CreatePatientInput = z.infer<typeof createPatientSchema>;

export const updatePatientSchema = z.object({
	fullName: z.string().trim().min(1).max(240).optional(),
	birthDate: birthDateInputSchema,
	phone: patientPhoneInputSchema,
	email: z.string().trim().email().nullable().optional(),
	notes: z.string().trim().max(1000).nullable().optional(),
	weightKg: z.number().positive().max(500).nullable().optional(),
	isAnonymous: z.boolean().optional(),
	anonymousCode: z.string().trim().max(80).optional().nullable(),
	allergies: z.union([z.array(z.string()), z.string()]).nullable().optional(),
	somaticNotes: z.string().nullable().optional(),
	familyGroupId: z.string().uuid().nullable().optional(),
	clinicalSafetyProfile: z.record(z.unknown()).nullable().optional(),
	administrativeProfile: patientAdministrativeProfileBaseSchema.partial().nullable().optional(),
	snils: z.string().trim().max(32).nullable().optional(),
	expectedUpdatedAt: z.string().trim().min(1).max(80).optional(),
}).strict();

export type UpdatePatientInput = z.infer<typeof updatePatientSchema>;

export function generateAnonymousPatientCode(): string {
	const rand = Math.floor(100000 + Math.random() * 900000);
	return `АНОНИМ-${rand}`;
}

