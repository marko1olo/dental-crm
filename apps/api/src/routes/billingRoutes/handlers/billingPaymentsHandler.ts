import { kopecksToRubles, rublesToKopecks } from "@dental/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { TenantDb } from "../../../db/client.js";
import { requireResolvedOrganizationId } from "../../../security/tenantContext.js";
import { withTenantReadCtx } from "../../../db/rls.js";
import { payments } from "../../../db/schema.js";
import {
	getRequestIdentity,
	verifyActiveStaffSession,
} from "../../../security/identity.js";
import { isValidUuid } from "../../../utils/httpIdempotency.js";

const billingPaymentsQuerySchema = z
	.object({
		period: z.enum(["day", "week", "month", "quarter", "year"]).optional(),
		patientId: z.string().optional(),
	})
	.strict();

export async function handleGetBillingPayments(
	request: FastifyRequest,
	reply: FastifyReply,
	externalCtx?: { organizationId: string; tx: TenantDb },
) {
	const orgId =
		externalCtx?.organizationId ??
		(await requireResolvedOrganizationId(
			request,
			reply,
			"billing get payments",
		));
	if (reply.sent) return reply;
	if (!orgId) return reply;

	if (!externalCtx) {
		const identity = getRequestIdentity(request);
		if (identity.verified && identity.userId) {
			const sessionOk = await verifyActiveStaffSession(
				request,
				reply,
				orgId,
				identity.userId,
				identity.sessionId,
			);
			if (!sessionOk) return reply;
		}
	}

	const parsedQuery = billingPaymentsQuerySchema.safeParse(request.query ?? {});
	if (!parsedQuery.success) {
		return reply.code(400).send({
			error: "BillingValidationError",
			message: "Некорректные параметры запроса платежей.",
			details: parsedQuery.error.format(),
		});
	}
	const query = parsedQuery.data;
	const period = query.period;
	const patientId = query.patientId?.trim();
	if (patientId && !isValidUuid(patientId)) {
		return reply.code(400).send({
			error: "BillingValidationError",
			message: "Некорректный идентификатор пациента (ожидается UUID).",
		});
	}

	let dateThreshold: Date | undefined;
	const now = new Date();
	if (period === "day") {
		dateThreshold = new Date(now.getFullYear(), now.getMonth(), now.getDate());
	} else if (period === "week") {
		dateThreshold = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
	} else if (period === "month") {
		dateThreshold = new Date(now.getFullYear(), now.getMonth(), 1);
	} else if (period === "quarter") {
		const currentQuarterMonth = Math.floor(now.getMonth() / 3) * 3;
		dateThreshold = new Date(now.getFullYear(), currentQuarterMonth, 1);
	} else if (period === "year") {
		dateThreshold = new Date(now.getFullYear(), 0, 1);
	}

	const conditions = [eq(payments.organizationId, orgId)];
	if (patientId) {
		conditions.push(eq(payments.patientId, patientId));
	}
	if (dateThreshold) {
		conditions.push(sql`${payments.paidAt} >= ${dateThreshold}`);
	}

	const queryPayments = (tx: TenantDb) =>
		tx
			.select()
			.from(payments)
			.where(and(...conditions))
			.orderBy(desc(payments.paidAt))
			.limit(500);
	const rows = externalCtx
		? await queryPayments(externalCtx.tx)
		: await withTenantReadCtx(orgId, queryPayments);

	const data = rows.map((row) => {
		const amountKopecks = Number(row.amountKopecks ?? 0);
		return {
			id: row.id,
			amountRub: kopecksToRubles(amountKopecks),
			amountKopecks,
			status: row.status,
			method: row.method,
			paymentMethod: row.method,
			patientId: row.patientId,
			visitId: row.visitId,
			documentId: row.documentId,
			isPrimaryPatient: true,
			paidAt: row.paidAt ? row.paidAt.toISOString() : undefined,
			createdAt: row.createdAt ? row.createdAt.toISOString() : undefined,
		};
	});

	return reply.send({ success: true, data });
}
