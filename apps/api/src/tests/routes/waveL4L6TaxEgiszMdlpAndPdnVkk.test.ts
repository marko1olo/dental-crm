import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { and, desc, eq } from "drizzle-orm";
import yauzl from "yauzl";
import {
	calculateNdflRefundEstimateKopecks,
	findUnencodableWindows1251Chars,
	generateUuidV7,
	taxXmlSourceSnapshotSchema,
} from "@dental/shared";
import {
	clinicEncryptedSecrets,
	clinics,
	communicationOutbox,
	dmsBillingRegistries,
	dmsGuaranteeLetters,
	dmsRegistryItems,
	egiszBlankPermissions,
	egiszOutbox,
	familyGroups,
	generatedDocuments,
	mdlpOutboxTable,
	organizations,
	patientConsents,
	patientRelationships,
	patients,
	payments,
	pdnComplianceProfiles,
	pdnDestructionActs,
	pdnSecurityIncidents,
	serviceCatalogItems,
	taxDeductionSubmissions,
	taxSubmissionPaymentLinks,
	treatmentItems,
	users,
	visits,
	vkkQualityAudits,
} from "../../db/schema.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { register as registerTaxXmlRoutes } from "../../routes/documents/taxXml.js";
import { registerMedLegalRoutes } from "../../routes/medlegal/index.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { OiisGatewayClient } from "../../services/egisz/OiisGatewayClient.js";
import { processOutboxRow } from "../../services/egisz/dispatcher/outboxRowSender.js";
import {
	addRussianBusinessDays,
	decodeEgiszFlkError,
} from "../../services/medlegal/egiszSlaAndBatchService.js";
import { dispatchMdlpOutboxOffTx } from "../../services/medlegal/mdlpSchemaRouterService.js";
import { MedLegalDomainError } from "../../services/medlegal/signingEngine/types.js";
import { onPaymentRefundedForTaxInTx } from "../../services/medlegal/taxDeductionBatchService.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const FIXTURE = "waveL4L6TaxEgiszMdlpAndPdnVkk";
const ORG_A = fixtureUuid(FIXTURE, 1);
const ORG_B = fixtureUuid(FIXTURE, 2);
const CLINIC_A = fixtureUuid(FIXTURE, 3);
const DOCTOR_A = fixtureUuid(FIXTURE, 4);
const DOCTOR_B = fixtureUuid(FIXTURE, 5);
const PATIENT_A = fixtureUuid(FIXTURE, 6);
const PATIENT_B = fixtureUuid(FIXTURE, 7);
const PATIENT_OPT_OUT_A = fixtureUuid(FIXTURE, 8);
const VISIT_A = fixtureUuid(FIXTURE, 9);
const VISIT_DMS_A = fixtureUuid(FIXTURE, 10);
const TAX_DOC_A = fixtureUuid(FIXTURE, 11);
const TAX_APP_DOC_A = fixtureUuid(FIXTURE, 22);
const PAYMENT_TAX_1_A = fixtureUuid(FIXTURE, 12);
const PAYMENT_TAX_2_A = fixtureUuid(FIXTURE, 13);
const PAYMENT_CREDIT_2025_A = fixtureUuid(FIXTURE, 14);
const PAYMENT_TAX_DOUBLE_A = fixtureUuid(FIXTURE, 15);
const REFUND_PAYMENT_A = fixtureUuid(FIXTURE, 16);
const EGISZ_OPT_OUT_ROW_A = fixtureUuid(FIXTURE, 17);
const EGISZ_OVERDUE_ROW_A = fixtureUuid(FIXTURE, 18);
const DMS_REGISTRY_A = fixtureUuid(FIXTURE, 19);
const DMS_GL_A = fixtureUuid(FIXTURE, 20);
const TREATMENT_ITEM_ENDO_A = fixtureUuid(FIXTURE, 21);
const FAMILY_GROUP_A = fixtureUuid(FIXTURE, 23);
const PATIENT_FAMILY_CHILD_A = fixtureUuid(FIXTURE, 24);
const PAYMENT_FAMILY_A = fixtureUuid(FIXTURE, 25);
const VISIT_REFUND_ITEMS_A = fixtureUuid(FIXTURE, 26);
const SERVICE_MEDICAL_A = fixtureUuid(FIXTURE, 27);
const SERVICE_NON_MEDICAL_A = fixtureUuid(FIXTURE, 28);
const TREATMENT_ITEM_MED_A = fixtureUuid(FIXTURE, 29);
const TREATMENT_ITEM_NON_MED_A = fixtureUuid(FIXTURE, 30);
const PAYMENT_MIXED_ITEMS_A = fixtureUuid(FIXTURE, 31);
const REFUND_NON_MED_A = fixtureUuid(FIXTURE, 32);
const REFUND_MED_A = fixtureUuid(FIXTURE, 33);
const EGISZ_REGISTERED_REMD_A = fixtureUuid(FIXTURE, 34);
const EGISZ_DELIVERED_EPGU_A = fixtureUuid(FIXTURE, 35);

function readZipBufferEntries(buffer: Buffer): Promise<Map<string, Buffer>> {
	return new Promise((resolve, reject) => {
		yauzl.fromBuffer(buffer, { lazyEntries: true }, (err, zipfile) => {
			if (err || !zipfile) {
				reject(err ?? new Error("Failed to open ZIP buffer"));
				return;
			}
			const result = new Map<string, Buffer>();
			zipfile.readEntry();
			zipfile.on("entry", (entry) => {
				if (/\/$/.test(entry.fileName)) {
					zipfile.readEntry();
					return;
				}
				zipfile.openReadStream(entry, (streamErr, stream) => {
					if (streamErr || !stream) {
						reject(streamErr ?? new Error("Failed to read ZIP entry stream"));
						return;
					}
					const chunks: Buffer[] = [];
					stream.on("data", (chunk: Buffer) => chunks.push(chunk));
					stream.on("end", () => {
						result.set(entry.fileName, Buffer.concat(chunks));
						zipfile.readEntry();
					});
					stream.on("error", reject);
				});
			});
			zipfile.on("end", () => resolve(result));
			zipfile.on("error", reject);
		});
	});
}

function getStringField(obj: unknown, key: string): string {
	if (isPlainRecord(obj)) {
		const val = obj[key];
		return typeof val === "string" ? val : "";
	}
	return "";
}

function getNumberField(obj: unknown, key: string): number {
	if (isPlainRecord(obj)) {
		const val = obj[key];
		return typeof val === "number" ? val : NaN;
	}
	return NaN;
}

function mutHeaders(base: Record<string, string>): Record<string, string> {
	return {
		...base,
		"idempotency-key": generateUuidV7(),
	};
}

describe("Horizon L4+L5+L6: FNS KND 1151156 CP1251 & НомКорр, EGISZ 209n SLA & Opt-Out, MDLP 10531/531/552, 152-FZ/420-FZ/RKN179, VKK 785n & DMS Preflight (PG18)", () => {
	let app: FastifyInstance;
	let headersA: Record<string, string>;
	let headersB: Record<string, string>;
	let prevTaxOfficeEnv: string | undefined;

	before(async () => {
		prevTaxOfficeEnv = process.env.DENTE_FNS_TAX_OFFICE_CODE;
		process.env.DENTE_FNS_TAX_OFFICE_CODE = "7707";

		try {
			await purgeFixtureOrganizations([ORG_A, ORG_B]);

			const now = new Date();
			const paidIn2026 = new Date("2026-03-15T12:00:00Z");
			const paidIn2025 = new Date("2025-11-20T12:00:00Z");

			await withFixtureTenant(ORG_A, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: ORG_A,
						name: "ООО «Щит Стоматология»",
						inn: "7707083893",
						kpp: "770701001",
						ogrn: "1027700132195",
						signatoryName: "Иванов Сергей Петрович",
						medicalLicenseNumber: "Л041-01137-77/00345678",
						medicalLicenseIssuedAt: "2023-04-12",
						workspaceFeatureFlags: {
							aiPrivacyMode: "strict_152fz",
						},
					})
					.onConflictDoNothing();

				await tx
					.insert(clinics)
					.values({
						id: CLINIC_A,
						organizationId: ORG_A,
						name: "Главный филиал",
						timezone: "Europe/Moscow",
					})
					.onConflictDoNothing();

				await tx
					.insert(users)
					.values({
						id: DOCTOR_A,
						organizationId: ORG_A,
						role: "owner",
						fullName: "Иванов Сергей Петрович",
						snils: "11223344595",
						isActive: true,
					})
					.onConflictDoNothing();

				await tx
					.insert(patients)
					.values([
						{
							id: PATIENT_A,
							organizationId: ORG_A,
							fullName: "Смирнова Анна Викторовна",
							birthDate: "1988-07-22",
							phone: "+79995550011",
							status: "active",
							administrativeProfile: {
								taxpayerInn: "770123456703",
								identityDocument: "4510 123456",
							},
						},
						{
							id: PATIENT_OPT_OUT_A,
							organizationId: ORG_A,
							fullName: "Отказова Мария Ильинична",
							birthDate: "1991-02-10",
							phone: "+79995550022",
							status: "active",
						},
						{
							id: PATIENT_FAMILY_CHILD_A,
							organizationId: ORG_A,
							fullName: "Смирнов Артём Алексеевич",
							birthDate: "2016-05-14",
							phone: "+79995550033",
							status: "active",
							familyGroupId: FAMILY_GROUP_A,
						},
					])
					.onConflictDoNothing();

				await tx
					.insert(familyGroups)
					.values({
						id: FAMILY_GROUP_A,
						organizationId: ORG_A,
						name: "Семья Смирновых",
						groupName: "Семья Смирновых",
						headPatientId: PATIENT_A,
						primaryPatientId: PATIENT_A,
						balance: "10000.00",
						balanceKopecks: 1_000_000n,
					})
					.onConflictDoNothing();

				await tx
					.insert(patientRelationships)
					.values({
						organizationId: ORG_A,
						patientId: PATIENT_FAMILY_CHILD_A,
						relatedPatientId: PATIENT_A,
						relationshipType: "child",
						canSpendFamilyWallet: true,
						isPrimaryPayer: true,
					})
					.onConflictDoNothing();

				await tx
					.insert(patientConsents)
					.values({
						organizationId: ORG_A,
						patientId: PATIENT_OPT_OUT_A,
						kind: "egisz_opt_out",
						grantedAt: now,
						revokedAt: null,
					})
					.onConflictDoNothing();

				await tx
					.insert(egiszBlankPermissions)
					.values({
						organizationId: ORG_A,
						doctorId: DOCTOR_A,
						blankCode: "108",
						blankTitle: "Протокол консультации 108",
						isAllowed: true,
						patientOptOutRespect: true,
					})
					.onConflictDoNothing();

				await tx
					.insert(visits)
					.values([
						{
							id: VISIT_A,
							organizationId: ORG_A,
							patientId: PATIENT_A,
							status: "signed",
							diagnosis: "K04.0 Пульпит",
						},
						{
							id: VISIT_DMS_A,
							organizationId: ORG_A,
							patientId: PATIENT_A,
							status: "draft",
							diagnosis: "K04.0 Пульпит",
						},
						{
							id: VISIT_REFUND_ITEMS_A,
							organizationId: ORG_A,
							patientId: PATIENT_A,
							status: "signed",
							diagnosis: "K02.1 Кариес дентина",
						},
					])
					.onConflictDoNothing();

				await tx
					.insert(serviceCatalogItems)
					.values([
						{
							id: SERVICE_MEDICAL_A,
							organizationId: ORG_A,
							code: "MED-804N-01",
							title: "Лечение кариеса (медуслуга)",
							priceKopecks: 500_000n,
							basePriceKopecks: 500_000n,
							taxDeductible: true,
							taxDeductionCode: "1",
							isDecree458Expensive: false,
						},
						{
							id: SERVICE_NON_MEDICAL_A,
							organizationId: ORG_A,
							code: "NONMED-01",
							title: "Сертификат гигиены / немедицинский товар",
							priceKopecks: 200_000n,
							basePriceKopecks: 200_000n,
							taxDeductible: false,
							taxDeductionCode: null,
							isDecree458Expensive: false,
						},
					])
					.onConflictDoNothing();

				await tx
					.insert(treatmentItems)
					.values([
						{
							id: TREATMENT_ITEM_ENDO_A,
							organizationId: ORG_A,
							patientId: PATIENT_A,
							visitId: VISIT_DMS_A,
							plannedDoctorUserId: DOCTOR_A,
							title: "Эндодонтическое лечение пульпита 16 зуба",
							priceKopecks: 1_200_000n,
							quantity: "1",
							status: "completed",
						},
						{
							id: TREATMENT_ITEM_MED_A,
							organizationId: ORG_A,
							patientId: PATIENT_A,
							visitId: VISIT_REFUND_ITEMS_A,
							serviceId: SERVICE_MEDICAL_A,
							plannedDoctorUserId: DOCTOR_A,
							title: "Лечение кариеса (медуслуга)",
							priceKopecks: 500_000n,
							unitPriceKopecks: 500_000n,
							quantity: "1",
							status: "completed",
						},
						{
							id: TREATMENT_ITEM_NON_MED_A,
							organizationId: ORG_A,
							patientId: PATIENT_A,
							visitId: VISIT_REFUND_ITEMS_A,
							serviceId: SERVICE_NON_MEDICAL_A,
							plannedDoctorUserId: DOCTOR_A,
							title: "Немедицинский набор ухода",
							priceKopecks: 200_000n,
							unitPriceKopecks: 200_000n,
							quantity: "1",
							status: "completed",
						},
					])
					.onConflictDoNothing();

				await tx
					.insert(payments)
					.values([
					{
						id: PAYMENT_TAX_1_A,
						organizationId: ORG_A,
						clinicId: CLINIC_A,
						patientId: PATIENT_A,
						visitId: VISIT_A,
						amountKopecks: 1_000_000n,
						method: "card",
						status: "paid",
						paidAt: paidIn2026,
						fiscalReceiptNumber: "FD-1001",
						fiscalReceiptIssuedAt: paidIn2026.toISOString(),
						taxDeductionCode: "1",
						payerFullName: "Смирнова Анна Викторовна",
						payerInn: "770123456703",
						payerBirthDate: "1988-07-22",
						payerIdentityDocument: "4510 123456",
						payerRelationship: "self",
					},
					{
						id: PAYMENT_TAX_2_A,
						organizationId: ORG_A,
						clinicId: CLINIC_A,
						patientId: PATIENT_A,
						visitId: VISIT_A,
						amountKopecks: 2_500_000n,
						method: "bank_transfer",
						status: "paid",
						paidAt: paidIn2026,
						fiscalReceiptNumber: "FD-1002",
						fiscalReceiptIssuedAt: paidIn2026.toISOString(),
						taxDeductionCode: "2",
						payerFullName: "Смирнова Анна Викторовна",
						payerInn: "770123456703",
						payerBirthDate: "1988-07-22",
						payerIdentityDocument: "4510 123456",
						payerRelationship: "self",
					},
					{
						id: PAYMENT_CREDIT_2025_A,
						organizationId: ORG_A,
						clinicId: CLINIC_A,
						patientId: PATIENT_A,
						visitId: VISIT_A,
						amountKopecks: 12_000_000n,
						method: "bank_transfer",
						status: "paid",
						paidAt: paidIn2025,
						fiscalReceiptNumber: "FD-1003",
						fiscalReceiptIssuedAt: paidIn2025.toISOString(),
						taxDeductionCode: "2",
						note: "POS-кредит банка 100% зачисление",
						payerFullName: "Смирнова Анна Викторовна",
						payerInn: "770123456703",
						payerBirthDate: "1988-07-22",
						payerIdentityDocument: "4510 123456",
						payerRelationship: "self",
					},
					{
						id: PAYMENT_TAX_DOUBLE_A,
						organizationId: ORG_A,
						clinicId: CLINIC_A,
						patientId: PATIENT_A,
						visitId: VISIT_A,
						amountKopecks: 500_000n,
						method: "cash",
						status: "paid",
						paidAt: paidIn2026,
						fiscalReceiptNumber: "FD-1004",
						fiscalReceiptIssuedAt: paidIn2026.toISOString(),
						taxDeductionCode: "1",
						payerFullName: "Смирнова Анна Викторовна",
						payerInn: "770123456703",
						payerBirthDate: "1988-07-22",
						payerIdentityDocument: "4510 123456",
						payerRelationship: "self",
					},
					{
						id: REFUND_PAYMENT_A,
						organizationId: ORG_A,
						clinicId: CLINIC_A,
						patientId: PATIENT_A,
						visitId: VISIT_A,
						parentPaymentId: PAYMENT_TAX_1_A,
						amountKopecks: -400_000n,
						method: "card",
						status: "refunded",
						paidAt: paidIn2026,
						fiscalReceiptNumber: "FD-1005-RET",
						fiscalReceiptIssuedAt: paidIn2026.toISOString(),
					},
					{
						id: PAYMENT_FAMILY_A,
						organizationId: ORG_A,
						clinicId: CLINIC_A,
						patientId: PATIENT_FAMILY_CHILD_A,
						visitId: VISIT_A,
						amountKopecks: 750_000n,
						method: "family_wallet",
						status: "paid",
						paidAt: paidIn2026,
						fiscalReceiptNumber: "FD-1006-FAM",
						fiscalReceiptIssuedAt: paidIn2026.toISOString(),
						taxDeductionCode: "1",
					},
					{
						id: PAYMENT_MIXED_ITEMS_A,
						organizationId: ORG_A,
						clinicId: CLINIC_A,
						patientId: PATIENT_A,
						visitId: VISIT_REFUND_ITEMS_A,
						amountKopecks: 700_000n,
						method: "card",
						status: "paid",
						paidAt: paidIn2026,
						fiscalReceiptNumber: "FD-1007-MIX",
						fiscalReceiptIssuedAt: paidIn2026.toISOString(),
						taxDeductionCode: "1",
						payerFullName: "Смирнова Анна Викторовна",
						payerInn: "770123456703",
						payerBirthDate: "1988-07-22",
						payerIdentityDocument: "4510 123456",
						payerRelationship: "self",
					},
					{
						id: REFUND_NON_MED_A,
						organizationId: ORG_A,
						clinicId: CLINIC_A,
						patientId: PATIENT_A,
						visitId: VISIT_REFUND_ITEMS_A,
						parentPaymentId: PAYMENT_MIXED_ITEMS_A,
						amountKopecks: -200_000n,
						method: "card",
						status: "refunded",
						paidAt: paidIn2026,
						fiscalReceiptNumber: "FD-1008-NONMED-RET",
						fiscalReceiptIssuedAt: paidIn2026.toISOString(),
					},
					{
						id: REFUND_MED_A,
						organizationId: ORG_A,
						clinicId: CLINIC_A,
						patientId: PATIENT_A,
						visitId: VISIT_REFUND_ITEMS_A,
						parentPaymentId: PAYMENT_MIXED_ITEMS_A,
						amountKopecks: -300_000n,
						method: "card",
						status: "refunded",
						paidAt: paidIn2026,
						fiscalReceiptNumber: "FD-1009-MED-RET",
						fiscalReceiptIssuedAt: paidIn2026.toISOString(),
					},
				])
				.onConflictDoNothing();

				const taxPaymentSnap = {
					createdAt: "2026-04-01T10:00:00Z",
					taxYear: 2026,
					taxPayerInn: "770123456703",
					paymentIds: [PAYMENT_TAX_1_A, PAYMENT_TAX_2_A],
					fiscalReceiptKeys: ["FD-1001", "FD-1002"],
					payments: [
						{
							id: PAYMENT_TAX_1_A,
							organizationId: ORG_A,
							patientId: PATIENT_A,
							visitId: VISIT_A,
							documentId: null,
							amountRub: 10_000,
							method: "card" as const,
							status: "paid" as const,
							paidAt: paidIn2026.toISOString(),
							fiscalReceiptNumber: "FD-1001",
							fiscalReceiptIssuedAt: paidIn2026.toISOString(),
							taxDeductionCode: "1" as const,
							payerFullName: "Смирнова Анна Викторовна",
							payerInn: "770123456703",
							payerBirthDate: "1988-07-22",
							payerIdentityDocument: "4510 123456",
							payerRelationship: "self",
							note: null,
							createdAt: paidIn2026.toISOString(),
						},
						{
							id: PAYMENT_TAX_2_A,
							organizationId: ORG_A,
							patientId: PATIENT_A,
							visitId: VISIT_A,
							documentId: null,
							amountRub: 25_000,
							method: "bank_transfer" as const,
							status: "paid" as const,
							paidAt: paidIn2026.toISOString(),
							fiscalReceiptNumber: "FD-1002",
							fiscalReceiptIssuedAt: paidIn2026.toISOString(),
							taxDeductionCode: "2" as const,
							payerFullName: "Смирнова Анна Викторовна",
							payerInn: "770123456703",
							payerBirthDate: "1988-07-22",
							payerIdentityDocument: "4510 123456",
							payerRelationship: "self",
							note: null,
							createdAt: paidIn2026.toISOString(),
						},
					],
				};

				const taxXmlSourceSnap = taxXmlSourceSnapshotSchema.parse({
					createdAt: "2026-04-01T10:00:00Z",
					patient: {
						id: PATIENT_A,
						organizationId: ORG_A,
						fullName: "Смирнова Анна Викторовна",
						birthDate: "1988-07-22",
						phone: "+79995550011",
						email: null,
						notes: null,
						gender: null,
						status: "active",
						administrativeProfile: null,
						createdAt: paidIn2026.toISOString(),
						updatedAt: paidIn2026.toISOString(),
					},
					clinicProfile: {
						organizationId: ORG_A,
						clinicName: "Щит Стоматология",
						legalName: "ООО «Щит Стоматология»",
						inn: "7707083893",
						kpp: "770701001",
						ogrn: "1027700132195",
						address: "г. Москва, ул. Тестовая, д. 1",
						phone: "+74951112233",
						email: "clinic@dente.local",
						website: null,
						timezone: "Europe/Moscow",
						medicalLicenseNumber: "Л041-01137-77/00345678",
						medicalLicenseIssuedAt: "2023-04-12",
						signatoryName: "Иванов Сергей Петрович",
						mode: "small_clinic",
						defaultVisitMinutes: 30,
						scheduleDefaults: {
							workdayStart: "09:00",
							workdayEnd: "18:00",
							workingDays: [1, 2, 3, 4, 5],
							appointmentBufferMinutes: 10,
						},
						networkEnabled: false,
						egiszEnabled: false,
						updatedAt: "2026-04-01T10:00:00Z",
					},
					payments: taxPaymentSnap.payments,
				});

				await tx
					.insert(generatedDocuments)
					.values({
						id: TAX_APP_DOC_A,
						organizationId: ORG_A,
						patientId: PATIENT_A,
						visitId: VISIT_A,
						kind: "tax_deduction_application",
						title: "Заявление на выдачу справки ФНС 2026",
						status: "issued",
						taxYear: 2026,
						taxPayerInn: "770123456703",
						payloadJson: JSON.stringify({
							taxDeductionApplication: {
								requestedTaxYear: 2026,
								requestedForm: "knd_1151156",
								taxpayerFullName: "Смирнова Анна Викторовна",
								taxpayerInn: "770123456703",
								taxpayerBirthDate: "1988-07-22",
								taxpayerIdentityDocument: "4510 123456",
								relationshipToPatient: "self",
								selectedPaymentIds: [PAYMENT_TAX_1_A, PAYMENT_TAX_2_A],
								deliveryChannel: "pdf",
								contactForReadyDocument: "+79995550011",
								requestedAt: "2026-04-01",
								duplicateWarningAccepted: true,
							},
						}),
						issuedAt: new Date("2026-04-01T09:50:00Z"),
						issuedSnapshotSha256: "9".repeat(64),
						signatureAttestation: {
							mode: "simple_electronic_signature",
							signedAt: "2026-04-01T09:50:00Z",
							recipientFullName: "Смирнова Анна Викторовна",
							recipientRole: "пациент",
							staffFullName: "Иванов Сергей Петрович",
							staffRole: "главный врач",
							identityChecked: true,
							documentOpenedAndChecked: true,
							recipientSigned: true,
							clinicRepresentativeSigned: true,
						},
					})
					.onConflictDoNothing();

				await tx
					.insert(generatedDocuments)
					.values({
						id: TAX_DOC_A,
						organizationId: ORG_A,
						patientId: PATIENT_A,
						visitId: VISIT_A,
						kind: "tax_deduction_certificate",
						title: "Справка об оплате медицинских услуг КНД 1151156",
						status: "issued",
						taxYear: 2026,
						taxPayerInn: "770123456703",
						totalAmountKopecks: 3_500_000n,
						taxPaymentSnapshotJson: JSON.stringify(taxPaymentSnap),
						taxXmlSourceSnapshot: taxXmlSourceSnap,
						issuedAt: new Date("2026-04-01T10:00:00Z"),
						issuedSnapshotSha256: "a".repeat(64),
						signatureAttestation: {
							mode: "simple_electronic_signature",
							signedAt: "2026-04-01T10:00:00Z",
							recipientFullName: "Смирнова Анна Викторовна",
							recipientRole: "пациент",
							staffFullName: "Иванов Сергей Петрович",
							staffRole: "главный врач",
							identityChecked: true,
							documentOpenedAndChecked: true,
							recipientSigned: true,
							clinicRepresentativeSigned: true,
						},
					})
					.onConflictDoNothing();

				await tx
					.insert(egiszOutbox)
					.values([
						{
							id: EGISZ_OPT_OUT_ROW_A,
							organizationId: ORG_A,
							visitId: VISIT_A,
							patientId: PATIENT_OPT_OUT_A,
							doctorId: DOCTOR_A,
							docTypeNsiCode: "108",
							status: "ready_for_dispatch",
							payloadXml: "<ClinicalDocument/>",
							payloadHashSha256: "b".repeat(64),
							doctorSignaturePkcs7: "U0lH",
							doctorCertSerial: "1234",
							doctorCertSubject: "CN=Иванов Сергей Петрович",
							doctorSignedAt: now,
							dedupeKey: `l5-optout-${EGISZ_OPT_OUT_ROW_A}`,
						},
						{
							id: EGISZ_OVERDUE_ROW_A,
							organizationId: ORG_A,
							visitId: VISIT_A,
							patientId: PATIENT_A,
							doctorId: DOCTOR_A,
							docTypeNsiCode: "108",
							status: "failed",
							payloadXml: "<ClinicalDocument/>",
							payloadHashSha256: "c".repeat(64),
							doctorSignaturePkcs7: "U0lH",
							doctorCertSerial: "1234",
							doctorCertSubject: "CN=Иванов Сергей Петрович",
							doctorSignedAt: new Date(Date.now() - 96 * 60 * 60 * 1000),
							remdSlaDeadlineAt: new Date(Date.now() - 48 * 60 * 60 * 1000),
							flkErrorCode: "FLK_MO_UKEP_SIGNATURE_INVALID",
							flkHumanHint: "Подпишите пакет УКЭП МО.",
							dedupeKey: `l5-overdue-${EGISZ_OVERDUE_ROW_A}`,
						},
						{
							id: EGISZ_REGISTERED_REMD_A,
							organizationId: ORG_A,
							visitId: VISIT_A,
							patientId: PATIENT_A,
							doctorId: DOCTOR_A,
							docTypeNsiCode: "108",
							status: "registered_in_remd",
							payloadXml: "<ClinicalDocument/>",
							payloadHashSha256: "d".repeat(64),
							doctorSignaturePkcs7: "U0lH",
							doctorCertSerial: "1234",
							doctorCertSubject: "CN=Иванов Сергей Петрович",
							doctorSignedAt: new Date(Date.now() - 120 * 60 * 60 * 1000),
							remdSlaDeadlineAt: new Date(Date.now() - 72 * 60 * 60 * 1000),
							remdDocumentId: "REMD-2026-0001",
							dedupeKey: `l5-reg-remd-${EGISZ_REGISTERED_REMD_A}`,
						},
						{
							id: EGISZ_DELIVERED_EPGU_A,
							organizationId: ORG_A,
							visitId: VISIT_A,
							patientId: PATIENT_A,
							doctorId: DOCTOR_A,
							docTypeNsiCode: "108",
							status: "delivered_to_epgu",
							payloadXml: "<ClinicalDocument/>",
							payloadHashSha256: "e".repeat(64),
							doctorSignaturePkcs7: "U0lH",
							doctorCertSerial: "1234",
							doctorCertSubject: "CN=Иванов Сергей Петрович",
							doctorSignedAt: new Date(Date.now() - 120 * 60 * 60 * 1000),
							remdSlaDeadlineAt: new Date(Date.now() - 72 * 60 * 60 * 1000),
							remdDocumentId: "EPGU-2026-0002",
							dedupeKey: `l5-epgu-${EGISZ_DELIVERED_EPGU_A}`,
						},
					])
					.onConflictDoNothing();

				await tx
					.insert(dmsGuaranteeLetters)
					.values({
						id: DMS_GL_A,
						organizationId: ORG_A,
						patientId: PATIENT_A,
						patientFullName: "Смирнова Анна Викторовна",
						policyNumber: "DMS-777-001",
						insurerName: "СОГАЗ",
						letterNumber: "ГП-2026-01",
						issueDate: "2026-01-10",
						validFrom: "2026-01-10",
						validUntil: "2026-12-31",
						maxCoverageKopecks: 1_000_000n,
						usedAmountKopecks: 200_000n,
						status: "active",
					})
					.onConflictDoNothing();

				await tx
					.insert(dmsBillingRegistries)
					.values({
						id: DMS_REGISTRY_A,
						organizationId: ORG_A,
						insurerKey: "sogaz",
						insurerName: "АО «СОГАЗ»",
						insurerInn: "7736035485",
						registryNumber: "REG-2026-L6-01",
						periodStart: "2026-03-01",
						periodEnd: "2026-03-31",
						itemsCount: 1,
						totalGrossKopecks: 1_200_000n,
						totalInsurerClaimedKopecks: 1_200_000n,
					})
					.onConflictDoNothing();

				await tx
					.insert(dmsRegistryItems)
					.values({
						organizationId: ORG_A,
						registryId: DMS_REGISTRY_A,
						patientId: PATIENT_A,
						treatmentItemId: TREATMENT_ITEM_ENDO_A,
						guaranteeLetterId: DMS_GL_A,
						doctorUserId: DOCTOR_A,
						sourceKey: "dms-item-endo-1",
						serviceDate: "2026-03-15",
						patientFullName: "Смирнова Анна Викторовна",
						policyNumber: "DMS-777-001",
						letterNumber: "ГП-2026-01",
						serviceCode804n: "",
						serviceName: "Эндодонтическое лечение пульпита 16 зуба",
						diagnosisMkb10: "",
						toothCode: "16",
						quantity: 1,
						unitPriceKopecks: 1_200_000n,
						totalGrossKopecks: 1_200_000n,
						insurerClaimedKopecks: 1_200_000n,
					})
					.onConflictDoNothing();
			});

			await withFixtureTenant(ORG_B, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: ORG_B, name: "ИП Клиника Б" })
					.onConflictDoNothing();
				await tx
					.insert(users)
					.values({
						id: DOCTOR_B,
						organizationId: ORG_B,
						role: "owner",
						fullName: "Врач Б",
						isActive: true,
					})
					.onConflictDoNothing();
				await tx
					.insert(patients)
					.values({
						id: PATIENT_B,
						organizationId: ORG_B,
						fullName: "Пациент Б",
						status: "active",
					})
					.onConflictDoNothing();
			});

			const secret = authTokenSecret();
			const tokenA = signToken(
				{
					userId: DOCTOR_A,
					organizationId: ORG_A,
					role: "owner",
					email: "owner-l4l6-a@dente.local",
				},
				secret,
				3600,
			);
			const tokenB = signToken(
				{
					userId: DOCTOR_B,
					organizationId: ORG_B,
					role: "owner",
					email: "owner-l4l6-b@dente.local",
				},
				secret,
				3600,
			);
			headersA = { authorization: `Bearer ${tokenA}` };
			headersB = { authorization: `Bearer ${tokenB}` };

			app = await createTenantTestApp();
			await app.register(registerTaxXmlRoutes);
			await app.register(registerMedLegalRoutes);
			await app.ready();
		} catch (err) {
			if (isDatabaseUnavailable(err)) {
				throw new Error("PostgreSQL 18 must be reachable for Wave L4-L6 suite");
			}
			throw err;
		}
	});

	after(async () => {
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		if (prevTaxOfficeEnv === undefined) {
			delete process.env.DENTE_FNS_TAX_OFFICE_CODE;
		} else {
			process.env.DENTE_FNS_TAX_OFFICE_CODE = prevTaxOfficeEnv;
		}
	});

	it("L4.1 calculates 5-tier 176-FZ NDFL (13/15/18/20/22%) in kopecks without floats", () => {
		const r13 = calculateNdflRefundEstimateKopecks({
			code1Kopecks: 15_000_000,
			code2Kopecks: 10_000_000,
			taxYear: 2026,
			taxpayerAnnualIncomeKopecks: 100_000_000,
		});
		assert.equal(r13.appliedRatePercent, 13);
		assert.equal(r13.code1EligibleKopecks, 15_000_000);
		assert.equal(r13.code2EligibleKopecks, 10_000_000);
		assert.equal(r13.totalRefundKopecks, 3_250_000);

		const r18 = calculateNdflRefundEstimateKopecks({
			code1Kopecks: 15_000_000,
			code2Kopecks: 10_000_000,
			taxYear: 2026,
			taxpayerAnnualIncomeKopecks: 600_000_000,
		});
		assert.equal(r18.appliedRatePercent, 18);
		assert.equal(r18.totalRefundKopecks, 4_500_000);

		const r22 = calculateNdflRefundEstimateKopecks({
			code1Kopecks: 15_000_000,
			code2Kopecks: 0,
			taxYear: 2026,
			taxpayerAnnualIncomeKopecks: 6_000_000_000,
		});
		assert.equal(r22.appliedRatePercent, 22);
		assert.equal(r22.totalRefundKopecks, 3_300_000);
	});

	it("L4.2 serves real Windows-1251 CP1251 bytes on /api/documents/:id/tax-xml without Cyrillic corruption", async () => {
		const res = await app.inject({
			method: "GET",
			url: `/api/documents/${TAX_DOC_A}/tax-xml`,
			headers: headersA,
		});
		assert.equal(res.statusCode, 200, res.body);
		assert.ok(String(res.headers["content-type"]).includes("windows-1251"));
		const decoder = new TextDecoder("windows-1251");
		const decoded = decoder.decode(res.rawPayload);
		assert.ok(decoded.includes('encoding="windows-1251"'));
		assert.ok(decoded.includes("Смирнова"));
		assert.ok(decoded.includes("Щит Стоматология"));
		assert.deepEqual(findUnencodableWindows1251Chars(decoded), []);
	});

	it("L4.3 batch-prepares submissions, rejects bank credit year mismatch & double payment 23505, exports TKS ZIP+.sig, and fires НомКорр +1 / 999 on refund", async () => {
		// Bank credit paid in 2025 must NOT be accepted for 2026 tax year
		const badCreditYear = await app.inject({
			method: "POST",
			url: "/api/medlegal/tax-deductions/batch-prepare",
			headers: mutHeaders(headersA),
			payload: {
				taxYear: 2026,
				items: [
					{
						patientId: PATIENT_A,
						paymentIds: [PAYMENT_CREDIT_2025_A],
						financingKind: "bank_pos_credit",
						certificateNumber: "2026-BAD-CR",
					},
				],
			},
		});
		assert.equal(badCreditYear.statusCode, 409);

		// Internal clinic installment paid in 2025 must NOT be accepted for 2026 tax year either
		const badInstallmentYear = await app.inject({
			method: "POST",
			url: "/api/medlegal/tax-deductions/batch-prepare",
			headers: mutHeaders(headersA),
			payload: {
				taxYear: 2026,
				items: [
					{
						patientId: PATIENT_A,
						paymentIds: [PAYMENT_CREDIT_2025_A],
						financingKind: "clinic_internal_installment",
						certificateNumber: "2026-BAD-INST",
					},
				],
			},
		});
		assert.equal(badInstallmentYear.statusCode, 409);

		// Valid 2025 bank credit (100% in bank disbursement year)
		const okCredit = await app.inject({
			method: "POST",
			url: "/api/medlegal/tax-deductions/batch-prepare",
			headers: mutHeaders(headersA),
			payload: {
				taxYear: 2025,
				items: [
					{
						patientId: PATIENT_A,
						paymentIds: [PAYMENT_CREDIT_2025_A],
						financingKind: "bank_pos_credit",
						certificateNumber: "2025-CR-100",
						taxpayerAnnualIncomeKopecks: 600_000_000,
					},
				],
			},
		});
		assert.equal(okCredit.statusCode, 201, okCredit.body);

		// Prepare 2026 submission covering PAYMENT_TAX_1_A (Code 1: 1M kop) + PAYMENT_TAX_2_A (Code 2: 2.5M kop)
		const prepRes = await app.inject({
			method: "POST",
			url: "/api/medlegal/tax-deductions/batch-prepare",
			headers: mutHeaders(headersA),
			payload: {
				taxYear: 2026,
				xmlEncoding: "windows-1251",
				items: [
					{
						patientId: PATIENT_A,
						paymentIds: [PAYMENT_TAX_1_A, PAYMENT_TAX_2_A],
						certificateNumber: "2026-0001",
					},
				],
			},
		});
		assert.equal(prepRes.statusCode, 201, prepRes.body);
		const prepJson: unknown = prepRes.json();
		assert.ok(isPlainRecord(prepJson));
		const subs = Array.isArray(prepJson.submissions) ? prepJson.submissions : [];
		assert.equal(subs.length, 1);
		const subEntry = subs[0];
		assert.ok(isPlainRecord(subEntry));
		const createdSub = subEntry.submission;
		assert.ok(isPlainRecord(createdSub));
		const subId = getStringField(createdSub, "id");
		assert.ok(subId);
		assert.equal(getNumberField(createdSub, "code1Kopecks"), 1_000_000);
		assert.equal(getNumberField(createdSub, "code2Kopecks"), 2_500_000);

		// Duplicate payment allocation in the same tax year hits uq_tax_payment_active_per_year (23505)
		const dupRes = await app.inject({
			method: "POST",
			url: "/api/medlegal/tax-deductions/batch-prepare",
			headers: mutHeaders(headersA),
			payload: {
				taxYear: 2026,
				items: [
					{
						patientId: PATIENT_A,
						paymentIds: [PAYMENT_TAX_1_A],
						certificateNumber: "2026-0002",
					},
				],
			},
		});
		assert.equal(dupRes.statusCode, 409);

		// Export ZIP with .xml + .sig + manifest and check R1 queue
		const fakeSigB64 = Buffer.from("PKCS7-GOST-MO-SIG").toString("base64");
		const zipRes = await app.inject({
			method: "POST",
			url: `/api/medlegal/tax-deductions/${subId}/export-tks-zip`,
			headers: mutHeaders(headersA),
			payload: {
				submissionChannel: "paper_and_xml_zip",
				moSignaturePkcs7: fakeSigB64,
				notifyPatient: true,
				responseFormat: "zip",
			},
		});
		assert.equal(zipRes.statusCode, 200, zipRes.body);
		const zipEntries = await readZipBufferEntries(zipRes.rawPayload);
		const names = [...zipEntries.keys()];
		assert.ok(names.some((n) => n.endsWith(".xml")));
		assert.ok(names.some((n) => n.endsWith(".xml.sig")));
		assert.ok(names.includes("manifest.json"));

		const [queuedNotif] = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select()
				.from(communicationOutbox)
				.where(
					and(
						eq(communicationOutbox.organizationId, ORG_A),
						eq(communicationOutbox.patientId, PATIENT_A),
					),
				)
				.limit(1),
		);
		assert.ok(queuedNotif);

		// Reactive refund trigger: partial refund on PAYMENT_TAX_1_A -> НомКорр = 1 without violating unique index
		const refundOutcome = await withFixtureTenant(ORG_A, (tx) =>
			onPaymentRefundedForTaxInTx(tx, {
				organizationId: ORG_A,
				originalPaymentId: PAYMENT_TAX_1_A,
				refundPaymentId: REFUND_PAYMENT_A,
				refundAmountKopecks: 400_000,
			}),
		);
		assert.equal(refundOutcome.issuedCorrectionIds.length, 1);
		const corrId = refundOutcome.issuedCorrectionIds[0];
		assert.ok(corrId);

		const [corrRow] = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select()
				.from(taxDeductionSubmissions)
				.where(
					and(
						eq(taxDeductionSubmissions.organizationId, ORG_A),
						eq(taxDeductionSubmissions.id, corrId),
					),
				),
		);
		assert.ok(corrRow);
		assert.equal(corrRow.correctionNumber, 1);
		assert.equal(corrRow.code1Kopecks, 600_000n);
		assert.equal(corrRow.code2Kopecks, 2_500_000n);
		assert.equal(corrRow.supersedesSubmissionId, subId);

		// Cancel 999 via API endpoint
		const cancelRes = await app.inject({
			method: "POST",
			url: `/api/medlegal/tax-deductions/${corrId}/correct`,
			headers: mutHeaders(headersA),
			payload: { forceCancel999: true, reason: "Полное аннулирование справки" },
		});
		assert.equal(cancelRes.statusCode, 201, cancelRes.body);
		const cancelJson: unknown = cancelRes.json();
		assert.ok(isPlainRecord(cancelJson));
		const cancelledSub = cancelJson.correction;
		assert.equal(getNumberField(cancelledSub, "correctionNumber"), 999);
		assert.equal(getNumberField(cancelledSub, "code1Kopecks"), 0);
		assert.equal(getNumberField(cancelledSub, "code2Kopecks"), 0);
		assert.equal(getStringField(cancelledSub, "submissionStatus"), "cancelled_999");

		// Calling /correct again on an already superseded or cancelled_999 submission must fail 409
		const corrRetryAfterCancel = await app.inject({
			method: "POST",
			url: `/api/medlegal/tax-deductions/${corrId}/correct`,
			headers: mutHeaders(headersA),
			payload: { reason: "Повторная корректировка после 999" },
		});
		assert.equal(corrRetryAfterCancel.statusCode, 409);

		// Family wallet payer resolution: child patient without INN uses family head (PATIENT_A) + non-"1" kinship
		const famPrep = await app.inject({
			method: "POST",
			url: "/api/medlegal/tax-deductions/batch-prepare",
			headers: mutHeaders(headersA),
			payload: {
				taxYear: 2026,
				items: [
					{
						patientId: PATIENT_FAMILY_CHILD_A,
						paymentIds: [PAYMENT_FAMILY_A],
						certificateNumber: "2026-FAM-01",
					},
				],
			},
		});
		assert.equal(famPrep.statusCode, 201, famPrep.body);
		const famJson: unknown = famPrep.json();
		const famSubs =
			isPlainRecord(famJson) && Array.isArray(famJson.submissions)
				? famJson.submissions
				: [];
		assert.equal(famSubs.length, 1);
		const famSub = isPlainRecord(famSubs[0]) ? famSubs[0].submission : null;
		assert.equal(getStringField(famSub, "payerFullName"), "Смирнова Анна Викторовна");
		assert.equal(getStringField(famSub, "payerInn"), "770123456703");
		assert.notEqual(getStringField(famSub, "patientKinshipCode"), "1");

		// Item-scoped refund deduction: non-medical refundedItemIds must NOT reduce tax deduction; medical item MUST reduce it
		const mixedPrep = await app.inject({
			method: "POST",
			url: "/api/medlegal/tax-deductions/batch-prepare",
			headers: mutHeaders(headersA),
			payload: {
				taxYear: 2026,
				items: [
					{
						patientId: PATIENT_A,
						paymentIds: [PAYMENT_MIXED_ITEMS_A],
						certificateNumber: "2026-MIX-01",
					},
				],
			},
		});
		assert.equal(mixedPrep.statusCode, 201, mixedPrep.body);
		const mixedJson: unknown = mixedPrep.json();
		const mixedSubs =
			isPlainRecord(mixedJson) && Array.isArray(mixedJson.submissions)
				? mixedJson.submissions
				: [];
		const mixedSub = isPlainRecord(mixedSubs[0]) ? mixedSubs[0].submission : null;
		assert.equal(getNumberField(mixedSub, "code1Kopecks"), 700_000);

		const nonMedRefundOutcome = await withFixtureTenant(ORG_A, (tx) =>
			onPaymentRefundedForTaxInTx(tx, {
				organizationId: ORG_A,
				originalPaymentId: PAYMENT_MIXED_ITEMS_A,
				refundPaymentId: REFUND_NON_MED_A,
				refundAmountKopecks: 200_000,
				refundedItemIds: [TREATMENT_ITEM_NON_MED_A],
			}),
		);
		assert.equal(nonMedRefundOutcome.issuedCorrectionIds.length, 0);

		const medRefundOutcome = await withFixtureTenant(ORG_A, (tx) =>
			onPaymentRefundedForTaxInTx(tx, {
				organizationId: ORG_A,
				originalPaymentId: PAYMENT_MIXED_ITEMS_A,
				refundPaymentId: REFUND_MED_A,
				refundAmountKopecks: 300_000,
				refundedItemIds: [TREATMENT_ITEM_MED_A],
			}),
		);
		assert.equal(medRefundOutcome.issuedCorrectionIds.length, 1);
		const medCorrId = medRefundOutcome.issuedCorrectionIds[0];
		assert.ok(medCorrId);
		const [medCorrRow] = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select()
				.from(taxDeductionSubmissions)
				.where(
					and(
						eq(taxDeductionSubmissions.organizationId, ORG_A),
						eq(taxDeductionSubmissions.id, medCorrId),
					),
				),
		);
		assert.ok(medCorrRow);
		assert.equal(medCorrRow.code1Kopecks, 400_000n);

		// Check unique index on double payment directly against PG18 with active link
		const batchForDouble = await app.inject({
			method: "POST",
			url: "/api/medlegal/tax-deductions/batch-prepare",
			headers: mutHeaders(headersA),
			payload: {
				taxYear: 2026,
				items: [
					{
						patientId: PATIENT_A,
						paymentIds: [PAYMENT_TAX_DOUBLE_A],
						certificateNumber: "2026-DBL-1",
					},
				],
			},
		});
		assert.equal(batchForDouble.statusCode, 201);
		const dblJson: unknown = batchForDouble.json();
		const dblSubs =
			isPlainRecord(dblJson) && Array.isArray(dblJson.submissions)
				? dblJson.submissions
				: [];
		const dblFirst = dblSubs[0];
		const dblSubId = getStringField(
			isPlainRecord(dblFirst) ? dblFirst.submission : null,
			"id",
		);
		assert.ok(dblSubId);
		await assert.rejects(
			() =>
				withFixtureTenant(ORG_A, (tx) =>
					tx.insert(taxSubmissionPaymentLinks).values({
						organizationId: ORG_A,
						submissionId: dblSubId,
						paymentId: PAYMENT_TAX_DOUBLE_A,
						taxYear: 2026,
						financingKind: "direct_cash_card_sbp",
						isActive: true,
					}),
				),
			(err: unknown) => {
				const code = isPlainRecord(err) ? err.code : undefined;
				const causeCode =
					isPlainRecord(err) && isPlainRecord(err.cause)
						? err.cause.code
						: undefined;
				return code === "23505" || causeCode === "23505";
			},
		);
	});

	it("L5.1 computes RF business calendar SLA skipping Sat/Sun & Victory Day, monitors SLA, batch-signs MO, fails closed DSS & enforces opt-out on retry", async () => {
		const friBeforeMay9 = new Date("2026-05-08T10:00:00+03:00");
		const sla = addRussianBusinessDays(friBeforeMay9, 1, {
			timeZone: "Europe/Moscow",
		});
		assert.equal(sla.skippedNonWorkingDays, 2);
		assert.equal(sla.deadlineAt.toISOString(), new Date("2026-05-11T10:00:00+03:00").toISOString());

		const flk = decodeEgiszFlkError("Отсутствует подпись МО или неверный СНИЛС");
		assert.ok(flk.flkErrorCode.startsWith("FLK_"));
		assert.ok(flk.flkHumanHint.length > 10);

		const monitorRes = await app.inject({
			method: "GET",
			url: "/api/medlegal/egisz/sla-monitor?onlyBreachedOrWarning=true",
			headers: headersA,
		});
		assert.equal(monitorRes.statusCode, 200, monitorRes.body);
		const monitorJson: unknown = monitorRes.json();
		assert.ok(isPlainRecord(monitorJson));
		const items = Array.isArray(monitorJson.items) ? monitorJson.items : [];
		assert.ok(items.some((i) => getStringField(i, "slaState") === "sla_breached"));
		assert.ok(!items.some((i) => getStringField(i, "outboxId") === EGISZ_REGISTERED_REMD_A));
		assert.ok(!items.some((i) => getStringField(i, "outboxId") === EGISZ_DELIVERED_EPGU_A));

		const allMonitorRes = await app.inject({
			method: "GET",
			url: "/api/medlegal/egisz/sla-monitor?onlyBreachedOrWarning=false",
			headers: headersA,
		});
		assert.equal(allMonitorRes.statusCode, 200, allMonitorRes.body);
		const allMonitorJson: unknown = allMonitorRes.json();
		assert.ok(isPlainRecord(allMonitorJson) && isPlainRecord(allMonitorJson.summary));
		assert.ok(Number(allMonitorJson.summary.registered ?? 0) >= 2);
		const allItems = Array.isArray(allMonitorJson.items) ? allMonitorJson.items : [];
		assert.equal(
			getStringField(
				allItems.find((i) => getStringField(i, "outboxId") === EGISZ_REGISTERED_REMD_A),
				"slaState",
			),
			"registered",
		);
		assert.equal(
			getStringField(
				allItems.find((i) => getStringField(i, "outboxId") === EGISZ_DELIVERED_EPGU_A),
				"slaState",
			),
			"registered",
		);

		const signRes = await app.inject({
			method: "POST",
			url: "/api/medlegal/egisz/batch-sign-mo",
			headers: headersA,
			payload: {
				outboxIds: [EGISZ_OVERDUE_ROW_A],
				signingMode: "browser_cades",
				moSignaturePkcs7: Buffer.from("MO-UKEP-PKCS7-TEST").toString("base64"),
				moCertSerial: "MO-CERT-01",
			},
		});
		assert.equal(signRes.statusCode, 200, signRes.body);

		// Batch sign MO must reject already registered rows
		const signRegRes = await app.inject({
			method: "POST",
			url: "/api/medlegal/egisz/batch-sign-mo",
			headers: headersA,
			payload: {
				outboxIds: [EGISZ_REGISTERED_REMD_A],
				signingMode: "browser_cades",
				moSignaturePkcs7: Buffer.from("MO-UKEP-PKCS7-TEST").toString("base64"),
			},
		});
		assert.equal(signRegRes.statusCode, 409);

		// DSS fails closed without secret/URL
		const dssRes = await app.inject({
			method: "POST",
			url: "/api/medlegal/egisz/batch-sign-mo",
			headers: headersA,
			payload: { outboxIds: [EGISZ_OVERDUE_ROW_A], signingMode: "cryptopro_dss_cloud" },
		});
		assert.equal(dssRes.statusCode, 409);

		// Retrying outbox row for opted-out patient must skip transmission & mark skipped_patient_opt_out
		const [optOutRow] = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select()
				.from(egiszOutbox)
				.where(eq(egiszOutbox.id, EGISZ_OPT_OUT_ROW_A)),
		);
		assert.ok(optOutRow);
		const dummyClient = new OiisGatewayClient({
			baseUrl: "https://127.0.0.1:1",
			guid: "test-guid",
			lpuId: "test-lpu",
			clinicOid: "1.2.643.5.1.13",
			apiKey: "never-called",
		});
		const retryResult = await processOutboxRow(optOutRow, dummyClient);
		assert.equal(retryResult.success, false);
		assert.equal(retryResult.resultItem.status, "skipped_patient_opt_out");

		const [updatedOptOut] = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select()
				.from(egiszOutbox)
				.where(eq(egiszOutbox.id, EGISZ_OPT_OUT_ROW_A)),
		);
		assert.equal(updatedOptOut?.status, "skipped_patient_opt_out");

		// Even with DSS configured, dss-sign must refuse skipped_patient_opt_out and already registered rows
		await upsertClinicSecret({
			organizationId: ORG_A,
			scopeType: "org",
			scopeId: ORG_A,
			secretKey: "cryptopro_dss_api_token",
			providerGroup: "gov",
			plaintextValue: "dss-test-token-value",
			allowedEgressHosts: ["127.0.0.1"],
			actorUserId: DOCTOR_A,
		});
		try {
			const dssOptOutRes = await app.inject({
				method: "POST",
				url: "/api/medlegal/egisz/batch-sign-mo",
				headers: headersA,
				payload: { outboxIds: [EGISZ_OPT_OUT_ROW_A], signingMode: "cryptopro_dss_cloud" },
			});
			assert.equal(dssOptOutRes.statusCode, 409, dssOptOutRes.body);
			const dssOptOutJson: unknown = dssOptOutRes.json();
			assert.equal(getStringField(dssOptOutJson, "error"), "PatientEgiszOptOut");

			const dssRegRes = await app.inject({
				method: "POST",
				url: "/api/medlegal/egisz/batch-sign-mo",
				headers: headersA,
				payload: { outboxIds: [EGISZ_REGISTERED_REMD_A], signingMode: "cryptopro_dss_cloud" },
			});
			assert.equal(dssRegRes.statusCode, 409, dssRegRes.body);
			const dssRegJson: unknown = dssRegRes.json();
			assert.equal(getStringField(dssRegJson, "error"), "EgiszAlreadyRegistered");

			const [afterOptOut] = await withFixtureTenant(ORG_A, (tx) =>
				tx
					.select()
					.from(egiszOutbox)
					.where(eq(egiszOutbox.id, EGISZ_OPT_OUT_ROW_A)),
			);
			assert.equal(afterOptOut?.status, "skipped_patient_opt_out");
		} finally {
			await withFixtureTenant(ORG_A, (tx) =>
				tx
					.delete(clinicEncryptedSecrets)
					.where(
						and(
							eq(clinicEncryptedSecrets.organizationId, ORG_A),
							eq(clinicEncryptedSecrets.secretKey, "cryptopro_dss_api_token"),
						),
					),
			);
		}
	});

	it("L5.2 routes MDLP schemas 10531 / 531 / 552 honestly with queued_offline_pending_gateway", async () => {
		const prevToken = process.env.MDLP_CLIENT_TOKEN;
		const prevKey = process.env.CRPT_API_KEY;
		const prevRv = process.env.MDLP_REGISTRAR_URL;
		delete process.env.MDLP_CLIENT_TOKEN;
		delete process.env.CRPT_API_KEY;
		delete process.env.MDLP_REGISTRAR_URL;

		try {
			const res10531 = await app.inject({
				method: "POST",
				url: "/api/medlegal/mdlp/batch-route",
				headers: headersA,
				payload: {
					visitId: VISIT_A,
					patientId: PATIENT_A,
					disposalReason: "medical_care",
					items: [{ sgtin: "04607008130117A1B2C3D4E5F6G", costKopecks: 45_000 }],
					dispatchImmediately: true,
				},
			});
			assert.equal(res10531.statusCode, 201, res10531.body);
			const j10531: unknown = res10531.json();
			assert.ok(isPlainRecord(j10531) && isPlainRecord(j10531.routed));
			assert.equal(getStringField(j10531.routed, "schemaCode"), "10531");
			assert.equal(
				getStringField(j10531.routed, "status"),
				"queued_offline_pending_gateway",
			);

			const res552 = await app.inject({
				method: "POST",
				url: "/api/medlegal/mdlp/batch-route",
				headers: headersA,
				payload: {
					disposalReason: "defect",
					items: [{ sgtin: "04607008130117Z9Y8X7W6V5U4T", costKopecks: 12_000 }],
				},
			});
			assert.equal(res552.statusCode, 201, res552.body);
			const j552: unknown = res552.json();
			assert.ok(isPlainRecord(j552) && isPlainRecord(j552.routed));
			assert.equal(getStringField(j552.routed, "schemaCode"), "552");
			assert.ok(
				getStringField(j552.routed, "xmlContent").includes(
					"<withdrawal_type>13</withdrawal_type>",
				),
			);

			const bad531 = await app.inject({
				method: "POST",
				url: "/api/medlegal/mdlp/batch-route",
				headers: headersA,
				payload: {
					disposalReason: "registrar_emergency",
					items: [{ sgtin: "04607008130117M1N2B3V4C5X6Z" }],
				},
			});
			assert.equal(bad531.statusCode, 409);

			const ok531 = await app.inject({
				method: "POST",
				url: "/api/medlegal/mdlp/batch-route",
				headers: headersA,
				payload: {
					disposalReason: "registrar_emergency",
					emergencyActReason: "Акт выхода из строя РВ № 12 от 07.12.2026",
					items: [{ sgtin: "04607008130117M1N2B3V4C5X6Z" }],
				},
			});
			assert.equal(ok531.statusCode, 201);
			const j531: unknown = ok531.json();
			assert.ok(isPlainRecord(j531) && isPlainRecord(j531.routed));
			assert.equal(getStringField(j531.routed, "schemaCode"), "531");

			// With MDLP_CLIENT_TOKEN set, 531/552 must execute signed CRPT dispatch off-TX (fail closed without UKEP thumbprint, succeed with transport)
			process.env.MDLP_CLIENT_TOKEN = "test-crpt-token";
			const id552 = getStringField(j552.routed, "outboxId");
			assert.ok(id552);

			await assert.rejects(
				() => dispatchMdlpOutboxOffTx(ORG_A, id552),
				(err: unknown) =>
					err instanceof MedLegalDomainError &&
					err.statusCode === 409 &&
					err.code === "MdlpUkepThumbprintRequired",
			);

			let dispatchedSchemaCode = "";
			const dispatched552 = await dispatchMdlpOutboxOffTx(ORG_A, id552, {
				crptTransport: async (record) => {
					dispatchedSchemaCode = record.mdlpSchemaCode;
					return {
						crptOperationId: "CRPT-552-SIGNED-01",
						responsePayload: { schemaCode: record.mdlpSchemaCode, signed: true },
					};
				},
			});
			assert.equal(dispatchedSchemaCode, "552");
			assert.equal(dispatched552.status, "completed");
			assert.equal(dispatched552.crptOperationId, "CRPT-552-SIGNED-01");

			const [db552Row] = await withFixtureTenant(ORG_A, (tx) =>
				tx
					.select()
					.from(mdlpOutboxTable)
					.where(
						and(
							eq(mdlpOutboxTable.organizationId, ORG_A),
							eq(mdlpOutboxTable.id, id552),
						),
					),
			);
			assert.equal(db552Row?.status, "completed");
			assert.equal(db552Row?.crptOperationId, "CRPT-552-SIGNED-01");
		} finally {
			if (prevToken !== undefined) {
				process.env.MDLP_CLIENT_TOKEN = prevToken;
			} else {
				delete process.env.MDLP_CLIENT_TOKEN;
			}
			if (prevKey !== undefined) process.env.CRPT_API_KEY = prevKey;
			if (prevRv !== undefined) process.env.MDLP_REGISTRAR_URL = prevRv;
		}
	});

	it("L6.1 covers 152-FZ ip_solo vs ooo LNA, 420-FZ +24h/+72h incidents, RKN 179 destruction act (hash chain + 25y EMK guard + 3y retain trigger), VKK 785n & DMS Preflight", async () => {
		const oooRes = await app.inject({
			method: "POST",
			url: "/api/medlegal/pdn-compliance/generate-lna",
			headers: mutHeaders(headersA),
			payload: { entityLegalForm: "ooo", rknRegistered: true, rknRegistryNumber: "77-26-001122" },
		});
		assert.equal(oooRes.statusCode, 201, oooRes.body);
		const oooJson: unknown = oooRes.json();
		assert.ok(isPlainRecord(oooJson));
		const oooDocs = Array.isArray(oooJson.documents) ? oooJson.documents : [];
		assert.equal(oooDocs.length, 14);

		const soloRes = await app.inject({
			method: "POST",
			url: "/api/medlegal/pdn-compliance/generate-lna",
			headers: mutHeaders(headersB),
			payload: { entityLegalForm: "ip_solo" },
		});
		assert.equal(soloRes.statusCode, 201, soloRes.body);
		const soloJson: unknown = soloRes.json();
		assert.ok(isPlainRecord(soloJson));
		const soloDocs = Array.isArray(soloJson.documents) ? soloJson.documents : [];
		assert.equal(soloDocs.length, 12);

		// 420-FZ incident +24h / +72h
		const detectedIso = "2026-12-01T10:00:00Z";
		const incRes = await app.inject({
			method: "POST",
			url: "/api/medlegal/pdn-compliance/incidents",
			headers: mutHeaders(headersA),
			payload: {
				severity: "confirmed_medical_special",
				title: "Подозрение на несанкционированный экспорт контактов",
				description: "Обнаружена аномальная выгрузка списка телефонов.",
				affectedPatientsCount: 12,
				detectedAtIso: detectedIso,
			},
		});
		assert.equal(incRes.statusCode, 201, incRes.body);
		const incJson: unknown = incRes.json();
		assert.ok(isPlainRecord(incJson) && isPlainRecord(incJson.incident));
		const incidentId = getStringField(incJson.incident, "id");
		assert.equal(
			new Date(getStringField(incJson.incident, "primaryRknDeadlineAt")).toISOString(),
			"2026-12-02T10:00:00.000Z",
		);
		assert.equal(
			new Date(getStringField(incJson.incident, "investigationRknDeadlineAt")).toISOString(),
			"2026-12-04T10:00:00.000Z",
		);

		const patchIncRes = await app.inject({
			method: "PATCH",
			url: `/api/medlegal/pdn-compliance/incidents/${incidentId}`,
			headers: mutHeaders(headersA),
			payload: { status: "primary_sent", rknPrimaryRefNumber: "RKN-24H-0091" },
		});
		assert.equal(patchIncRes.statusCode, 200);

		// RKN 179: refuse EMK < 25y destruction (including Cyrillic "эмк" and "оптг")
		const blockedEmk = await app.inject({
			method: "POST",
			url: "/api/medlegal/pdn-compliance/destruction-acts",
			headers: mutHeaders(headersA),
			payload: {
				subjectPatientId: PATIENT_A,
				subjectDisplayMasked: "Смирнова А.В.",
				legalBasis: "Запрос субъекта ПДн",
				destroyedCategories: ["emk", "медкарта"],
			},
		});
		assert.equal(blockedEmk.statusCode, 422);

		const blockedCyrillicEmk = await app.inject({
			method: "POST",
			url: "/api/medlegal/pdn-compliance/destruction-acts",
			headers: mutHeaders(headersA),
			payload: {
				subjectPatientId: PATIENT_A,
				subjectDisplayMasked: "Смирнова А.В.",
				legalBasis: "Запрос субъекта ПДн",
				destroyedCategories: ["эмк", "оптг"],
			},
		});
		assert.equal(blockedCyrillicEmk.statusCode, 422);

		// RKN 179: allow marketing consent cleanup + verify hash chain + enforce 3-year retain_until DELETE & UPDATE trigger
		const actRes = await app.inject({
			method: "POST",
			url: "/api/medlegal/pdn-compliance/destruction-acts",
			headers: mutHeaders(headersA),
			payload: {
				subjectPatientId: PATIENT_A,
				subjectDisplayMasked: "Смирнова А.В.",
				legalBasis: "Отзыв маркетинговых ПДн (ст. 21 152-ФЗ)",
				destroyedCategories: ["маркетинговые рассылки", "рекламный контакт"],
			},
		});
		assert.equal(actRes.statusCode, 201, actRes.body);
		const actJson: unknown = actRes.json();
		assert.ok(isPlainRecord(actJson) && isPlainRecord(actJson.act));
		const actId = getStringField(actJson.act, "id");
		assert.equal(actJson.act.auditChainVerified, true);

		await assert.rejects(
			() =>
				withFixtureTenant(ORG_A, (tx) =>
					tx
						.delete(pdnDestructionActs)
						.where(
							and(
								eq(pdnDestructionActs.organizationId, ORG_A),
								eq(pdnDestructionActs.id, actId),
							),
						),
				),
			(err: unknown) => {
				const causeMsg =
					isPlainRecord(err) && isPlainRecord(err.cause)
						? String(err.cause.message ?? "")
						: "";
				const directMsg = err instanceof Error ? err.message : "";
				return /РКН № 179|42501|защищён сроком хранения/i.test(
					`${directMsg} ${causeMsg}`,
				);
			},
		);

		await assert.rejects(
			() =>
				withFixtureTenant(ORG_A, (tx) =>
					tx
						.update(pdnDestructionActs)
						.set({
							retainUntil: new Date(Date.now() - 86_400_000),
						})
						.where(
							and(
								eq(pdnDestructionActs.organizationId, ORG_A),
								eq(pdnDestructionActs.id, actId),
							),
						),
				),
			(err: unknown) => {
				const causeMsg =
					isPlainRecord(err) && isPlainRecord(err.cause)
						? String(err.cause.message ?? "")
						: "";
				const directMsg = err instanceof Error ? err.message : "";
				return /РКН № 179|42501|Запрещено сокращать/i.test(
					`${directMsg} ${causeMsg}`,
				);
			},
		);

		// VKK Order 785n quarterly audit
		const vkkRes = await app.inject({
			method: "POST",
			url: "/api/medlegal/vkk-audits/generate",
			headers: mutHeaders(headersA),
			payload: { quarterKey: "2026-Q4", sampleSize: 5, signImmediately: true },
		});
		assert.equal(vkkRes.statusCode, 201, vkkRes.body);

		// DMS Registry Legal Preflight
		const dmsRes = await app.inject({
			method: "POST",
			url: `/api/medlegal/dms-registries/${DMS_REGISTRY_A}/preflight-legal`,
			headers: mutHeaders(headersA),
			payload: { requireImagingForEndoAndSurgery: true, requireSignedIds: true },
		});
		assert.equal(dmsRes.statusCode, 200, dmsRes.body);
		const dmsJson: unknown = dmsRes.json();
		assert.ok(isPlainRecord(dmsJson));
		assert.equal(dmsJson.readyForSubmission, false);
		const defects = Array.isArray(dmsJson.defects) ? dmsJson.defects : [];
		const codes = defects.map((d) => getStringField(d, "code"));
		assert.ok(codes.includes("DMS_MISSING_MKB10"));
		assert.ok(codes.includes("DMS_MISSING_804N_CODE"));
		assert.ok(codes.includes("DMS_GUARANTEE_LIMIT_EXCEEDED"));
		assert.ok(codes.includes("DMS_MISSING_IMAGING_PROOF"));
	});

	it("L6.2 enforces PostgreSQL 18 FORCE RLS cross-tenant isolation under a tx-local unprivileged role on all 6 L4-L6 tables", async () => {
		const countsInOrgB = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_B,
				selectTables: [
					"tax_deduction_submissions",
					"tax_submission_payment_links",
					"pdn_compliance_profiles",
					"pdn_security_incidents",
					"pdn_destruction_acts",
					"vkk_quality_audits",
				],
			},
			async (tx) => {
				const r1 = await tx.select({ id: taxDeductionSubmissions.id }).from(taxDeductionSubmissions).where(eq(taxDeductionSubmissions.organizationId, ORG_A));
				const r2 = await tx.select({ id: taxSubmissionPaymentLinks.id }).from(taxSubmissionPaymentLinks).where(eq(taxSubmissionPaymentLinks.organizationId, ORG_A));
				const r3 = await tx.select({ id: pdnComplianceProfiles.id }).from(pdnComplianceProfiles).where(eq(pdnComplianceProfiles.organizationId, ORG_A));
				const r4 = await tx.select({ id: pdnSecurityIncidents.id }).from(pdnSecurityIncidents).where(eq(pdnSecurityIncidents.organizationId, ORG_A));
				const r5 = await tx.select({ id: pdnDestructionActs.id }).from(pdnDestructionActs).where(eq(pdnDestructionActs.organizationId, ORG_A));
				const r6 = await tx.select({ id: vkkQualityAudits.id }).from(vkkQualityAudits).where(eq(vkkQualityAudits.organizationId, ORG_A));
				return [r1.length, r2.length, r3.length, r4.length, r5.length, r6.length];
			},
		);
		assert.deepEqual(countsInOrgB, [0, 0, 0, 0, 0, 0]);

		await assert.rejects(
			() =>
				withTxLocalRlsTesterRole(
					{
						tenantId: ORG_B,
						selectTables: [],
						insertTables: ["pdn_security_incidents"],
					},
					async (tx) => {
						await tx.insert(pdnSecurityIncidents).values({
							organizationId: ORG_A,
							severity: "suspected",
							title: "Cross-tenant attack",
							description: "Must fail FORCE RLS WITH CHECK",
							primaryRknDeadlineAt: new Date(),
							investigationRknDeadlineAt: new Date(),
						});
					},
				),
			(err: unknown) => {
				const code = isPlainRecord(err) ? err.code : undefined;
				const causeCode =
					isPlainRecord(err) && isPlainRecord(err.cause)
						? err.cause.code
						: undefined;
				const msg = `${err instanceof Error ? err.message : ""} ${
					isPlainRecord(err) && isPlainRecord(err.cause) ? String(err.cause.message ?? "") : ""
				}`;
				return (
					(code === "42501" || causeCode === "42501") &&
					!/permission denied for table/i.test(msg)
				);
			},
		);
	});
});
