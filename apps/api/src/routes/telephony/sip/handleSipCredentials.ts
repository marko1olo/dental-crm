import type { FastifyReply, FastifyRequest } from "fastify";
import { TelephonyGatewayService } from "../../../services/telephony/telephonyGatewayService.js";
import { telephonySipCredentialsBodySchema } from "../types.js";

export async function handleSipCredentials(
	request: FastifyRequest<{
		Params: { organizationId?: string };
		Body: { extension?: string; staffFullName?: string };
	}>,
	reply: FastifyReply,
	ctx: { organizationId: string; userId?: string | null },
) {
	const orgId = ctx.organizationId;

	const rawOrgId = request.params?.organizationId;
	if (rawOrgId && rawOrgId !== orgId) {
		return reply.code(403).send({
			error: "Forbidden",
			message: "Tenant context mismatch for SIP credentials",
		});
	}

	const parsedBody = telephonySipCredentialsBodySchema.safeParse(request.body ?? {});
	if (!parsedBody.success) {
		return reply.status(400).send({
			error: "ValidationError",
			message: "Invalid SIP credentials request payload",
		});
	}

	const credentials = TelephonyGatewayService.generateWebRtcSipCredentials({
		organizationId: orgId,
		userId: ctx.userId || "anonymous",
		extension: parsedBody.data.extension,
		staffFullName: parsedBody.data.staffFullName,
	});

	return reply.status(200).send({
		success: true,
		organizationId: orgId,
		credentials,
	});
}
