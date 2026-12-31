import { parseStrictFiniteNumber } from "@dental/shared";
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
	request: FastifyRequest,
	reply: FastifyReply,
	ctx?: { organizationId: string; tx?: TenantDb },
) {
	let orgId = ctx?.organizationId;
	if (!orgId) {
		const verified = await requireVerifiedPrincipal(
			request,
			reply,
			{ anyOf: ["communications.read", "clinical.read"] },
			{ requireStaffToken: true, allowClinicTokenWithoutStaff: false },
		);
		if (!verified) return;
		orgId = verified.organizationId;
	}

	const paramsObj = request.params && typeof request.params === "object" ? request.params : null;
	const rawOrgId = paramsObj && "organizationId" in paramsObj && typeof paramsObj.organizationId === "string"
		? paramsObj.organizationId
		: undefined;
	if (rawOrgId && rawOrgId !== orgId) {
		return reply.code(403).send({
			error: "Forbidden",
			message: "Tenant context mismatch for missed calls",
		});
	}

	const queryObj = request.query && typeof request.query === "object" ? request.query : null;
	const rawLimit = queryObj && "limit" in queryObj ? queryObj.limit : undefined;
	const rawCursor = queryObj && "cursor" in queryObj && typeof queryObj.cursor === "string" ? queryObj.cursor : undefined;
	const rawOnlyOpen = queryObj && "onlyOpen" in queryObj ? queryObj.onlyOpen : undefined;
	const parsedLimit = rawLimit != null ? parseStrictFiniteNumber(rawLimit) : null;
	const limit = Math.min(100, Math.max(1, parsedLimit !== null ? Math.floor(parsedLimit) : 20));
	const cursorCond = buildDescTimestampIdKeysetCondition(
		communicationEvents.createdAt,
		communicationEvents.id,
		decodeTimestampIdCursor(rawCursor),
	);
	const onlyOpen = rawOnlyOpen !== false;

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

