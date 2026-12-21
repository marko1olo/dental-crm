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
const prescriptionFormSelectorSchema = z.enum([
	"107-1/у",
	"107-1u",
	"148-1/у-88",
	"148-1u-88",
	"148-1u",
	"148-1/у-04(л)",
	"148-1u-04l",
	"148-1u-preferential",
]);

const safeHttpUrlSchema = z
	.string()
	.trim()
	.max(512)
	.refine((value) => /^https?:\/\//i.test(value), {
		message: "Ссылка проверки должна начинаться с http:// или https://",
	});

const prescriptionPreviewOrganizationSchema = z
	.object({
		fullName: z.string().trim().max(240).nullable().optional(),
		address: z.string().trim().max(240).nullable().optional(),
		phone: z.string().trim().max(64).nullable().optional(),
		ogrn: z.string().trim().max(32).nullable().optional(),
		inn: z.string().trim().max(16).nullable().optional(),
	})
	.strict();

const prescriptionPreviewPatientSchema = z
	.object({
		fullName: z.string().trim().max(160).nullable().optional(),
		birthDate: z.string().trim().max(32).nullable().optional(),
		address: z.string().trim().max(240).nullable().optional(),
		medicalCardNumber: z.string().trim().max(64).nullable().optional(),
	})
	.strict();

const prescriptionPreviewItemSchema = z
	.object({
		id: z.string().trim().min(1).max(128).optional(),
		latinName: z.string().trim().max(240).nullable().optional(),
		latinRp: z.string().trim().max(240).nullable().optional(),
		tradeName: z.string().trim().max(120).nullable().optional(),
		form: z.string().trim().max(120).nullable().optional(),
		dosage: z.string().trim().max(80).nullable().optional(),
		quantity: z.string().trim().max(80).nullable().optional(),
		dispenseLatin: z.string().trim().max(200).nullable().optional(),
		signaRussian: z.string().trim().max(500).nullable().optional(),
		signaRu: z.string().trim().max(500).nullable().optional(),
		category: z
			.enum([
				"nsaid",
				"antibiotic",
				"controlled_pku",
				"antihistamine",
				"antiseptic",
				"corticosteroid",
				"hemostatic",
				"gastroprotective",
				"preferential_somatic",
				"other",
			])
			.optional(),
	})
	.strict();

const prescriptionPreviewUkepSchema = z
	.object({
		doctorFullName: z.string().trim().max(160).nullable().optional(),
		doctorSpecialty: z.string().trim().max(120).nullable().optional(),
		doctorSnils: z.string().trim().max(32).nullable().optional(),
		certificateSerialNumber: z.string().trim().max(64).nullable().optional(),
		certificateThumbprint: z.string().trim().max(128).nullable().optional(),
		certificateIssuer: z.string().trim().max(160).nullable().optional(),
		certificateValidFrom: z.string().trim().max(32).nullable().optional(),
		certificateValidTo: z.string().trim().max(32).nullable().optional(),
		signedAt: z.string().trim().max(64).nullable().optional(),
		cryptoSignaturePkcs7: z.string().trim().min(1).max(32768).nullable().optional(),
		signatureAlgorithm: z.string().trim().max(64).nullable().optional(),
		egiszDocumentId: z.string().trim().max(64).nullable().optional(),
		qrVerificationUrl: safeHttpUrlSchema.nullable().optional(),
	})
	.strict();

const prescriptionPreviewPreferentialDetailsSchema = z
	.object({
		preferentialBenefitCode: z.string().trim().max(16).nullable().optional(),
		preferentialBenefitNameRu: z.string().trim().max(160).nullable().optional(),
		preferentialDiscountPercent: z.number().int().min(0).max(100).optional(),
		patientSnils: z.string().trim().max(20).nullable().optional(),
		patientOmsPolicy: z.string().trim().max(20).nullable().optional(),
		fundingSource: z.enum(["federal", "regional", "municipal"]).optional(),
		medicalCardNumber: z.string().trim().max(64).nullable().optional(),
	})
	.strict();

export const prescriptionPreviewBodySchema = z
	.object({
		formNumber: prescriptionFormSelectorSchema.optional(),
		formType: prescriptionFormSelectorSchema.optional(),
		clinicLegalName: z.string().trim().max(240).nullable().optional(),
		clinicAddress: z.string().trim().max(240).nullable().optional(),
		clinicPhone: z.string().trim().max(64).nullable().optional(),
		clinicOgrn: z.string().trim().max(32).nullable().optional(),
		clinicInn: z.string().trim().max(16).nullable().optional(),
		medicalLicenseNumber: z.string().trim().max(64).nullable().optional(),
		organization: prescriptionPreviewOrganizationSchema.nullable().optional(),
		prescriptionSeriesNumber: z.string().trim().max(64).nullable().optional(),
		prescriptionDate: z.string().trim().max(32).nullable().optional(),
		patientFullName: z.string().trim().max(160).nullable().optional(),
		patientBirthDate: z.string().trim().max(32).nullable().optional(),
		patientAgeYears: z.number().int().min(0).max(130).nullable().optional(),
		patientAddress: z.string().trim().max(240).nullable().optional(),
		medicalCardNumber: z.string().trim().max(64).nullable().optional(),
		patient: prescriptionPreviewPatientSchema.nullable().optional(),
		doctorFullName: z.string().trim().max(160).nullable().optional(),
		doctorSpecialty: z.string().trim().max(120).nullable().optional(),
		headOfDepartmentFullName: z.string().trim().max(160).nullable().optional(),
		validityDays: z.enum(["15", "30", "60", "365"]).optional(),
		isChronicSpecialCare: z.boolean().optional(),
		chronicPeriodicity: z.string().trim().max(120).nullable().optional(),
		withStampAndSignature: z.boolean().optional(),
		items: z.array(prescriptionPreviewItemSchema).max(10).optional(),
		diagnosisIcd10Code: z.string().trim().max(32).nullable().optional(),
		notes: z.string().trim().max(500).nullable().optional(),
		qrVerificationUrl: safeHttpUrlSchema.nullable().optional(),
		preferentialDetails: prescriptionPreviewPreferentialDetailsSchema.nullable().optional(),
		ukepSignature: prescriptionPreviewUkepSchema.nullable().optional(),
	})
	.strict();

export async function handlePrescriptionPreviewHtml({
	request,
	reply,
}: TenantQueryContext) {
	const parsedBody = prescriptionPreviewBodySchema.safeParse(request.body);
	if (!parsedBody.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Проверьте поля рецепта для генерации печатной формы.",
			issues: parsedBody.error.issues.map((issue) => ({
				path: issue.path.join("."),
				message: issue.message,
			})),
		});
	}

	const html = renderPrescriptionUniversalHtml(parsedBody.data);
	reply.header("X-Content-Type-Options", "nosniff");
	reply.type("text/html; charset=utf-8");
	return reply.send(html);
}
