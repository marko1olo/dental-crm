import { and, desc, eq, or } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { TenantDb } from "../../db/client.js";
import {
	buildDescTimestampIdKeysetCondition,
	decodeTimestampIdCursor,
} from "../../db/keysetPagination.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { communicationEvents } from "../../db/schema.js";
import { requireVerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";

export async function handleListMissedCalls(
	request: FastifyRequest<{
		Params: { organizationId?: string };
		Querystring: { cursor?: string; limit?: number; onlyOpen?: boolean };
	}>,
	reply: FastifyReply,
	ctx?: { organizationId: string; tx?: TenantDb },
) {
	let orgId = ctx?.organizationId;
	if (!orgId) {
		const verified = await requireVerifiedPrincipal(
			request,
			reply,
			{ anyOf: ["communications.read", "clinical.read"] },
			{ allowClinicTokenWithoutStaff: true, allowAdminSecretBypass: true },
		);
		if (!verified) return;
		orgId = verified.organizationId;
	}

	const rawOrgId = request.params?.organizationId;
	if (rawOrgId && rawOrgId !== orgId) {
		return reply.code(403).send({
			error: "Forbidden",
			message: "Tenant context mismatch for missed calls",
		});
	}

	const limit = Math.min(100, Math.max(1, Math.floor(Number(request.query.limit) || 20)));
	const cursorCond = buildDescTimestampIdKeysetCondition(
		communicationEvents.createdAt,
		communicationEvents.id,
		decodeTimestampIdCursor(request.query.cursor),
	);
	const onlyOpen = request.query.onlyOpen !== false;

	const runQuery = async (tx: TenantDb) => {
		const conditions = [
			eq(communicationEvents.organizationId, orgId),
			eq(communicationEvents.channel, "phone"),
		];
		if (onlyOpen) {
			const openStatusCondition = or(
				eq(communicationEvents.status, "needs_call"),
				eq(communicationEvents.status, "failed"),
			);
			if (openStatusCondition) {
				conditions.push(openStatusCondition);
			}
		}
		if (cursorCond) {
			conditions.push(cursorCond);
		}
		return tx
			.select()
			.from(communicationEvents)
			.where(and(...conditions))
			.orderBy(desc(communicationEvents.createdAt), desc(communicationEvents.id))
			.limit(limit);
	};

	const missedCalls = ctx?.tx ? await runQuery(ctx.tx) : await withTenantReadCtx(orgId, runQuery);

	return reply.status(200).send({ success: true, count: missedCalls.length, missedCalls });
}

export const telephonyMissedCallsHandler = handleListMissedCalls;

