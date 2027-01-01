import {
	clinicSettingsSchema,
	ffd12AgentSignSchema,
	sovereignScalePresetIdSchema,
	updateClinicModeSchema,
	updateClinicProfileSchema,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
	type TenantMutationContext,
} from "../../core/routeFactories.js";
import {
	applyClinicScalePresetInDbDetailed,
	CashBoxNotFoundError,
	ExtraChairsConfirmRequiredError,
	getClinicFiscalSettingsFromDb,
	getClinicSettingsFromDb,
	updateClinicFiscalSettingsInDb,
	updateClinicModeInDb,
	updateClinicProfileInDb,
} from "../../db/settingsQuery.js";
import {
	clinicProfileMutationRejection,
	parseSettingsPayload,
} from "./helpers.js";
import {
	clinicModeValidationMessage,
	clinicProfileValidationMessage,
	clinicScalePresetValidationMessage,
} from "./types.js";

// Local strict schema mirrors @dental/shared applyClinicScalePresetSchema so non-destructive
// preset options work immediately even before L1 rebuilds packages/shared/dist.
const scalePresetRequestSchema = z.object({
	preset: sovereignScalePresetIdSchema,
	confirmResetExtraChairs: z.boolean().optional(),
	applySchedule: z.boolean().optional(),
	hideUnlistedModules: z.boolean().optional(),
	deactivateExtraChairs: z.boolean().optional(),
}).strict();

const updateClinicFiscalSettingsSchema = z.object({
	taxationSystem: z
		.enum(["usn_income", "usn_income_expense", "psn", "osn", "patent", "osno", "eshn", "esxn"])
		.optional(),
	ofdProvider: z
		.enum(["platforma_ofd", "taxcom", "sbis", "first_ofd", "kontur_ofd"])
		.nullable()
		.optional(),
	ffdVersion: z.enum(["1.2", "1.05"]).optional(),
	autoSendReceipt: z.boolean().optional(),
	allowAutonomousBuffer: z.boolean().optional(),
	cashBoxId: z.string().uuid().nullable().optional(),
	cashBoxName: z.string().trim().min(1).max(120).optional(),
	kkmModel: z.string().trim().max(120).nullable().optional(),
	kkmSerialNumber: z.string().trim().max(64).nullable().optional(),
	branchId: z.string().trim().max(120).nullable().optional(),
	kkmActive: z.boolean().optional(),
	agentSign: z.union([ffd12AgentSignSchema, z.literal("none")]).nullable().optional(),
}).strict();

const settingsReadPermission = {
	anyOf: ["settings.read", "schedule.read", "clinical.read"],
} as const;

const staffOnlyAuthOptions = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const settingsMutationAuthOptions = staffOnlyAuthOptions;

export function registerClinicProfileRoutes(app: FastifyInstance): void {
	for (const path of ["/api/settings/clinic/profile"] as const) {
		defineTenantQuery(app, {
			method: "GET",
			path,
			permission: settingsReadPermission,
			authOptions: staffOnlyAuthOptions,
			handler: async ({ tx, organizationId: orgId }) => {
				const settings = await getClinicSettingsFromDb(orgId, tx);
				return clinicSettingsSchema.parse(settings).profile;
			},
		});
	}

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/settings/clinic/fiscal",
		permission: "settings.read",
		authOptions: staffOnlyAuthOptions,
		handler: async ({ tx, organizationId }) => {
			return getClinicFiscalSettingsFromDb(organizationId, tx);
		},
	});

	const handleUpdateFiscalSettings = async ({
		tx,
		organizationId: orgId,
		request,
		reply,
	}: TenantMutationContext<undefined, undefined, undefined>) => {
		const input = parseSettingsPayload(
			updateClinicFiscalSettingsSchema,
			request.body,
		);
		if (!input) {
			reply.code(400);
			return {
				error: "ClinicFiscalValidationFailed",
				message: "Некорректные параметры налогообложения или кассы.",
			};
		}
		try {
			return await updateClinicFiscalSettingsInDb(orgId, input, tx);
		} catch (error) {
			if (error instanceof CashBoxNotFoundError) {
				reply.code(404);
				return {
					error: error.code,
					message: error.message,
				};
			}
			throw error;
		}
	};

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/settings/clinic/fiscal",
		permission: "settings.write",
		authOptions: settingsMutationAuthOptions,
		idempotency: "exempt_idempotent_put_or_delete",
		handler: handleUpdateFiscalSettings,
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/settings/clinic/mode",
		permission: "settings.write",
		authOptions: settingsMutationAuthOptions,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const input = parseSettingsPayload(updateClinicModeSchema, request.body);
			if (!input) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: clinicModeValidationMessage,
				};
			}
			await updateClinicModeInDb(orgId, input.mode, tx);
			const settings = await getClinicSettingsFromDb(orgId, tx);
			return clinicSettingsSchema.parse(settings);
		},
	});

	const handleApplyScalePreset = async ({
		tx,
		organizationId: orgId,
		request,
		reply,
	}: TenantMutationContext<undefined, undefined, undefined>) => {
		const input = parseSettingsPayload(
			scalePresetRequestSchema,
			request.body,
		);
		if (!input) {
			reply.code(400);
			return {
				error: "SettingsValidationError",
				message: clinicScalePresetValidationMessage,
			};
		}
		try {
			const result = await applyClinicScalePresetInDbDetailed(
				orgId,
				input.preset,
				{
					confirmResetExtraChairs: input.confirmResetExtraChairs,
					applySchedule: input.applySchedule,
					hideUnlistedModules: input.hideUnlistedModules,
					deactivateExtraChairs: input.deactivateExtraChairs,
				},
				tx,
			);
			const validated = clinicSettingsSchema.parse(result.settings);
			return {
				...validated,
				presetWarnings: result.warnings,
				preservedExtraChairs: result.preservedExtraChairs,
				preservedSchedule: result.preservedSchedule,
				preservedModules: result.preservedModules,
			};
		} catch (error) {
			if (error instanceof ExtraChairsConfirmRequiredError) {
				reply.code(409);
				return {
					error: error.code,
					message: error.message,
					activeChairsCount: error.activeChairsCount,
					targetChairLimit: error.targetChairLimit,
					extraChairs: error.extraChairs,
				};
			}
			throw error;
		}
	};

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/settings/clinic/scale-preset",
		permission: "settings.write",
		authOptions: settingsMutationAuthOptions,
		idempotency: "optional_header",
		handler: handleApplyScalePreset,
	});

	const handleUpdateClinicProfile = async ({
		tx,
		organizationId: orgId,
		request,
		reply,
	}: TenantMutationContext<undefined, undefined, undefined>) => {
		const input = parseSettingsPayload(updateClinicProfileSchema, request.body);
		if (!input) {
			reply.code(400);
			return {
				error: "ClinicProfileValidationFailed",
				message: clinicProfileValidationMessage,
			};
		}
		try {
			await updateClinicProfileInDb(orgId, input, tx);
			const settings = await getClinicSettingsFromDb(orgId, tx);
			return clinicSettingsSchema.parse(settings);
		} catch (error) {
			return clinicProfileMutationRejection(reply, error);
		}
	};

	const clinicProfileMutationSchema = {
		description: "Clinic profile mutation with mandatory RFC 9562 Idempotency-Key",
		headers: {
			type: "object",
			properties: {
				"idempotency-key": { type: "string" },
				"x-idempotency-key": { type: "string" },
			},
		},
	} as const;

	for (const [method, path] of [
		["PUT", "/api/settings/clinic/profile"],
		["PATCH", "/api/settings/clinic/profile"],
		["POST", "/api/settings/clinic/profile"],
	] as const) {
		defineTenantMutation(app, {
			method,
			path,
			permission: "settings.write",
			authOptions: settingsMutationAuthOptions,
			idempotency: method === "PUT" ? "exempt_idempotent_put_or_delete" : "optional_header",
			schema: clinicProfileMutationSchema,
			handler: handleUpdateClinicProfile,
		});
	}
}
