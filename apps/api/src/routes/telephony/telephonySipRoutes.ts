import type { FastifyPluginAsync } from "fastify";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { handleAsteriskAmiEvent } from "./sip/handleAsteriskAmiEvent.js";
import { handleSipCallTransfer } from "./sip/handleSipCallTransfer.js";
import { handleSipCredentials } from "./sip/handleSipCredentials.js";
import { handleSipFailover, handleSipStatus } from "./sip/handleSipStatusAndFailover.js";

const SIP_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
};

export const telephonySipRoutes: FastifyPluginAsync = async (server) => {
	// WebRTC SIP Credentials
	defineStreamRoute(server, {
		method: "POST",
		path: "/:organizationId/sip/credentials",
		permission: { anyOf: ["communications.read", "schedule.read", "clinical.read"] },
		authOptions: SIP_AUTH,
		handler: async ({ organizationId, principal, request, reply }) =>
			handleSipCredentials(
				request as Parameters<typeof handleSipCredentials>[0],
				reply,
				{ organizationId, userId: principal.userId },
			),
	});
	defineStreamRoute(server, {
		method: "POST",
		path: "/sip/credentials",
		permission: { anyOf: ["communications.read", "schedule.read", "clinical.read"] },
		authOptions: SIP_AUTH,
		handler: async ({ organizationId, principal, request, reply }) =>
			handleSipCredentials(
				request as Parameters<typeof handleSipCredentials>[0],
				reply,
				{ organizationId, userId: principal.userId },
			),
	});

	// Gateway Status (TCP socket probing outside PG TX)
	defineStreamRoute(server, {
		method: "GET",
		path: "/:organizationId/sip/status",
		permission: { anyOf: ["communications.read", "settings.read", "clinical.read"] },
		authOptions: SIP_AUTH,
		handler: async ({ organizationId, request, reply }) =>
			handleSipStatus(request as Parameters<typeof handleSipStatus>[0], reply, organizationId),
	});
	defineStreamRoute(server, {
		method: "GET",
		path: "/sip/status",
		permission: { anyOf: ["communications.read", "settings.read", "clinical.read"] },
		authOptions: SIP_AUTH,
		handler: async ({ organizationId, request, reply }) =>
			handleSipStatus(request as Parameters<typeof handleSipStatus>[0], reply, organizationId),
	});

	// Failover (TCP socket probing outside PG TX)
	defineStreamRoute(server, {
		method: "POST",
		path: "/:organizationId/sip/failover",
		permission: { anyOf: ["communications.write", "schedule.write", "settings.write"] },
		authOptions: SIP_AUTH,
		handler: async ({ organizationId, request, reply }) =>
			handleSipFailover(request as Parameters<typeof handleSipFailover>[0], reply, organizationId),
	});
	defineStreamRoute(server, {
		method: "POST",
		path: "/sip/failover",
		permission: { anyOf: ["communications.write", "schedule.write", "settings.write"] },
		authOptions: SIP_AUTH,
		handler: async ({ organizationId, request, reply }) =>
			handleSipFailover(request as Parameters<typeof handleSipFailover>[0], reply, organizationId),
	});

	// Asterisk AMI / ARI
	defineStreamRoute(server, {
		method: "POST",
		path: "/:organizationId/asterisk/ami-event",
		permission: { anyOf: ["communications.write", "schedule.write", "settings.write"] },
		authOptions: SIP_AUTH,
		handler: async ({ organizationId, request, reply }) =>
			handleAsteriskAmiEvent(
				request as Parameters<typeof handleAsteriskAmiEvent>[0],
				reply,
				organizationId,
			),
	});
	defineStreamRoute(server, {
		method: "POST",
		path: "/asterisk/ami-event",
		permission: { anyOf: ["communications.write", "schedule.write", "settings.write"] },
		authOptions: SIP_AUTH,
		handler: async ({ organizationId, request, reply }) =>
			handleAsteriskAmiEvent(
				request as Parameters<typeof handleAsteriskAmiEvent>[0],
				reply,
				organizationId,
			),
	});

	// SIP Transfer (external PBX AMI / Cloud HTTP outside PG TX)
	defineStreamRoute(server, {
		method: "POST",
		path: "/:organizationId/sip/transfer",
		permission: { anyOf: ["communications.write", "schedule.write"] },
		authOptions: SIP_AUTH,
		handler: async ({ organizationId, principal, request, reply }) =>
			handleSipCallTransfer(
				request as Parameters<typeof handleSipCallTransfer>[0],
				reply,
				{ organizationId, userId: principal.userId },
			),
	});
	defineStreamRoute(server, {
		method: "POST",
		path: "/sip/transfer",
		permission: { anyOf: ["communications.write", "schedule.write"] },
		authOptions: SIP_AUTH,
		handler: async ({ organizationId, principal, request, reply }) =>
			handleSipCallTransfer(
				request as Parameters<typeof handleSipCallTransfer>[0],
				reply,
				{ organizationId, userId: principal.userId },
			),
	});
};
