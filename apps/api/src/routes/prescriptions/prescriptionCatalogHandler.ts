import type { TenantQueryContext } from "../../core/routeFactories.js";
import { z } from "zod";
import {
	CONTROLLED_DRUG_PRESETS,
	DENTAL_PRESCRIPTION_DRUG_CATALOG,
	PREFERENTIAL_BENEFIT_CATEGORIES,
	PREFERENTIAL_DRUG_PRESETS,
	PRESCRIPTION_ADMINISTRATION_ROUTES_CATALOG,
	PRESCRIPTION_DOSAGE_FORMS_CATALOG,
	PRESCRIPTION_VALIDITY_RULES,
	renderPrescriptionUniversalHtml,
} from "@dental/shared";

/**
 * 1. GET /api/prescriptions/reference-catalog
 * Complete statutory pharmacopeia & prescription reference dictionary
 */
export async function handlePrescriptionReferenceCatalog({
	reply,
}: TenantQueryContext) {
	return reply.send({
		success: true,
		dosageForms: PRESCRIPTION_DOSAGE_FORMS_CATALOG,
		administrationRoutes: PRESCRIPTION_ADMINISTRATION_ROUTES_CATALOG,
		preferentialBenefitCategories: PREFERENTIAL_BENEFIT_CATEGORIES,
		catalog: DENTAL_PRESCRIPTION_DRUG_CATALOG,
		controlledPkuPresets: CONTROLLED_DRUG_PRESETS,
		preferentialPresets: PREFERENTIAL_DRUG_PRESETS,
		validityRules: PRESCRIPTION_VALIDITY_RULES,
	});
}

/**
 * 3. POST /api/prescriptions/preview-html
 * Generate print-ready HTML preview for statutory prescription
 */
const prescriptionPreviewBodySchema = z.object({}).passthrough();

export async function handlePrescriptionPreviewHtml({
	request,
	reply,
}: TenantQueryContext) {
	const parsedBody = prescriptionPreviewBodySchema.safeParse(request.body);
	if (!parsedBody.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Данные рецепта обязательны для генерации печатной формы.",
		});
	}

	const html = renderPrescriptionUniversalHtml(parsedBody.data);
	reply.type("text/html; charset=utf-8");
	return reply.send(html);
}
