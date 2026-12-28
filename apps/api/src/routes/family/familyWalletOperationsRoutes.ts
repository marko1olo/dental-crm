import { kopecksToNumericString, rublesToKopecks } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { requireResolvedStaffOrAdminOrganizationId } from "../../security/tenantContext.js";
import { defineTenantMutation } from "../../core/routeFactories.js";
import { enforcePermissionWhenStaffKnown } from "../../security/permissions.js";
import {
	FamilyWalletError,
	familyWalletService,
} from "../../services/familyWallet/FamilyWalletService.js";
import { familyTopupSchema } from "./familyFinanceTypes.js";

function extractHeaderKey(rawHeader: string | string[] | undefined): string | undefined {
	if (typeof rawHeader === "string") return rawHeader.trim();
	if (Array.isArray(rawHeader) && rawHeader.length > 0 && typeof rawHeader[0] === "string") {
		return rawHeader[0].trim();
	}
	return undefined;
}

export function registerFamilyWalletOperationsRoutes(app: FastifyInstance) {
	// POST /api/finance/family/topup — пополнение кошелька
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/finance/family/topup",
		permission: "finance.write",
		authOptions: { requireStaffToken: true },
		idempotency: "domain_managed",
		onHandlerError: async (err, reply) => {
			const rawStatusCode =
				typeof err === "object" && err !== null ? Reflect.get(err, "statusCode") : undefined;
			const statusCode =
				err instanceof FamilyWalletError
					? err.statusCode
					: typeof rawStatusCode === "number" && rawStatusCode >= 400 && rawStatusCode < 500
						? rawStatusCode
						: null;
			if (statusCode === null) {
				return false;
			}
			const message = err instanceof Error ? err.message : "Не удалось пополнить семейный счёт";
			await reply.code(statusCode).send({
				error: statusCode === 404 ? "NotFound" : statusCode === 409 ? "IdempotencyConflict" : "TopupFailed",
				message,
			});
			return true;
		},
		handler: async ({ tx, request: req, reply }) => {
			const organizationId = await requireResolvedStaffOrAdminOrganizationId(req, reply, "family wallet topup");
			if (!organizationId) return;
			if (!enforcePermissionWhenStaffKnown(req, reply, "finance.write")) return;

			const parsed = familyTopupSchema.safeParse(req.body);
			if (!parsed.success) {
				return reply.code(400).send({ error: "ValidationError", message: "Проверьте сумму пополнения (больше нуля, копейки)." });
			}
			const headerKey = extractHeaderKey(req.headers["idempotency-key"] || req.headers["x-idempotency-key"]);
			const mutationId = parsed.data.clientMutationId?.trim() || headerKey;
			if (!mutationId) {
				return reply.code(400).send({ error: "ValidationError", message: "Ключ операции обязателен для предотвращения повторного пополнения." });
			}

			const result = await familyWalletService.topup({
				organizationId, familyGroupId: parsed.data.familyGroupId, patientId: parsed.data.patientId,
				amountRub: parsed.data.amountRub, amountKopecks: parsed.data.amountKopecks, method: parsed.data.method, clientMutationId: mutationId, notes: parsed.data.comment,
			}, tx);
			const payload = {
				payment: result.payment,
				newBalance: kopecksToNumericString(
					result.newBalanceKopecks !== undefined
						? Number(result.newBalanceKopecks)
						: rublesToKopecks(result.newBalanceRub),
				),
				duplicate: result.duplicate,
			};
			return { success: true, data: payload, ...payload };
		},
	});
}
