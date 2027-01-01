import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	listWorkstationProfiles,
	SettingsEngineValidationError,
	upsertWorkstationHeartbeat,
} from "../../services/settings/clinicSettingsEngine.js";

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
			allowClinicTokenWithoutStaff: true,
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
		handler: async ({ tx, organizationId, body }) => {
			const workstation = await upsertWorkstationHeartbeat({
				organizationId,
				...body,
				tx,
			});
			return { ok: true, workstation };
		},
	});
}
