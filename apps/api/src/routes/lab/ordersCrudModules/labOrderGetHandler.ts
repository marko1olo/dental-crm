import { DEMO_SHOWCASE_ORG_ID, isDemoOrganizationId } from "@dental/shared";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { TenantTxRunner } from "../../../core/routeFactories.js";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import { auditMedicalAccessFromRequest } from "../../../security/medicalAuditTrail.js";
import { requireVerifiedPrincipal } from "../../../security/unifiedAuthPerimeter.js";
import { publicApiErrorMessage } from "../../../serverModules/lifecycleHooks.js";
import { evaluateLabClinicalAccess } from "../ordersCrudRoutes.js";
import {
	seedDemoLabOrdersIfEmpty,
	selectLabOrdersPageQuery,
} from "./labOrderDbOperations.js";
import { labOrdersQuerySchema } from "./labOrderValidationSchemas.js";

/**
 * GET /api/lab/orders
 * Получение всех заказов лаборатории клиники с возможностью фильтрации по пациенту.
 */
export async function getLabOrdersHandler(
	request: FastifyRequest,
	reply: FastifyReply,
	ctx?: {
		organizationId?: string;
		tx?: TenantDb;
		afterRead?: (fn: () => Promise<void>) => void;
		runReadTx?: TenantTxRunner;
		runWriteTx?: TenantTxRunner;
	},
) {
	let orgId = ctx?.organizationId;
	if (!orgId) {
		const principal = await requireVerifiedPrincipal(request, reply, "clinical.read", {
			allowClinicTokenWithoutStaff: false,
			requireStaffToken: true,
		});
		if (!principal) return;
		orgId = principal.organizationId;
	}

	const { staffRole, evalAccess } = evaluateLabClinicalAccess(request);
	if (!evalAccess.hasClinicalAccess) {
		return reply.code(403).send({
			error: "PermissionDenied",
			permission: "clinical.lab_order.read",
			role: staffRole,
			message: `Отказ в доступе к наряд-заказам ЗТЛ: ${evalAccess.reason}`,
		});
	}

	const runAudit = () =>
		auditMedicalAccessFromRequest(request, {
			organizationId: orgId,
			action: "VIEW_LAB_ORDERS",
			diagnosis: "Реестр наряд-заказов зуботехнической лаборатории",
		});
	if (ctx?.afterRead) {
		ctx.afterRead(runAudit);
	} else {
		await runAudit();
	}

	const parsedQuery = labOrdersQuerySchema.safeParse(request.query);
	if (!parsedQuery.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Параметр patientId должен быть валидным UUID.",
			details: parsedQuery.error.issues,
		});
	}
	const patientId = parsedQuery.data.patientId ?? undefined;
	const limit = parsedQuery.data.limit;
	const cursor = parsedQuery.data.cursor;

	const externalTx = ctx?.tx;
	const readTx: TenantTxRunner = externalTx
		? (fn) => fn(externalTx)
		: (ctx?.runReadTx ?? ((fn) => withTenantReadCtx(orgId, fn)));
	const writeTx: TenantTxRunner =
		ctx?.runWriteTx ?? ((fn) => withTenantWriteCtx(orgId, fn));

	try {
		const initialPage = await readTx(async (tx) =>
			selectLabOrdersPageQuery(tx, orgId, { patientId, limit, cursor }),
		);
		if (initialPage.kind === "invalid_cursor") {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректный курсор пагинации нарядов ЗТЛ.",
			});
		}
		const isDemoOrg = orgId === DEMO_SHOWCASE_ORG_ID || isDemoOrganizationId(orgId);
		let page = initialPage;
		if (initialPage.orders.length === 0 && !patientId && !cursor && isDemoOrg) {
			if (ctx?.afterRead) {
				ctx.afterRead(async () => {
					await withTenantWriteCtx(orgId, (writeTxHandle) =>
						seedDemoLabOrdersIfEmpty(writeTxHandle, orgId),
					);
				});
			} else {
				const seededPage = await writeTx(async (tx) => {
					await seedDemoLabOrdersIfEmpty(tx, orgId);
					return selectLabOrdersPageQuery(tx, orgId, { patientId, limit, cursor });
				});
				if (seededPage.kind === "ok") {
					page = seededPage;
				}
			}
		}

		return reply.code(200).send({
			success: true,
			data: page.orders,
			hasMore: page.hasMore,
			nextCursor: page.nextCursor,
		});
	} catch (err: unknown) {
		request.log.error(
			{ err, orgId, patientId },
			"Failed to load dental laboratory orders in labOrderGetHandler",
		);
		return reply.code(500).send({
			error: "DatabaseError",
			message: publicApiErrorMessage(err, 500),
		});
	}
}
