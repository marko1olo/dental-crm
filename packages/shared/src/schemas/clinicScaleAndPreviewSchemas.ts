import { z } from "zod";
import type { StaffWorkingHours } from "./speechProviderSchemas.js";
import type {
	ClinicalToothRows,
	ClinicalToothRowsInput,
	CompletedWorksActPayload,
	DentalMedicalCard043uPayload,
	DentalMedicalCard043uPayloadInput,
	InstallmentPaymentSchedulePayload,
	LabWorkOrderPayload,
	LabWorkOrderPayloadInput,
	MedicalDocumentReleaseReceiptPayload,
	MedicalRecordCopyRequestPayload,
	MedicalRecordExtractPayload,
	MedicalRecordExtractPayloadInput,
	MinorLegalRepresentativeConsentPayload,
	PaidMedicalServicesContractPayload,
	PaidMedicalServicesContractPayloadInput,
	PatientIntakeQuestionnairePayload,
	PaymentInvoicePayload,
	PaymentReceiptPayload,
	PaymentReceiptPayloadInput,
	PhotoVideoConsentPayload,
	PostVisitRecommendationsPayload,
	PrescriptionMedicationPayload,
	PrescriptionMedicationPayloadInput,
	TaxDeductionApplicationPayload,
	TaxDeductionApplicationPayloadInput,
	TaxPaymentSelectionPayload,
	TreatmentCostEstimatePayload,
	TreatmentPlanAcceptancePayload,
	TreatmentPlanAcceptancePayloadInput,
	TreatmentPlanPayload,
	TreatmentPlanPayloadInput,
	VisitAttendanceCertificatePayload,
	WarrantyServiceMemoPayload,
	XrayCbctReferralPayload,
	XrayCbctReferralPayloadInput,
} from "../index.js";
import { clinicScheduleDefaultsSchema, nullableDocumentDateLikeStringSchema, staffWorkingHoursSchema, timeZoneSchema } from "./speechProviderSchemas.js";
import { communicationTaskOutcomeSchema, dentalSpecialtySchema, imagingSourceKindSchema, imagingStudyKindSchema, staffRoleSchema } from "./aiAndEgiszSchemas.js";
import { documentPayloadDisallowedKeys, documentPayloadSchema, type DocumentPayload } from "./paymentRefundAndGeneratedDocSchemas.js";
import { documentKindMetadata } from "./documentSourceSchemas.js";
import { documentKindSchema, legacyTaxDeductionCertificateMinYear } from "../documents/index.js";
import { cisCurrencyCodeSchema, nonNegativeMoneyRubSchema, regulatoryProfileSchema } from "../money.js";
import { fiscalReceiptDetailsSchema, fiscalReceiptUrlSchema, paymentMethodSchema, strictFiscalReceiptIssuedAtSchema } from "../fiscal/index.js";
import { birthDateInputSchema } from "../patients/index.js";
import { isDateLikeString } from "../datetime/index.js";
import { appointmentInvoiceItemSchema } from "../schedule/appointmentSchemas.js";

export const updateClinicProfileSchema = z.object({
	branchId: z.string().uuid().nullable().optional(),
	clinicId: z.string().uuid().nullable().optional(),
	clinicName: z.string().trim().min(1).max(240).optional(),
	legalName: z.string().trim().max(240).nullable().optional(),
	inn: z
		.union([
			z.string().trim().regex(/^\d{10}$|^\d{12}$/),
			z.literal(""),
		])
		.transform((val) => (val === "" ? null : val))
		.nullable()
		.optional(),
	kpp: z
		.union([
			z.string().trim().regex(/^\d{9}$/),
			z.literal(""),
		])
		.transform((val) => (val === "" ? null : val))
		.nullable()
		.optional(),
	ogrn: z
		.union([
			z.string().trim().regex(/^\d{13}$|^\d{15}$/),
			z.literal(""),
		])
		.transform((val) => (val === "" ? null : val))
		.nullable()
		.optional(),
	address: z.string().trim().max(500).nullable().optional(),
	phone: z.string().trim().max(80).nullable().optional(),
	email: z
		.union([
			z.string().trim().email().max(240),
			z.literal(""),
		])
		.transform((val) => (val === "" ? null : val))
		.nullable()
		.optional(),
	website: z.string().trim().max(300).nullable().optional(),
	medicalLicenseNumber: z.string().trim().max(160).nullable().optional(),
	medicalLicenseIssuedAt: nullableDocumentDateLikeStringSchema,
	medicalLicenseIssuer: z.string().trim().max(400).nullable().optional(),
	bankDetails: z.string().trim().max(1000).nullable().optional(),
	signatoryName: z.string().trim().max(240).nullable().optional(),
	signatoryTitle: z.string().trim().max(180).nullable().optional(),
	timezone: timeZoneSchema.optional(),
	defaultVisitMinutes: z.number().int().positive().max(480).optional(),
	scheduleDefaults: clinicScheduleDefaultsSchema.optional(),
	egiszEnabled: z.boolean().optional(),
	egiszAutonomousMode: z.boolean().optional(),
	logoUrl: z.string().trim().max(2000).nullable().optional(),
	stampUrl: z.string().trim().max(2000).nullable().optional(),
	currencyCode: cisCurrencyCodeSchema.optional(),
	minorUnitDigits: z.union([z.literal(0), z.literal(2)]).optional(),
	displayFractionDigits: z.union([z.literal(0), z.literal(2)]).optional(),
	regulatoryProfile: regulatoryProfileSchema.optional(),
}).strict();

export type UpdateClinicProfileInput = z.infer<
	typeof updateClinicProfileSchema
>;

export const createStaffMemberSchema: z.ZodType<CreateStaffMemberInput, z.ZodTypeDef, CreateStaffMemberInputInput> = z.object({
	fullName: z.string().trim().min(1).max(240),
	role: staffRoleSchema,
	specialties: z.array(dentalSpecialtySchema).min(1).default(["universal"]),
	phone: z.string().trim().max(80).nullable().optional(),
	email: z.string().trim().email().max(240).nullable().optional(),
	snils: z.string().trim().max(30).nullable().optional(),
	inn: z.string().trim().max(30).nullable().optional(),
	workingHours: staffWorkingHoursSchema.nullable().optional(),
}).strict();

export type CreateStaffMemberInput = {
	fullName: string;
	role: "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator" | "registrar" | "doctor"
		| "senior_nurse" | "assistant" | "curator" | "call_center_operator" | "marketer" | "dental_technician";
	specialties: ("therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal")[];
	phone?: string | null | undefined;
	email?: string | null | undefined;
	snils?: string | null | undefined;
	inn?: string | null | undefined;
	workingHours?: StaffWorkingHours | null | undefined;
};
export type CreateStaffMemberInputInput = {
	fullName: string;
	role: "owner" | "admin" | "system_admin" | "head_doctor" | "manager" | "accountant" | "senior_admin" | "administrator" | "registrar" | "doctor"
		| "senior_nurse" | "assistant" | "curator" | "call_center_operator" | "marketer" | "dental_technician";
	specialties?: ("therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal")[] | undefined;
	phone?: string | null | undefined;
	email?: string | null | undefined;
	snils?: string | null | undefined;
	inn?: string | null | undefined;
	workingHours?: StaffWorkingHours | null | undefined;
};

export const updateStaffWorkingHoursSchema: z.ZodType<UpdateStaffWorkingHoursInput> = z.object({
	workingHours: staffWorkingHoursSchema,
}).strict();

export type UpdateStaffWorkingHoursInput = { workingHours: StaffWorkingHours; };

export const staffAuthorityFlagsSchema: z.ZodType<StaffAuthorityFlagsDto> = z.object({
	canSignMedicalRecords: z.boolean(),
	canManageMoney: z.boolean(),
	canManageImports: z.boolean(),
}).strict();

export type StaffAuthorityFlagsDto = { canSignMedicalRecords: boolean; canManageMoney: boolean; canManageImports: boolean; };

export const staffAuthorityFlagKeys = [
	"canSignMedicalRecords",
	"canManageMoney",
	"canManageImports",
] as const;

export type StaffAuthorityFlagKey = (typeof staffAuthorityFlagKeys)[number];

export const updateStaffAuthorityGrantsSchema: z.ZodType<UpdateStaffAuthorityGrantsInput> = z.object({
	canSignMedicalRecords: z.boolean().optional(),
	canManageMoney: z.boolean().optional(),
	canManageImports: z.boolean().optional(),
}).strict();

export type UpdateStaffAuthorityGrantsInput = {
	canSignMedicalRecords?: boolean | undefined;
	canManageMoney?: boolean | undefined;
	canManageImports?: boolean | undefined;
};

export const staffAuthorityStateSchema: z.ZodType<StaffAuthorityState> = z.object({
	staffId: z.string().uuid(),
	role: z.string(),
	roleDerived: staffAuthorityFlagsSchema,
	grants: staffAuthorityFlagsSchema,
	effective: staffAuthorityFlagsSchema,
}).strict();

export type StaffAuthorityState = {
	role: string;
	staffId: string;
	roleDerived: {
		canSignMedicalRecords: boolean;
		canManageMoney: boolean;
		canManageImports: boolean;
	};
	grants: {
		canSignMedicalRecords: boolean;
		canManageMoney: boolean;
		canManageImports: boolean;
	};
	effective: {
		canSignMedicalRecords: boolean;
		canManageMoney: boolean;
		canManageImports: boolean;
	};
};

export const updateChairWorkingHoursSchema: z.ZodType<UpdateChairWorkingHoursInput> = z.object({
	workingHours: staffWorkingHoursSchema,
}).strict();

export type UpdateChairWorkingHoursInput = { workingHours: StaffWorkingHours; };

export const createChairSchema: z.ZodType<CreateChairInput, z.ZodTypeDef, CreateChairInputInput> = z.object({
	clinicId: z.string().uuid().nullable().optional(),
	name: z.string().trim().min(1).max(120),
	room: z.string().trim().max(120).nullable().optional(),
	color: z.string().trim().max(50).nullable().optional(),
	specialization: dentalSpecialtySchema.nullable().optional(),
	hasXraySensor: z.boolean().default(false),
	hasMicroscope: z.boolean().default(false),
	hasSurgeryKit: z.boolean().default(false),
	notes: z.string().trim().max(500).nullable().optional(),
	defaultDoctorId: z.string().uuid().nullable().optional(),
	workingHours: staffWorkingHoursSchema.nullable().optional(),
}).strict();

export type CreateChairInput = {
	name: string;
	hasXraySensor: boolean;
	hasMicroscope: boolean;
	hasSurgeryKit: boolean;
	workingHours?: StaffWorkingHours | null | undefined;
	clinicId?: string | null | undefined;
	room?: string | null | undefined;
	color?: string | null | undefined;
	specialization?: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal" | null | undefined;
	notes?: string | null | undefined;
	defaultDoctorId?: string | null | undefined;
};
export type CreateChairInputInput = {
	name: string;
	workingHours?: StaffWorkingHours | null | undefined;
	clinicId?: string | null | undefined;
	room?: string | null | undefined;
	color?: string | null | undefined;
	specialization?: "therapist" | "orthopedist" | "surgeon" | "orthodontist" | "periodontist" | "hygienist" | "pediatric" | "implantologist" | "radiologist" | "universal" | null | undefined;
	hasXraySensor?: boolean | undefined;
	hasMicroscope?: boolean | undefined;
	hasSurgeryKit?: boolean | undefined;
	notes?: string | null | undefined;
	defaultDoctorId?: string | null | undefined;
};

export const createDocumentSchema: z.ZodType<CreateDocumentInput, z.ZodTypeDef, CreateDocumentInputInput> = z
	.object({
		patientId: z.string().uuid(),
		visitId: z.string().uuid().nullable().optional(),
		kind: documentKindSchema,
		title: z.string().trim().min(1).max(240).optional(),
		/*
		 * ЗДЕСЬ ОБРЫВ БЫЛ ВИДЕН ПОЛЬЗОВАТЕЛЮ.
		 *
		 * apps/web/src/useAppLogic.tsx собирает totalAmountRub как сумму
		 * payment.amountRub по выбранным платежам и отправляет её в POST
		 * /api/documents. Платёж на 1500,50 разрешён (paymentSchema.amountRub), а
		 * этот int его отвергал — apps/api/src/routes/documents/create.ts отвечал
		 * 400 «Документ не создан» на КАЖДУЮ попытку выдать квитанцию, акт или
		 * справку для вычета пациенту, у которого оплата с копейками. Читающая
		 * сторона (generatedDocumentSchema.totalAmountRub) копейки уже принимала:
		 * контракт расходился сам с собой на запись и на чтение.
		 */
		totalAmountRub: nonNegativeMoneyRubSchema.nullable().optional(),
		totalAmountKopecks: z.number().int().nonnegative().nullable().optional(),
		taxYear: z
			.number()
			.int()
			.min(legacyTaxDeductionCertificateMinYear)
			.max(2100)
			.nullable()
			.optional(),
		taxPayerInn: z
			.string()
			.trim()
			.regex(/^\d{10}$|^\d{12}$/)
			.nullable()
			.optional(),
		payload: documentPayloadSchema.nullable().optional(),
		signatureSvg: z.string().nullable().optional(),
	})
	.strict()
	.superRefine((input, context) => {
		const disallowedKeys = documentPayloadDisallowedKeys(
			input.kind,
			input.payload,
		);
		if (disallowedKeys.length === 0) return;
		const documentLabel = documentKindMetadata[input.kind]?.label ?? input.kind;

		context.addIssue({
			code: z.ZodIssueCode.custom,
			path: ["payload"],
			message: `Структурированные данные не соответствуют документу "${documentLabel}": ${disallowedKeys.join(", ")}`,
		});
	});

export type CreateDocumentInput = {
	patientId: string;
	kind: "paid_medical_services_contract" | "completed_works_act" | "tax_deduction_certificate" | "informed_consent"
		| "procedure_specific_consent_packet" | "treatment_plan" | "treatment_plan_acceptance" | "anesthesia_consent_log"
		| "prescription_medication_order" | "personal_data_processing_consent" | "minor_legal_representative_consent" | "photo_video_consent"
		| "medical_intervention_refusal" | "treatment_cost_estimate" | "payment_invoice" | "payment_receipt" | "installment_payment_schedule"
		| "post_visit_recommendations" | "parent_memo" | "bravery_diploma" | "outpatient_medical_card_025u" | "dental_medical_card_043u"
		| "orthodontic_medical_card_043_1u" | "daily_dentist_diary_037u" | "summary_dentist_statement_039u" | "medical_record_extract"
		| "medical_record_copy_request" | "medical_document_release_receipt" | "xray_cbct_referral" | "radiation_dose_sheet" | "lab_work_order"
		| "visit_attendance_certificate" | "warranty_service_memo" | "payment_refund_correction_request" | "tax_deduction_application"
		| "legacy_tax_deduction_certificate" | "tax_deduction_registry" | "patient_intake_questionnaire";
	visitId?: string | null | undefined;
	title?: string | undefined;
	totalAmountRub?: number | null | undefined;
	totalAmountKopecks?: number | null | undefined;
	taxYear?: number | null | undefined;
	taxPayerInn?: string | null | undefined;
	payload?: {
		patientIntakeQuestionnaire?: PatientIntakeQuestionnairePayload | undefined;
		paidMedicalServicesContract?: PaidMedicalServicesContractPayload | undefined;
		completedWorksAct?: CompletedWorksActPayload | undefined;
		treatmentCostEstimate?: TreatmentCostEstimatePayload | undefined;
		paymentInvoice?: PaymentInvoicePayload | undefined;
		paymentReceipt?: PaymentReceiptPayload | undefined;
		installmentPaymentSchedule?: InstallmentPaymentSchedulePayload | undefined;
		minorLegalRepresentativeConsent?: MinorLegalRepresentativeConsentPayload | undefined;
		warrantyServiceMemo?: WarrantyServiceMemoPayload | undefined;
		taxDeductionApplication?: TaxDeductionApplicationPayload | undefined;
		taxPaymentSelection?: TaxPaymentSelectionPayload | undefined;
		anesthesiaConsentLog?: {
			method: string;
			anesthetic: string;
			plannedZone: string;
			allergyStatus: string;
			doseRows: {
				time: string;
				medication: string;
				doseMl: string;
				zone: string;
				reaction?: string | null | undefined;
			}[];
			patientAnesthesiaRisksExplained: true;
			allergyAndRestrictionStatusChecked: true;
			patientConfirmedAnesthesiaConsent: true;
			vasoconstrictor?: string | null | undefined;
			restrictionNotes?: string | null | undefined;
		} | undefined;
		prescriptionMedicationOrder?: PrescriptionMedicationPayload | undefined;
		labWorkOrder?: LabWorkOrderPayload | undefined;
		photoVideoConsent?: PhotoVideoConsentPayload | undefined;
		xrayCbctReferral?: XrayCbctReferralPayload | undefined;
		medicalDocumentReleaseReceipt?: MedicalDocumentReleaseReceiptPayload | undefined;
		outpatientMedicalCard025u?: Record<string, unknown> | undefined;
		dentalMedicalCard043u?: DentalMedicalCard043uPayload | undefined;
		fullForm043u?: {
			formNumber: NonNullable<DocumentPayload["fullForm043u"]>["formNumber"];
			clinicLegalName: string;
			medicalCardNumber: string;
			cardOpenedDate: string;
			patientFullName: string;
			patientBirthDate: string;
			patientSex: "male" | "female";
			attendingDoctorFullName: string;
			attendingDoctorSpecialty: string;
			allergologicalHistory: string;
			concomitantDiseases: string;
			currentMedications: string;
			pregnancyLactationStatus: string;
			pastDentalInterventions: string;
			chiefComplaint: string;
			historyOfPresentIllness: string;
			odontogramTeeth: {
				toothNumber: number;
				statusCode: "healthy" | "caries_initial" | "caries_superficial" | "caries_media" | "caries_profunda" | "caries_cementum"
					| "pulpitis_acute" | "pulpitis_chronic" | "pulpitis_necrosis" | "periodontitis_acute" | "periodontitis_chronic"
					| "periodontitis_radicular_cyst" | "filled_satisfactory" | "filled_secondary_caries" | "filled_defective" | "crown_metal_ceramic"
					| "crown_zirconia" | "crown_emax" | "crown_temporary" | "inlay_onlay" | "veneer" | "bridge_abutment" | "bridge_pontic" | "implant"
					| "extracted_absent" | "root_remnant" | "fracture" | "fluorosis" | "wedge_defect" | "erosion" | "attrition_pathological" | "hypoplasia"
					| "sealant_fissure" | "retention_impacted" | "mobility_degree_1" | "mobility_degree_2" | "mobility_degree_3";
				surfaces: ("occlusal" | "vestibular" | "oral" | "mesial" | "distal")[];
				mobility: "none" | "degree_1" | "degree_2" | "degree_3";
				furcationInvolvement: "none" | "class_1" | "class_2" | "class_3";
				probingDepthMm?: number | null | undefined;
				recessionMm?: number | null | undefined;
				rootCanalsCount?: number | null | undefined;
				diagnosisIcd10?: string | null | undefined;
				customNotes?: string | null | undefined;
			}[];
			initialOdontogramTeeth: {
				toothNumber: number;
				statusCode: "healthy" | "caries_initial" | "caries_superficial" | "caries_media" | "caries_profunda" | "caries_cementum"
					| "pulpitis_acute" | "pulpitis_chronic" | "pulpitis_necrosis" | "periodontitis_acute" | "periodontitis_chronic"
					| "periodontitis_radicular_cyst" | "filled_satisfactory" | "filled_secondary_caries" | "filled_defective" | "crown_metal_ceramic"
					| "crown_zirconia" | "crown_emax" | "crown_temporary" | "inlay_onlay" | "veneer" | "bridge_abutment" | "bridge_pontic" | "implant"
					| "extracted_absent" | "root_remnant" | "fracture" | "fluorosis" | "wedge_defect" | "erosion" | "attrition_pathological" | "hypoplasia"
					| "sealant_fissure" | "retention_impacted" | "mobility_degree_1" | "mobility_degree_2" | "mobility_degree_3";
				surfaces: ("occlusal" | "vestibular" | "oral" | "mesial" | "distal")[];
				mobility: "none" | "degree_1" | "degree_2" | "degree_3";
				furcationInvolvement: "none" | "class_1" | "class_2" | "class_3";
				probingDepthMm?: number | null | undefined;
				recessionMm?: number | null | undefined;
				rootCanalsCount?: number | null | undefined;
				diagnosisIcd10?: string | null | undefined;
				customNotes?: string | null | undefined;
			}[];
			sanitizedOdontogramTeeth: {
				toothNumber: number;
				statusCode: "healthy" | "caries_initial" | "caries_superficial" | "caries_media" | "caries_profunda" | "caries_cementum"
					| "pulpitis_acute" | "pulpitis_chronic" | "pulpitis_necrosis" | "periodontitis_acute" | "periodontitis_chronic"
					| "periodontitis_radicular_cyst" | "filled_satisfactory" | "filled_secondary_caries" | "filled_defective" | "crown_metal_ceramic"
					| "crown_zirconia" | "crown_emax" | "crown_temporary" | "inlay_onlay" | "veneer" | "bridge_abutment" | "bridge_pontic" | "implant"
					| "extracted_absent" | "root_remnant" | "fracture" | "fluorosis" | "wedge_defect" | "erosion" | "attrition_pathological" | "hypoplasia"
					| "sealant_fissure" | "retention_impacted" | "mobility_degree_1" | "mobility_degree_2" | "mobility_degree_3";
				surfaces: ("occlusal" | "vestibular" | "oral" | "mesial" | "distal")[];
				mobility: "none" | "degree_1" | "degree_2" | "degree_3";
				furcationInvolvement: "none" | "class_1" | "class_2" | "class_3";
				probingDepthMm?: number | null | undefined;
				recessionMm?: number | null | undefined;
				rootCanalsCount?: number | null | undefined;
				diagnosisIcd10?: string | null | undefined;
				customNotes?: string | null | undefined;
			}[];
			dmftIndex: {
				decayed: number;
				filled: number;
				missing: number;
				totalDmft: number;
				decayedSurfaces: number;
				filledSurfaces: number;
				totalDmfs: number;
				deciduousDecayed: number;
				deciduousFilled: number;
				deciduousExtracted: number;
				totalDft: number;
				intensityLevel: "very_low" | "low" | "medium" | "high" | "very_high";
			};
			cpitnIndex: {
				sextant18_14: "0_healthy" | "1_bleeding" | "2_calculus" | "3_pocket_4_5mm" | "4_pocket_6mm_plus" | "x_excluded";
				sextant13_23: "0_healthy" | "1_bleeding" | "2_calculus" | "3_pocket_4_5mm" | "4_pocket_6mm_plus" | "x_excluded";
				sextant24_28: "0_healthy" | "1_bleeding" | "2_calculus" | "3_pocket_4_5mm" | "4_pocket_6mm_plus" | "x_excluded";
				sextant48_44: "0_healthy" | "1_bleeding" | "2_calculus" | "3_pocket_4_5mm" | "4_pocket_6mm_plus" | "x_excluded";
				sextant43_33: "0_healthy" | "1_bleeding" | "2_calculus" | "3_pocket_4_5mm" | "4_pocket_6mm_plus" | "x_excluded";
				sextant34_38: "0_healthy" | "1_bleeding" | "2_calculus" | "3_pocket_4_5mm" | "4_pocket_6mm_plus" | "x_excluded";
				treatmentNeedCategory: "0_none" | "1_hygiene_instructions" | "2_scaling_root_planing" | "3_complex_periodontal";
			};
			hygieneIndexOhiS: string;
			biteType: "orthognathic" | "direct" | "biprognathic" | "distal_angle_2" | "mesial_angle_3" | "deep_bite" | "open_bite_anterior"
				| "open_bite_lateral" | "cross_bite_unilateral" | "cross_bite_bilateral" | "physiological_spaced";
			biteDescription: string;
			oralMucosaStatus: {
				color: "pale_pink_normal" | "hyperemic_red" | "cyanotic_bluish" | "anemic_pale";
				moisture: "normal" | "dry_xerostomia" | "excessive_salivation";
				gingivalPapillae: "normal_pointed" | "hypertrophic_swollen" | "atrophic_receded" | "necrotic";
				bleedingPBI: "grade_0" | "grade_1" | "grade_2" | "grade_3" | "grade_4";
				tongueStatus: string;
				regionalLymphNodes: string;
				tmjFunction: string;
				pathologicalElements?: string | null | undefined;
			};
			xrayFindingsDescription: string;
			generalTreatmentPlan: string;
			soapDiaries: {
				entryDate: string;
				subjectiveComplaints: string;
				objectiveStatusLocalis: string;
				percussionVertical: "negative" | "positive_mild" | "positive_sharp";
				percussionHorizontal: "negative" | "positive_mild" | "positive_sharp";
				probingTenderness: "none" | "along_enamel_dentin_border" | "at_cavity_bottom" | "bleeding_orifice";
				thermalTestResponse: "indifferent" | "transient_pain" | "lingering_sharp_pain" | "pain_relieved_by_cold";
				assessmentDiagnosisText: string;
				assessmentIcd10Code: string;
				procedureProtocol: string;
				doctorFullName: string;
				toothNumber?: string | null | undefined;
				eodMicroamperes?: number | null | undefined;
				anesthesiaDetails?: string | null | undefined;
				appliedMaterials?: string | null | undefined;
				homeCareRecommendations?: string | null | undefined;
				nextVisitDate?: string | null | undefined;
			}[];
			clinicAddress?: string | null | undefined;
			clinicOgrn?: string | null | undefined;
			clinicInn?: string | null | undefined;
			clinicLicenseNumber?: string | null | undefined;
			clinicLicenseDate?: string | null | undefined;
			clinicLicenseIssuer?: string | null | undefined;
			patientPhone?: string | null | undefined;
			patientAddressRegistration?: string | null | undefined;
			patientAddressResidence?: string | null | undefined;
			patientIdentityDocument?: string | null | undefined;
			patientSnils?: string | null | undefined;
			patientInsurancePolicy?: string | null | undefined;
			patientPrivilegeCategory?: string | null | undefined;
			watermarkText?: string | null | undefined;
			isDraft?: boolean | undefined;
			isClosed?: boolean | undefined;
			revisionCount?: number | undefined;
		} | undefined;
		orthodonticCard043_1u?: {
			formNumber: NonNullable<DocumentPayload["orthodonticCard043_1u"]>["formNumber"];
			clinicLegalName: string;
			medicalCardNumber: string;
			cardOpenedDate: string;
			patientFullName: string;
			patientBirthDate: string;
			patientSex: "male" | "female";
			orthodontistFullName: string;
			orthodonticDiagnosis: string;
			icd10DiagnosisCode: string;
			angleMolarClassRight: "class_1" | "class_3" | "class_2_sub_1" | "class_2_sub_2";
			angleMolarClassLeft: "class_1" | "class_3" | "class_2_sub_1" | "class_2_sub_2";
			angleCanineClassRight: "class_1" | "class_2" | "class_3";
			angleCanineClassLeft: "class_1" | "class_2" | "class_3";
			anthropometry: {
				facialType: "leptoprosopic" | "mesoprosopic" | "euryprosopic";
				profileType: "straight" | "convex" | "concave";
				facialSymmetry: "symmetric" | "chin_deviation_left" | "chin_deviation_right";
				chinDeviationMm: number;
				nasolabialAngleDegrees: number;
				mentolabialSulcus: "normal" | "deep_pronounced" | "smoothed";
				lipCompetenceAtRest: "competent_closed" | "incompetent_open" | "closed_with_strain";
				incisalDisplayAtSmileMm: number;
				gummySmileMm: number;
				photoProtocolCompleted: boolean;
			};
			cephalometry: {
				snaAngle: number;
				snbAngle: number;
				anbAngle: number;
				witsAppraisalMm: number;
				fmaAngle: number;
				snGoGnAngle: number;
				upperIncisorToNaAngle: number;
				upperIncisorToNaMm: number;
				lowerIncisorToNbAngle: number;
				lowerIncisorToNbMm: number;
				interincisalAngle: number;
				growthPattern: "normodivergent" | "hyperdivergent_vertical" | "hypodivergent_horizontal";
				skeletalClass: "class_1" | "class_3" | "class_2_sub_1" | "class_2_sub_2";
			};
			tonnIndexNotes: string;
			pontIndexNotes: string;
			boltonIndexNotes: string;
			korkhausIndexNotes: string;
			appliancePlan: {
				applianceType: "metal_braces_standard" | "metal_braces_self_ligating" | "ceramic_braces_aesthetic" | "lingual_braces" | "clear_aligners"
					| "rapid_palatal_expander_haas" | "functional_twin_block" | "plate_removable_orthodontic" | "skeletal_anchorage_miniscrews";
				alignerStepsCount: number;
				extractionPlan: "non_extraction" | "premolars_extraction" | "wisdom_teeth_extraction" | "asymmetric_extraction";
				treatmentStages: string[];
				estimatedDurationMonths: number;
				retentionProtocol: string;
			};
			clinicAddress?: string | null | undefined;
			clinicOgrn?: string | null | undefined;
			clinicInn?: string | null | undefined;
			clinicLicenseNumber?: string | null | undefined;
			clinicLicenseDate?: string | null | undefined;
			clinicLicenseIssuer?: string | null | undefined;
			patientPhone?: string | null | undefined;
			patientAddress?: string | null | undefined;
			legalRepresentativeFullName?: string | null | undefined;
		} | undefined;
		dailyDentistDiary037u?: Record<string, unknown> | undefined;
		summaryDentistStatement039u?: Record<string, unknown> | undefined;
		medicalCardExtract003vu?: {
			formNumber: NonNullable<DocumentPayload["medicalCardExtract003vu"]>["formNumber"];
			clinicLegalName: string;
			medicalCardNumber: string;
			patientFullName: string;
			patientBirthDate: string;
			patientSex: "male" | "female";
			attendingDoctorFullName: string;
			attendingDoctorSpecialty: string;
			extractRegistrationNumber: string;
			extractIssueDate: string;
			extractDestinationInstitution: string;
			treatmentPeriodStartDate: string;
			treatmentPeriodEndDate: string;
			primaryDiagnosisText: string;
			primaryDiagnosisIcd10: string;
			briefAnamnesisAndClinicalCourse: string;
			diagnosticStudiesSummary: string;
			treatmentStagesTimeline: {
				attendingDoctorFullName: string;
				diagnosisIcd10: string;
				treatmentDate: string;
				toothOrAnatomicalArea: string;
				diagnosisText: string;
				performedIntervention: string;
				anesthesiaUsed?: string | null | undefined;
			}[];
			followUpRecommendations: string;
			warrantyConditions: string;
			headOfDepartmentFullName: string;
			clinicAddress?: string | null | undefined;
			clinicOgrn?: string | null | undefined;
			clinicInn?: string | null | undefined;
			clinicLicenseNumber?: string | null | undefined;
			clinicLicenseDate?: string | null | undefined;
			clinicLicenseIssuer?: string | null | undefined;
			patientPhone?: string | null | undefined;
			patientAddress?: string | null | undefined;
			initialConsultationDiagnosis?: string | undefined;
			diagnosisOnAdmission?: string | undefined;
			concomitantDiagnosisText?: string | null | undefined;
			concomitantDiagnosisIcd10?: string | null | undefined;
			treatmentOutcomeStatus?: string | undefined;
			conditionAtDischarge?: string | undefined;
		} | undefined;
		radiationDoseSheet?: {
			formNumber: "Лист дозовых нагрузок";
			clinicLegalName: string;
			medicalCardNumber: string;
			patientFullName: string;
			patientBirthDate: string;
			patientSex: "male" | "female";
			reportingYear: number;
			exposureEntries: {
				id: string;
				studyDate: string;
				studyType: "intraoral_radiovisiography" | "optg_digital_panoramic" | "trg_cephalometric_lateral" | "trg_cephalometric_frontal"
					| "cbct_segment_5x5" | "cbct_jaw_8x8" | "cbct_full_maxillofacial_15x15" | "film_intraoral_legacy";
				anatomicalArea: string;
				apparatusModel: string;
				tubeVoltageKv: number;
				tubeCurrentMa: number;
				exposureTimeSeconds: number;
				effectiveDoseMsv: number;
				effectiveDoseMicrosieverts: number;
				radiologistFullName: string;
				notes?: string | null | undefined;
			}[];
			annualSummary: {
				totalDoseYearMsv: number;
				totalDoseYearMicrosieverts: number;
				safetyZone: "green_optimal" | "yellow_moderate" | "red_warning";
				safetyZoneLabel: string;
				safetyRecommendation: string;
			};
			responsibleOfficerFullName: string;
			clinicAddress?: string | null | undefined;
			clinicOgrn?: string | null | undefined;
			clinicLicenseNumber?: string | null | undefined;
		} | undefined;
		medicalRecordExtract?: MedicalRecordExtractPayload | undefined;
		medicalRecordCopyRequest?: MedicalRecordCopyRequestPayload | undefined;
		postVisitRecommendations?: PostVisitRecommendationsPayload | undefined;
		treatmentPlan?: TreatmentPlanPayload | undefined;
		treatmentPlanAcceptance?: TreatmentPlanAcceptancePayload | undefined;
		visitAttendanceCertificate?: VisitAttendanceCertificatePayload | undefined;
		paymentRefundCorrection?: {
			action: "full_refund" | "partial_refund" | "payment_transfer" | "receipt_correction" | "payer_details_correction";
			selectedPaymentIds: string[];
			amountRub: number;
			reason: string;
			refundMethod: "cash" | "card" | "bank_transfer" | "internal_offset" | "no_money_movement";
			recipientFullName: string;
			recipientIdentityDocument: string;
			originalFiscalReceiptNumber: string;
			accountantDecision: string;
			bankDetails?: string | null | undefined;
			correctionFiscalReceiptNumber?: string | null | undefined;
		} | undefined;
		informedConsent?: {
			doctorFullName: string;
			intervention: string;
			toothOrArea: string;
			diagnosisOrIndication: string;
			expectedBenefit: string;
			explainedRisks: string[];
			alternatives: string[];
			aftercareRequirements: string[];
			consentConfirmedAt: string;
			patientQuestionsAnswered: true;
			patientUnderstandsRisks: true;
			patientMayWithdrawBeforeIntervention: true;
			plannedAnesthesia?: string | null | undefined;
			materialOrMedicationNotes?: string | null | undefined;
			trustedContactForMedicalInfo?: string | null | undefined;
		} | undefined;
		procedureSpecificConsent?: {
			doctorFullName: string;
			toothOrArea: string;
			diagnosisOrIndication: string;
			alternatives: string[];
			consentConfirmedAt: string;
			patientQuestionsAnswered: true;
			procedureType: "medical_intervention_refusal" | "veneers" | "implantation" | "sinus_lifting" | "bone_grafting" | "aligners"
				| "fixed_prosthetics" | "removable_prosthetics" | "deep_caries" | "superficial_medium_caries" | "pulpitis_endodontics"
				| "professional_hygiene" | "teeth_whitening" | "minor_general" | "xray_cbct" | "photoprotocol" | "egisz_refusal" | "warranty_policy"
				| "warranty_passport" | "somatic_health_questionnaire" | "xray_dose_load_sheet" | "therapy_endo_restoration" | "local_anesthesia"
				| "sedation" | "surgery_extraction" | "implantation_bone_graft" | "prosthetics" | "orthodontics" | "hygiene_whitening"
				| "periodontology" | "other";
			procedureName: string;
			clinicalToothRows: ClinicalToothRows;
			patientSpecificRiskFactors: string[];
			procedureSpecificRisks: string[];
			aftercareAndLimits: string[];
			localClinicFormAttached: boolean;
			exactProcedureConfirmed: true;
			patientUnderstandsSpecificRisks: true;
			plannedAnesthesia?: string | null | undefined;
			materialsAndSystems?: string | null | undefined;
		} | undefined;
		personalDataProcessingConsent?: {
			operatorLegalName: string;
			operatorInn: string;
			operatorAddress: string;
			processingPurposes: string[];
			personalDataCategories: string[];
			processingActions: string[];
			thirdPartyTransferRules: string;
			crossBorderTransferAllowed: boolean;
			automatedDecisionMakingAllowed: boolean;
			retentionPeriod: string;
			revocationChannel: string;
			consentGivenAt: string;
			patientConfirmedVoluntaryConsent: true;
			medicalDataProcessingAcknowledged: true;
		} | undefined;
		medicalInterventionRefusal?: {
			doctorFullName: string;
			explainedRisks: string[];
			refusedIntervention: string;
			clinicalIndication: string;
			alternativesOffered: string[];
			urgentWarningSigns: string[];
			refusalConfirmedAt: string;
			patientUnderstandsConsequences: true;
			secondOpinionOffered: true;
			emergencyCareExplained: true;
			patientReason?: string | null | undefined;
		} | undefined;
	} | null | undefined;
	signatureSvg?: string | null | undefined;
};
export type CreateDocumentInputInput = {
	patientId: string;
	kind: "paid_medical_services_contract" | "completed_works_act" | "tax_deduction_certificate" | "informed_consent"
		| "procedure_specific_consent_packet" | "treatment_plan" | "treatment_plan_acceptance" | "anesthesia_consent_log"
		| "prescription_medication_order" | "personal_data_processing_consent" | "minor_legal_representative_consent" | "photo_video_consent"
		| "medical_intervention_refusal" | "treatment_cost_estimate" | "payment_invoice" | "payment_receipt" | "installment_payment_schedule"
		| "post_visit_recommendations" | "parent_memo" | "bravery_diploma" | "outpatient_medical_card_025u" | "dental_medical_card_043u"
		| "orthodontic_medical_card_043_1u" | "daily_dentist_diary_037u" | "summary_dentist_statement_039u" | "medical_record_extract"
		| "medical_record_copy_request" | "medical_document_release_receipt" | "xray_cbct_referral" | "radiation_dose_sheet" | "lab_work_order"
		| "visit_attendance_certificate" | "warranty_service_memo" | "payment_refund_correction_request" | "tax_deduction_application"
		| "legacy_tax_deduction_certificate" | "tax_deduction_registry" | "patient_intake_questionnaire";
	visitId?: string | null | undefined;
	title?: string | undefined;
	totalAmountRub?: number | null | undefined;
	totalAmountKopecks?: number | null | undefined;
	taxYear?: number | null | undefined;
	taxPayerInn?: string | null | undefined;
	payload?: {
		patientIntakeQuestionnaire?: PatientIntakeQuestionnairePayload | undefined;
		paidMedicalServicesContract?: PaidMedicalServicesContractPayloadInput | undefined;
		completedWorksAct?: CompletedWorksActPayload | undefined;
		treatmentCostEstimate?: TreatmentCostEstimatePayload | undefined;
		paymentInvoice?: PaymentInvoicePayload | undefined;
		paymentReceipt?: PaymentReceiptPayloadInput | undefined;
		installmentPaymentSchedule?: InstallmentPaymentSchedulePayload | undefined;
		minorLegalRepresentativeConsent?: MinorLegalRepresentativeConsentPayload | undefined;
		warrantyServiceMemo?: WarrantyServiceMemoPayload | undefined;
		taxDeductionApplication?: TaxDeductionApplicationPayloadInput | undefined;
		taxPaymentSelection?: TaxPaymentSelectionPayload | undefined;
		anesthesiaConsentLog?: {
			method: string;
			anesthetic: string;
			plannedZone: string;
			allergyStatus: string;
			doseRows: {
				time: string;
				medication: string;
				doseMl: string;
				zone: string;
				reaction?: string | null | undefined;
			}[];
			patientAnesthesiaRisksExplained: true;
			allergyAndRestrictionStatusChecked: true;
			patientConfirmedAnesthesiaConsent: true;
			vasoconstrictor?: string | null | undefined;
			restrictionNotes?: string | null | undefined;
		} | undefined;
		prescriptionMedicationOrder?: PrescriptionMedicationPayloadInput | undefined;
		labWorkOrder?: LabWorkOrderPayloadInput | undefined;
		photoVideoConsent?: PhotoVideoConsentPayload | undefined;
		xrayCbctReferral?: XrayCbctReferralPayloadInput | undefined;
		medicalDocumentReleaseReceipt?: MedicalDocumentReleaseReceiptPayload | undefined;
		outpatientMedicalCard025u?: Record<string, unknown> | undefined;
		dentalMedicalCard043u?: DentalMedicalCard043uPayloadInput | undefined;
		fullForm043u?: {
			formNumber: NonNullable<DocumentPayload["fullForm043u"]>["formNumber"];
			clinicLegalName: string;
			medicalCardNumber: string;
			cardOpenedDate: string;
			patientFullName: string;
			patientBirthDate: string;
			attendingDoctorFullName: string;
			chiefComplaint: string;
			historyOfPresentIllness: string;
			generalTreatmentPlan: string;
			clinicAddress?: string | null | undefined;
			clinicOgrn?: string | null | undefined;
			clinicInn?: string | null | undefined;
			clinicLicenseNumber?: string | null | undefined;
			clinicLicenseDate?: string | null | undefined;
			clinicLicenseIssuer?: string | null | undefined;
			patientSex?: "male" | "female" | undefined;
			patientPhone?: string | null | undefined;
			patientAddressRegistration?: string | null | undefined;
			patientAddressResidence?: string | null | undefined;
			patientIdentityDocument?: string | null | undefined;
			patientSnils?: string | null | undefined;
			patientInsurancePolicy?: string | null | undefined;
			patientPrivilegeCategory?: string | null | undefined;
			attendingDoctorSpecialty?: string | undefined;
			allergologicalHistory?: string | undefined;
			concomitantDiseases?: string | undefined;
			currentMedications?: string | undefined;
			pregnancyLactationStatus?: string | undefined;
			pastDentalInterventions?: string | undefined;
			odontogramTeeth?: {
				toothNumber: number;
				statusCode?: "healthy" | "caries_initial" | "caries_superficial" | "caries_media" | "caries_profunda" | "caries_cementum"
					| "pulpitis_acute" | "pulpitis_chronic" | "pulpitis_necrosis" | "periodontitis_acute" | "periodontitis_chronic"
					| "periodontitis_radicular_cyst" | "filled_satisfactory" | "filled_secondary_caries" | "filled_defective" | "crown_metal_ceramic"
					| "crown_zirconia" | "crown_emax" | "crown_temporary" | "inlay_onlay" | "veneer" | "bridge_abutment" | "bridge_pontic" | "implant"
					| "extracted_absent" | "root_remnant" | "fracture" | "fluorosis" | "wedge_defect" | "erosion" | "attrition_pathological" | "hypoplasia"
					| "sealant_fissure" | "retention_impacted" | "mobility_degree_1" | "mobility_degree_2" | "mobility_degree_3" | undefined;
				surfaces?: ("occlusal" | "vestibular" | "oral" | "mesial" | "distal")[] | undefined;
				mobility?: "none" | "degree_1" | "degree_2" | "degree_3" | undefined;
				furcationInvolvement?: "none" | "class_1" | "class_2" | "class_3" | undefined;
				probingDepthMm?: number | null | undefined;
				recessionMm?: number | null | undefined;
				rootCanalsCount?: number | null | undefined;
				diagnosisIcd10?: string | null | undefined;
				customNotes?: string | null | undefined;
			}[] | undefined;
			initialOdontogramTeeth?: {
				toothNumber: number;
				statusCode?: "healthy" | "caries_initial" | "caries_superficial" | "caries_media" | "caries_profunda" | "caries_cementum"
					| "pulpitis_acute" | "pulpitis_chronic" | "pulpitis_necrosis" | "periodontitis_acute" | "periodontitis_chronic"
					| "periodontitis_radicular_cyst" | "filled_satisfactory" | "filled_secondary_caries" | "filled_defective" | "crown_metal_ceramic"
					| "crown_zirconia" | "crown_emax" | "crown_temporary" | "inlay_onlay" | "veneer" | "bridge_abutment" | "bridge_pontic" | "implant"
					| "extracted_absent" | "root_remnant" | "fracture" | "fluorosis" | "wedge_defect" | "erosion" | "attrition_pathological" | "hypoplasia"
					| "sealant_fissure" | "retention_impacted" | "mobility_degree_1" | "mobility_degree_2" | "mobility_degree_3" | undefined;
				surfaces?: ("occlusal" | "vestibular" | "oral" | "mesial" | "distal")[] | undefined;
				mobility?: "none" | "degree_1" | "degree_2" | "degree_3" | undefined;
				furcationInvolvement?: "none" | "class_1" | "class_2" | "class_3" | undefined;
				probingDepthMm?: number | null | undefined;
				recessionMm?: number | null | undefined;
				rootCanalsCount?: number | null | undefined;
				diagnosisIcd10?: string | null | undefined;
				customNotes?: string | null | undefined;
			}[] | undefined;
			sanitizedOdontogramTeeth?: {
				toothNumber: number;
				statusCode?: "healthy" | "caries_initial" | "caries_superficial" | "caries_media" | "caries_profunda" | "caries_cementum"
					| "pulpitis_acute" | "pulpitis_chronic" | "pulpitis_necrosis" | "periodontitis_acute" | "periodontitis_chronic"
					| "periodontitis_radicular_cyst" | "filled_satisfactory" | "filled_secondary_caries" | "filled_defective" | "crown_metal_ceramic"
					| "crown_zirconia" | "crown_emax" | "crown_temporary" | "inlay_onlay" | "veneer" | "bridge_abutment" | "bridge_pontic" | "implant"
					| "extracted_absent" | "root_remnant" | "fracture" | "fluorosis" | "wedge_defect" | "erosion" | "attrition_pathological" | "hypoplasia"
					| "sealant_fissure" | "retention_impacted" | "mobility_degree_1" | "mobility_degree_2" | "mobility_degree_3" | undefined;
				surfaces?: ("occlusal" | "vestibular" | "oral" | "mesial" | "distal")[] | undefined;
				mobility?: "none" | "degree_1" | "degree_2" | "degree_3" | undefined;
				furcationInvolvement?: "none" | "class_1" | "class_2" | "class_3" | undefined;
				probingDepthMm?: number | null | undefined;
				recessionMm?: number | null | undefined;
				rootCanalsCount?: number | null | undefined;
				diagnosisIcd10?: string | null | undefined;
				customNotes?: string | null | undefined;
			}[] | undefined;
			dmftIndex?: {
				decayed?: number | undefined;
				filled?: number | undefined;
				missing?: number | undefined;
				totalDmft?: number | undefined;
				decayedSurfaces?: number | undefined;
				filledSurfaces?: number | undefined;
				totalDmfs?: number | undefined;
				deciduousDecayed?: number | undefined;
				deciduousFilled?: number | undefined;
				deciduousExtracted?: number | undefined;
				totalDft?: number | undefined;
				intensityLevel?: "very_low" | "low" | "medium" | "high" | "very_high" | undefined;
			} | undefined;
			cpitnIndex?: {
				sextant18_14?: "0_healthy" | "1_bleeding" | "2_calculus" | "3_pocket_4_5mm" | "4_pocket_6mm_plus" | "x_excluded" | undefined;
				sextant13_23?: "0_healthy" | "1_bleeding" | "2_calculus" | "3_pocket_4_5mm" | "4_pocket_6mm_plus" | "x_excluded" | undefined;
				sextant24_28?: "0_healthy" | "1_bleeding" | "2_calculus" | "3_pocket_4_5mm" | "4_pocket_6mm_plus" | "x_excluded" | undefined;
				sextant48_44?: "0_healthy" | "1_bleeding" | "2_calculus" | "3_pocket_4_5mm" | "4_pocket_6mm_plus" | "x_excluded" | undefined;
				sextant43_33?: "0_healthy" | "1_bleeding" | "2_calculus" | "3_pocket_4_5mm" | "4_pocket_6mm_plus" | "x_excluded" | undefined;
				sextant34_38?: "0_healthy" | "1_bleeding" | "2_calculus" | "3_pocket_4_5mm" | "4_pocket_6mm_plus" | "x_excluded" | undefined;
				treatmentNeedCategory?: "0_none" | "1_hygiene_instructions" | "2_scaling_root_planing" | "3_complex_periodontal" | undefined;
			} | undefined;
			hygieneIndexOhiS?: string | undefined;
			biteType?: "orthognathic" | "direct" | "biprognathic" | "distal_angle_2" | "mesial_angle_3" | "deep_bite" | "open_bite_anterior"
				| "open_bite_lateral" | "cross_bite_unilateral" | "cross_bite_bilateral" | "physiological_spaced" | undefined;
			biteDescription?: string | undefined;
			oralMucosaStatus?: {
				color?: "pale_pink_normal" | "hyperemic_red" | "cyanotic_bluish" | "anemic_pale" | undefined;
				moisture?: "normal" | "dry_xerostomia" | "excessive_salivation" | undefined;
				pathologicalElements?: string | null | undefined;
				gingivalPapillae?: "normal_pointed" | "hypertrophic_swollen" | "atrophic_receded" | "necrotic" | undefined;
				bleedingPBI?: "grade_0" | "grade_1" | "grade_2" | "grade_3" | "grade_4" | undefined;
				tongueStatus?: string | undefined;
				regionalLymphNodes?: string | undefined;
				tmjFunction?: string | undefined;
			} | undefined;
			xrayFindingsDescription?: string | undefined;
			soapDiaries?: {
				entryDate: string;
				subjectiveComplaints: string;
				objectiveStatusLocalis: string;
				assessmentDiagnosisText: string;
				assessmentIcd10Code: string;
				procedureProtocol: string;
				doctorFullName: string;
				toothNumber?: string | null | undefined;
				percussionVertical?: "negative" | "positive_mild" | "positive_sharp" | undefined;
				percussionHorizontal?: "negative" | "positive_mild" | "positive_sharp" | undefined;
				probingTenderness?: "none" | "along_enamel_dentin_border" | "at_cavity_bottom" | "bleeding_orifice" | undefined;
				thermalTestResponse?: "indifferent" | "transient_pain" | "lingering_sharp_pain" | "pain_relieved_by_cold" | undefined;
				eodMicroamperes?: number | null | undefined;
				anesthesiaDetails?: string | null | undefined;
				appliedMaterials?: string | null | undefined;
				homeCareRecommendations?: string | null | undefined;
				nextVisitDate?: string | null | undefined;
			}[] | undefined;
			watermarkText?: string | null | undefined;
			isDraft?: boolean | undefined;
			isClosed?: boolean | undefined;
			revisionCount?: number | undefined;
		} | undefined;
		orthodonticCard043_1u?: {
			formNumber: NonNullable<DocumentPayload["orthodonticCard043_1u"]>["formNumber"];
			clinicLegalName: string;
			medicalCardNumber: string;
			cardOpenedDate: string;
			patientFullName: string;
			patientBirthDate: string;
			orthodontistFullName: string;
			orthodonticDiagnosis: string;
			clinicAddress?: string | null | undefined;
			clinicOgrn?: string | null | undefined;
			clinicInn?: string | null | undefined;
			clinicLicenseNumber?: string | null | undefined;
			clinicLicenseDate?: string | null | undefined;
			clinicLicenseIssuer?: string | null | undefined;
			patientSex?: "male" | "female" | undefined;
			patientPhone?: string | null | undefined;
			patientAddress?: string | null | undefined;
			legalRepresentativeFullName?: string | null | undefined;
			icd10DiagnosisCode?: string | undefined;
			angleMolarClassRight?: "class_1" | "class_3" | "class_2_sub_1" | "class_2_sub_2" | undefined;
			angleMolarClassLeft?: "class_1" | "class_3" | "class_2_sub_1" | "class_2_sub_2" | undefined;
			angleCanineClassRight?: "class_1" | "class_2" | "class_3" | undefined;
			angleCanineClassLeft?: "class_1" | "class_2" | "class_3" | undefined;
			anthropometry?: {
				facialType?: "leptoprosopic" | "mesoprosopic" | "euryprosopic" | undefined;
				profileType?: "straight" | "convex" | "concave" | undefined;
				facialSymmetry?: "symmetric" | "chin_deviation_left" | "chin_deviation_right" | undefined;
				chinDeviationMm?: number | undefined;
				nasolabialAngleDegrees?: number | undefined;
				mentolabialSulcus?: "normal" | "deep_pronounced" | "smoothed" | undefined;
				lipCompetenceAtRest?: "competent_closed" | "incompetent_open" | "closed_with_strain" | undefined;
				incisalDisplayAtSmileMm?: number | undefined;
				gummySmileMm?: number | undefined;
				photoProtocolCompleted?: boolean | undefined;
			} | undefined;
			cephalometry?: {
				snaAngle?: number | undefined;
				snbAngle?: number | undefined;
				anbAngle?: number | undefined;
				witsAppraisalMm?: number | undefined;
				fmaAngle?: number | undefined;
				snGoGnAngle?: number | undefined;
				upperIncisorToNaAngle?: number | undefined;
				upperIncisorToNaMm?: number | undefined;
				lowerIncisorToNbAngle?: number | undefined;
				lowerIncisorToNbMm?: number | undefined;
				interincisalAngle?: number | undefined;
				growthPattern?: "normodivergent" | "hyperdivergent_vertical" | "hypodivergent_horizontal" | undefined;
				skeletalClass?: "class_1" | "class_3" | "class_2_sub_1" | "class_2_sub_2" | undefined;
			} | undefined;
			tonnIndexNotes?: string | undefined;
			pontIndexNotes?: string | undefined;
			boltonIndexNotes?: string | undefined;
			korkhausIndexNotes?: string | undefined;
			appliancePlan?: {
				applianceType?: "metal_braces_standard" | "metal_braces_self_ligating" | "ceramic_braces_aesthetic" | "lingual_braces"
					| "clear_aligners" | "rapid_palatal_expander_haas" | "functional_twin_block" | "plate_removable_orthodontic"
					| "skeletal_anchorage_miniscrews" | undefined;
				alignerStepsCount?: number | undefined;
				extractionPlan?: "non_extraction" | "premolars_extraction" | "wisdom_teeth_extraction" | "asymmetric_extraction" | undefined;
				treatmentStages?: string[] | undefined;
				estimatedDurationMonths?: number | undefined;
				retentionProtocol?: string | undefined;
			} | undefined;
		} | undefined;
		dailyDentistDiary037u?: Record<string, unknown> | undefined;
		summaryDentistStatement039u?: Record<string, unknown> | undefined;
		medicalCardExtract003vu?: {
			clinicLegalName: string;
			medicalCardNumber: string;
			patientFullName: string;
			patientBirthDate: string;
			attendingDoctorFullName: string;
			extractRegistrationNumber: string;
			extractIssueDate: string;
			treatmentPeriodStartDate: string;
			treatmentPeriodEndDate: string;
			primaryDiagnosisText: string;
			primaryDiagnosisIcd10: string;
			briefAnamnesisAndClinicalCourse: string;
			formNumber?: NonNullable<DocumentPayload["medicalCardExtract003vu"]>["formNumber"] | undefined;
			clinicAddress?: string | null | undefined;
			clinicOgrn?: string | null | undefined;
			clinicInn?: string | null | undefined;
			clinicLicenseNumber?: string | null | undefined;
			clinicLicenseDate?: string | null | undefined;
			clinicLicenseIssuer?: string | null | undefined;
			patientSex?: "male" | "female" | undefined;
			patientPhone?: string | null | undefined;
			attendingDoctorSpecialty?: string | undefined;
			patientAddress?: string | null | undefined;
			extractDestinationInstitution?: string | undefined;
			initialConsultationDiagnosis?: string | undefined;
			diagnosisOnAdmission?: string | undefined;
			concomitantDiagnosisText?: string | null | undefined;
			concomitantDiagnosisIcd10?: string | null | undefined;
			diagnosticStudiesSummary?: string | undefined;
			treatmentStagesTimeline?: {
				attendingDoctorFullName: string;
				diagnosisIcd10: string;
				treatmentDate: string;
				toothOrAnatomicalArea: string;
				diagnosisText: string;
				performedIntervention: string;
				anesthesiaUsed?: string | null | undefined;
			}[] | undefined;
			treatmentOutcomeStatus?: string | undefined;
			conditionAtDischarge?: string | undefined;
			followUpRecommendations?: string | undefined;
			warrantyConditions?: string | undefined;
			headOfDepartmentFullName?: string | undefined;
		} | undefined;
		radiationDoseSheet?: {
			formNumber: "Лист дозовых нагрузок";
			clinicLegalName: string;
			medicalCardNumber: string;
			patientFullName: string;
			patientBirthDate: string;
			clinicAddress?: string | null | undefined;
			clinicOgrn?: string | null | undefined;
			clinicLicenseNumber?: string | null | undefined;
			patientSex?: "male" | "female" | undefined;
			reportingYear?: number | undefined;
			exposureEntries?: {
				studyDate: string;
				anatomicalArea: string;
				effectiveDoseMsv: number;
				effectiveDoseMicrosieverts: number;
				radiologistFullName: string;
				notes?: string | null | undefined;
				id?: string | undefined;
				studyType?: "intraoral_radiovisiography" | "optg_digital_panoramic" | "trg_cephalometric_lateral" | "trg_cephalometric_frontal"
					| "cbct_segment_5x5" | "cbct_jaw_8x8" | "cbct_full_maxillofacial_15x15" | "film_intraoral_legacy" | undefined;
				apparatusModel?: string | undefined;
				tubeVoltageKv?: number | undefined;
				tubeCurrentMa?: number | undefined;
				exposureTimeSeconds?: number | undefined;
			}[] | undefined;
			annualSummary?: {
				totalDoseYearMsv?: number | undefined;
				totalDoseYearMicrosieverts?: number | undefined;
				safetyZone?: "green_optimal" | "yellow_moderate" | "red_warning" | undefined;
				safetyZoneLabel?: string | undefined;
				safetyRecommendation?: string | undefined;
			} | undefined;
			responsibleOfficerFullName?: string | undefined;
		} | undefined;
		medicalRecordExtract?: MedicalRecordExtractPayloadInput | undefined;
		medicalRecordCopyRequest?: MedicalRecordCopyRequestPayload | undefined;
		postVisitRecommendations?: PostVisitRecommendationsPayload | undefined;
		treatmentPlan?: TreatmentPlanPayloadInput | undefined;
		treatmentPlanAcceptance?: TreatmentPlanAcceptancePayloadInput | undefined;
		visitAttendanceCertificate?: VisitAttendanceCertificatePayload | undefined;
		paymentRefundCorrection?: {
			action: "full_refund" | "partial_refund" | "payment_transfer" | "receipt_correction" | "payer_details_correction";
			selectedPaymentIds: string[];
			amountRub: number;
			reason: string;
			refundMethod: "cash" | "card" | "bank_transfer" | "internal_offset" | "no_money_movement";
			recipientFullName: string;
			recipientIdentityDocument: string;
			originalFiscalReceiptNumber: string;
			accountantDecision: string;
			bankDetails?: string | null | undefined;
			correctionFiscalReceiptNumber?: string | null | undefined;
		} | undefined;
		informedConsent?: {
			intervention: string;
			toothOrArea: string;
			diagnosisOrIndication: string;
			expectedBenefit: string;
			explainedRisks: string[];
			alternatives: string[];
			aftercareRequirements: string[];
			consentConfirmedAt: string;
			patientQuestionsAnswered: true;
			patientUnderstandsRisks: true;
			patientMayWithdrawBeforeIntervention: true;
			doctorFullName?: string | undefined;
			plannedAnesthesia?: string | null | undefined;
			materialOrMedicationNotes?: string | null | undefined;
			trustedContactForMedicalInfo?: string | null | undefined;
		} | undefined;
		procedureSpecificConsent?: {
			doctorFullName: string;
			toothOrArea: string;
			diagnosisOrIndication: string;
			alternatives: string[];
			consentConfirmedAt: string;
			patientQuestionsAnswered: true;
			procedureType: "medical_intervention_refusal" | "veneers" | "implantation" | "sinus_lifting" | "bone_grafting" | "aligners"
				| "fixed_prosthetics" | "removable_prosthetics" | "deep_caries" | "superficial_medium_caries" | "pulpitis_endodontics"
				| "professional_hygiene" | "teeth_whitening" | "minor_general" | "xray_cbct" | "photoprotocol" | "egisz_refusal" | "warranty_policy"
				| "warranty_passport" | "somatic_health_questionnaire" | "xray_dose_load_sheet" | "therapy_endo_restoration" | "local_anesthesia"
				| "sedation" | "surgery_extraction" | "implantation_bone_graft" | "prosthetics" | "orthodontics" | "hygiene_whitening"
				| "periodontology" | "other";
			procedureName: string;
			clinicalToothRows: ClinicalToothRowsInput;
			patientSpecificRiskFactors: string[];
			procedureSpecificRisks: string[];
			aftercareAndLimits: string[];
			localClinicFormAttached: boolean;
			exactProcedureConfirmed: true;
			patientUnderstandsSpecificRisks: true;
			plannedAnesthesia?: string | null | undefined;
			materialsAndSystems?: string | null | undefined;
		} | undefined;
		personalDataProcessingConsent?: {
			operatorLegalName: string;
			operatorInn: string;
			operatorAddress: string;
			processingPurposes: string[];
			personalDataCategories: string[];
			processingActions: string[];
			thirdPartyTransferRules: string;
			crossBorderTransferAllowed: boolean;
			automatedDecisionMakingAllowed: boolean;
			retentionPeriod: string;
			revocationChannel: string;
			consentGivenAt: string;
			patientConfirmedVoluntaryConsent: true;
			medicalDataProcessingAcknowledged: true;
		} | undefined;
		medicalInterventionRefusal?: {
			doctorFullName: string;
			explainedRisks: string[];
			refusedIntervention: string;
			clinicalIndication: string;
			alternativesOffered: string[];
			urgentWarningSigns: string[];
			refusalConfirmedAt: string;
			patientUnderstandsConsequences: true;
			secondOpinionOffered: true;
			emergencyCareExplained: true;
			patientReason?: string | null | undefined;
		} | undefined;
	} | null | undefined;
	signatureSvg?: string | null | undefined;
};

export const createPaymentSchema: z.ZodType<CreatePaymentInput, z.ZodTypeDef, CreatePaymentInputInput> = z
	.object({
		patientId: z
			.preprocess(
				(val) => (typeof val === "string" && (val.trim() === "" || val === "pat-walkin" || !val.includes("-")) ? null : val),
				z.string().uuid().nullable().optional(),
			),
		visitId: z.string().uuid().nullable().optional(),
		documentId: z.string().uuid().nullable().optional(),
		invoiceId: z.string().uuid().nullable().optional(),
		familyGroupId: z.string().uuid().nullable().optional(),
		serviceId: z.string().uuid().nullable().optional(),
		catalogItemId: z.string().uuid().nullable().optional(),
		discountRub: nonNegativeMoneyRubSchema.nullable().optional(),
		discountPercent: z.number().min(0).max(100).refine((val) => typeof val === "number" && Number.isFinite(val) && !Number.isNaN(val)).nullable().optional(),
		amountKopecks: z.number().int().nonnegative().nullable().optional(),
		amountRub: nonNegativeMoneyRubSchema,
		method: z
			.union([
				paymentMethodSchema,
				z.enum([
					"sbp",
					"deposit",
					"credit",
					"installment",
					"certificate",
					"loyalty_points",
					"split",
					"mixed",
				]),
			])
			.default("card"),
		cashAmountKopecks: z.number().int().nonnegative().nullable().optional(),
		electronicAmountKopecks: z.number().int().nonnegative().nullable().optional(),
		sbpAmountKopecks: z.number().int().nonnegative().nullable().optional(),
		dmsAmountKopecks: z.number().int().nonnegative().nullable().optional(),
		depositAmountKopecks: z.number().int().nonnegative().nullable().optional(),
		familyDepositAmountKopecks: z.number().int().nonnegative().nullable().optional(),
		certificateAmountKopecks: z.number().int().nonnegative().nullable().optional(),
		installmentAmountKopecks: z.number().int().nonnegative().nullable().optional(),
		bonusAmountKopecks: z.number().int().nonnegative().nullable().optional(),
		cashAmountRub: nonNegativeMoneyRubSchema.nullable().optional(),
		electronicAmountRub: nonNegativeMoneyRubSchema.nullable().optional(),
		sbpAmountRub: nonNegativeMoneyRubSchema.nullable().optional(),
		dmsAmountRub: nonNegativeMoneyRubSchema.nullable().optional(),
		depositAmountRub: nonNegativeMoneyRubSchema.nullable().optional(),
		familyDepositAmountRub: nonNegativeMoneyRubSchema.nullable().optional(),
		certificateAmountRub: nonNegativeMoneyRubSchema.nullable().optional(),
		installmentAmountRub: nonNegativeMoneyRubSchema.nullable().optional(),
		bonusAmountRub: nonNegativeMoneyRubSchema.nullable().optional(),
		pointsToRedeem: z.number().nonnegative().nullable().optional(),
		guaranteeLetterId: z.string().trim().max(120).nullable().optional(),
		allowOverdraft: z.boolean().nullable().optional(),
		isUrgentCare: z.boolean().nullable().optional(),
		isEmergency: z.boolean().nullable().optional(),
		hasAcutePain: z.boolean().nullable().optional(),
		fiscalReceiptNumber: z.string().trim().max(120).nullable().optional(),
		fiscalReceiptIssuedAt: strictFiscalReceiptIssuedAtSchema
			.nullable()
			.optional(),
		fiscalReceiptUrl: fiscalReceiptUrlSchema.nullable().optional(),
		fiscalReceipt: fiscalReceiptDetailsSchema.nullable().optional(),
		clientMutationId: z.string().trim().min(1).max(120).nullable().optional(),
		payerFullName: z.string().trim().max(240).nullable().optional(),
		payerInn: z
			.union([
				z.string().trim().regex(/^\d{10}$|^\d{12}$/),
				z.literal(""),
			])
			.transform((val) => (val === "" ? null : val))
			.nullable()
			.optional(),
		payerBirthDate: birthDateInputSchema,
		payerIdentityDocument: z.string().trim().max(240).nullable().optional(),
		payerRelationship: z.string().trim().max(120).nullable().optional(),
		taxDeductionCode: z.enum(["1", "2"]).nullable().optional(),
		note: z.string().nullable().optional(),
		toothNumber: z.union([z.number().int(), z.string()]).nullable().optional(),
		tooth_number: z.union([z.number().int(), z.string()]).nullable().optional(),
		toothCode: z.string().nullable().optional(),
		invoice_items: z.array(appointmentInvoiceItemSchema).optional(),
		invoiceItems: z.array(appointmentInvoiceItemSchema).optional(),
		cashBoxType: z
			.enum(["main", "cashless", "sbp", "online", "dms", "deposit"])
			.nullable()
			.optional(),
		cashBoxId: z.string().uuid().nullable().optional(),
		receiptTypeAlias: z.string().trim().max(120).nullable().optional(),
		cashFlowCategory: z.string().trim().max(120).nullable().optional(),
	})
	.strict()
	.superRefine((input, context) => {
		const fiscalReceiptIssuedAt = input.fiscalReceiptIssuedAt?.trim();
		if (fiscalReceiptIssuedAt && !isDateLikeString(fiscalReceiptIssuedAt)) {
			context.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["fiscalReceiptIssuedAt"],
				message:
					"Дата фискального чека должна быть реальной календарной датой.",
			});
		}
		if (input.fiscalReceipt?.operationType === "income_return") {
			context.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["fiscalReceipt", "operationType"],
				message:
					"Возвратный фискальный чек нельзя записывать как новую оплату.",
			});
		}
		const fiscalReceiptUrl = input.fiscalReceiptUrl?.trim();
		const structuredReceiptUrl = input.fiscalReceipt?.receiptUrl?.trim();
		if (
			fiscalReceiptUrl &&
			structuredReceiptUrl &&
			fiscalReceiptUrl !== structuredReceiptUrl
		) {
			context.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["fiscalReceipt", "receiptUrl"],
				message:
					"Ссылка ОФД в реквизитах чека должна совпадать с основной ссылкой ОФД.",
			});
		}
		if (!input.taxDeductionCode) return;
		const requiredTaxFields: Array<[keyof typeof input, string]> = [
			["fiscalReceiptIssuedAt", "дата фискального чека"],
			["payerFullName", "ФИО плательщика"],
			["payerBirthDate", "дата рождения плательщика"],
			["payerIdentityDocument", "документ плательщика"],
			["payerRelationship", "родство плательщика с пациентом"],
		];
		for (const [field, label] of requiredTaxFields) {
			const value = input[field];
			if (typeof value === "string" && value.trim()) continue;
			context.addIssue({
				code: z.ZodIssueCode.custom,
				path: [field],
				message: `Для налоговой оплаты нужен явный ввод: ${label}.`,
			});
		}
	});

export type CreatePaymentInput = {
	method: "cash" | "card" | "bank_transfer" | "other" | "online" | "insurance" | "family_wallet" | "split" | "certificate" | "sbp" | "deposit" | "credit" | "installment" | "loyalty_points" | "mixed";
	amountRub: number;
	patientId?: string | null | undefined;
	visitId?: string | null | undefined;
	toothNumber?: string | number | null | undefined;
	documentId?: string | null | undefined;
	invoiceId?: string | null | undefined;
	familyGroupId?: string | null | undefined;
	serviceId?: string | null | undefined;
	catalogItemId?: string | null | undefined;
	discountRub?: number | null | undefined;
	discountPercent?: number | null | undefined;
	amountKopecks?: number | null | undefined;
	cashAmountKopecks?: number | null | undefined;
	electronicAmountKopecks?: number | null | undefined;
	sbpAmountKopecks?: number | null | undefined;
	dmsAmountKopecks?: number | null | undefined;
	depositAmountKopecks?: number | null | undefined;
	familyDepositAmountKopecks?: number | null | undefined;
	certificateAmountKopecks?: number | null | undefined;
	installmentAmountKopecks?: number | null | undefined;
	bonusAmountKopecks?: number | null | undefined;
	cashAmountRub?: number | null | undefined;
	electronicAmountRub?: number | null | undefined;
	sbpAmountRub?: number | null | undefined;
	dmsAmountRub?: number | null | undefined;
	depositAmountRub?: number | null | undefined;
	familyDepositAmountRub?: number | null | undefined;
	certificateAmountRub?: number | null | undefined;
	installmentAmountRub?: number | null | undefined;
	bonusAmountRub?: number | null | undefined;
	pointsToRedeem?: number | null | undefined;
	guaranteeLetterId?: string | null | undefined;
	allowOverdraft?: boolean | null | undefined;
	isUrgentCare?: boolean | null | undefined;
	isEmergency?: boolean | null | undefined;
	hasAcutePain?: boolean | null | undefined;
	fiscalReceiptNumber?: string | null | undefined;
	fiscalReceiptIssuedAt?: string | null | undefined;
	fiscalReceiptUrl?: string | null | undefined;
	taxDeductionCode?: "1" | "2" | null | undefined;
	fiscalReceipt?: {
		fn?: string | null | undefined;
		fd?: string | null | undefined;
		fpd?: string | null | undefined;
		cashierName?: string | null | undefined;
		receiptUrl?: string | null | undefined;
		operationType?: "income" | "income_return" | "expense" | "expense_return" | null | undefined;
		calculationMethod?: "credit" | "full_prepayment" | "prepayment" | "partial_prepayment" | "advance" | "advance_offset" | "full_payment"
			| "full_settlement" | "partial_payment_and_credit" | "credit_handover" | "credit_payment" | "credit_settlement" | null | undefined;
		calculationSubject?: "other" | "commodity" | "goods" | "job" | "service" | "payment" | "agency_fee" | "composite"
			| "excisable_goods_with_marking" | "excisable_goods_without_marking" | "goods_with_marking" | "goods_without_marking" | null | undefined;
		quantityMeasure?: number | null | undefined;
		advancePaymentRub?: number | null | undefined;
		cashKopecks?: number | null | undefined;
		cardKopecks?: number | null | undefined;
		sbpKopecks?: number | null | undefined;
		electronicKopecks?: number | null | undefined;
		advanceOffsetKopecks?: number | null | undefined;
		depositKopecks?: number | null | undefined;
		dmsKopecks?: number | null | undefined;
		refundedInPlace?: boolean | null | undefined;
		isPersonalAdvanceOffset?: boolean | null | undefined;
		isPersonalAdvanceTopup?: boolean | null | undefined;
		isFamilyWallet?: boolean | null | undefined;
		refundedItemIds?: string[] | null | undefined;
		items?: z.objectOutputType<{
			name: z.ZodOptional<z.ZodString>;
			quantity: z.ZodOptional<z.ZodNumber>;
			priceKopecks: z.ZodOptional<z.ZodNumber>;
			amountKopecks: z.ZodOptional<z.ZodNumber>;
			subject: z.ZodOptional<z.ZodString>;
			paymentSubject: z.ZodOptional<z.ZodString>;
			method: z.ZodOptional<z.ZodString>;
			vatRate: z.ZodOptional<z.ZodString>;
			measure: z.ZodOptional<z.ZodString>;
			fiscalCategory: z.ZodOptional<z.ZodString>;
			code804n: z.ZodOptional<z.ZodString>;
			taxDeductionCode: z.ZodOptional<z.ZodString>;
			isMedicalTaxDeductible: z.ZodOptional<z.ZodBoolean>;
		}, z.ZodTypeAny, "passthrough">[] | null | undefined;
	} | null | undefined;
	clientMutationId?: string | null | undefined;
	payerFullName?: string | null | undefined;
	payerInn?: string | null | undefined;
	payerBirthDate?: string | null | undefined;
	payerIdentityDocument?: string | null | undefined;
	payerRelationship?: string | null | undefined;
	note?: string | null | undefined;
	tooth_number?: string | number | null | undefined;
	toothCode?: string | null | undefined;
	invoice_items?: {
		quantity: number;
		code?: string | undefined;
		name?: string | undefined;
		title?: string | undefined;
		toothNumber?: string | number | null | undefined;
		id?: string | undefined;
		amountRub?: number | undefined;
		serviceId?: string | undefined;
		discountRub?: number | undefined;
		discountPercent?: number | undefined;
		amountKopecks?: number | bigint | undefined;
		priceKopecks?: number | bigint | undefined;
		code804n?: string | undefined;
		toothCode?: string | undefined;
		serviceCode?: string | undefined;
		serviceName?: string | undefined;
		priceRub?: number | undefined;
		price?: number | undefined;
		tooth?: string | number | null | undefined;
		teethNumbers?: number[] | undefined;
		comment?: string | undefined;
		category?: string | undefined;
		stageId?: string | undefined;
		stageNumber?: number | undefined;
		completed?: boolean | undefined;
		labOrderId?: string | undefined;
		labCostRub?: number | undefined;
		labCostKopecks?: number | undefined;
	}[] | undefined;
	invoiceItems?: {
		quantity: number;
		code?: string | undefined;
		name?: string | undefined;
		title?: string | undefined;
		toothNumber?: string | number | null | undefined;
		id?: string | undefined;
		amountRub?: number | undefined;
		serviceId?: string | undefined;
		discountRub?: number | undefined;
		discountPercent?: number | undefined;
		amountKopecks?: number | bigint | undefined;
		priceKopecks?: number | bigint | undefined;
		code804n?: string | undefined;
		toothCode?: string | undefined;
		serviceCode?: string | undefined;
		serviceName?: string | undefined;
		priceRub?: number | undefined;
		price?: number | undefined;
		tooth?: string | number | null | undefined;
		teethNumbers?: number[] | undefined;
		comment?: string | undefined;
		category?: string | undefined;
		stageId?: string | undefined;
		stageNumber?: number | undefined;
		completed?: boolean | undefined;
		labOrderId?: string | undefined;
		labCostRub?: number | undefined;
		labCostKopecks?: number | undefined;
	}[] | undefined;
	cashBoxType?: "online" | "sbp" | "deposit" | "main" | "cashless" | "dms" | null | undefined;
	cashBoxId?: string | null | undefined;
	receiptTypeAlias?: string | null | undefined;
	cashFlowCategory?: string | null | undefined;
};
export type CreatePaymentInputInput = {
	amountRub: number;
	patientId?: unknown;
	visitId?: string | null | undefined;
	method?: "cash" | "card" | "bank_transfer" | "other" | "online" | "insurance" | "family_wallet" | "split" | "certificate" | "sbp" | "deposit" | "credit" | "installment" | "loyalty_points" | "mixed" | undefined;
	toothNumber?: string | number | null | undefined;
	documentId?: string | null | undefined;
	invoiceId?: string | null | undefined;
	familyGroupId?: string | null | undefined;
	serviceId?: string | null | undefined;
	catalogItemId?: string | null | undefined;
	discountRub?: number | null | undefined;
	discountPercent?: number | null | undefined;
	amountKopecks?: number | null | undefined;
	cashAmountKopecks?: number | null | undefined;
	electronicAmountKopecks?: number | null | undefined;
	sbpAmountKopecks?: number | null | undefined;
	dmsAmountKopecks?: number | null | undefined;
	depositAmountKopecks?: number | null | undefined;
	familyDepositAmountKopecks?: number | null | undefined;
	certificateAmountKopecks?: number | null | undefined;
	installmentAmountKopecks?: number | null | undefined;
	bonusAmountKopecks?: number | null | undefined;
	cashAmountRub?: number | null | undefined;
	electronicAmountRub?: number | null | undefined;
	sbpAmountRub?: number | null | undefined;
	dmsAmountRub?: number | null | undefined;
	depositAmountRub?: number | null | undefined;
	familyDepositAmountRub?: number | null | undefined;
	certificateAmountRub?: number | null | undefined;
	installmentAmountRub?: number | null | undefined;
	bonusAmountRub?: number | null | undefined;
	pointsToRedeem?: number | null | undefined;
	guaranteeLetterId?: string | null | undefined;
	allowOverdraft?: boolean | null | undefined;
	isUrgentCare?: boolean | null | undefined;
	isEmergency?: boolean | null | undefined;
	hasAcutePain?: boolean | null | undefined;
	fiscalReceiptNumber?: string | null | undefined;
	fiscalReceiptIssuedAt?: string | null | undefined;
	fiscalReceiptUrl?: string | null | undefined;
	taxDeductionCode?: "1" | "2" | null | undefined;
	fiscalReceipt?: {
		fn?: string | null | undefined;
		fd?: string | null | undefined;
		fpd?: string | null | undefined;
		cashierName?: string | null | undefined;
		receiptUrl?: string | null | undefined;
		operationType?: "income" | "income_return" | "expense" | "expense_return" | null | undefined;
		calculationMethod?: "credit" | "full_prepayment" | "prepayment" | "partial_prepayment" | "advance" | "advance_offset" | "full_payment"
			| "full_settlement" | "partial_payment_and_credit" | "credit_handover" | "credit_payment" | "credit_settlement" | null | undefined;
		calculationSubject?: "other" | "commodity" | "goods" | "job" | "service" | "payment" | "agency_fee" | "composite"
			| "excisable_goods_with_marking" | "excisable_goods_without_marking" | "goods_with_marking" | "goods_without_marking" | null | undefined;
		quantityMeasure?: number | null | undefined;
		advancePaymentRub?: number | null | undefined;
		cashKopecks?: number | null | undefined;
		cardKopecks?: number | null | undefined;
		sbpKopecks?: number | null | undefined;
		electronicKopecks?: number | null | undefined;
		advanceOffsetKopecks?: number | null | undefined;
		depositKopecks?: number | null | undefined;
		dmsKopecks?: number | null | undefined;
		refundedInPlace?: boolean | null | undefined;
		isPersonalAdvanceOffset?: boolean | null | undefined;
		isPersonalAdvanceTopup?: boolean | null | undefined;
		isFamilyWallet?: boolean | null | undefined;
		refundedItemIds?: string[] | null | undefined;
		items?: z.objectInputType<{
			name: z.ZodOptional<z.ZodString>;
			quantity: z.ZodOptional<z.ZodNumber>;
			priceKopecks: z.ZodOptional<z.ZodNumber>;
			amountKopecks: z.ZodOptional<z.ZodNumber>;
			subject: z.ZodOptional<z.ZodString>;
			paymentSubject: z.ZodOptional<z.ZodString>;
			method: z.ZodOptional<z.ZodString>;
			vatRate: z.ZodOptional<z.ZodString>;
			measure: z.ZodOptional<z.ZodString>;
			fiscalCategory: z.ZodOptional<z.ZodString>;
			code804n: z.ZodOptional<z.ZodString>;
			taxDeductionCode: z.ZodOptional<z.ZodString>;
			isMedicalTaxDeductible: z.ZodOptional<z.ZodBoolean>;
		}, z.ZodTypeAny, "passthrough">[] | null | undefined;
	} | null | undefined;
	clientMutationId?: string | null | undefined;
	payerFullName?: string | null | undefined;
	payerInn?: string | null | undefined;
	payerBirthDate?: string | null | undefined;
	payerIdentityDocument?: string | null | undefined;
	payerRelationship?: string | null | undefined;
	note?: string | null | undefined;
	tooth_number?: string | number | null | undefined;
	toothCode?: string | null | undefined;
	invoice_items?: {
		code?: string | undefined;
		name?: string | undefined;
		title?: string | undefined;
		toothNumber?: string | number | null | undefined;
		id?: string | undefined;
		amountRub?: number | undefined;
		serviceId?: string | undefined;
		discountRub?: number | undefined;
		discountPercent?: number | undefined;
		amountKopecks?: number | bigint | undefined;
		quantity?: number | undefined;
		priceKopecks?: number | bigint | undefined;
		code804n?: string | undefined;
		toothCode?: string | undefined;
		serviceCode?: string | undefined;
		serviceName?: string | undefined;
		priceRub?: number | undefined;
		price?: number | undefined;
		tooth?: string | number | null | undefined;
		teethNumbers?: number[] | undefined;
		comment?: string | undefined;
		category?: string | undefined;
		stageId?: string | undefined;
		stageNumber?: number | undefined;
		completed?: boolean | undefined;
		labOrderId?: string | undefined;
		labCostRub?: number | undefined;
		labCostKopecks?: number | undefined;
	}[] | undefined;
	invoiceItems?: {
		code?: string | undefined;
		name?: string | undefined;
		title?: string | undefined;
		toothNumber?: string | number | null | undefined;
		id?: string | undefined;
		amountRub?: number | undefined;
		serviceId?: string | undefined;
		discountRub?: number | undefined;
		discountPercent?: number | undefined;
		amountKopecks?: number | bigint | undefined;
		quantity?: number | undefined;
		priceKopecks?: number | bigint | undefined;
		code804n?: string | undefined;
		toothCode?: string | undefined;
		serviceCode?: string | undefined;
		serviceName?: string | undefined;
		priceRub?: number | undefined;
		price?: number | undefined;
		tooth?: string | number | null | undefined;
		teethNumbers?: number[] | undefined;
		comment?: string | undefined;
		category?: string | undefined;
		stageId?: string | undefined;
		stageNumber?: number | undefined;
		completed?: boolean | undefined;
		labOrderId?: string | undefined;
		labCostRub?: number | undefined;
		labCostKopecks?: number | undefined;
	}[] | undefined;
	cashBoxType?: "online" | "sbp" | "deposit" | "main" | "cashless" | "dms" | null | undefined;
	cashBoxId?: string | null | undefined;
	receiptTypeAlias?: string | null | undefined;
	cashFlowCategory?: string | null | undefined;
};

export const completeCommunicationTaskSchema: z.ZodType<CompleteCommunicationTaskInput> = z.object({
	taskId: z.string().uuid(),
	actorUserId: z.string().uuid().optional().nullable(),
	outcome: communicationTaskOutcomeSchema.optional(),
	note: z.string().trim().min(1).max(1000).optional(),
}).strict();

export type CompleteCommunicationTaskInput = {
	taskId: string;
	note?: string | undefined;
	actorUserId?: string | null | undefined;
	outcome?: "no_answer" | "callback_requested" | "reschedule_requested" | "promised_payment" | "document_pickup" | undefined;
};

export const createImagingStudySchema = z.object({
	patientId: z.string().uuid().or(z.string().trim().min(1).max(128)),
	visitId: z.string().uuid().nullable().optional(),
	doctorId: z.string().uuid().nullable().optional(),
	kind: imagingStudyKindSchema,
	title: z.string().trim().min(1).max(180),
	toothCode: z.string().trim().min(1).max(24).nullable().optional(),
	region: z.string().trim().min(1).max(120).nullable().optional(),
	sourceKind: imagingSourceKindSchema.default("manual_upload"),
	sourceName: z.string().trim().min(1).max(160).default("manual"),
	storagePath: z.string().trim().min(1).max(2048).nullable().optional(),
	dicomStudyUid: z.string().trim().min(1).max(128).nullable().optional(),
	doseMsv: z.number().nullable().optional(),
	effectiveDoseMsv: z.number().nullable().optional(),
	capturedAt: z.string().optional(),
	aiSummary: z.string().trim().max(2000).nullable().optional(),
}).strict();

export type CreateImagingStudyInput = z.infer<typeof createImagingStudySchema>;

export const imagingImportPreviewRequestSchema: z.ZodType<ImagingImportPreviewRequest, z.ZodTypeDef, ImagingImportPreviewRequestInput> = z.object({
	sourceName: z.string().trim().min(1).max(160).default("imaging_manifest"),
	sourceKind: imagingSourceKindSchema.default("folder_watch"),
	rawText: z.string().trim().min(1).max(120000),
}).strict();

export type ImagingImportPreviewRequest = {
	sourceName: string;
	sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
	rawText: string;
};
export type ImagingImportPreviewRequestInput = {
	rawText: string;
	sourceName?: string | undefined;
	sourceKind?: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist" | undefined;
};

export const imagingImportPreviewRowSchema: z.ZodType<ImagingImportPreviewRow> = z.object({
	rowNumber: z.number().int().positive(),
	patientId: z.string().uuid().nullable(),
	patientName: z.string().nullable(),
	phone: z.string().nullable(),
	kind: imagingStudyKindSchema.nullable(),
	title: z.string().nullable(),
	toothCode: z.string().nullable(),
	region: z.string().nullable(),
	capturedAt: z.string().nullable(),
	filePath: z.string().nullable(),
	sourceKind: imagingSourceKindSchema,
	sourceName: z.string(),
	status: z.enum(["ready", "warning", "blocked"]),
	warnings: z.array(z.string()),
}).strict();

export type ImagingImportPreviewRow = {
	status: "ready" | "warning" | "blocked";
	phone: string | null;
	patientId: string | null;
	kind: "other" | "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | null;
	title: string | null;
	toothCode: string | null;
	sourceName: string;
	sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
	rowNumber: number;
	patientName: string | null;
	region: string | null;
	capturedAt: string | null;
	filePath: string | null;
	warnings: string[];
};

export const imagingImportPreviewResponseSchema: z.ZodType<ImagingImportPreviewResponse> = z.object({
	sourceName: z.string(),
	sourceKind: imagingSourceKindSchema,
	totalRows: z.number().int().nonnegative(),
	readyRows: z.number().int().nonnegative(),
	warningRows: z.number().int().nonnegative(),
	blockedRows: z.number().int().nonnegative(),
	rows: z.array(imagingImportPreviewRowSchema),
	parserNotes: z.array(z.string()),
}).strict();

export type ImagingImportPreviewResponse = {
	sourceName: string;
	sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
	totalRows: number;
	readyRows: number;
	warningRows: number;
	blockedRows: number;
	rows: {
		status: "ready" | "warning" | "blocked";
		phone: string | null;
		patientId: string | null;
		kind: "other" | "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | null;
		title: string | null;
		toothCode: string | null;
		sourceName: string;
		sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
		rowNumber: number;
		patientName: string | null;
		region: string | null;
		capturedAt: string | null;
		filePath: string | null;
		warnings: string[];
	}[];
	parserNotes: string[];
};

export const imagingImportCommitResponseSchema: z.ZodType<ImagingImportCommitResponse> = z.object({
	sourceName: z.string(),
	sourceKind: imagingSourceKindSchema,
	importedCount: z.number().int().nonnegative(),
	skippedCount: z.number().int().nonnegative(),
	createdStudyIds: z.array(z.string().uuid()),
	preview: imagingImportPreviewResponseSchema,
}).strict();

export type ImagingImportCommitResponse = {
	sourceName: string;
	sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
	importedCount: number;
	skippedCount: number;
	createdStudyIds: string[];
	preview: {
		sourceName: string;
		sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
		totalRows: number;
		readyRows: number;
		warningRows: number;
		blockedRows: number;
		rows: {
			status: "ready" | "warning" | "blocked";
			phone: string | null;
			patientId: string | null;
			kind: "other" | "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | null;
			title: string | null;
			toothCode: string | null;
			sourceName: string;
			sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
			rowNumber: number;
			patientName: string | null;
			region: string | null;
			capturedAt: string | null;
			filePath: string | null;
			warnings: string[];
		}[];
		parserNotes: string[];
	};
};

export const imagingFolderScanRequestSchema: z.ZodType<ImagingFolderScanRequest, z.ZodTypeDef, ImagingFolderScanRequestInput> = z.object({
	folderPath: z.string().min(1),
	recursive: z.boolean().default(true),
	sourceName: z.string().min(1).default("folder_scan"),
	maxFiles: z.number().int().positive().max(5000).default(500),
	maxFolders: z.number().int().positive().max(3000).default(900),
	maxEntriesPerFolder: z.number().int().positive().max(10000).default(2000),
}).strict();

export type ImagingFolderScanRequest = {
	sourceName: string;
	folderPath: string;
	recursive: boolean;
	maxFiles: number;
	maxFolders: number;
	maxEntriesPerFolder: number;
};
export type ImagingFolderScanRequestInput = {
	folderPath: string;
	sourceName?: string | undefined;
	recursive?: boolean | undefined;
	maxFiles?: number | undefined;
	maxFolders?: number | undefined;
	maxEntriesPerFolder?: number | undefined;
};

export const imagingFolderScanResponseSchema: z.ZodType<ImagingFolderScanResponse> = z.object({
	folderPath: z.string(),
	recursive: z.boolean(),
	filesFound: z.number().int().nonnegative(),
	filesReturned: z.number().int().nonnegative(),
	rawText: z.string(),
	preview: imagingImportPreviewResponseSchema,
	warnings: z.array(z.string()),
}).strict();

export type ImagingFolderScanResponse = {
	rawText: string;
	warnings: string[];
	preview: {
		sourceName: string;
		sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
		totalRows: number;
		readyRows: number;
		warningRows: number;
		blockedRows: number;
		rows: {
			status: "ready" | "warning" | "blocked";
			phone: string | null;
			patientId: string | null;
			kind: "other" | "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | null;
			title: string | null;
			toothCode: string | null;
			sourceName: string;
			sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
			rowNumber: number;
			patientName: string | null;
			region: string | null;
			capturedAt: string | null;
			filePath: string | null;
			warnings: string[];
		}[];
		parserNotes: string[];
	};
	folderPath: string;
	recursive: boolean;
	filesFound: number;
	filesReturned: number;
};

export const dicomSeriesViewerSchema = z.enum([
	"none",
	"two_d_stack",
	"cbct_mpr",
	"external_dicom",
]);

export type DicomSeriesViewer = z.infer<typeof dicomSeriesViewerSchema>;

export const dicomMprProjectionSchema = z.enum([
	"axial",
	"coronal",
	"sagittal",
	"oblique",
	"panoramic_reconstruction",
	"three_d_volume",
	"mip",
	"panoramic",
	"3d_reconstruction",
]);

export type DicomMprProjection = z.infer<typeof dicomMprProjectionSchema>;

export const dicomMprToolSchema = z.enum([
	"window_level",
	"pan",
	"zoom",
	"slice_scroll",
	"crosshair",
	"rotate_axes",
	"oblique_planes",
	"mpr_3up",
	"panoramic_curve",
	"measurement",
	"measure_distance",
	"measure_angle",
	"area_roi",
	"volume_roi",
	"implant_axis",
	"implant_library",
	"nerve_canal",
	"bone_density_probe",
	"surgical_guide",
	"reset",
	"export_snapshot",
	"external_open",
]);

export type DicomMprTool = z.infer<typeof dicomMprToolSchema>;

export const dicomMprResourceTierSchema = z.enum([
	"low_end",
	"standard",
	"workstation",
	"diagnostic_workstation",
]);

export type DicomMprResourceTier = z.infer<typeof dicomMprResourceTierSchema>;

export const dicomMprLoadStrategySchema = z.enum([
	"metadata_only",
	"two_d_stack_stream",
	"mpr_downsampled",
	"mpr_full",
	"external_handoff",
]);

export type DicomMprLoadStrategy = z.infer<typeof dicomMprLoadStrategySchema>;

export const dicomMprCacheModeSchema = z.enum([
	"none",
	"metadata_only",
	"bounded_disk",
	"dicomweb_stream",
]);

export type DicomMprCacheMode = z.infer<typeof dicomMprCacheModeSchema>;

export const dicomMprResourcePolicySchema: z.ZodType<DicomMprResourcePolicy> = z.object({
	requiredTier: dicomMprResourceTierSchema,
	loadStrategy: dicomMprLoadStrategySchema,
	estimatedMemoryMb: z.number().int().nonnegative(),
	maxClientSlices: z.number().int().positive(),
	thumbnailFirst: z.boolean(),
	downsampleRecommended: z.boolean(),
	cacheMode: dicomMprCacheModeSchema,
	safetyCaps: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type DicomMprResourcePolicy = {
	requiredTier: "low_end" | "standard" | "workstation" | "diagnostic_workstation";
	loadStrategy: "metadata_only" | "two_d_stack_stream" | "mpr_downsampled" | "mpr_full" | "external_handoff";
	estimatedMemoryMb: number;
	maxClientSlices: number;
	thumbnailFirst: boolean;
	downsampleRecommended: boolean;
	cacheMode: "none" | "metadata_only" | "bounded_disk" | "dicomweb_stream";
	safetyCaps: string[];
	nextAction: string;
};

export const dicomMprReadinessSchema = z.object({
	volumeCandidate: z.boolean(),
	canOpenMpr: z.boolean(),
	canBuildPanoramic: z.boolean(),
	recommendedLayout: z.enum([
		"none",
		"two_d_stack",
		"mpr_3up",
		"mpr_4up",
		"external_only",
	]),
	minSliceCount: z.number().int().positive(),
	projections: z.array(dicomMprProjectionSchema),
	tools: z.array(dicomMprToolSchema),
	resourcePolicy: dicomMprResourcePolicySchema,
	blockers: z.array(z.string()),
	warnings: z.array(z.string()),
	nextAction: z.string(),
}).strict();

export type DicomMprReadiness = z.infer<typeof dicomMprReadinessSchema>;

export const dicomSeriesPreviewRequestSchema: z.ZodType<DicomSeriesPreviewRequest, z.ZodTypeDef, DicomSeriesPreviewRequestInput> = z.object({
	sourceName: z.string().min(1).default("dicom_series_manifest"),
	sourceKind: imagingSourceKindSchema.default("dicom_file"),
	rawText: z.string().min(1),
}).strict();

export type DicomSeriesPreviewRequest = {
	sourceName: string;
	sourceKind: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist";
	rawText: string;
};
export type DicomSeriesPreviewRequestInput = {
	rawText: string;
	sourceName?: string | undefined;
	sourceKind?: "manual_upload" | "dicom_file" | "dicomweb" | "pacs" | "twain_wia" | "sensor_bridge" | "folder_watch" | "hot_folder" | "dicom_worklist" | undefined;
};
