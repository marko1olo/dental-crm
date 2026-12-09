import {
	applyClinicScalePresetSchema,
	clinicSettingsSchema,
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
	applyClinicScalePresetInDb,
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

const updateClinicFiscalSettingsSchema = z.object({
	taxationSystem: z
		.enum(["usn_income", "usn_income_expense", "psn", "osn", "patent", "osno"])
		.optional(),
	ofdProvider: z
		.enum(["platforma_ofd", "taxcom", "sbis", "first_ofd", "kontur_ofd"])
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
}).strict();

const settingsReadPermission = {
	anyOf: ["settings.read", "schedule.read", "clinical.read"],
} as const;

const settingsReadAuthOptions = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

const settingsMutationAuthOptions = {
	requireStaffToken: true,
	allowAdminSecretBypass: true,
} as const;

export function registerClinicProfileRoutes(app: FastifyInstance): void {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/settings/clinic",
		permission: settingsReadPermission,
		authOptions: settingsReadAuthOptions,
		handler: async ({ tx, organizationId: orgId }) => {
			const settings = await getClinicSettingsFromDb(orgId, tx);
			return clinicSettingsSchema.parse(settings);
		},
	});

	for (const path of ["/api/settings/clinic/profile", "/api/settings/clinic-profile"] as const) {
		defineTenantQuery(app, {
			method: "GET",
			path,
			permission: settingsReadPermission,
			authOptions: settingsReadAuthOptions,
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
		authOptions: settingsReadAuthOptions,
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
				message: "Некорректные параметры налогообложения СНО или кассы 54-ФЗ.",
			};
		}
		return updateClinicFiscalSettingsInDb(orgId, input, tx);
	};

	for (const method of ["PUT", "PATCH"] as const) {
		defineTenantMutation(app, {
			method,
			path: "/api/settings/clinic/fiscal",
			permission: "settings.write",
			authOptions: settingsMutationAuthOptions,
			idempotency: method === "PUT" ? "exempt_idempotent_put_or_delete" : "optional_header",
			handler: handleUpdateFiscalSettings,
		});
	}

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
			applyClinicScalePresetSchema,
			request.body,
		);
		if (!input) {
			reply.code(400);
			return {
				error: "SettingsValidationError",
				message: clinicScalePresetValidationMessage,
			};
		}
		const settings = await applyClinicScalePresetInDb(
			orgId,
			input.preset,
			input.confirmResetExtraChairs,
			tx,
		);
		return clinicSettingsSchema.parse(settings);
	};

	for (const method of ["PATCH", "POST"] as const) {
		defineTenantMutation(app, {
			method,
			path: "/api/settings/clinic/scale-preset",
			permission: "settings.write",
			authOptions: settingsMutationAuthOptions,
			idempotency: "optional_header",
			handler: handleApplyScalePreset,
		});
	}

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
		description: "Clinic profile mutation with mandatory RFC 9562 Idempotency-Key and organizationId tenant isolation",
		headers: {
			type: "object",
			properties: {
				"idempotency-key": { type: "string" },
				"x-idempotency-key": { type: "string" },
				organizationid: { type: "string" },
				"x-organization-id": { type: "string" },
			},
		},
	} as const;

	for (const [method, path] of [
		["PUT", "/api/settings/clinic/profile"],
		["PATCH", "/api/settings/clinic/profile"],
		["POST", "/api/settings/clinic/profile"],
		["PUT", "/api/settings/clinic-profile"],
		["PATCH", "/api/settings/clinic-profile"],
		["PUT", "/api/settings/clinic"],
		["PATCH", "/api/settings/clinic"],
		["POST", "/api/settings/clinic"],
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
