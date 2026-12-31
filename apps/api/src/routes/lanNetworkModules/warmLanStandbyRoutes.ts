import type { FastifyInstance, FastifyReply } from "fastify";
import {
	warmStandbyHeartbeatRequestSchema,
	warmStandbyPromoteRequestSchema,
	warmStandbyRegisterRequestSchema,
} from "@dental/shared";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	getWarmStandbyClusterStatusInTx,
	promoteWarmStandbyInTx,
	recordWarmStandbyHeartbeatInTx,
	registerWarmStandbyNodeInTx,
	WarmStandbyError,
} from "../../services/sync/warmLanStandbyService.js";
import {
	lanAdminWriteAuthOptions,
	lanAuthOptions,
	lanReadPermission,
	lanWritePermission,
} from "./lanPairingStoreAndRoutes.js";

async function handleWarmStandbyError(err: unknown, reply: FastifyReply): Promise<boolean> {
	if (err instanceof WarmStandbyError) {
		await reply.status(err.statusCode).send({
			ok: false,
			error: err.code,
			message: err.message,
		});
		return true;
	}
	return false;
}

/**
 * Registers HYB-04 Warm LAN Standby cluster monitoring, heartbeat, and fenced failover routes.
 * Attached via `registerLanNetworkRoutes` (without modifying `routeRegistrar.ts`).
 */
export function registerWarmLanStandbyRoutes(app: FastifyInstance): void {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/network/lan-standby/status",
		permission: lanReadPermission,
		authOptions: lanAuthOptions,
		handler: async ({ tx, organizationId }) => {
			const status = await getWarmStandbyClusterStatusInTx(tx, organizationId);
			return { ok: true, status };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/network/lan-standby/register",
		permission: lanWritePermission,
		authOptions: lanAdminWriteAuthOptions,
		bodySchema: warmStandbyRegisterRequestSchema,
		onHandlerError: handleWarmStandbyError,
		handler: async ({ tx, organizationId, principal, body }) => {
			const result = await registerWarmStandbyNodeInTx(
				tx,
				organizationId,
				body,
				principal.userId ?? null,
			);
			return { ok: true, ...result };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/network/lan-standby/heartbeat",
		permission: lanWritePermission,
		authOptions: lanAuthOptions,
		idempotency: "optional_header",
		bodySchema: warmStandbyHeartbeatRequestSchema,
		onHandlerError: handleWarmStandbyError,
		handler: async ({ tx, organizationId, principal, body }) => {
			const result = await recordWarmStandbyHeartbeatInTx(
				tx,
				organizationId,
				body,
				principal.userId ?? null,
			);
			return { ok: true, ...result };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/network/lan-standby/promote",
		permission: lanWritePermission,
		authOptions: lanAdminWriteAuthOptions,
		bodySchema: warmStandbyPromoteRequestSchema,
		onHandlerError: handleWarmStandbyError,
		handler: async ({ tx, organizationId, principal, body }) => {
			const result = await promoteWarmStandbyInTx(
				tx,
				organizationId,
				body,
				principal.userId ?? null,
			);
			return { ok: true, ...result };
		},
	});
}
