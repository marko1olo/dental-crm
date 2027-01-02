import { z } from "zod";
import {
	onboardingServiceCategorySchema,
	onboardingServiceSpecialtySchema,
	type OnboardingV2ChecklistResponse,
	type OnboardingV2MyProgress,
	type OnboardingV2TrainingSandboxResponse,
} from "@dental/shared";
import type { ClinicMode, StaffRole } from "@dental/shared";

export type LaunchScaleMode = "solo_doctor" | "small_clinic" | "clinic";

export type WizardScreen =
	| "step0_topology"
	| "fork"
	| "ai_preview"
	| "step1_profile"
	| "step2_pricelist"
	| "step3_team"
	| "success";

export interface WizardEditableService {
	readonly code: string;
	readonly title: string;
	readonly category: z.infer<typeof onboardingServiceCategorySchema>;
	readonly specialty: z.infer<typeof onboardingServiceSpecialtySchema>;
	readonly basePriceKopecks: number;
	readonly durationMinutes: number;
	readonly selected: boolean;
}

export interface WizardChairDraft {
	readonly id: string;
	readonly name: string;
	readonly roomNumber: string;
}

export interface WizardStaffInviteDraft {
	readonly id: string;
	readonly fullName: string;
	readonly role: StaffRole;
	readonly specialty: z.infer<typeof onboardingServiceSpecialtySchema>;
	readonly phone: string;
	readonly email: string;
}

export interface WizardProfileDraft {
	readonly name: string;
	readonly legalName: string;
	readonly inn: string;
	readonly kpp: string;
	readonly ogrn: string;
	readonly phone: string;
	readonly address: string;
	readonly timezone: string;
}

export interface WizardScheduleDraft {
	readonly workdayStart: string;
	readonly workdayEnd: string;
	readonly workingDays: readonly number[];
	readonly defaultVisitMinutes: number;
}

export const onboardingV2AiPreviewServiceSchema = z
	.object({
		code: z.string(),
		title: z.string(),
		category: z.string(),
		specialty: z.string(),
		basePriceKopecks: z.number().int().nonnegative(),
		durationMinutes: z.number().int().positive(),
	})
	.strict();

export const onboardingV2AiPreviewResponseSchema = z
	.object({
		dryRun: z.boolean(),
		clinicName: z.string(),
		timezone: z.string(),
		chairsCount: z.number().int().positive(),
		chairs: z.array(z.string()),
		doctorsCount: z.number().int().nonnegative(),
		shifts30DaysCount: z.number().int().nonnegative(),
		servicesCount: z.number().int().nonnegative(),
		services: z.array(onboardingV2AiPreviewServiceSchema),
	})
	.strict();

export type OnboardingV2AiPreviewResponse = z.infer<typeof onboardingV2AiPreviewResponseSchema>;

export const onboardingV2PendingInviteSchema = z
	.object({
		email: z.string(),
		role: z.string(),
		inviteLink: z.string().nullable(),
		expiresAt: z.string(),
		redacted: z.boolean().optional(),
	})
	.strict();

export const onboardingV2PendingCredentialSchema = z
	.object({
		fullName: z.string(),
		role: z.string(),
		tempPin: z.string().nullable(),
		note: z.string(),
		redacted: z.boolean().optional(),
	})
	.strict();

export const onboardingV2CompleteResponseSchema = z
	.object({
		success: z.boolean(),
		clinicId: z.string().uuid(),
		mode: z.enum(["solo_doctor", "one_chair", "small_clinic", "network_clinic"]),
		timezone: z.string(),
		chairsCount: z.number().int().nonnegative(),
		servicesCreatedCount: z.number().int().nonnegative(),
		staffCreatedCount: z.number().int().nonnegative(),
		pendingInvites: z.array(onboardingV2PendingInviteSchema).optional(),
		pendingCredentials: z.array(onboardingV2PendingCredentialSchema).optional(),
		onboardingCompleted: z.boolean(),
	})
	.strict();

export type OnboardingV2CompleteResponse = z.infer<typeof onboardingV2CompleteResponseSchema>;

export const onboardingV2SandboxPurgeResponseSchema = z
	.object({
		cleared: z.boolean(),
		deletedPatientsCount: z.number().int().nonnegative(),
		deletedAppointmentsCount: z.number().int().nonnegative(),
		deletedVisitsCount: z.number().int().nonnegative(),
		deletedInvoicesCount: z.number().int().nonnegative(),
	})
	.strict();

export type OnboardingV2SandboxPurgeResponse = z.infer<typeof onboardingV2SandboxPurgeResponseSchema>;

export type {
	ClinicMode,
	OnboardingV2ChecklistResponse,
	OnboardingV2MyProgress,
	OnboardingV2TrainingSandboxResponse,
	StaffRole,
};

export const CHECKLIST_MANAGER_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"admin",
	"head_doctor",
	"chief_doctor",
	"manager",
	"senior_admin",
	"system_admin",
]);

export function canManageClinicChecklist(role: string | null | undefined): boolean {
	if (!role) return false;
	return CHECKLIST_MANAGER_ROLES.has(role);
}
