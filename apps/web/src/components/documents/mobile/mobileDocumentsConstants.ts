import type { GeneratedDocument } from "@dental/shared";
import { getCurrentClinicTaxYear } from "../ndflXml/fnsNdflXmlPresets";
import type { MobileCategoryConfig } from "./mobileDocumentsTypes";

export const DEMO_SHOWCASE_DOCUMENT_IDS = new Set<string>([
	"00000000-0000-4000-8000-000000000001",
	"00000000-0000-4000-8000-000000000002",
	"00000000-0000-4000-8000-000000000003",
	"00000000-0000-4000-8000-000000000004",
	"00000000-0000-4000-8000-000000000005",
]);

export function isDemoShowcaseDocument(doc: Pick<GeneratedDocument, "id"> | null | undefined): boolean {
	return Boolean(doc?.id && DEMO_SHOWCASE_DOCUMENT_IDS.has(doc.id));
}

export const DEMO_SHOWCASE_DOCUMENTS: GeneratedDocument[] = [
	{
		id: "00000000-0000-4000-8000-000000000001",
		organizationId: "00000000-0000-4000-8000-000000000000",
		patientId: "00000000-0000-4000-8000-000000000010",
		visitId: null,
		kind: "paid_medical_services_contract",
		title: "Договор на оказание медицинских услуг № 2026/0412",
		issuedAt: "2026-03-12T10:00:00.000Z",
		status: "issued",
		doctorSignedAt: "2026-03-12T10:15:00.000Z",
		totalAmountRub: 45000,
	},
	{
		id: "00000000-0000-4000-8000-000000000002",
		organizationId: "00000000-0000-4000-8000-000000000000",
		patientId: "00000000-0000-4000-8000-000000000010",
		visitId: null,
		kind: "informed_consent",
		title: "Информированное согласие на терапевтическое лечение",
		issuedAt: null,
		status: "draft",
		totalAmountRub: null,
	},
	{
		id: "00000000-0000-4000-8000-000000000003",
		organizationId: "00000000-0000-4000-8000-000000000000",
		patientId: "00000000-0000-4000-8000-000000000010",
		visitId: null,
		kind: "completed_works_act",
		title: "Акт выполненных работ и приёма услуг № А-890",
		issuedAt: "2026-03-15T12:30:00.000Z",
		status: "issued",
		doctorSignedAt: "2026-03-15T12:45:00.000Z",
		totalAmountRub: 12500,
	},
	{
		id: "00000000-0000-4000-8000-000000000004",
		organizationId: "00000000-0000-4000-8000-000000000000",
		patientId: "00000000-0000-4000-8000-000000000010",
		visitId: null,
		kind: "tax_deduction_certificate",
		title: "Справка для налогового вычета 13%",
		issuedAt: "2026-03-20T14:10:00.000Z",
		status: "issued",
		doctorSignedAt: "2026-03-20T14:15:00.000Z",
		totalAmountRub: 57500,
		taxYear: getCurrentClinicTaxYear(),
	},
	{
		id: "00000000-0000-4000-8000-000000000005",
		organizationId: "00000000-0000-4000-8000-000000000000",
		patientId: "00000000-0000-4000-8000-000000000010",
		visitId: null,
		kind: "dental_medical_card_043u",
		title: "Медицинская карта приёма № МК-1082",
		issuedAt: "2026-03-01T09:00:00.000Z",
		status: "issued",
		doctorSignedAt: "2026-03-01T09:30:00.000Z",
		totalAmountRub: null,
	},
];

export const MOBILE_CATEGORIES: readonly MobileCategoryConfig[] = [
	{ id: "all", label: "Все", iconName: "file" },
	{ id: "contracts", label: "Договоры", iconName: "contract", kinds: ["paid_medical_services_contract"] },
	{
		id: "consents",
		label: "Согласия",
		iconName: "shield",
		kinds: [
			"informed_consent",
			"procedure_specific_consent_packet",
			"personal_data_processing_consent",
			"photo_video_consent",
			"minor_legal_representative_consent",
		],
	},
	{ id: "acts", label: "Акты", iconName: "act", kinds: ["completed_works_act"] },
	{
		id: "fns",
		label: "Вычет 13%",
		iconName: "fns",
		kinds: ["tax_deduction_certificate", "tax_deduction_application", "payment_invoice", "payment_receipt"],
	},
	{
		id: "clinical",
		label: "Медкарта",
		iconName: "clinical",
		kinds: [
			"dental_medical_card_043u",
			"orthodontic_medical_card_043_1u",
			"treatment_plan",
			"treatment_plan_acceptance",
			"treatment_cost_estimate",
			"post_visit_recommendations",
			"prescription_medication_order",
		],
	},
	{
		id: "sanpin",
		label: "Справки",
		iconName: "shield",
		kinds: ["visit_attendance_certificate", "radiation_dose_sheet", "xray_cbct_referral", "lab_work_order", "warranty_service_memo"],
	},
];
