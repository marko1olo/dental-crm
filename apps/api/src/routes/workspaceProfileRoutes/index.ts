/**
 * index.ts — Layer 5: Fastify Plugin & Master Coordinator for Workspace Profile Routes.
 *
 * GET  /api/workspace/profile        — load feature flags for current org
 * POST /api/workspace/profile        — save feature flags (individual toggles)
 * POST /api/workspace/preset/:name   — apply a named preset + seed demo data
 *
 * Mandate 8s (Sovereign Scale):
 * - Solo Doctor / Small Clinic / Network presets
 * - Preserves 100% of public AST contracts and API endpoints
 */

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import {
	executeWorkspacePresetApplyTx,
	executeWorkspaceProfileUpdateTx,
	fetchWorkspaceProfileFlags,
} from "./workspaceProfileHandlers.js";

const WORKSPACE_READ_PERMISSIONS = {
	anyOf: [
		"settings.read" as const,
		"schedule.read" as const,
		"clinical.read" as const,
		"patients.read" as const,
		"finance.read" as const,
		"inventory.read" as const,
	],
};

// GET /api/workspace/profile is called pre-PIN by useClinicBootstrapQuery -> ensureWorkspaceProfileLoaded
const WORKSPACE_READ_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
} as const;

const WORKSPACE_WRITE_AUTH_OPTIONS = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

export async function workspaceProfileRoutes(
	fastify: FastifyInstance,
): Promise<void> {
	// GET /api/workspace/profile — какие модули включены у ЭТОЙ клиники
	defineTenantQuery(fastify, {
		path: "/api/workspace/profile",
		permission: WORKSPACE_READ_PERMISSIONS,
		authOptions: WORKSPACE_READ_AUTH_OPTIONS,
		handler: async ({ tx, organizationId }) =>
			fetchWorkspaceProfileFlags(tx, organizationId),
	});

	// 2FP-алиас GET /api/workspace/chairs удалён — канонический список кресел живёт в GET /api/settings/chairs.

	// POST /api/workspace/profile — сохранить частичные признаки модулей
	// (2FP-алиас PATCH /api/workspace/profile удалён)
	defineTenantMutation(fastify, {
		method: "POST",
		path: "/api/workspace/profile",
		permission: "settings.write",
		authOptions: WORKSPACE_WRITE_AUTH_OPTIONS,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request, reply }) =>
			executeWorkspaceProfileUpdateTx(tx, organizationId, request, reply),
	});

const workspacePresetParamsSchema = z
	.object({
		name: z.string(),
	})
	.strict();

	// POST /api/workspace/preset/:name — применить именованный пресет и засеять данные
	defineTenantMutation(fastify, {
		method: "POST",
		path: "/api/workspace/preset/:name",
		permission: "settings.write",
		authOptions: WORKSPACE_WRITE_AUTH_OPTIONS,
		idempotency: "optional_header",
		paramsSchema: workspacePresetParamsSchema,
		handler: async ({ tx, organizationId, params, request, reply }) => {
			return executeWorkspacePresetApplyTx(
				tx,
				organizationId,
				params.name,
				request,
				reply,
			);
		},
	});
}

// 100% Re-export public contracts
export * from "./types.js";
export * from "./workspaceFlagDefaults.js";
export * from "./workspaceFlagStorageHelpers.js";
export * from "./workspaceProfileHandlers.js";
