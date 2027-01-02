import type { FastifyPluginAsync } from "fastify";
import {
	defineStreamRoute,
	defineTenantMutation,
} from "../../core/routeFactories.js";
import { verifyClinicBridgeAccess } from "../../security/scopedBridgeAuth.js";
import { handleAsteriskAmiEvent } from "./sip/handleAsteriskAmiEvent.js";
import { handleSipCallTransfer } from "./sip/handleSipCallTransfer.js";
import { handleSipFailover, handleSipStatus } from "./sip/handleSipStatusAndFailover.js";

const SIP_ADMIN_AUTH = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
};

// Local PBX Asterisk AMI callback bridge may authenticate with a clinic/device token without a staff PIN.
const SIP_PBX_BRIDGE_AUTH = {
	allowClinicTokenWithoutStaff: true,
};

export const telephonySipRoutes: FastifyPluginAsync = async (server) => {
	// Gateway Status (TCP socket probing outside PG TX)
	defineStreamRoute(server, {
		method: "GET",
		path: "/sip/status",
		permission: { anyOf: ["communications.read", "settings.read", "clinical.read"] },
		authOptions: SIP_ADMIN_AUTH,
		handler: async ({ organizationId, request, reply }) =>
			handleSipStatus(request, reply, organizationId),
	});

	// Failover (TCP socket probing outside PG TX)
	defineStreamRoute(server, {
		method: "POST",
		path: "/sip/failover",
		permission: { anyOf: ["communications.write", "schedule.write", "settings.write"] },
		authOptions: SIP_ADMIN_AUTH,
		handler: async ({ organizationId, request, reply }) =>
			handleSipFailover(request, reply, organizationId),
	});

	// Asterisk AMI / ARI
	defineTenantMutation(server, {
		method: "POST",
		path: "/asterisk/ami-event",
		permission: { anyOf: ["communications.write", "schedule.write", "settings.write"] },
		authOptions: SIP_PBX_BRIDGE_AUTH,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, principal, request, reply }) => {
			const bridgeAuth = verifyClinicBridgeAccess(request, principal, {
				secretEnvVar: "DENTE_PBX_BRIDGE_SECRET",
				secretHeaderName: "x-dente-pbx-bridge-secret",
				allowedScopes: ["pbx_bridge"],
				allowPairedDeviceClaim: false,
				allowNodeIdClaim: true,
				denyPairedRoleForNodeId: true,
				secretErrorCode: "PbxBridgeSecretRequired",
				secretErrorMessage:
					"Для приёма событий локальной АТС требуется корректный ключ шлюза.",
				claimErrorCode: "PbxBridgeAuthRequired",
				claimErrorMessage:
					"Для приёма событий локальной АТС нужен вход сотрудника или токен сопряжённого шлюза.",
			});
			if (!bridgeAuth.ok) {
				return reply.status(bridgeAuth.statusCode).send({
					error: bridgeAuth.error,
					message: bridgeAuth.message,
				});
			}
			return handleAsteriskAmiEvent(request, reply, organizationId, tx);
		},
	});

	// SIP Transfer (external PBX AMI / Cloud HTTP outside PG TX)
	defineStreamRoute(server, {
		method: "POST",
		path: "/sip/transfer",
		permission: { anyOf: ["communications.write", "schedule.write"] },
		authOptions: SIP_ADMIN_AUTH,
		handler: async ({ organizationId, principal, request, reply }) =>
			handleSipCallTransfer(request, reply, { organizationId, userId: principal.userId }),
	});
};
