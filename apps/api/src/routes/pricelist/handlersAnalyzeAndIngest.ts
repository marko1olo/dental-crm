import {
	dentalPricelistAnalysisRequestSchema,
	dentalPricelistAnalysisResponseSchema,
} from "@dental/shared";
import type { FastifyReply, FastifyRequest } from "fastify";
import { getServiceCatalogForOrganization } from "../../db/pricelistQuery.js";
import { analyzePricelist } from "../../pricelist/analyzer.js";
import { requireOrganizationId } from "../../security/identity.js";
import { parsePricelistPayload, pricelistValidationMessage } from "./types.js";

export async function handleAnalyzePricelist(
	request: FastifyRequest,
	reply: FastifyReply,
	resolvedOrgId?: string,
) {
	const input = parsePricelistPayload(dentalPricelistAnalysisRequestSchema, request.body);
	if (!input) {
		return reply.code(400).send({
			error: "PricelistValidationError",
			message: pricelistValidationMessage,
		});
	}

	const orgId = resolvedOrgId ?? requireOrganizationId(request, reply);
	if (!orgId) return;
	const catalog = await getServiceCatalogForOrganization(orgId);
	return dentalPricelistAnalysisResponseSchema.parse(await analyzePricelist(input, catalog));
}
