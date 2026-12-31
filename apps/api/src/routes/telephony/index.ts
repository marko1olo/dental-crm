import type { FastifyPluginAsync } from "fastify";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
	defineWebhookRoute,
} from "../../core/routeFactories.js";
import { attachApiContainerToFastify } from "../../di/createApiContainer.js";
import type { DenteApiContainer } from "../../di/types.js";
import { telephonyOutboxService } from "../../services/telephonyOutboxService.js";
import { telephonyRecordingStreamRoutes } from "./telephonyRecordingStreamHandler.js";
import { telephonySipRoutes } from "./telephonySipRoutes.js";
import { telephonyCallerLookupRoutes } from "./telephonyCallerLookupRoutes.js";
import { telephonyCallLifecycleRoutes } from "./telephonyCallLifecycleHandler.js";
import { telephonyCallsListHandler } from "./telephonyCallsListHandler.js";
import { telephonyCallUpdateHandler } from "./telephonyCallUpdateHandler.js";
import { telephonyTranscriptSaveHandler } from "./telephonyTranscriptHandler.js";
import { telephonyMissedCallsHandler } from "./telephonyMissedCallsHandler.js";
import { telephonyOutboundHandler } from "./telephonyOutboundHandler.js";
import {
	telephonySmsHandler,
	type TelephonySmsHandlerDeps,
} from "./telephonySmsHandler.js";
import { telephonyWebhookHandler, type TelephonyWebhookHandlerDeps } from "./telephonyWebhookHandler.js";
import { rfVpbxRoutes, type RfVpbxRoutesOptions } from "./rfVpbxRoutes.js";
import { mobileCompanionRoutes } from "./mobileCompanionHandler.js";

export * from "./types.js";
export * from "./telephonyEngine.js";
export * from "./telephonyWebhookHandler.js";
export * from "./telephonyRecordingStreamHandler.js";
export * from "./telephonyMissedCallsHandler.js";
export * from "./telephonySmsHandler.js";
export * from "./telephonyOutboundHandler.js";
export * from "./telephonyCallLifecycleHandler.js";
export * from "./telephonyCallsListHandler.js";
export * from "./telephonyCallUpdateHandler.js";
export * from "./telephonySipRoutes.js";
export * from "./telephonyCallerLookupRoutes.js";
export * from "./rfVpbxRoutes.js";
export * from "./mobileCompanionHandler.js";
export {
	type NormalizedPhone,
	normalizePhoneNumber,
	authenticatePbxWebhook,
	detectMarketingAttribution,
	isForbiddenPrivateIp,
	validateSsrfSafeRecordingUrl,
} from "../../services/telephony/telephonySecurity.js";
export { telephonyOutboxService } from "../../services/telephonyOutboxService.js";

export interface TelephonyRoutesOptions extends TelephonyWebhookHandlerDeps {
	rfVpbxDeps?: RfVpbxRoutesOptions | undefined;
	container?: DenteApiContainer | undefined;
	smsDeps?: TelephonySmsHandlerDeps | undefined;
}

const TELEPHONY_AUTH = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
};

export const telephonyRoutes: FastifyPluginAsync<TelephonyRoutesOptions> = async (server, options) => {
	if (options.container) {
		attachApiContainerToFastify(server, options.container);
	}
	const smsDeps: TelephonySmsHandlerDeps | undefined =
		options.smsDeps ??
		(options.container
			? {
					requireTimestamp: options.container.policies.requireTelephonySmsTimestamp,
					clock: options.container.clock,
					eventBus: options.container.infra.eventBus,
				}
			: undefined);
	const webhookDeps: TelephonyWebhookHandlerDeps = {
		validateRecordingUrl: options.validateRecordingUrl,
	};

	// Webhooks (SSRF DNS validation & short TX managed inside handler)
	defineWebhookRoute(server, {
		method: "POST",
		path: "/:organizationId/webhook",
		handler: async ({ request, reply }) =>
			telephonyWebhookHandler(request, reply, webhookDeps),
	});
	defineWebhookRoute(server, {
		method: "POST",
		path: "/webhook",
		handler: async ({ request, reply }) =>
			telephonyWebhookHandler(request, reply, webhookDeps),
	});

	// Instant-Ack Outbox Webhook endpoints (<50ms ACK)
	defineWebhookRoute(server, {
		method: "POST",
		path: "/:organizationId/webhook/async",
		handler: async ({ request, reply }) =>
			telephonyOutboxService.handleInstantAck(request, reply),
	});
	defineWebhookRoute(server, {
		method: "POST",
		path: "/webhook/async",
		handler: async ({ request, reply }) =>
			telephonyOutboxService.handleInstantAck(request, reply),
	});

	// SMS Webhooks
	defineWebhookRoute(server, {
		method: "POST",
		path: "/:organizationId/sms/webhook",
		handler: async ({ request, reply }) =>
			telephonySmsHandler(request, reply, smsDeps),
	});
	defineWebhookRoute(server, {
		method: "POST",
		path: "/sms/webhook",
		handler: async ({ request, reply }) =>
			telephonySmsHandler(request, reply, smsDeps),
	});

	// Missed calls SLA
	defineTenantQuery(server, {
		method: "GET",
		path: "/missed-calls",
		permission: { anyOf: ["communications.read", "clinical.read"] },
		authOptions: TELEPHONY_AUTH,
		handler: async ({ organizationId, tx, request, reply }) =>
			telephonyMissedCallsHandler(request, reply, { organizationId, tx }),
	});

	// Telephony Calls List (GET /api/telephony/calls)
	defineTenantQuery(server, {
		method: "GET",
		path: "/calls",
		permission: { anyOf: ["communications.read", "clinical.read"] },
		authOptions: TELEPHONY_AUTH,
		handler: async ({ organizationId, tx, request, reply }) =>
			telephonyCallsListHandler(request, reply, { organizationId, tx }),
	});

	// Update Call Note (PATCH /api/telephony/calls/:id)
	defineTenantMutation(server, {
		method: "PATCH",
		path: "/calls/:id",
		permission: { anyOf: ["communications.write", "schedule.write"] },
		authOptions: TELEPHONY_AUTH,
		idempotency: "optional_header",
		handler: async ({ organizationId, tx, request, reply }) =>
			telephonyCallUpdateHandler(request, reply, { organizationId, tx }),
	});

	// Persist / update Call Speech Transcript in uis_call_speech_transcripts
	defineTenantMutation(server, {
		method: "POST",
		path: "/calls/:id/transcript",
		permission: { anyOf: ["communications.write", "schedule.write"] },
		authOptions: TELEPHONY_AUTH,
		idempotency: "optional_header",
		handler: async ({ organizationId, tx, request, reply }) =>
			telephonyTranscriptSaveHandler(request, reply, { organizationId, tx }),
	});

	// 1-Click Outbound call (external PBX HTTP/AMI dispatch runs outside PG TX)
	defineStreamRoute(server, {
		method: "POST",
		path: "/outbound-call",
		permission: { anyOf: ["communications.write", "schedule.write"] },
		authOptions: TELEPHONY_AUTH,
		handler: async ({ organizationId, runWriteTx, request, reply }) =>
			telephonyOutboundHandler(request, reply, { organizationId, runWriteTx }),
	});

	await server.register(telephonyRecordingStreamRoutes);
	await server.register(telephonySipRoutes);
	await server.register(telephonyCallerLookupRoutes);
	await server.register(telephonyCallLifecycleRoutes);
	await server.register(rfVpbxRoutes, options.rfVpbxDeps ?? {});
	await server.register(mobileCompanionRoutes);
};
