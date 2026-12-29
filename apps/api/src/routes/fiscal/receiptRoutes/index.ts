/**
 * index.ts — Layer 5: Fastify Plugin & Master Coordinator for Fiscal Receipt Routes.
 *
 * Statutory 54-FZ (FFD 1.2 / ФФД 1.2) Fiscal & Split Payment Routes:
 * - POST /api/fiscal/receipts
 * - POST /api/fiscal/validate
 * - POST /api/fiscal/refund
 * - GET  /api/fiscal/sbp-status & POST /api/fiscal/sbp-status
 * - GET  /api/fiscal/devices/status
 * - POST /api/fiscal/devices/test-connection
 * - GET  /api/fiscal/queue
 * - POST /api/fiscal/queue/:id/retry
 * - POST /api/fiscal/queue/retry-all
 * - POST /api/fiscal/queue/auto-retry/start
 * - POST /api/fiscal/queue/auto-retry/stop
 */

import { crptMarkingValidationRequestSchema } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../../core/routeFactories.js";
import { attachApiContainerToFastify, getApiContainerForFastify } from "../../../di/createApiContainer.js";
import type { DenteApiContainer, KktTransportPort } from "../../../di/types.js";
import {
	CASHBOX_READ_PERMISSION,
	CASHBOX_WRITE_PERMISSION,
} from "../../../security/cashboxAccessGuard.js";
import { validateCrptMarkingCodes } from "../../../services/kkt/crptMarkingService.js";
import { handleFiscalValidate } from "./receiptDraftHandlers.js";
import { handleFiscalReceipt } from "./receiptFiscalizeHandlers.js";
import {
	handleFiscalCorrection,
	handleFiscalPrescriptionCorrection,
	handleFiscalRefund,
	handleFiscalSelfCorrection,
} from "./receiptCorrectionHandlers.js";
import {
	handleFiscalQueueAutoRetryStart,
	handleFiscalQueueAutoRetryStop,
	handleFiscalQueueList,
	handleFiscalQueueRetry,
	handleFiscalQueueRetryAll,
	handleKktDeviceStatus,
	handleKktTestConnection,
	handleSbpStatus,
} from "./receiptQueryHandlers.js";
import { registerCloudKktRoutes } from "../cloudKktRoutes.js";

const fiscalAuthOptions = {
	requireStaffToken: true,
} as const;

const fiscalMutationSchema = {
	description:
		"Fiscal mutation endpoint with mandatory Idempotency-Key and verified organizationId isolation",
	headers: {
		type: "object",
		required: ["idempotency-key"],
		properties: {
			"idempotency-key": { type: "string" },
			"x-idempotency-key": { type: "string" },
		},
	},
} as const;

const fiscalTelemetrySchema = {
	description:
		"Fiscal telemetry and query endpoint with verified organizationId isolation",
	headers: {
		type: "object",
		properties: {
			"idempotency-key": { type: "string" },
			"x-idempotency-key": { type: "string" },
		},
	},
} as const;

export interface RegisterFiscalReceiptRoutesOptions {
	readonly container?: DenteApiContainer | undefined;
	readonly kktPrinter?: KktTransportPort | undefined;
	readonly allowLoopbackKkt?: boolean | undefined;
	readonly [key: string]: unknown;
}

export async function registerFiscalReceiptRoutes(
	app: FastifyInstance,
	opts?: RegisterFiscalReceiptRoutesOptions,
): Promise<void> {
	if (opts?.container) {
		attachApiContainerToFastify(app, opts.container);
	}
	const container = opts?.container ?? getApiContainerForFastify(app);
	const queueDeps = {
		kktPrinter: opts?.kktPrinter ?? container?.infra.kktPrinter,
		allowLoopbackKkt: opts?.allowLoopbackKkt ?? container?.policies.allowLoopbackKkt,
	};
	// SBP status query & manual confirmation
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/fiscal/sbp-status",
		permission: CASHBOX_READ_PERMISSION,
		authOptions: fiscalAuthOptions,
		handler: async ({ request, reply }) => handleSbpStatus(request, reply),
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/fiscal/sbp-status",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: fiscalAuthOptions,
		schema: fiscalTelemetrySchema,
		handler: async ({ request, reply }) => handleSbpStatus(request, reply),
	});

	// Pre-flight validator
	defineTenantQuery(app, {
		method: "POST",
		path: "/api/fiscal/validate",
		permission: CASHBOX_READ_PERMISSION,
		authOptions: fiscalAuthOptions,
		schema: fiscalTelemetrySchema,
		handler: async ({ request, reply }) => handleFiscalValidate(request, reply),
	});

	// Hardware telemetry & connection ping (KKT hardware I/O strictly outside PG TX)
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/fiscal/devices/status",
		permission: CASHBOX_READ_PERMISSION,
		authOptions: fiscalAuthOptions,
		handler: async ({ request, reply }) => handleKktDeviceStatus(request, reply, queueDeps),
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/fiscal/devices/test-connection",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: fiscalAuthOptions,
		schema: fiscalTelemetrySchema,
		handler: async ({ request, reply }) => handleKktTestConnection(request, reply, queueDeps),
	});

	// Fiscal receipt generation & print
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/fiscal/receipts",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: fiscalAuthOptions,
		schema: fiscalMutationSchema,
		handler: async ({ request, reply }) => handleFiscalReceipt(request, reply),
	});

	// Fiscal refund generation & print
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/fiscal/refund",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: fiscalAuthOptions,
		schema: fiscalMutationSchema,
		handler: async ({ request, reply }) => handleFiscalRefund(request, reply),
	});

	// 54-FZ Correction Receipts (self-initiated & tax authority prescription)
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/fiscal/correction",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: fiscalAuthOptions,
		schema: fiscalMutationSchema,
		handler: async ({ request, reply }) => handleFiscalCorrection(request, reply),
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/fiscal/correction/self-calculation",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: fiscalAuthOptions,
		schema: fiscalMutationSchema,
		handler: async ({ request, reply }) => handleFiscalSelfCorrection(request, reply),
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/fiscal/correction/prescription",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: fiscalAuthOptions,
		schema: fiscalMutationSchema,
		handler: async ({ request, reply }) => handleFiscalPrescriptionCorrection(request, reply),
	});

	// Offline buffer queue management & retries
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/fiscal/queue",
		permission: CASHBOX_READ_PERMISSION,
		authOptions: fiscalAuthOptions,
		handler: async ({ organizationId, tx, request, reply }) =>
			handleFiscalQueueList(request, reply, { organizationId, tx }),
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/fiscal/queue/:id/retry",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: fiscalAuthOptions,
		schema: fiscalMutationSchema,
		handler: async ({ request, reply }) => handleFiscalQueueRetry(request, reply),
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/fiscal/queue/retry-all",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: fiscalAuthOptions,
		schema: fiscalMutationSchema,
		handler: async ({ request, reply }) => handleFiscalQueueRetryAll(request, reply),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/fiscal/queue/auto-retry/start",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: fiscalAuthOptions,
		idempotency: "optional_header",
		schema: fiscalTelemetrySchema,
		handler: async ({ request, reply }) => handleFiscalQueueAutoRetryStart(request, reply),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/fiscal/queue/auto-retry/stop",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: fiscalAuthOptions,
		idempotency: "optional_header",
		schema: fiscalTelemetrySchema,
		handler: async ({ request, reply }) => handleFiscalQueueAutoRetryStop(request, reply),
	});

	/**
	 * POST /api/fiscal/marking/validate
	 * Проверка DataMatrix Честный ЗНАК (ПП РФ 1944, Тег 1260) с таймаутом 1500мс и записью в fiscal_marking_checks.
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/fiscal/marking/validate",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: fiscalAuthOptions,
		schema: fiscalMutationSchema,
		handler: async ({ organizationId, request, reply }) => {
			const parsed = crptMarkingValidationRequestSchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.status(400).send({
					error: "ValidationError",
					message: "Некорректные параметры проверки кодов маркировки.",
					issues: parsed.error.issues,
				});
			}
			const result = await validateCrptMarkingCodes(organizationId, parsed.data);
			return reply.status(200).send(result);
		},
	});

	await registerCloudKktRoutes(app);
}

// Re-export all handlers, constants, and types
export * from "./constants.js";
export * from "./types.js";
export * from "./receiptDraftHandlers.js";
export * from "./receiptFiscalizeHandlers.js";
export * from "./receiptCorrectionHandlers.js";
export * from "./receiptQueryHandlers.js";
