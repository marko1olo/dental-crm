import type { FastifyReply, FastifyRequest } from "fastify";
import type { TenantDb } from "../../../db/rls.js";
import { TelephonyGatewayService } from "../../../services/telephony/telephonyGatewayService.js";
import { UUID_REGEX } from "../../../services/telephony/telephonySecurity.js";
import { asteriskAmiEventBodySchema } from "../types.js";

function extractOrganizationIdParam(params: unknown): string | undefined {
	if (typeof params !== "object" || params === null) return undefined;
	const raw = Reflect.get(params, "organizationId");
	return typeof raw === "string" ? raw : undefined;
}

export async function handleAsteriskAmiEvent(
	request: FastifyRequest,
	reply: FastifyReply,
	orgId: string,
	tx?: TenantDb,
) {
	const rawOrgId = extractOrganizationIdParam(request.params);
	if (rawOrgId && !UUID_REGEX.test(rawOrgId)) {
		return reply.status(400).send({
			error: "InvalidOrganizationId",
			message: "organizationId must be a valid UUID format",
		});
	}

	// DEF-TEL-10: Предотвращение обхода изоляции арендатора при передаче чужого organizationId в params
	if (rawOrgId && rawOrgId !== orgId) {
		return reply.status(403).send({
			error: "OrganizationMismatch",
			message: "Запрещён доступ к событиям телефонии другой организации.",
		});
	}

	const parsedBody = asteriskAmiEventBodySchema.safeParse(request.body ?? {});
	if (!parsedBody.success) {
		return reply.status(400).send({
			error: "ValidationError",
			message: "Invalid Asterisk AMI event payload",
		});
	}

	const result = await TelephonyGatewayService.processAsteriskAmiEvent(orgId, parsedBody.data, tx);
	return reply.status(200).send(result);
}
