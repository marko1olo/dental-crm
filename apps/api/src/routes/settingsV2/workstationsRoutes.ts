import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { CLINIC_TOKEN_HEADER } from "../../security/identityModules/identityTypes.js";
import { headerValue } from "../../security/identityModules/tokenSignerAndVerifier.js";
import { verifyTokenWithKeyRing } from "../../security/keyRing.js";
import {
	listWorkstationProfiles,
	SettingsEngineValidationError,
	upsertWorkstationHeartbeat,
} from "../../services/settings/clinicSettingsEngine.js";

function extractClinicTokenDeviceFingerprint(request: FastifyRequest): string | null {
	const explicit = headerValue(request, CLINIC_TOKEN_HEADER);
	const authHeader = headerValue(request, "authorization");
	const rawToken =
		explicit ||
		(authHeader && authHeader.toLowerCase().startsWith("bearer ")
			? authHeader.slice(7).trim()
			: null);
	if (!rawToken) return null;
	try {
		const payload = verifyTokenWithKeyRing(rawToken);
		if (!payload) return null;
		const claim = Reflect.get(payload, "deviceFingerprint");
		return typeof claim === "string" && claim.trim().length > 0 ? claim.trim() : null;
	} catch (err: unknown) {
		request.log.warn({ err }, "Failed to decode clinic token deviceFingerprint claim");
		return null;
	}
}

const workstationHeartbeatBodySchema = z
	.object({
		deviceFingerprint: z.string().trim().min(4).max(200),
		displayName: z.string().trim().min(1).max(200),
		platform: z.enum([
			"electron_win",
			"electron_mac",
			"electron_linux",
			"web_desktop",
			"android_apk",
			"ios_web",
		]),
		clinicId: z.string().uuid().nullable().optional(),
		chairId: z.string().uuid().nullable().optional(),
		nodeRole: z
			.enum([
				"server_host",
				"client_workstation",
				"kiosk",
				"lounge_display",
				"second_monitor",
			])
			.optional(),
		hardwareTier: z.enum(["potato", "low", "balanced", "ultra"]).optional(),
		lowSpecOverride: z
			.enum(["auto", "force_low_spec", "force_full"])
			.optional(),
		peripheralsJson: z.record(z.string(), z.unknown()).optional(),
		localBridgesJson: z.record(z.string(), z.unknown()).optional(),
		lanIp: z.string().trim().max(80).nullable().optional(),
		appVersion: z.string().trim().max(80).nullable().optional(),
	})
	.strict();

export function registerWorkstationsRoutes(app: FastifyInstance): void {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/settings/v2/workstations",
		permission: {
			anyOf: ["workstation.read", "settings.read", "system.it_admin"],
		},
		authOptions: {
			requireStaffToken: true,
		},
		handler: async ({ tx, organizationId }) => {
			const workstations = await listWorkstationProfiles(organizationId, tx);
			return { ok: true, workstations };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/settings/v2/workstations/heartbeat",
		permission: {
			anyOf: ["workstation.write", "settings.write", "system.it_admin"],
		},
		authOptions: {
			allowClinicTokenWithoutStaff: true,
		},
		idempotency: "optional_header",
		bodySchema: workstationHeartbeatBodySchema,
		onHandlerError: async (err, reply) => {
			if (err instanceof SettingsEngineValidationError) {
				await reply.code(err.statusCode).send({
					error: err.statusCode === 403 ? "Forbidden" : "SettingsValidationError",
					message: err.message,
				});
				return true;
			}
			return false;
		},
		handler: async ({ tx, organizationId, principal, request, body }) => {
			const isClinicTokenOnly = principal.authMode === "clinic_token";
			const tokenFingerprint = isClinicTokenOnly
				? extractClinicTokenDeviceFingerprint(request)
				: null;
			if (isClinicTokenOnly && tokenFingerprint && tokenFingerprint !== body.deviceFingerprint) {
				throw new SettingsEngineValidationError(
					"Токен устройства не соответствует указанному идентификатору рабочей станции.",
					403,
				);
			}
			const workstation = await upsertWorkstationHeartbeat({
				organizationId,
				...body,
				restrictToTelemetryOnly: isClinicTokenOnly,
				...(isClinicTokenOnly ? { tokenDeviceFingerprint: tokenFingerprint } : {}),
				tx,
			});
			return { ok: true, workstation };
		},
	});
}
