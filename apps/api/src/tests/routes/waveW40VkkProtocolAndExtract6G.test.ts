import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import {
	buildSafePublicReviewReplyDraft,
	computeReclamationDeadlines,
	DISPUTE_DOMAIN_PROFILES,
	scrubMedLegalPiiForAi,
	scrubPublicReviewResponse,
	verifyClinicalGuidelineCitations,
} from "@dental/shared";
import {
	auditEvents,
	generatedDocuments,
	imagingStudies,
	organizations,
	patientInvoices,
	patients,
	payments,
	sterilizationLogs,
	treatmentItems,
	users,
	visitDiaries,
	visitExaminationPhotoLinks,
	visits,
} from "../../db/schema.js";
import { registerMedLegalRoutes } from "../../routes/medlegal/index.js";
import { registerPatientReclamationRoutes } from "../../routes/patients/reclamationRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const FIXTURE = "waveW40VkkProtocolAndExtract6G";
const ORG_A = fixtureUuid(FIXTURE, 1);
const ORG_B = fixtureUuid(FIXTURE, 2);
const DOCTOR_SPEAKER_A = fixtureUuid(FIXTURE, 3);
const DOCTOR_CHAIR_A = fixtureUuid(FIXTURE, 4);
const DOCTOR_EXPERT_A = fixtureUuid(FIXTURE, 5);
const DOCTOR_B = fixtureUuid(FIXTURE, 6);
const PATIENT_DISPUTE_A = fixtureUuid(FIXTURE, 7);
const PATIENT_CLEAN_A = fixtureUuid(FIXTURE, 8);
const VISIT_CASE_1 = fixtureUuid(FIXTURE, 9);
const VISIT_CASE_2 = fixtureUuid(FIXTURE, 10);
const VISIT_CLEAN_1 = fixtureUuid(FIXTURE, 11);
const INVOICE_TARGET_A = fixtureUuid(FIXTURE, 12);
const INVOICE_OTHER_A = fixtureUuid(FIXTURE, 13);

describe("W40 Pre-DDL: Universal 8-Class VKK Protocol 502n, EMK Extract 789n, Payment Source Audit, DLP & Post-Denial Lifecycle (PG18)", () => {
	let app: FastifyInstance;
	let staffHeadersA: Record<string, string>;
	let staffHeadersB: Record<string, string>;

	before(async () => {
		try {
			await purgeFixtureOrganizations([ORG_A, ORG_B]);

			await withFixtureTenant(ORG_A, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: ORG_A,
						name: "ООО «Стоматология Прецедент»",
						medicalLicenseNumber: "Л041-01137-77/00123456",
					})
					.onConflictDoNothing();

				await tx.insert(users).values([
					{
						id: DOCTOR_SPEAKER_A,
						organizationId: ORG_A,
						role: "doctor",
						fullName: "Андреев Илья Сергеевич",
						isActive: true,
					},
					{
						id: DOCTOR_CHAIR_A,
						organizationId: ORG_A,
						role: "head_doctor",
						fullName: "Смирнова Наталья Викторовна",
						isActive: true,
					},
					{
						id: DOCTOR_EXPERT_A,
						organizationId: ORG_A,
						role: "doctor",
						fullName: "Кузнецов Олег Андреевич",
						isActive: true,
					},
				])
					.onConflictDoNothing();

				await tx.insert(patients).values([
					{
						id: PATIENT_DISPUTE_A,
						organizationId: ORG_A,
						fullName: "Петрова Марина Васильевна",
						birthDate: "1988-07-14",
						phone: "+79001112233",
						status: "active",
					},
					{
						id: PATIENT_CLEAN_A,
						organizationId: ORG_A,
						fullName: "Иванов Сергей Петрович",
						birthDate: "1991-02-20",
						phone: "+79009998877",
						status: "active",
					},
				])
					.onConflictDoNothing();

				await tx.insert(visits).values([
					{
						id: VISIT_CASE_1,
						organizationId: ORG_A,
						patientId: PATIENT_DISPUTE_A,
						status: "signed",
						diagnosis: "K02.1 Кариес дентина 1.6, 1.7",
						treatmentPlan: "Реставрация контактных поверхностей и коррекция десны",
					},
					{
						id: VISIT_CASE_2,
						organizationId: ORG_A,
						patientId: PATIENT_DISPUTE_A,
						status: "signed",
						diagnosis: "K02.1 Кариес дентина 2.6",
						treatmentPlan: "Пломбирование 2.6",
					},
					{
						id: VISIT_CLEAN_1,
						organizationId: ORG_A,
						patientId: PATIENT_CLEAN_A,
						status: "signed",
						diagnosis: "K02.1 Кариес дентина 3.6",
					},
				])
					.onConflictDoNothing();

				await tx.insert(visitDiaries).values([
					{
						organizationId: ORG_A,
						visitId: VISIT_CASE_1,
						patientId: PATIENT_DISPUTE_A,
						doctorId: DOCTOR_SPEAKER_A,
						complaint: "Застревание пищи между 1.6 и 1.7",
						statusLocalis: "Глубокая кариозная полость на 1.6, ИРОПЗ 0.55",
						diagnosisIcd10: "K02.1",
						diagnosisTooth: "16",
						treatmentDescription: "Реставрация 1.6, 1.7 с коррекцией десневого края",
						content: "ИРОПЗ 0.55. Восстановление пломбой без протезирования.",
					},
					{
						organizationId: ORG_A,
						visitId: VISIT_CLEAN_1,
						patientId: PATIENT_CLEAN_A,
						doctorId: DOCTOR_EXPERT_A,
						complaint: "Кратковременная боль от холодного на 3.6",
						statusLocalis: "Кариозная полость 3.6, ИРОПЗ 0.3",
						diagnosisIcd10: "K02.1",
						diagnosisTooth: "36",
						instrumentTrayBarcode: "TRAY-CLEAN-36",
						treatmentDescription:
							"Выполнено пломбирование. Даны рекомендации по гигиене и срокам адаптации.",
						content: "Рекомендации выданы пациенту.",
					},
				]);

				await tx.insert(sterilizationLogs).values({
					organizationId: ORG_A,
					barcode: "TRAY-CLEAN-36",
					deviceName: "Автоклав Melag",
					cycleNumber: 7,
					status: "passed",
					passedIndicator: true,
					operatorId: DOCTOR_EXPERT_A,
				});

				await tx.insert(patientInvoices).values([
					{
						id: INVOICE_TARGET_A,
						organizationId: ORG_A,
						patientId: PATIENT_DISPUTE_A,
						visitId: VISIT_CASE_1,
						totalPriceKopecks: 1_500_000n,
						status: "paid",
					},
					{
						id: INVOICE_OTHER_A,
						organizationId: ORG_A,
						patientId: PATIENT_DISPUTE_A,
						visitId: VISIT_CASE_2,
						totalPriceKopecks: 1_717_000n,
						status: "paid",
					},
				])
					.onConflictDoNothing();

				await tx.insert(treatmentItems).values([
					{
						organizationId: ORG_A,
						patientId: PATIENT_DISPUTE_A,
						visitId: VISIT_CASE_1,
						invoiceId: INVOICE_TARGET_A,
						toothCode: "16",
						title: "Реставрация зуба 1.6",
						priceKopecks: 900_000n,
						unitPriceKopecks: 900_000n,
						status: "completed",
					},
					{
						organizationId: ORG_A,
						patientId: PATIENT_DISPUTE_A,
						visitId: VISIT_CASE_1,
						invoiceId: INVOICE_TARGET_A,
						toothCode: "17",
						title: "Реставрация зуба 1.7",
						priceKopecks: 600_000n,
						unitPriceKopecks: 600_000n,
						status: "completed",
					},
					{
						organizationId: ORG_A,
						patientId: PATIENT_DISPUTE_A,
						visitId: VISIT_CASE_2,
						invoiceId: INVOICE_OTHER_A,
						toothCode: "26",
						title: "Лечение кариеса 2.6 (ДМС)",
						priceKopecks: 1_717_000n,
						unitPriceKopecks: 1_717_000n,
						status: "completed",
					},
				]);

				await tx.insert(payments).values([
					{
						organizationId: ORG_A,
						patientId: PATIENT_DISPUTE_A,
						visitId: VISIT_CASE_1,
						invoiceId: INVOICE_TARGET_A,
						amountKopecks: 1_500_000n,
						method: "card",
						status: "paid",
					},
					{
						organizationId: ORG_A,
						patientId: PATIENT_DISPUTE_A,
						visitId: VISIT_CASE_2,
						invoiceId: INVOICE_OTHER_A,
						amountKopecks: 1_717_000n,
						method: "insurance",
						status: "paid",
					},
				]);

				await tx.insert(imagingStudies).values({
					organizationId: ORG_A,
					patientId: PATIENT_DISPUTE_A,
					visitId: VISIT_CASE_1,
					doctorId: DOCTOR_SPEAKER_A,
					kind: "periapical",
					title: "Прицельный снимок 1.6-1.7",
					toothCode: "16",
					capturedAt: new Date(),
					sourceKind: "sensor_bridge",
					sourceName: "Visiograph",
				});

				// Данные для чистого пациента (с подписанным ИДС #808, лотком #801, фотопротоколом, снимком)
				await tx.insert(generatedDocuments).values({
					organizationId: ORG_A,
					patientId: PATIENT_CLEAN_A,
					visitId: VISIT_CLEAN_1,
					kind: "informed_consent",
					status: "issued",
					title: "ИДС на терапевтическое лечение",
					signatureSvg: "<svg><path d='M0 0'/></svg>",
					issuedSnapshotSha256: "b".repeat(64),
					issuedAt: new Date(),
				});
				await tx.insert(visitExaminationPhotoLinks).values({
					organizationId: ORG_A,
					visitId: VISIT_CLEAN_1,
					patientId: PATIENT_CLEAN_A,
					photoUrl: "/uploads/photo-clean-before.jpg",
					caption: "Фотопротокол ДО",
				});
				await tx.insert(imagingStudies).values({
					organizationId: ORG_A,
					patientId: PATIENT_CLEAN_A,
					visitId: VISIT_CLEAN_1,
					doctorId: DOCTOR_EXPERT_A,
					kind: "periapical",
					title: "Прицельный снимок 3.6",
					toothCode: "36",
					capturedAt: new Date(),
					sourceKind: "sensor_bridge",
					sourceName: "Visiograph",
				});
			});

			await withFixtureTenant(ORG_B, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: ORG_B, name: "ООО «Стоматология Б»" })
					.onConflictDoNothing();
				await tx.insert(users).values({
					id: DOCTOR_B,
					organizationId: ORG_B,
					role: "head_doctor",
					fullName: "Врач Организации Б",
					isActive: true,
				})
					.onConflictDoNothing();
			});

			const secret = authTokenSecret();
			const tokenA = signToken(
				{
					organizationId: ORG_A,
					userId: DOCTOR_CHAIR_A,
					role: "head_doctor",
					email: "chair-w40-a@dente.local",
				},
				secret,
				3600,
			);
			const tokenB = signToken(
				{
					organizationId: ORG_B,
					userId: DOCTOR_B,
					role: "head_doctor",
					email: "chair-w40-b@dente.local",
				},
				secret,
				3600,
			);

			app = await createTenantTestApp();
			await app.register(registerPatientReclamationRoutes);
			await app.register(registerMedLegalRoutes);
			await app.ready();

			staffHeadersA = { authorization: `Bearer ${tokenA}` };
			staffHeadersB = { authorization: `Bearer ${tokenB}` };
		} catch (err) {
			if (isDatabaseUnavailable(err)) {
				throw new Error("PostgreSQL 18 must be reachable for W40 Pre-DDL suite");
			}
			throw err;
		}
	});

	after(async () => {
		if (app) {
			await app.close();
		}
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("1. Enforces Order 502n quorum (blocks speaker from voting with 409 + 0 DB writes), splits payment sources (card vs DMS + #804), checks #808/#801/#804 across all 8 profiles, and issues sequential protocol numbers", async () => {
		const recRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_DISPUTE_A}/reclamations`,
			headers: staffHeadersA,
			payload: {
				doctorId: DOCTOR_SPEAKER_A,
				toothNumber: 16,
				complicationDetails:
					"Претензия по терапевтическому лечению 1.6-1.7 с требованием возврата 32 170 ₽ и выписки карты.",
				proposedAction: "Разбор на врачебной комиссии",
			},
		});
		assert.equal(recRes.statusCode, 201, recRes.body);
		const reclamationId = recRes.json().id as string;

		// 1a. Попытка включить докладчика в состав 3 голосующих -> 409 Conflict QUORUM_CONFLICT_SPEAKER_CANNOT_VOTE и 0 записей в БД
		const badQuorumRes = await app.inject({
			method: "POST",
			url: `/api/medlegal/reclamations/${reclamationId}/vkk-protocol`,
			headers: staffHeadersA,
			payload: {
				domainId: "therapy_endo",
				disputeBasis: "quality_claim",
				targetTeeth: ["1.6", "1.7"],
				claimedAmountKopecks: 3_217_000,
				requestedEmkExtract: true,
				speakerDoctorId: DOCTOR_SPEAKER_A,
				speakerDoctorName: "Андреев Илья Сергеевич",
				icd10Codes: ["K02.1"],
				commissionMembers: [
					{ name: "Смирнова Наталья Викторовна", roleInCommission: "chair", doctorId: DOCTOR_CHAIR_A },
					{ name: "Кузнецов Олег Андреевич", roleInCommission: "member", doctorId: DOCTOR_EXPERT_A },
					{ name: "Андреев Илья Сергеевич", roleInCommission: "member", doctorId: DOCTOR_SPEAKER_A },
				],
			},
		});
		assert.equal(badQuorumRes.statusCode, 409, badQuorumRes.body);
		assert.equal(badQuorumRes.json().error, "QUORUM_CONFLICT_SPEAKER_CANNOT_VOTE");

		const docsAfterConflict = await withFixtureTenant(ORG_A, async (tx) =>
			tx
				.select({ id: generatedDocuments.id, payloadJson: generatedDocuments.payloadJson })
				.from(generatedDocuments)
				.where(
					and(
						eq(generatedDocuments.organizationId, ORG_A),
						eq(generatedDocuments.patientId, PATIENT_DISPUTE_A),
					),
				),
		);
		assert.equal(
			docsAfterConflict.filter((d) => d.payloadJson?.includes("vkk_protocol_502n")).length,
			0,
		);

		// Дубликат голосующего в составе 3 членов уменьшает реальный кворум < 3 -> 400 VKK_QUORUM_INSUFFICIENT
		const dupQuorumRes = await app.inject({
			method: "POST",
			url: `/api/medlegal/reclamations/${reclamationId}/vkk-protocol`,
			headers: staffHeadersA,
			payload: {
				domainId: "therapy_endo",
				disputeBasis: "quality_claim",
				targetTeeth: ["1.6"],
				commissionMembers: [
					{ name: "Смирнова Наталья Викторовна", roleInCommission: "chair", doctorId: DOCTOR_CHAIR_A },
					{ name: "Смирнова Наталья Викторовна", roleInCommission: "deputy", doctorId: DOCTOR_CHAIR_A },
					{ name: "Кузнецов Олег Андреевич", roleInCommission: "secretary", doctorId: DOCTOR_EXPERT_A },
				],
			},
		});
		assert.equal(dupQuorumRes.statusCode, 400, dupQuorumRes.body);
		assert.equal(dupQuorumRes.json().error, "VKK_QUORUM_INSUFFICIENT");

		// 1b. Валидный кворум: проверка сверки 32 170 ₽ (15 000 ₽ карта по 1.6-1.7 + 17 170 ₽ ДМС по 2.6) и Risk-Preflight
		const goodVkkRes = await app.inject({
			method: "POST",
			url: `/api/medlegal/reclamations/${reclamationId}/vkk-protocol`,
			headers: staffHeadersA,
			payload: {
				domainId: "therapy_endo",
				disputeBasis: "quality_claim",
				targetTeeth: ["1.6", "1.7"],
				claimedAmountKopecks: 3_217_000,
				requestedEmkExtract: true,
				speakerDoctorId: DOCTOR_SPEAKER_A,
				speakerDoctorName: "Андреев Илья Сергеевич",
				icd10Codes: ["K02.1", "K05.1"],
				commissionMembers: [
					{ name: "Смирнова Наталья Викторовна", roleInCommission: "chair", doctorId: DOCTOR_CHAIR_A },
					{ name: "Кузнецов Олег Андреевич", roleInCommission: "member", doctorId: DOCTOR_EXPERT_A },
					{ name: "Соколова Елена Ивановна", roleInCommission: "secretary" },
				],
			},
		});
		assert.equal(goodVkkRes.statusCode, 200, goodVkkRes.body);
		const body = goodVkkRes.json();

		assert.equal(body.mode, "issued");
		assert.ok(typeof body.protocolNumber === "number" && body.protocolNumber >= 1);
		const firstProtocolNumber = body.protocolNumber as number;
		assert.equal(body.domainId, "therapy_endo");
		assert.equal(body.votingQuorumCount, 3);
		assert.equal(body.citationsValid, true);
		assert.ok(body.guidelines.some((g: { rubricatorId: string }) => g.rubricatorId === "1021_1"));

		// Финансовая сверка с разбивкой по методам оплаты (карта 15 000 ₽, ДМС 17 170 ₽ + запрет наличного возврата #804)
		assert.equal(body.financialComparison.claimedAmountKopecks, 3_217_000);
		assert.equal(body.financialComparison.paidForTargetTeethKopecks, 1_500_000);
		assert.equal(body.financialComparison.dmsPaidKopecks, 1_717_000);
		assert.equal(body.financialComparison.patientDirectPaidKopecks, 1_500_000);
		assert.equal(body.financialComparison.overclaimKopecks, 1_717_000);
		assert.equal(body.financialComparison.hasOverclaim, true);
		assert.equal(body.financialComparison.cashRefundProhibitedForCashless, true);
		assert.ok(
			body.financialComparison.warningsRu.some((w: string) => w.includes("ДМС")),
		);
		assert.ok(
			body.financialComparison.warningsRu.some((w: string) => w.includes("наличными")),
		);

		assert.equal(body.riskPreflight.recommendedStrategy, "settlement_or_rework");
		const defectCodes = body.riskPreflight.vulnerableDefects.map((d: { code: string }) => d.code);
		assert.ok(defectCodes.includes("MISSING_INFORMED_CONSENT"));
		assert.ok(defectCodes.includes("MISSING_PHOTO_PROTOCOL"));
		assert.ok(defectCodes.includes("IROPZ_PROSTHETIC_THRESHOLD"));
		assert.ok(defectCodes.includes("MISSING_STERILIZATION_LINK"));
		assert.ok(defectCodes.includes("MISSING_POST_VISIT_RECOMMENDATIONS"));

		// 1c. Проверка специализированных правил профилей (хирургия, пародонтология, ортодонтия ст.32, передача другому врачу)
		const surgeryPreflightRes = await app.inject({
			method: "POST",
			url: `/api/medlegal/reclamations/${reclamationId}/vkk-protocol`,
			headers: staffHeadersA,
			payload: {
				domainId: "surgery_implant",
				disputeBasis: "quality_claim",
				targetTeeth: ["1.6"],
				issueImmediately: false,
				commissionMembers: [
					{ name: "Смирнова Наталья Викторовна", roleInCommission: "chair", doctorId: DOCTOR_CHAIR_A },
					{ name: "Кузнецов Олег Андреевич", roleInCommission: "member", doctorId: DOCTOR_EXPERT_A },
					{ name: "Соколова Елена Ивановна", roleInCommission: "secretary" },
				],
			},
		});
		assert.equal(surgeryPreflightRes.statusCode, 200, surgeryPreflightRes.body);
		const surgeryDefects = surgeryPreflightRes
			.json()
			.riskPreflight.vulnerableDefects.map((d: { code: string }) => d.code);
		assert.ok(surgeryDefects.includes("MISSING_IMPLANT_UDI_PASSPORT"));
		assert.ok(surgeryDefects.includes("MISSING_IMPLANT_TORQUE_ISQ"));
		assert.ok(surgeryDefects.includes("MISSING_CBCT_PLANNING"));
		assert.equal(surgeryDefects.includes("IROPZ_PROSTHETIC_THRESHOLD"), false);

		const perioRes = await app.inject({
			method: "POST",
			url: `/api/medlegal/reclamations/${reclamationId}/vkk-protocol`,
			headers: staffHeadersA,
			payload: {
				domainId: "periodontology_laser_hygiene",
				disputeBasis: "quality_claim",
				targetTeeth: ["1.6"],
				issueImmediately: false,
				commissionMembers: [
					{ name: "Смирнова Наталья Викторовна", roleInCommission: "chair", doctorId: DOCTOR_CHAIR_A },
					{ name: "Кузнецов Олег Андреевич", roleInCommission: "member", doctorId: DOCTOR_EXPERT_A },
					{ name: "Соколова Елена Ивановна", roleInCommission: "secretary" },
				],
			},
		});
		assert.equal(perioRes.statusCode, 200, perioRes.body);
		const perioDefects = perioRes
			.json()
			.riskPreflight.vulnerableDefects.map((d: { code: string }) => d.code);
		assert.ok(perioDefects.includes("MISSING_PERIODONTAL_SOFT_TISSUE_PROOF"));

		const handoverRes = await app.inject({
			method: "POST",
			url: `/api/medlegal/reclamations/${reclamationId}/vkk-protocol`,
			headers: staffHeadersA,
			payload: {
				domainId: "patient_refusal_noshow",
				disputeBasis: "doctor_handover",
				issueImmediately: false,
				commissionMembers: [
					{ name: "Смирнова Наталья Викторовна", roleInCommission: "chair", doctorId: DOCTOR_CHAIR_A },
					{ name: "Кузнецов Олег Андреевич", roleInCommission: "member", doctorId: DOCTOR_EXPERT_A },
					{ name: "Соколова Елена Ивановна", roleInCommission: "secretary" },
				],
			},
		});
		assert.equal(handoverRes.statusCode, 200, handoverRes.body);
		const handoverDefects = handoverRes
			.json()
			.riskPreflight.vulnerableDefects.map((d: { code: string }) => d.code);
		assert.ok(handoverDefects.includes("MISSING_DOCTOR_HANDOVER_RECORD"));

		const orthoArt32Res = await app.inject({
			method: "POST",
			url: `/api/medlegal/reclamations/${reclamationId}/vkk-protocol`,
			headers: staffHeadersA,
			payload: {
				domainId: "orthodontics_art32",
				disputeBasis: "art32_cancellation",
				issueImmediately: false,
				commissionMembers: [
					{ name: "Смирнова Наталья Викторовна", roleInCommission: "chair", doctorId: DOCTOR_CHAIR_A },
					{ name: "Кузнецов Олег Андреевич", roleInCommission: "member", doctorId: DOCTOR_EXPERT_A },
					{ name: "Соколова Елена Ивановна", roleInCommission: "secretary" },
				],
			},
		});
		assert.equal(orthoArt32Res.statusCode, 200, orthoArt32Res.body);
		assert.equal(
			orthoArt32Res.json().riskPreflight.recommendedStrategy,
			"art32_incurred_settlement",
		);

		// 152-ФЗ DLP-скраббер скрыл ФИО пациентки в scrubbedAiSummary
		assert.equal(body.scrubbedAiSummary.includes("Петрова Марина Васильевна"), false);
		assert.ok(body.dlpMaskedCount > 0);

		// Второй выпуск протокола для чистого пациента -> сквозной номер 2 и чистый префлайт
		const recCleanRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_CLEAN_A}/reclamations`,
			headers: staffHeadersA,
			payload: {
				doctorId: DOCTOR_EXPERT_A,
				toothNumber: 36,
				complicationDetails: "Жалоба на кратковременную чувствительность после пломбирования 3.6",
			},
		});
		assert.equal(recCleanRes.statusCode, 201);
		const cleanRecId = recCleanRes.json().id as string;

		const cleanVkkRes = await app.inject({
			method: "POST",
			url: `/api/medlegal/reclamations/${cleanRecId}/vkk-protocol`,
			headers: staffHeadersA,
			payload: {
				domainId: "therapy_endo",
				disputeBasis: "quality_claim",
				targetTeeth: ["3.6"],
				claimedAmountKopecks: 0,
				speakerDoctorId: DOCTOR_EXPERT_A,
				icd10Codes: ["K02.1"],
				commissionMembers: [
					{ name: "Смирнова Наталья Викторовна", roleInCommission: "chair", doctorId: DOCTOR_CHAIR_A },
					{ name: "Андреев Илья Сергеевич", roleInCommission: "deputy" },
					{ name: "Соколова Елена Ивановна", roleInCommission: "secretary" },
				],
			},
		});
		assert.equal(cleanVkkRes.statusCode, 200, cleanVkkRes.body);
		assert.equal(cleanVkkRes.json().protocolNumber, firstProtocolNumber + 1);
		assert.equal(cleanVkkRes.json().riskPreflight.recommendedStrategy, "defensible_position");
		assert.equal(cleanVkkRes.json().riskPreflight.vulnerableDefects.length, 0);

		// Cross-tenant FORCE RLS check (ORG_B не видит рекламацию ORG_A)
		const crossRes = await app.inject({
			method: "POST",
			url: `/api/medlegal/reclamations/${reclamationId}/vkk-protocol`,
			headers: staffHeadersB,
			payload: {
				targetTeeth: ["1.6"],
				icd10Codes: ["K02.1"],
				commissionMembers: [
					{ name: "Член 1", roleInCommission: "chair" },
					{ name: "Член 2", roleInCommission: "member" },
					{ name: "Член 3", roleInCommission: "secretary" },
				],
			},
		});
		assert.equal(crossRes.statusCode, 404);
	});

	it("2. Validates representative authority for 789n medical extract, issues extract within 30-day window, and fixes denial dead-end status (denied_awaiting_reaction + RPO + patientNoShowAct)", async () => {
		const recRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_DISPUTE_A}/reclamations`,
			headers: staffHeadersA,
			payload: {
				doctorId: DOCTOR_SPEAKER_A,
				toothNumber: 17,
				complicationDetails: "Запрос выписки медкарты и претензия по 1.7",
			},
		});
		assert.equal(recRes.statusCode, 201);
		const reclamationId = recRes.json().id as string;

		// Запрос представителем без реквизитов доверенности -> 400 REPRESENTATIVE_AUTHORITY_REQUIRED
		const missingAuthRes = await app.inject({
			method: "POST",
			url: `/api/medlegal/reclamations/${reclamationId}/medical-extract`,
			headers: staffHeadersA,
			payload: {
				requesterRole: "legal_representative",
				deliveryMethod: "hand_receipt",
			},
		});
		assert.equal(missingAuthRes.statusCode, 400, missingAuthRes.body);
		assert.equal(missingAuthRes.json().error, "REPRESENTATIVE_AUTHORITY_REQUIRED");

		// Выдача выписки ЭМК (Приказ № 789н, 30 дней) с подтверждённой доверенностью
		const extractRes = await app.inject({
			method: "POST",
			url: `/api/medlegal/reclamations/${reclamationId}/medical-extract`,
			headers: staffHeadersA,
			payload: {
				includeImagingLinks: true,
				requesterRole: "legal_representative",
				deliveryMethod: "registered_mail",
				recipientRepresentative: "Петров Иван Алексеевич",
				representativeDocumentRef: "Доверенность № 77 АБ 1234567 от 01.12.2026",
				rpoTrackingNumber: "80081234567890",
			},
		});
		assert.equal(extractRes.statusCode, 200, extractRes.body);
		const extractBody = extractRes.json();
		assert.equal(extractBody.document.kind, "medical_record_extract");
		assert.match(extractBody.extractSha256, /^[0-9a-f]{64}$/);
		assert.ok(extractBody.visitsCount >= 2);
		assert.ok(extractBody.imagingLinks.length >= 1);
		assert.equal(extractBody.tripleDeadlines.emkExtract30d.requested, true);
		assert.ok(extractBody.tripleDeadlines.emkExtract30d.issuedAtIso);

		// Отказ по претензии больше НЕ ставит status = "resolved"! Ставит "denied_awaiting_reaction" + фиксирует акт неявки + РПО
		const denialRes = await app.inject({
			method: "POST",
			url: `/api/medlegal/reclamations/${reclamationId}/formal-response`,
			headers: staffHeadersA,
			payload: {
				decision: "denied",
				domainId: "therapy_endo",
				disputeBasis: "quality_claim",
				responseText:
					"Пациент не явился на очный осмотр ВК; по данным ЭМК нарушения протокола лечения не установлено.",
				refundApprovedKopecks: 0,
				reworkOffered: false,
				sendChannel: "paper_print",
				patientNoShowAct: true,
				rpoTrackingNumber: "80081234567899",
			},
		});
		assert.equal(denialRes.statusCode, 200, denialRes.body);
		const denialBody = denialRes.json();
		assert.equal(denialBody.reclamation.status, "denied_awaiting_reaction");
		assert.equal(denialBody.reclamation.resolvedAt, null);
		assert.equal(denialBody.outcomeStatus, "denied_awaiting_reaction");
		assert.equal(denialBody.patientNoShowAct, true);
		assert.equal(denialBody.rpoTrackingNumber, "80081234567899");

		// Пост-отказная эскалация в надзорный орган
		const escalatedRes = await app.inject({
			method: "POST",
			url: `/api/medlegal/reclamations/${reclamationId}/formal-response`,
			headers: staffHeadersA,
			payload: {
				decision: "denied",
				outcomeStatus: "escalated_regulator",
				responseText: "Направлен комплект документов по запросу надзорного органа с описью.",
				rpoTrackingNumber: "80081234567901",
			},
		});
		assert.equal(escalatedRes.statusCode, 200, escalatedRes.body);
		assert.equal(escalatedRes.json().reclamation.status, "escalated_regulator");

		// Проверяем аудит-лог в PG18 на наличие события акта неявки и выдачи выписки
		const audits = await withFixtureTenant(ORG_A, async (tx) =>
			tx
				.select({ action: auditEvents.action })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_A),
						eq(auditEvents.entityId, reclamationId),
					),
				),
		);
		const actions = audits.map((a) => a.action);
		assert.ok(actions.includes("reclamation.medical_extract_issued"));
		assert.ok(actions.includes("reclamation.patient_no_show_act_recorded"));
		assert.ok(actions.includes("reclamation.formal_response_issued"));
	});

	it("3. Shared matrix: all 8 DISPUTE_DOMAIN_PROFILES, 152-FZ DLP scrubber, Clinical Guidelines anti-hallucination validator (with Cyrillic/Latin homoglyphs) & Triple statutory timer", () => {
		assert.equal(Object.keys(DISPUTE_DOMAIN_PROFILES).length, 8);
		assert.equal(DISPUTE_DOMAIN_PROFILES.emk_extract_only.requiresZozpp10dTimer, false);
		assert.equal(DISPUTE_DOMAIN_PROFILES.emk_extract_only.requiresEmk30dTimerByDefault, true);
		assert.ok(DISPUTE_DOMAIN_PROFILES.pediatric_dentistry.requiredEvidenceChecks.includes("legal_guardian_age_regime"));
		assert.ok(DISPUTE_DOMAIN_PROFILES.periodontology_laser_hygiene.requiredEvidenceChecks.includes("periodontal_soft_tissue_healing"));

		// 3a. 152-ФЗ DLP scrubber masks passport, SNILS, bank card, medical card, 20-digit bank account, BIK, phone, birthDate, FIO
		const rawDraft =
			"Пациент: Петрова Марина Васильевна, д.р. 14.07.1988, паспорт 4510 123456, СНИЛС 123-456-789 01, тел. 8 (900) 111-22-33, карта №4082, р/сч 40817810000001234567 в банке БИК 044525225 просит возврат 32170 руб.";
		const scrubbed = scrubMedLegalPiiForAi(rawDraft, {
			knownNames: ["Петрова Марина Васильевна"],
			patientBirthDate: "1988-07-14",
		});
		assert.equal(scrubbed.scrubbedText.includes("Петрова"), false);
		assert.equal(scrubbed.scrubbedText.includes("4510 123456"), false);
		assert.equal(scrubbed.scrubbedText.includes("123-456-789 01"), false);
		assert.equal(scrubbed.scrubbedText.includes("4082"), false);
		assert.equal(scrubbed.scrubbedText.includes("40817810000001234567"), false);
		assert.equal(scrubbed.scrubbedText.includes("044525225"), false);
		assert.equal(scrubbed.scrubbedText.includes("14.07.1988"), false);
		assert.ok(scrubbed.scrubbedText.includes("[ПАСПОРТ_СКРЫТ]"));
		assert.ok(scrubbed.scrubbedText.includes("[СНИЛС_СКРЫТ]"));
		assert.ok(scrubbed.scrubbedText.includes("[МЕДКАРТА_СКРЫТА]"));
		assert.ok(scrubbed.scrubbedText.includes("[РС_СКРЫТ]"));
		assert.ok(scrubbed.scrubbedText.includes("[БИК_СКРЫТ]"));

		// 3b. Anti-hallucination KR verification (включая омоглиф кириллической «К» в коде МКБ-10)
		const validKr = verifyClinicalGuidelineCitations(
			"Лечение проведено согласно КР ID 1021_1, утв. 22.01.2026 и Приказу МЗ РФ № 502н.",
			["К02.1"],
		);
		assert.equal(validKr.valid, true);
		assert.ok(validKr.matchedGuidelineIds.includes("kr-mz-caries-adult-1021_1"));

		const hallucinatedKr = verifyClinicalGuidelineCitations(
			"Согласно КР ID 9999_8 от 15.05.2025 и Приказу МЗ РФ № 998н.",
			["K02.1"],
		);
		assert.equal(hallucinatedKr.valid, false);
		assert.ok(hallucinatedKr.issues.some((i) => i.code === "UNKNOWN_REGULATORY_CITATION"));

		// 3c. Triple statutory timer boundary checks (10d ZoZPP disabled for extract-only vs enabled for claim)
		const receivedAt = new Date("2026-12-01T10:00:00.000Z");
		const atDay8 = new Date("2026-12-09T10:00:00.000Z");
		const timerClaim = computeReclamationDeadlines({
			receivedAt,
			emkExtractRequested: true,
			hasMonetaryOrWarrantyClaim: true,
			now: atDay8,
		});
		assert.equal(timerClaim.zozpp10d.applicable, true);
		assert.equal(timerClaim.zozpp10d.daysRemaining, 2);
		assert.equal(timerClaim.zozpp10d.isUrgent, true);
		assert.equal(timerClaim.vkkRecommended.isOverdue, true);
		assert.equal(timerClaim.emkExtract30d.daysRemaining, 22);

		const timerExtractOnly = computeReclamationDeadlines({
			receivedAt,
			emkExtractRequested: true,
			hasMonetaryOrWarrantyClaim: false,
			now: atDay8,
		});
		assert.equal(timerExtractOnly.zozpp10d.applicable, false);
		assert.equal(timerExtractOnly.zozpp10d.isOverdue, false);
		assert.equal(timerExtractOnly.emkExtract30d.daysRemaining, 22);
	});

	it("4. Enforces art. 13 323-FZ medical secrecy & 152-FZ PII scrubbing on public review responses (422 rejectOnViolation + auto-masking + compliant neutral template)", async () => {
		const recRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_DISPUTE_A}/reclamations`,
			headers: staffHeadersA,
			payload: {
				doctorId: DOCTOR_SPEAKER_A,
				toothNumber: 16,
				complicationDetails: "Публичный отзыв на агрегаторе с требованием ответа клиники.",
				proposedAction: "Подготовка безопасного ответа на отзыв",
			},
		});
		assert.equal(recRes.statusCode, 201);
		const reclamationId = String(recRes.json().id);

		const leakyDraft =
			"Уважаемая Ксения Игоревна, 03.12 вам лечили 1.6 и 1.7 (К02.1), сумма 32 170 ₽, карта №4082, звонили вам на 8 (916) 555-00-11, ждём после гингивэктомии (Петрова Марина, СНИЛС 123-456-789 01).";

		const rejectRes = await app.inject({
			method: "POST",
			url: `/api/medlegal/reclamations/${reclamationId}/public-review-reply`,
			headers: staffHeadersA,
			payload: {
				platform: "prodoctorov",
				draftText: leakyDraft,
				rejectOnViolation: true,
			},
		});
		assert.equal(rejectRes.statusCode, 422);
		assert.equal(rejectRes.json().error, "PUBLIC_REVIEW_SECRECY_VIOLATION");

		const scrubRes = await app.inject({
			method: "POST",
			url: `/api/medlegal/reclamations/${reclamationId}/public-review-reply`,
			headers: staffHeadersA,
			payload: {
				platform: "prodoctorov",
				draftText: leakyDraft,
				clinicContactChannel: "почту службы качества",
				rejectOnViolation: false,
			},
		});
		assert.equal(scrubRes.statusCode, 200, scrubRes.body);
		const body = scrubRes.json();
		assert.equal(body.isCompliant, false);
		assert.ok(body.piiMaskedCount >= 4);
		assert.ok(body.secrecyViolationCount >= 5);
		assert.equal(body.scrubbedText.includes("Ксения"), false);
		assert.equal(body.scrubbedText.includes("Игоревна"), false);
		assert.equal(body.scrubbedText.includes("Петрова"), false);
		assert.equal(body.scrubbedText.includes("03.12"), false);
		assert.equal(body.scrubbedText.includes("1.6"), false);
		assert.equal(body.scrubbedText.includes("1.7"), false);
		assert.equal(body.scrubbedText.includes("К02.1"), false);
		assert.equal(body.scrubbedText.includes("32 170"), false);
		assert.equal(body.scrubbedText.includes("4082"), false);
		assert.equal(body.scrubbedText.includes("555-00-11"), false);
		assert.equal(body.scrubbedText.includes("123-456-789 01"), false);
		assert.equal(body.scrubbedText.includes("гингивэктомии"), false);

		const safeTemplate = buildSafePublicReviewReplyDraft({
			platform: "yandex_maps",
			clinicContactChannel: "почту службы качества",
		});
		const cleanCheck = scrubPublicReviewResponse(safeTemplate, {
			knownNames: ["Петрова Марина Васильевна"],
			patientBirthDate: "1988-07-14",
		});
		assert.equal(cleanCheck.isCompliant, true);
		assert.equal(cleanCheck.violations.length, 0);

		const cleanRes = await app.inject({
			method: "POST",
			url: `/api/medlegal/reclamations/${reclamationId}/public-review-reply`,
			headers: staffHeadersA,
			payload: {
				platform: "yandex_maps",
				draftText: safeTemplate,
				rejectOnViolation: true,
			},
		});
		assert.equal(cleanRes.statusCode, 200, cleanRes.body);
		assert.equal(cleanRes.json().isCompliant, true);
		assert.equal(cleanRes.json().piiMaskedCount, 0);
		assert.equal(cleanRes.json().secrecyViolationCount, 0);
	});
});
