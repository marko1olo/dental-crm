/**
 * ═══════════════════════════════════════════════════════════════════════════
 * DENTE Dental CRM — Doctor Shift Operations & Mobile PWA (Layer 0: Types)
 *
 * Strict domain types, Zod contracts, status dictionaries and realistic fixtures.
 * Zero runtime business logic dependencies.
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { z } from "zod";
import type { Kopecks } from "../../money.js";

// ─────────────────────────────────────────────────────────────────────────────
// 1. ZOD SCHEMAS & DOMAIN ENUMS
// ─────────────────────────────────────────────────────────────────────────────

export const doctorAppointmentStatusSchema = z.enum([
	"waiting",
	"in_chair",
	"completed",
	"cancelled",
	"no_show",
]);
export type DoctorAppointmentStatus = z.infer<typeof doctorAppointmentStatusSchema>;

export const emr043CardStatusSchema = z.enum([
	"draft",
	"pending_signature",
	"signed",
]);
export type Emr043CardStatus = z.infer<typeof emr043CardStatusSchema>;

export const DOCTOR_APPOINTMENT_STATUS_META: Record<
	DoctorAppointmentStatus,
	{ labelRu: string; badgeColor: string; icon: string; descriptionRu: string }
> = {
	waiting: {
		labelRu: "Ожидает в холле",
		badgeColor: "gold",
		icon: "clock",
		descriptionRu: "Пациент прибыл в клинику и ожидает приглашения в кабинет.",
	},
	in_chair: {
		labelRu: "В кресле",
		badgeColor: "emerald",
		icon: "activity",
		descriptionRu: "Идет прием пациента в стоматологическом кресле.",
	},
	completed: {
		labelRu: "Завершен",
		badgeColor: "teal",
		icon: "check-circle-2",
		descriptionRu: "Прием завершен, оказанные услуги зафиксированы.",
	},
	cancelled: {
		labelRu: "Отменен",
		badgeColor: "rose",
		icon: "x-circle",
		descriptionRu: "Прием отменен пациентом или администратором.",
	},
	no_show: {
		labelRu: "Не явился",
		badgeColor: "muted",
		icon: "user-x",
		descriptionRu: "Пациент не явился на прием без предупреждения.",
	},
};

export const EMR_043_STATUS_META: Record<
	Emr043CardStatus,
	{ labelRu: string; badgeColor: string; descriptionRu: string }
> = {
	draft: {
		labelRu: "Черновик 043/у",
		badgeColor: "muted",
		descriptionRu: "Дневник приема заполняется врачом.",
	},
	pending_signature: {
		labelRu: "Требует подписи ПЭП",
		badgeColor: "gold",
		descriptionRu: "Карта готова к пакетному заверению СМС-кодом.",
	},
	signed: {
		labelRu: "Подписана ПЭП (63-ФЗ)",
		badgeColor: "emerald",
		descriptionRu: "Юридически значимая электронная карта 043/у заверена врачом.",
	},
};

/** Medical service item within a doctor's shift appointment */
export const doctorShiftServiceItemSchema = z.object({
	id: z.string().min(1),
	code804n: z.string().min(1),
	nameRu: z.string().min(1),
	category: z.string().default("therapy"),
	quantity: z.number().int().min(1).default(1),
	unitPriceKop: z.number().int().min(0),
	totalCostKop: z.number().int().min(0),
	discountKop: z.number().int().min(0).default(0),
	finalRevenueKop: z.number().int().min(0),
	directLabZtlCostKop: z.number().int().min(0).default(0),
	directMaterialCostKop: z.number().int().min(0).default(0),
	commissionPercent: z.number().min(0).max(100).optional(),
	earnedDoctorPayoutKop: z.number().int().min(0).optional(),
});
export type DoctorShiftServiceItem = z.infer<typeof doctorShiftServiceItemSchema>;

/** Individual patient appointment on doctor's daily shift */
export const doctorShiftAppointmentSchema = z.object({
	id: z.string().min(1),
	patientId: z.string().min(1),
	patientFullName: z.string().min(1),
	patientBirthDate: z.string().optional(),
	patientPhone: z.string().optional(),
	cardNumber: z.string().min(1),
	doctorId: z.string().min(1),
	doctorFullName: z.string().min(1),
	doctorSpecialty: z.string().optional(),
	startsAtIso: z.string().min(1),
	endsAtIso: z.string().min(1),
	actualStartsAtIso: z.string().optional(),
	actualEndsAtIso: z.string().optional(),
	actualDurationMinutes: z.number().int().min(0).optional(),
	status: doctorAppointmentStatusSchema.default("waiting"),
	chairId: z.string().optional(),
	chairName: z.string().optional(),
	diagnosisIcd10: z.string().optional(),
	diagnosisTooth: z.string().optional(),
	treatmentDescription: z.string().optional(),
	services: z.array(doctorShiftServiceItemSchema).default([]),
	emrCard043uStatus: emr043CardStatusSchema.default("draft"),
	emrSignedAtIso: z.string().optional(),
	emrPepProtocolHash: z.string().optional(),
	emrSignerInfo: z
		.object({
			name: z.string(),
			phoneMasked: z.string(),
			snils: z.string().optional(),
			lawBasis: z.string().default("63-ФЗ ст. 9 (ПЭП) + Приказ 947н"),
		})
		.optional(),
	notes: z.string().optional(),
});
export type DoctorShiftAppointment = z.infer<typeof doctorShiftAppointmentSchema>;

export const doctorShiftBreakTypeSchema = z.enum([
	"doctor_meal",
	"doctor_rest",
	"cabinet_sterilization",
	"airing_sanpin",
	"technical",
]);
export type DoctorShiftBreakType = z.infer<typeof doctorShiftBreakTypeSchema>;

export const doctorShiftBreakIntervalSchema = z.object({
	id: z.string().min(1),
	type: doctorShiftBreakTypeSchema,
	nameRu: z.string().min(1),
	startsAtIso: z.string().min(1),
	endsAtIso: z.string().min(1),
	durationMinutes: z.number().int().min(0),
	notes: z.string().optional(),
});
export type DoctorShiftBreakInterval = z.infer<typeof doctorShiftBreakIntervalSchema>;

export const doctorShiftRecordSchema = z.object({
	id: z.string().min(1),
	shiftNumber: z.string().min(1),
	doctorId: z.string().min(1),
	doctorFullName: z.string().min(1),
	doctorSpecialty: z.string().optional(),
	shiftDateIso: z.string().min(1),
	plannedStartsAtIso: z.string().min(1),
	plannedEndsAtIso: z.string().min(1),
	actualStartsAtIso: z.string().optional(),
	actualEndsAtIso: z.string().optional(),
	status: z.enum(["planned", "in_progress", "completed", "closed"]).default("planned"),
	chairId: z.string().optional(),
	chairName: z.string().optional(),
	cabinetNumber: z.string().optional(),
	breaks: z.array(doctorShiftBreakIntervalSchema).default([]),
	notes: z.string().optional(),
});
export type DoctorShiftRecord = z.infer<typeof doctorShiftRecordSchema>;

/** Real-time financial & operational earnings breakdown for the shift */
export interface DoctorShiftEarningsBreakdown {
	readonly doctorId: string;
	readonly shiftDateIso: string;
	readonly shiftNumber?: string;
	readonly totalAppointmentsCount: number;
	readonly completedAppointmentsCount: number;
	readonly inChairAppointmentsCount: number;
	readonly waitingAppointmentsCount: number;
	readonly cancelledAppointmentsCount: number;
	readonly grossRevenueKop: Kopecks;
	readonly totalLabDeductionsKop: Kopecks;
	readonly totalMaterialDeductionsKop: Kopecks;
	readonly netDealBaseKop: Kopecks;
	readonly totalEarnedDealKop: Kopecks;
	readonly unsignedEmr043Count: number;
	readonly signedEmr043Count: number;
	readonly actualWorkMinutes?: number;
	readonly totalSterilizationMinutes?: number;
	readonly totalBreakMinutes?: number;
	readonly chairUtilizationPercent?: number;
	readonly appointmentBreakdowns: readonly {
		readonly appointmentId: string;
		readonly patientFullName: string;
		readonly status: DoctorAppointmentStatus;
		readonly emrStatus: Emr043CardStatus;
		readonly grossKop: Kopecks;
		readonly labDeductionKop: Kopecks;
		readonly materialDeductionKop: Kopecks;
		readonly dealBaseKop: Kopecks;
		readonly earnedKop: Kopecks;
	}[];
}

/** EMR Batch SMS PEP verification session */
export const emrBatchSigningSessionSchema = z
	.object({
		sessionId: z.string().min(1),
		doctorId: z.string().min(1),
		doctorName: z.string().min(1),
		maskedPhone: z.string().min(1),
		appointmentIds: z.array(z.string()).min(1),
		shiftDateIso: z.string().min(1),
		secretCode: z.string().min(4).max(8),
		expiresAtIso: z.string().min(1),
		attemptsRemaining: z.number().int().min(0).default(3),
		batchHash: z.string().min(8),
		isVerified: z.boolean().default(false),
		isExpired: z.boolean().default(false),
	})
	.strict();
export type EmrBatchSigningSession = z.infer<typeof emrBatchSigningSessionSchema>;

export interface EmrBatchSigningResult {
	readonly success: boolean;
	readonly messageRu: string;
	readonly signedCount: number;
	readonly signedAppointmentIds: readonly string[];
	readonly updatedAppointments: readonly DoctorShiftAppointment[];
	readonly protocolHash: string;
	readonly signedAtIso: string;
}

export const DEFAULT_CATEGORY_COMMISSION_PERCENT: Record<string, number> = {
	therapy: 25,
	orthopedics: 25,
	surgery: 20,
	orthodontics: 25,
	hygiene: 30,
	retail_hygiene: 10,
	pediatric: 25,
};

// ─────────────────────────────────────────────────────────────────────────────
// 2. EXTENDED COLLISION & SCHEDULE VALIDATION TYPES
// ─────────────────────────────────────────────────────────────────────────────

export interface ShiftTimeInterval {
	readonly startsAtIso: string;
	readonly endsAtIso: string;
}

export interface ChairShiftConflict {
	readonly chairId: string;
	readonly chairName?: string | undefined;
	readonly dateIso: string;
	readonly overlappingShifts: readonly {
		readonly shiftId: string;
		readonly doctorId: string;
		readonly doctorFullName: string;
		readonly startsAtIso: string;
		readonly endsAtIso: string;
	}[];
	readonly overlapMinutes: number;
}

export interface DoctorShiftCollision {
	readonly doctorId: string;
	readonly doctorFullName: string;
	readonly dateIso: string;
	readonly conflictingShifts: readonly {
		readonly shiftId: string;
		readonly startsAtIso: string;
		readonly endsAtIso: string;
		readonly chairId?: string | undefined;
	}[];
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. DEMO SHOWCASE FIXTURES (ISOLATED IN ./demoData.ts)
// ─────────────────────────────────────────────────────────────────────────────

export { SAMPLE_DOCTOR_SHIFT_APPOINTMENTS } from "./demo/shiftDemoFixtures.js";
