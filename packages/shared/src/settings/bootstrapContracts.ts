import { z } from "zod";
import { clinicModeSchema } from "../schemas/aiAndEgiszSchemas.js";

export const bootstrapCapabilitiesSchema = z
	.object({
		isSoloDoctor: z.boolean(),
		multiChair: z.boolean(),
		multiBranch: z.boolean(),
		hasMultiBranchNetwork: z.boolean().optional(),
		hasAssistants: z.boolean(),
		hasCurators: z.boolean(),
		hasPayroll: z.boolean(),
		hasPnl: z.boolean(),
		requireInnForWalkin: z.boolean(),
		egiszEnabled: z.boolean(),
		onlineBookingEnabled: z.boolean(),
		telephonyEnabled: z.boolean(),
		familyWalletEnabled: z.boolean(),
	})
	.strict();
export type BootstrapCapabilities = z.infer<typeof bootstrapCapabilitiesSchema>;

export const bootstrapOrganizationSchema = z
	.object({
		id: z.string().uuid(),
		name: z.string(),
		legalName: z.string(),
		inn: z.string().nullable(),
		clinicMode: clinicModeSchema,
		onboardingCompleted: z.boolean(),
		timezone: z.string(),
		activeClinicId: z.string().uuid().nullable(),
		activeClinicName: z.string(),
	})
	.strict();
export type BootstrapOrganization = z.infer<typeof bootstrapOrganizationSchema>;

export const bootstrapBrandingSchema = z
	.object({
		clinicDisplayName: z.string(),
		portalAccentHex: z.string().nullable(),
		brandLogoUrl: z.string().nullable(),
	})
	.strict();

export const bootstrapStaffSchema = z
	.object({
		userId: z.string().nullable(),
		fullName: z.string().nullable(),
		role: z.string().nullable(),
		permissions: z.array(z.string()),
		authorityFlags: z
			.object({
				canSignMedicalRecords: z.boolean(),
				canManageMoney: z.boolean(),
				canManageImports: z.boolean(),
			})
			.strict(),
	})
	.strict();

export const bootstrapOnboardingStatusSchema = z
	.object({
		completed: z.boolean(),
		myProgressStatus: z.string().nullable(),
		trainingSandboxActive: z.boolean(),
	})
	.strict();

export const bootstrapWorkstationSummarySchema = z
	.object({
		id: z.string().uuid(),
		displayName: z.string(),
		platform: z.string(),
		hardwareTier: z.string(),
		lowSpecOverride: z.string(),
	})
	.strict();

export const bootstrapCatalogVersionsSchema = z
	.object({
		icd10Catalog: z.string(),
		consentTemplates: z.string(),
		warrantyPresets: z.string(),
		clinicalBundles: z.string(),
	})
	.strict();

export const bootstrapResponseSchema = z
	.object({
		ok: z.literal(true),
		organization: bootstrapOrganizationSchema,
		branding: bootstrapBrandingSchema,
		capabilities: bootstrapCapabilitiesSchema,
		staff: bootstrapStaffSchema,
		onboarding: bootstrapOnboardingStatusSchema,
		workstation: bootstrapWorkstationSummarySchema.nullable(),
		catalogVersions: bootstrapCatalogVersionsSchema,
		serverTimeIso: z.string(),
	})
	.strict();
export type BootstrapResponse = z.infer<typeof bootstrapResponseSchema>;
