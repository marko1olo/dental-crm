/**
 * outboxRoutes.ts — Fastify routes for EGISZ REMD Outbox and Journal.
 * Mandate 8b compliant (<= 120 lines). Decomposed into ./outbox/
 */

import type { FastifyInstance } from "fastify";
import { defineStreamRoute, defineTenantQuery } from "../../core/routeFactories.js";
import { handleEgiszJournalQuery } from "./outbox/outboxJournalQuery.js";
import { handleOutboxReceipt } from "./outbox/outboxReceiptHandlers.js";
import {
	handleOutboxDispatch,
	handleOutboxStatus,
	handleOutboxSyncStatus,
	outboxDispatchSchema,
} from "./outbox/outboxActionHandlers.js";
import { MEDLEGAL_PERMISSIONS } from "../medlegal/medlegalRbac.js";

const EGISZ_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
} as const;

export function registerEgiszOutboxRoutes(app: FastifyInstance): void {
	// Action routes (external REMD/OIIS HTTP I/O stays outside open PG transactions)
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/egisz/outbox/dispatch",
		permission: MEDLEGAL_PERMISSIONS.egiszMoSign,
		authOptions: EGISZ_AUTH_OPTIONS,
		schema: outboxDispatchSchema,
		handler: async ({ organizationId, request, reply }) =>
			handleOutboxDispatch(request, reply, organizationId ?? ""),
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/egisz/outbox/sync-status",
		permission: MEDLEGAL_PERMISSIONS.egiszMoSign,
		authOptions: EGISZ_AUTH_OPTIONS,
		handler: async ({ organizationId, request, reply }) =>
			handleOutboxSyncStatus(request, reply, organizationId ?? ""),
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/egisz/outbox/status",
		permission: MEDLEGAL_PERMISSIONS.egiszSlaRead,
		authOptions: EGISZ_AUTH_OPTIONS,
		handler: async ({ organizationId, request, reply }) =>
			handleOutboxStatus(request, reply, organizationId),
	});

	// Journal & Queue list queries
	defineTenantQuery(app, {
		path: "/api/clinical/egisz/outbox",
		permission: MEDLEGAL_PERMISSIONS.egiszSlaRead,
		authOptions: EGISZ_AUTH_OPTIONS,
		handler: async ({ tx, organizationId, request, reply }) =>
			handleEgiszJournalQuery(request, reply, "egisz outbox list", tx, organizationId),
	});
	defineTenantQuery(app, {
		path: "/api/egisz/outbox",
		permission: MEDLEGAL_PERMISSIONS.egiszSlaRead,
		authOptions: EGISZ_AUTH_OPTIONS,
		handler: async ({ tx, organizationId, request, reply }) =>
			handleEgiszJournalQuery(request, reply, "egisz outbox list", tx, organizationId),
	});
	defineTenantQuery(app, {
		path: "/api/egisz/journal",
		permission: MEDLEGAL_PERMISSIONS.egiszSlaRead,
		authOptions: EGISZ_AUTH_OPTIONS,
		handler: async ({ tx, organizationId, request, reply }) =>
			handleEgiszJournalQuery(request, reply, "egisz journal list", tx, organizationId),
	});

	// Receipt route (0-caller alias GET /api/clinical/egisz/visits/:visitId/receipt removed)
	defineTenantQuery(app, {
		path: "/api/egisz/outbox/:outboxId/receipt",
		permission: MEDLEGAL_PERMISSIONS.egiszSlaRead,
		authOptions: EGISZ_AUTH_OPTIONS,
		handler: async ({ organizationId, request, reply }) =>
			handleOutboxReceipt(request, reply, organizationId),
	});
}
