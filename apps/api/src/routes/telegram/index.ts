import type { FastifyInstance } from "fastify";
import { attachApiContainerToFastify } from "../../di/createApiContainer.js";
import { requireTelegramControlPlaneAccess } from "./telegramRuntimeContext.js";
import {
	registerTelegramWebhookRoutes,
	type TelegramWebhookRouteOptions,
} from "./webhookIngress.js";
import { registerTelegramStatusRoutes } from "./telegramStatusRoutes.js";
import {
	registerTelegramSettingsRoutes,
	registerTelegramOutboxRoutes,
	registerTelegramLinkRoutes,
	registerTelegramPreviewRoutes,
	registerTelegramBillingRoutes,
} from "./telegramManagementRoutes.js";
import { registerTelegramConnectionHubRoutes } from "./telegramConnectionHub.js";
import { registerTelegramTreatmentPlanCloserRoutes } from "../telegramTreatmentPlanCloser.js";

export { registerTelegramWebhookRoutes } from "./webhookIngress.js";
export { registerTelegramConnectionHubRoutes } from "./telegramConnectionHub.js";
export { registerTelegramTreatmentPlanCloserRoutes } from "../telegramTreatmentPlanCloser.js";

export {
	telegramPhotoSentTextFailedBlockedReason,
	type DenteTelegramOutboxDueWorkerHandle,
	type TelegramOutboxScheduleState,
	type TelegramOutboxDeliveredParts,
} from "./types.js";

export {
	telegramOutboxScheduleState,
	telegramOutboxDeliveredParts,
	telegramOutboxDeliveredPartsForItem,
	deliverTelegramOutboxParts,
} from "./telegramOutboxDelivery.js";

export {
	startDenteTelegramOutboxDueWorker,
} from "./telegramOutboxWorker.js";

export type RegisterTelegramRoutesOptions = TelegramWebhookRouteOptions;

export async function registerTelegramRoutes(
	app: FastifyInstance,
	options?: RegisterTelegramRoutesOptions,
) {
	if (options?.container) {
		attachApiContainerToFastify(app, options.container);
	}
	const telegramControlPlaneRouteOptions = {
		preHandler: requireTelegramControlPlaneAccess,
	};

	await registerTelegramWebhookRoutes(app, options);
	registerTelegramStatusRoutes(app, telegramControlPlaneRouteOptions);
	registerTelegramSettingsRoutes(app, telegramControlPlaneRouteOptions);
	registerTelegramOutboxRoutes(app, telegramControlPlaneRouteOptions);
	registerTelegramLinkRoutes(app, telegramControlPlaneRouteOptions);
	registerTelegramPreviewRoutes(app, telegramControlPlaneRouteOptions);
	registerTelegramBillingRoutes(app, telegramControlPlaneRouteOptions);
	registerTelegramConnectionHubRoutes(app);
	await registerTelegramTreatmentPlanCloserRoutes(app);
}
