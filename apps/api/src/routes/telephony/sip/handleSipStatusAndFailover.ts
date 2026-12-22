import type { FastifyReply, FastifyRequest } from "fastify";
import { TelephonyGatewayService } from "../../../services/telephony/telephonyGatewayService.js";
import { telephonySipFailoverBodySchema } from "../types.js";

function extractOrganizationIdParam(params: unknown): string | undefined {
	if (typeof params !== "object" || params === null) return undefined;
	const raw = Reflect.get(params, "organizationId");
	return typeof raw === "string" ? raw : undefined;
}

export async function handleSipStatus(
	request: FastifyRequest,
	reply: FastifyReply,
	orgId: string,
) {
	const rawOrgId = extractOrganizationIdParam(request.params);
	if (rawOrgId && rawOrgId !== orgId) {
		return reply.code(403).send({
			error: "Forbidden",
			message: "Tenant context mismatch for SIP status",
		});
	}

	const status = await TelephonyGatewayService.evaluateTelephonyGatewayStatus(orgId);
	return reply.status(200).send({ success: true, status });
}

export async function handleSipFailover(
	request: FastifyRequest,
	reply: FastifyReply,
	orgId: string,
) {
	const rawOrgId = extractOrganizationIdParam(request.params);
	if (rawOrgId && rawOrgId !== orgId) {
		return reply.code(403).send({
			error: "Forbidden",
			message: "Tenant context mismatch for SIP failover",
		});
	}

	const parsedBody = telephonySipFailoverBodySchema.safeParse(request.body ?? {});
	if (!parsedBody.success) {
		return reply.status(400).send({
			error: "ValidationError",
			message: "forceCloudFallback must be a boolean",
		});
	}

	const force = parsedBody.data.forceCloudFallback;
	await TelephonyGatewayService.setForcedFailover(orgId, force);
	const status = await TelephonyGatewayService.evaluateTelephonyGatewayStatus(orgId);

	return reply.status(200).send({
		success: true,
		failoverActive: force,
		status,
	});
}
