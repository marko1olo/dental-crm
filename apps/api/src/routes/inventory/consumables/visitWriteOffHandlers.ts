/**
 * visitWriteOffHandlers.ts — Layer 2: Fastify route handler for atomic consumable write-off
 * on visit completion (`POST /api/treatment-consumables/apply-deduction`).
 *
 * All visit BOM, batch, carpule, bundle, alert, and soft-overdraft routes live canonically
 * under `/api/inventory/*` (`writeOffModules/*`, `itemCatalogQueries.ts`). Duplicate
 * `/api/treatment-consumables/:organizationId/*` aliases were removed (2FP cleanup).
 */

import type { FastifyInstance } from "fastify";
import { defineTenantMutation } from "../../../core/routeFactories.js";
import { TreatmentConsumablesService } from "../../../services/treatmentConsumablesService.js";
import { treatmentConsumableDeductionRequestSchema } from "./types.js";

const INVENTORY_WRITE_AUTH = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

/**
 * Registers the canonical `POST /apply-deduction` route (live UI caller: `inventoryApi.ts`).
 */
export async function registerVisitWriteOffHandlers(
	server: FastifyInstance,
): Promise<void> {
	// POST /apply-deduction — Idempotent consumable deduction on visit completion (Mandate 8e Doctor Autonomy)
	defineTenantMutation(server, {
		method: "POST",
		path: "/apply-deduction",
		permission: "inventory.write",
		authOptions: INVENTORY_WRITE_AUTH,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const parsed = treatmentConsumableDeductionRequestSchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.status(400).send({
					error: "ValidationError",
					message: parsed.error.errors[0]?.message ?? "Неверные параметры запроса",
				});
			}

			const result = await TreatmentConsumablesService.applyDeduction(
				orgId,
				parsed.data,
				tx,
			);
			return reply.status(200).send(result);
		},
	});
}
