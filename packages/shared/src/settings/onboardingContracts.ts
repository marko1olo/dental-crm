import { z } from "zod";
import { clinicScheduleDraftSchema } from "../onboarding/schemas.js";
import { staffRoleSchema } from "../schemas/aiAndEgiszSchemas.js";

function clockHhMmToMinutes(value: string): number {
	const [hh, mm] = value.split(":");
	return Number(hh) * 60 + Number(mm);
}

export const onboardingV2ScheduleInputSchema = clinicScheduleDraftSchema
	.extend({
		appointmentBufferMinutes: z.number().int().min(0).max(180).optional(),
	})
	.superRefine((value, ctx) => {
		if (clockHhMmToMinutes(value.workdayEnd) <= clockHhMmToMinutes(value.workdayStart)) {
			ctx.addIssue({
				code: "custom",
				path: ["workdayEnd"],
				message: "Окончание рабочего дня должно быть позже начала",
			});
		}
		if (value.workingDays.length > 7) {
			ctx.addIssue({
				code: "custom",
				path: ["workingDays"],
				message: "Выберите не более 7 дней недели",
			});
		}
		if (new Set(value.workingDays).size !== value.workingDays.length) {
			ctx.addIssue({
				code: "custom",
				path: ["workingDays"],
				message: "Дни недели не должны повторяться",
			});
		}
	});
export type OnboardingV2ScheduleInput = z.infer<typeof onboardingV2ScheduleInputSchema>;

export const ONBOARDING_ROLE_TRACK_IDS = [
	"owner",
	"admin",
	"head_doctor",
	"manager",
	"accountant",
	"senior_admin",
	"administrator",
	"registrar",
	"doctor",
	"senior_nurse",
	"assistant",
	"curator",
] as const;

export const onboardingRoleTrackIdSchema = z.enum(ONBOARDING_ROLE_TRACK_IDS);
export type OnboardingRoleTrackId = z.infer<typeof onboardingRoleTrackIdSchema>;

export const onboardingProgressStatusSchema = z.enum([
	"not_started",
	"in_progress",
	"completed",
	"dismissed",
]);
export type OnboardingProgressStatus = z.infer<typeof onboardingProgressStatusSchema>;

export const onboardingServiceCategorySchema = z.enum([
	"therapy",
	"surgery",
	"prosthetics",
	"orthodontics",
	"hygiene",
	"consultation",
]);

export const onboardingServiceSpecialtySchema = z.enum([
	"therapist",
	"surgeon",
	"orthopedist",
	"orthodontist",
	"hygienist",
	"universal",
]);

export const onboardingV2ServiceSelectionItemSchema = z
	.object({
		code: z.string().trim().min(1).max(64),
		title: z.string().trim().min(1).max(200),
		category: onboardingServiceCategorySchema,
		specialty: onboardingServiceSpecialtySchema.default("universal"),
		basePriceKopecks: z.number().int().min(0).max(500_000_000),
		salaryPriceKopecks: z.number().int().min(0).max(500_000_000).optional(),
		durationMinutes: z.number().int().min(5).max(480).default(30),
	})
	.strict();
export type OnboardingV2ServiceSelectionItem = z.infer<
	typeof onboardingV2ServiceSelectionItemSchema
>;

export const onboardingV2ChairInputSchema = z
	.object({
		name: z.string().trim().min(1).max(120),
		roomNumber: z.string().trim().max(40).optional(),
	})
	.strict();

export const onboardingV2DoctorPreviewInputSchema = z
	.object({
		fullName: z.string().trim().min(1).max(160),
		role: staffRoleSchema.default("doctor"),
		specialty: onboardingServiceSpecialtySchema.default("therapist"),
		email: z.string().trim().email().optional(),
		phone: z.string().trim().max(40).optional(),
		chairIndex: z.number().int().min(0).max(100).optional(),
	})
	.strict();

export const onboardingV2AiPreviewBodySchema = z
	.object({
		clinicName: z.string().trim().max(200).optional(),
		timezone: z.string().trim().min(1).max(80).optional(),
		chairsCount: z.number().int().min(1).max(50).default(1),
		chairs: z.array(onboardingV2ChairInputSchema).max(50).optional(),
		doctors: z.array(onboardingV2DoctorPreviewInputSchema).max(50).optional(),
		selectedServiceCodes: z.array(z.string().trim().min(1).max(64)).max(200).optional(),
		workStartHour: z.number().int().min(0).max(23).default(9),
		workEndHour: z.number().int().min(1).max(24).default(21),
	})
	.strict();
export type OnboardingV2AiPreviewBody = z.infer<typeof onboardingV2AiPreviewBodySchema>;

export const onboardingV2ProfileInputSchema = z
	.object({
		name: z.string().trim().min(1).max(200),
		legalName: z.string().trim().max(250).optional(),
		inn: z.string().trim().max(20).optional(),
		kpp: z.string().trim().max(20).optional(),
		ogrn: z.string().trim().max(20).optional(),
		phone: z.string().trim().max(40).optional(),
		address: z.string().trim().max(400).optional(),
		timezone: z.string().trim().min(1).max(80).optional(),
	})
	.strict();

export const onboardingV2CompleteBodySchema = z
	.object({
		profile: onboardingV2ProfileInputSchema,
		mode: z.enum(["solo_doctor", "one_chair", "small_clinic", "clinic"]).default("small_clinic"),
		chairs: z.array(onboardingV2ChairInputSchema).max(50).default([]),
		schedule: onboardingV2ScheduleInputSchema.optional(),
		selectedServiceCodes: z.array(z.string().trim().min(1).max(64)).max(200).optional(),
		selectedServices: z.array(onboardingV2ServiceSelectionItemSchema).max(200).optional(),
		staff: z.array(onboardingV2DoctorPreviewInputSchema).max(50).default([]),
		branding: z
			.object({
				accentColor: z.string().trim().max(32).optional(),
				logoUrl: z.string().trim().max(500).optional(),
			})
			.strict()
			.optional(),
		kkm: z
			.object({
				kkmActive: z.boolean().default(false),
				model: z.string().trim().max(120).optional(),
				serialNumber: z.string().trim().max(120).optional(),
			})
			.strict()
			.optional(),
	})
	.strict();
export type OnboardingV2CompleteBody = z.infer<typeof onboardingV2CompleteBodySchema>;

export const onboardingV2ChecklistItemSchema = z
	.object({
		key: z.string(),
		title: z.string(),
		completed: z.boolean(),
		href: z.string(),
		required: z.boolean(),
	})
	.strict();

export const onboardingV2ChecklistResponseSchema = z
	.object({
		clinicId: z.string().uuid().nullable(),
		onboardingCompleted: z.boolean(),
		clinicMode: z.enum(["solo_doctor", "small_clinic", "clinic"]),
		completionPercent: z.number().int().min(0).max(100),
		items: z.array(onboardingV2ChecklistItemSchema),
	})
	.strict();
export type OnboardingV2ChecklistResponse = z.infer<typeof onboardingV2ChecklistResponseSchema>;

export const onboardingV2TrainingSandboxResponseSchema = z
	.object({
		active: z.boolean(),
		patientId: z.string().uuid().nullable(),
		appointmentId: z.string().uuid().nullable(),
		visitId: z.string().uuid().nullable(),
		treatmentPlanId: z.string().uuid().nullable(),
		invoiceId: z.string().uuid().nullable(),
		expiresAt: z.string().nullable(),
	})
	.strict();
export type OnboardingV2TrainingSandboxResponse = z.infer<
	typeof onboardingV2TrainingSandboxResponseSchema
>;

export const onboardingV2MyProgressSchema = z
	.object({
		roleTrackId: z.string().nullable(),
		status: onboardingProgressStatusSchema,
		completedStepsJson: z.array(z.string()),
		checklistDismissedKeys: z.array(z.string()),
		trainingSandboxPatientId: z.string().uuid().nullable(),
		trainingSandboxExpiresAt: z.string().nullable(),
		startedAt: z.string().nullable(),
		completedAt: z.string().nullable(),
	})
	.strict();
export type OnboardingV2MyProgress = z.infer<typeof onboardingV2MyProgressSchema>;

export const onboardingV2MyProgressPatchSchema = z
	.object({
		roleTrackId: onboardingRoleTrackIdSchema.optional(),
		status: onboardingProgressStatusSchema.optional(),
		completedStepsJson: z.array(z.string().trim().min(1).max(120)).max(200).optional(),
		checklistDismissedKeys: z.array(z.string().trim().min(1).max(120)).max(200).optional(),
	})
	.strict();
export type OnboardingV2MyProgressPatch = z.infer<typeof onboardingV2MyProgressPatchSchema>;
