import type { FastifyReply, FastifyRequest } from "fastify";
import { TelephonyGatewayService } from "../../../services/telephony/telephonyGatewayService.js";
import { telephonySipFailoverBodySchema } from "../types.js";

export async function handleSipStatus(
	request: FastifyRequest<{ Params: { organizationId?: string } }>,
	reply: FastifyReply,
	orgId: string,
) {
	const rawOrgId = request.params?.organizationId;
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
	request: FastifyRequest<{
		Params: { organizationId?: string };
		Body: { forceCloudFallback?: boolean };
	}>,
	reply: FastifyReply,
	orgId: string,
) {
	const rawOrgId = request.params?.organizationId;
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
