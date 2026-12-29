import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7, sha256Hex } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantWriteCtx } from "../db/rls.js";
import {
	bankStatements,
	bankStatementTransactions,
	clinics,
	dmsBillingRegistries,
	dmsGuaranteeLetters,
	dmsRegistryItems,
	insuranceContracts,
	organizations,
	organizationSubscriptions,
	patientInvoices,
	patients,
	serviceCatalogItems,
	treatmentItems,
	users,
	visits,
} from "../db/schema.js";
import { registerCashboxRoutes } from "../routes/cashbox.js";
import { registerDiaryRoutes } from "../routes/diary.js";
import { registerInsuranceRoutes } from "../routes/insurance.js";
import { registerLicensingRoutes } from "../routes/licensingRoutes.js";
import { authTokenSecret } from "../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { signOfflineLicenseCertificate } from "../services/licensing/index.js";
import { signToken } from "../utils/cryptoHelper.js";
import { withTxLocalRlsTesterRole } from "./support/rlsTesterRole.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "./support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "./support/tenantTestApp.js";

const ORG_A_ID = fixtureUuid("waveB8DmsAndLicensing", 1);
const ORG_B_ID = fixtureUuid("waveB8DmsAndLicensing", 2);
const CLINIC_A_ID = fixtureUuid("waveB8DmsAndLicensing", 3);
const USER_A_ID = fixtureUuid("waveB8DmsAndLicensing", 10);
const USER_B_ID = fixtureUuid("waveB8DmsAndLicensing", 20);
const PATIENT_A_ID = fixtureUuid("waveB8DmsAndLicensing", 30);
const VISIT_A_ID = fixtureUuid("waveB8DmsAndLicensing", 40);
const CONTRACT_A_ID = fixtureUuid("waveB8DmsAndLicensing", 50);
const LETTER_A_ID = fixtureUuid("waveB8DmsAndLicensing", 51);
const SERVICE_A1_ID = fixtureUuid("waveB8DmsAndLicensing", 60);
const SERVICE_A2_ID = fixtureUuid("waveB8DmsAndLicensing", 61);
const TREATMENT_A1_ID = fixtureUuid("waveB8DmsAndLicensing", 70);
const TREATMENT_A2_ID = fixtureUuid("waveB8DmsAndLicensing", 71);
const INVOICE_A_ID = fixtureUuid("waveB8DmsAndLicensing", 80);
const BANK_STMT_A_ID = fixtureUuid("waveB8DmsAndLicensing", 90);
const BANK_TX_IN_A_ID = fixtureUuid("waveB8DmsAndLicensing", 91);
const BANK_TX_OUT_A_ID = fixtureUuid("waveB8DmsAndLicensing", 92);

function isRecord(val: unknown): val is Record<string, unknown> {
	return val !== null && typeof val === "object" && !Array.isArray(val);
}

function parseJsonObject(payload: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(payload);
	assert.ok(isRecord(parsed), "Expected JSON object response");
	return parsed;
}

function getRecord(
	obj: Record<string, unknown>,
	key: string,
): Record<string, unknown> {
	const val = obj[key];
	assert.ok(isRecord(val), `Expected object property "${key}"`);
	return val;
}

function getArray(obj: Record<string, unknown>, key: string): unknown[] {
	const val = obj[key];
	assert.ok(Array.isArray(val), `Expected array property "${key}"`);
	return val;
}

async function createHeaders(
	orgId: string,
	userId: string,
	role = "owner",
): Promise<Record<string, string>> {
	const secret = authTokenSecret();
	const session = await withTenantWriteCtx(orgId, (tx) =>
		issueStaffSession({
			organizationId: orgId,
			user: {
				id: userId,
				fullName: "Врач Тестовый В8",
				role,
			},
			tx,
		}),
	);
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: orgId }, secret, 3600),
		[STAFF_TOKEN_HEADER]: session.staffToken,
	};
}

async function seedClinicOrg(orgId: string, userId: string): Promise<void> {
	await withTenantWriteCtx(orgId, async (tx) => {
		await tx
			.insert(organizations)
			.values({
				id: orgId,
				name: `ООО Стоматология B8 (${orgId.slice(0, 6)})`,
				loginId: `b8-org-${orgId.slice(0, 8)}`,
				passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
				inn: "7701984210",
				kpp: "770101001",
				ogrn: "1157746890123",
				legalAddress: "г. Москва, ул. Сретенка, д. 10",
				medicalLicenseNumber: "ЛО-77-01-019842",
				signatoryName: "Иванов И.И.",
			})
			.onConflictDoNothing();

		await tx
			.insert(users)
			.values({
				id: userId,
				organizationId: orgId,
				fullName: "Врач Тестовый В8",
				role: "owner",
				isActive: true,
			})
			.onConflictDoNothing();

		if (orgId === ORG_A_ID) {
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_A_ID,
					organizationId: orgId,
					name: "Филиал B8",
					timezone: "Europe/Moscow",
					address: "г. Москва, ул. Сретенка, д. 10",
					phone: "+74951112233",
				})
				.onConflictDoNothing();

			await tx
				.insert(patients)
				.values({
					id: PATIENT_A_ID,
					organizationId: orgId,
					fullName: "Соколов Дмитрий Петрович",
					birthDate: "1988-03-14",
					phone: "+79005551122",
					administrativeProfile: {
						insurancePolicyNumber: "SOGAZ-2026-001",
						gender: "male",
					},
				})
				.onConflictDoNothing();

			await tx
				.insert(visits)
				.values({
					id: VISIT_A_ID,
					organizationId: orgId,
					patientId: PATIENT_A_ID,
					diagnosis: "K02.1 Кариес дентина",
					status: "signed",
					signedAt: new Date("2026-11-15T10:00:00Z"),
				})
				.onConflictDoNothing();

			await tx
				.insert(insuranceContracts)
				.values({
					id: CONTRACT_A_ID,
					organizationId: orgId,
					companyName: "АО «СОГАЗ»",
					policyNumberMask: "SOGAZ-*",
					coverageTherapyPct: 100,
					annualLimitKopecks: 15_000_000n,
					patientFranchisePct: 10,
					isActive: true,
				})
				.onConflictDoNothing();

			await tx
				.insert(dmsGuaranteeLetters)
				.values({
					id: LETTER_A_ID,
					organizationId: orgId,
					contractId: CONTRACT_A_ID,
					patientId: PATIENT_A_ID,
					patientFullName: "Соколов Дмитрий Петрович",
					policyNumber: "SOGAZ-2026-001",
					insurerKey: "sogaz",
					insurerName: "АО «СОГАЗ»",
					letterNumber: "ГП-СОГАЗ-001",
					issueDate: "2026-11-01",
					validFrom: "2026-11-01",
					validUntil: "2026-12-31",
					maxCoverageKopecks: 5_000_000n,
					usedAmountKopecks: 0n,
					franchisePct: 10,
					franchiseType: "percent",
					status: "active",
				})
				.onConflictDoNothing();

			await tx
				.insert(serviceCatalogItems)
				.values([
					{
						id: SERVICE_A1_ID,
						organizationId: orgId,
						code: "TER-001",
						order804nCode: "A16.07.002.001",
						title: "Лечение глубокого кариеса зуба 16",
						category: "therapy",
						priceKopecks: 500_000n,
					},
					{
						id: SERVICE_A2_ID,
						organizationId: orgId,
						code: "HYG-001",
						order804nCode: "A16.07.051",
						title: "Профессиональная гигиена полости рта",
						category: "hygiene",
						priceKopecks: 400_000n,
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(treatmentItems)
				.values([
					{
						id: TREATMENT_A1_ID,
						organizationId: orgId,
						patientId: PATIENT_A_ID,
						visitId: VISIT_A_ID,
						serviceId: SERVICE_A1_ID,
						toothCode: "16",
						title: "Лечение глубокого кариеса зуба 16",
						quantity: "1",
						priceKopecks: 500_000n,
						unitPriceKopecks: 500_000n,
						discountKopecks: 0n,
						status: "completed",
						plannedDoctorUserId: userId,
					},
					{
						id: TREATMENT_A2_ID,
						organizationId: orgId,
						patientId: PATIENT_A_ID,
						visitId: VISIT_A_ID,
						serviceId: SERVICE_A2_ID,
						toothCode: null,
						title: "Профессиональная гигиена полости рта",
						quantity: "1",
						priceKopecks: 400_000n,
						unitPriceKopecks: 400_000n,
						discountKopecks: 0n,
						status: "completed",
						plannedDoctorUserId: userId,
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(patientInvoices)
				.values({
					id: INVOICE_A_ID,
					organizationId: orgId,
					patientId: PATIENT_A_ID,
					visitId: VISIT_A_ID,
					totalPriceKopecks: 500_000n,
					status: "issued",
				})
				.onConflictDoNothing();

			await tx
				.insert(bankStatements)
				.values({
					id: BANK_STMT_A_ID,
					organizationId: orgId,
					uploadedByUserId: userId,
					sourceFilename: "sogaz_nov_2026.txt",
					sourceHash: sha256Hex(`sogaz_nov_2026_${orgId}`),
					bankAccountNumber: "40702810000000001234",
					periodStart: "2026-11-01",
					periodEnd: "2026-11-30",
					totalIncomingKopecks: 660_000n,
					totalOutgoingKopecks: 50_000n,
					transactionCount: 2,
				})
				.onConflictDoNothing();

			// 660 000 коп. — точная сумма после вычета МЭЭ: (450 000 + 360 000) - 150 000 = 660 000 коп.
			await tx
				.insert(bankStatementTransactions)
				.values([
					{
						id: BANK_TX_IN_A_ID,
						organizationId: orgId,
						statementId: BANK_STMT_A_ID,
						txFingerprint: `fp-in-${orgId}`,
						documentNumber: "ПП-402",
						documentDate: "2026-11-28",
						direction: "incoming",
						amountKopecks: 660_000n,
						payerName: "АО «СОГАЗ»",
						payerInn: "7730040560",
						receiverName: "ООО Стоматология B8",
						paymentPurpose: "Оплата по реестру ДМС за ноябрь 2026",
						matchStatus: "unmatched",
					},
					{
						id: BANK_TX_OUT_A_ID,
						organizationId: orgId,
						statementId: BANK_STMT_A_ID,
						txFingerprint: `fp-out-${orgId}`,
						documentNumber: "ПП-403",
						documentDate: "2026-11-28",
						direction: "outgoing",
						amountKopecks: 50_000n,
						payerName: "ООО Стоматология B8",
						receiverName: "ООО Поставщик",
						paymentPurpose: "Оплата расходников",
						matchStatus: "unmatched",
					},
				])
				.onConflictDoNothing();
		}
	});
}

describe("Wave B8 — DmsClaimsRegistry (MEE + Bank Reconciliation) & LicensingService (Ed25519 + 14d Grace)", () => {
	const edKeyPair = generateKeyPairSync("ed25519");
	const publicKeyPem = edKeyPair.publicKey
		.export({ type: "spki", format: "pem" })
		.toString();
	const privateKeyPem = edKeyPair.privateKey
		.export({ type: "pkcs8", format: "pem" })
		.toString();
	const keyRingMap = new Map<string, string>([["b8-test-k1", publicKeyPem]]);
	let simulatedNow = new Date("2026-11-20T12:00:00.000Z");

	const CP_ADMIN_SECRET = "wave-b8-control-plane-secret-fixture-0123456789";
	const prevClinicalAdminSecret = process.env.DENTE_CLINICAL_ADMIN_SECRET;
	let app: FastifyInstance;
	let headersA: Record<string, string>;
	let headersB: Record<string, string>;

	before(async () => {
		process.env.DENTE_CLINICAL_ADMIN_SECRET = CP_ADMIN_SECRET;
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
		await seedClinicOrg(ORG_A_ID, USER_A_ID);
		await seedClinicOrg(ORG_B_ID, USER_B_ID);

		headersA = await createHeaders(ORG_A_ID, USER_A_ID, "owner");
		headersB = await createHeaders(ORG_B_ID, USER_B_ID, "owner");

		app = await createIdempotentTenantTestApp();
		await registerInsuranceRoutes(app);
		await registerLicensingRoutes(app, {
			publicKeysByKid: keyRingMap,
			nowProvider: () => simulatedNow,
		});
		await registerDiaryRoutes(app);
		await registerCashboxRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
		if (prevClinicalAdminSecret === undefined) {
			delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
		} else {
			process.env.DENTE_CLINICAL_ADMIN_SECRET = prevClinicalAdminSecret;
		}
	});

	it("1. DmsClaimsRegistry: full lifecycle (create -> idempotent items -> MEE defects -> bank reconciliation -> RLS isolation)", async () => {
		// 1.1 Создаём реестр счетов ДМС для СОГАЗ
		const createRes = await app.inject({
			method: "POST",
			url: "/api/insurance/dms-registries",
			headers: {
				...headersA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				clinicId: CLINIC_A_ID,
				contractId: CONTRACT_A_ID,
				insurerKey: "sogaz",
				insurerName: "АО «СОГАЗ»",
				insurerInn: "7730040560",
				registryNumber: "РЕЕСТР-B8-2026-11",
				periodStart: "2026-11-01",
				periodEnd: "2026-11-30",
			},
		});
		assert.equal(createRes.statusCode, 201, createRes.payload);
		const createJson = parseJsonObject(createRes.payload);
		const regObj = getRecord(createJson, "registry");
		const registryId = String(regObj.id);
		assert.equal(regObj.status, "draft");
		assert.equal(regObj.totalGrossKopecks, 0);

		// 1.2 Включаем 2 оказанные услуги по ГП с франшизой 10%:
		// 500 000 -> пациент 50 000, СМО 450 000; 400 000 -> пациент 40 000, СМО 360 000 (итого СМО = 810 000 коп.)
		const addRes = await app.inject({
			method: "POST",
			url: `/api/insurance/dms-registries/${registryId}/items`,
			headers: {
				...headersA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				treatmentItemIds: [TREATMENT_A1_ID, TREATMENT_A2_ID],
				guaranteeLetterId: LETTER_A_ID,
			},
		});
		assert.equal(addRes.statusCode, 200, addRes.payload);
		const addJson = parseJsonObject(addRes.payload);
		assert.equal(addJson.addedCount, 2);
		assert.equal(addJson.skippedDuplicateCount, 0);
		const addedItems = getArray(addJson, "items");
		assert.equal(addedItems.length, 2);

		const recAfterAdd = getRecord(addJson, "reconciliation");
		assert.equal(recAfterAdd.totalGrossKopecks, 900_000);
		assert.equal(recAfterAdd.totalPatientPaidKopecks, 90_000);
		assert.equal(recAfterAdd.totalInsurerClaimedKopecks, 810_000);
		assert.equal(recAfterAdd.totalInsurerAcceptedKopecks, 810_000);

		// 1.3 Повторное включение тех же treatmentItemIds с новым Idempotency-Key НЕ создаёт дублей
		const addDupRes = await app.inject({
			method: "POST",
			url: `/api/insurance/dms-registries/${registryId}/items`,
			headers: {
				...headersA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				treatmentItemIds: [TREATMENT_A1_ID, TREATMENT_A2_ID],
				guaranteeLetterId: LETTER_A_ID,
			},
		});
		assert.equal(addDupRes.statusCode, 200, addDupRes.payload);
		const addDupJson = parseJsonObject(addDupRes.payload);
		assert.equal(addDupJson.addedCount, 0);
		assert.equal(addDupJson.skippedDuplicateCount, 2);
		assert.equal(getArray(addDupJson, "items").length, 2);

		// 1.4 Отправляем реестр в страховую
		const submitRes = await app.inject({
			method: "POST",
			url: `/api/insurance/dms-registries/${registryId}/submit`,
			headers: {
				...headersA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {},
		});
		assert.equal(submitRes.statusCode, 200, submitRes.payload);
		assert.equal(getRecord(parseJsonObject(submitRes.payload), "registry").status, "submitted");

		// 1.5 Фиксируем дефектуру МЭЭ: по первой позиции 0 снятий (accepted), по второй — 150 000 коп. снятие (mee_partial)
		const firstItem = addedItems[0];
		const secondItem = addedItems[1];
		assert.ok(isRecord(firstItem) && isRecord(secondItem));
		const firstItemId = String(firstItem.id);
		const secondItemId = String(secondItem.id);

		// Негативный тест: нельзя снять по МЭЭ больше, чем предъявлено СМО
		const badMeeRes = await app.inject({
			method: "POST",
			url: `/api/insurance/dms-registries/${registryId}/mee-defects`,
			headers: {
				...headersA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				defects: [
					{
						itemId: secondItemId,
						meeDefectCode: "PRICE_MISMATCH",
						meeDefectReason: "Превышение тарифа",
						meeDeductedKopecks: 999_999,
					},
				],
			},
		});
		assert.equal(badMeeRes.statusCode, 400, badMeeRes.payload);
		assert.equal(parseJsonObject(badMeeRes.payload).error, "MeeDeductionExceedsClaim");

		const meeRes = await app.inject({
			method: "POST",
			url: `/api/insurance/dms-registries/${registryId}/mee-defects`,
			headers: {
				...headersA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				defects: [
					{
						itemId: firstItemId,
						meeDefectCode: "NONE",
						meeDefectReason: "Принято СМО в полном объёме",
						meeDeductedKopecks: 0,
					},
					{
						itemId: secondItemId,
						meeDefectCode: "PRICE_MISMATCH",
						meeDefectReason: "Тариф гигиены скорректирован по прейскуранту СМО",
						meeDeductedKopecks: 150_000,
					},
				],
			},
		});
		assert.equal(meeRes.statusCode, 200, meeRes.payload);
		const meeJson = parseJsonObject(meeRes.payload);
		const recAfterMee = getRecord(meeJson, "reconciliation");
		assert.equal(recAfterMee.totalInsurerClaimedKopecks, 810_000);
		assert.equal(recAfterMee.totalMeeDeductedKopecks, 150_000);
		assert.equal(recAfterMee.totalInsurerAcceptedKopecks, 660_000);

		// 1.6 Нельзя привязать исходящее списание банка вместо входящего платежа от СМО
		const badBankRes = await app.inject({
			method: "POST",
			url: `/api/insurance/dms-registries/${registryId}/reconcile`,
			headers: {
				...headersA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				bankStatementTransactionId: BANK_TX_OUT_A_ID,
			},
		});
		assert.equal(badBankRes.statusCode, 400, badBankRes.payload);
		assert.equal(parseJsonObject(badBankRes.payload).error, "InvalidBankTxDirection");

		// 1.7 Сверка с входящим поступлением банковской выписки (660 000 коп.)
		const reconcileRes = await app.inject({
			method: "POST",
			url: `/api/insurance/dms-registries/${registryId}/reconcile`,
			headers: {
				...headersA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				bankStatementTransactionId: BANK_TX_IN_A_ID,
				reconciliationNotes: "Сверено с выпиской банка 1С",
			},
		});
		assert.equal(reconcileRes.statusCode, 200, reconcileRes.payload);
		const recJson = parseJsonObject(reconcileRes.payload);
		const finalReg = getRecord(recJson, "registry");
		const finalSummary = getRecord(recJson, "reconciliation");
		assert.equal(finalReg.status, "paid");
		assert.equal(finalReg.bankStatementTxId, BANK_TX_IN_A_ID);
		assert.equal(finalReg.paymentOrderNumber, "ПП-402");
		assert.equal(finalReg.reconciliationActNumber, "АКТ-СВ-РЕЕСТР-B8-2026-11");
		assert.equal(finalSummary.totalPaidKopecks, 660_000);
		assert.equal(finalSummary.outstandingAcceptedKopecks, 0);
		assert.equal(finalSummary.isFullyBalanced, true);

		// Повторная привязка той же банковской транзакции отклоняется (409)
		const dupBankRes = await app.inject({
			method: "POST",
			url: `/api/insurance/dms-registries/${registryId}/reconcile`,
			headers: {
				...headersA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				bankStatementTransactionId: BANK_TX_IN_A_ID,
			},
		});
		assert.equal(dupBankRes.statusCode, 409, dupBankRes.payload);

		// 1.8 Экспорт двустороннего акта сдачи-приёмки HTML и XML
		const actRes = await app.inject({
			method: "GET",
			url: `/api/insurance/dms-registries/${registryId}?format=act_html`,
			headers: headersA,
		});
		assert.equal(actRes.statusCode, 200);
		assert.ok(actRes.payload.includes("РЕЕСТР-B8-2026-11"));
		assert.ok(actRes.payload.includes("Соколов Дмитрий Петрович"));

		// 1.8b Позиция без кода услуги: XML-экспорт обязан отклоняться с 400 MISSING_DMS_SERVICE_CODE (без приписки ложной пломбы A16.07.002)
		const missingCodeAddRes = await app.inject({
			method: "POST",
			url: `/api/insurance/dms-registries/${registryId}/items`,
			headers: {
				...headersA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				items: [
					{
						sourceKey: `manual:no-code-${registryId}`,
						serviceDate: "2026-11-20",
						patientFullName: "Соколов Дмитрий Петрович",
						policyNumber: "SOGAZ-2026-001",
						letterNumber: "ГП-СОГАЗ-001",
						serviceCode804n: "",
						serviceName: "Позиция без кода услуги",
						diagnosisMkb10: "",
						quantity: 1,
						unitPriceKopecks: 100_000,
						totalGrossKopecks: 100_000,
						patientPaidKopecks: 0,
						insurerClaimedKopecks: 100_000,
					},
				],
			},
		});
		assert.equal(missingCodeAddRes.statusCode, 409, "Paid registry blocks adding items");

		// Создаём отдельный черновой реестр для проверки экспорта позиции без serviceCode804n
		const draftRegRes = await app.inject({
			method: "POST",
			url: "/api/insurance/dms-registries",
			headers: {
				...headersA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				clinicId: CLINIC_A_ID,
				contractId: CONTRACT_A_ID,
				insurerKey: "sogaz",
				insurerName: "АО «СОГАЗ»",
				insurerInn: "7730040560",
				registryNumber: "РЕЕСТР-B8-NOCODE",
				periodStart: "2026-11-01",
				periodEnd: "2026-11-30",
			},
		});
		assert.equal(draftRegRes.statusCode, 201, draftRegRes.payload);
		const draftRegId = String(getRecord(parseJsonObject(draftRegRes.payload), "registry").id);
		const addNoCodeRes = await app.inject({
			method: "POST",
			url: `/api/insurance/dms-registries/${draftRegId}/items`,
			headers: {
				...headersA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				items: [
					{
						sourceKey: `manual:no-code-${draftRegId}`,
						serviceDate: "2026-11-20",
						patientFullName: "Соколов Дмитрий Петрович",
						policyNumber: "SOGAZ-2026-001",
						letterNumber: "ГП-СОГАЗ-001",
						serviceCode804n: "",
						serviceName: "Позиция без кода услуги",
						diagnosisMkb10: "",
						quantity: 1,
						unitPriceKopecks: 100_000,
						totalGrossKopecks: 100_000,
						patientPaidKopecks: 0,
						insurerClaimedKopecks: 100_000,
					},
				],
			},
		});
		assert.equal(addNoCodeRes.statusCode, 200, addNoCodeRes.payload);

		const xmlNoCodeRes = await app.inject({
			method: "GET",
			url: `/api/insurance/dms-registries/${draftRegId}?format=xml`,
			headers: headersA,
		});
		assert.equal(xmlNoCodeRes.statusCode, 400, xmlNoCodeRes.payload);
		assert.equal(parseJsonObject(xmlNoCodeRes.payload).error, "MISSING_DMS_SERVICE_CODE");

		const csvNoCodeRes = await app.inject({
			method: "GET",
			url: `/api/insurance/dms-registries/${draftRegId}?format=csv`,
			headers: headersA,
		});
		assert.equal(csvNoCodeRes.statusCode, 200, csvNoCodeRes.payload);
		assert.equal(csvNoCodeRes.payload.includes("A16.07.002"), false);
		assert.equal(csvNoCodeRes.payload.includes("K02.9"), false);
		assert.equal(csvNoCodeRes.payload.includes("Врач-стоматолог"), false);
		assert.equal(csvNoCodeRes.payload.includes("Главный бухгалтер"), false);
		assert.equal(csvNoCodeRes.payload.includes(";М;"), false);
		assert.ok(csvNoCodeRes.payload.includes("Не указан"));
		assert.ok(csvNoCodeRes.payload.includes("Диагноз не указан"));

		// 1.9 RLS-изоляция: Организация B не видит реестр Организации A и не может его изменять
		const crossListRes = await app.inject({
			method: "GET",
			url: "/api/insurance/dms-registries",
			headers: headersB,
		});
		assert.equal(crossListRes.statusCode, 200);
		assert.equal(getArray(parseJsonObject(crossListRes.payload), "registries").length, 0);

		const crossGetRes = await app.inject({
			method: "GET",
			url: `/api/insurance/dms-registries/${registryId}`,
			headers: headersB,
		});
		assert.equal(crossGetRes.statusCode, 404);

		// Проверяем физический ENABLE/FORCE RLS и изоляцию под tx-local не-superuser ролью
		const b8Tables = [
			"dms_billing_registries",
			"dms_registry_items",
			"organization_subscriptions",
		] as const;
		const rlsFlags = await withTenantWriteCtx(ORG_B_ID, async (tx) => {
			const flags = await tx.execute(sql`
				SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
				FROM pg_class c
				WHERE c.relname IN ('dms_billing_registries', 'dms_registry_items', 'organization_subscriptions')
				ORDER BY c.relname
			`);
			return flags.rows;
		});

		assert.equal(rlsFlags.length, 3);
		for (const row of rlsFlags) {
			assert.equal(row.relrowsecurity, true);
			assert.equal(row.relforcerowsecurity, true);
		}

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A_ID, selectTables: b8Tables },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				assert.equal(
					(await tx.select().from(dmsBillingRegistries).where(eq(dmsBillingRegistries.id, registryId))).length,
					1,
				);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: "", selectTables: b8Tables },
			async (tx) => {
				assert.equal(
					(await tx.select().from(dmsBillingRegistries).where(eq(dmsBillingRegistries.id, registryId))).length,
					0,
				);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B_ID, selectTables: b8Tables },
			async (tx) => {
				const leakedRows = await tx
					.select()
					.from(dmsBillingRegistries)
					.where(eq(dmsBillingRegistries.id, registryId));
				assert.equal(leakedRows.length, 0);

				const leakedItems = await tx
					.select()
					.from(dmsRegistryItems)
					.where(eq(dmsRegistryItems.registryId, registryId));
				assert.equal(leakedItems.length, 0);
			},
		);
	});

	it("2. LicensingService: Ed25519 verification, forgery rejection, 14-day offline Grace Period & unblocked clinical/cashbox flow", async () => {
		// 2.1 Дефолтный статус при отсутствии записи — trial без блокировок
		simulatedNow = new Date("2026-11-20T12:00:00.000Z");
		const initialRes = await app.inject({
			method: "GET",
			url: "/api/licensing/status",
			headers: headersA,
		});
		assert.equal(initialRes.statusCode, 200, initialRes.payload);
		const initialLicense = getRecord(parseJsonObject(initialRes.payload), "license");
		assert.equal(initialLicense.status, "trial");
		assert.equal(initialLicense.canReadClinical, true);
		assert.equal(initialLicense.canWriteClinical, true);
		assert.equal(initialLicense.canCheckoutCashbox, true);

		// 2.2 Генерируем реальный подписанный Ed25519 сертификат (срок до 2026-11-25)
		const validCert = signOfflineLicenseCertificate(
			{
				version: 1,
				licenseId: randomUUID(),
				organizationId: ORG_A_ID,
				keyId: "b8-test-k1",
				planTier: "small_clinic",
				maxChairs: 3,
				maxStaff: 12,
				features: ["dms_registries", "copilot", "cloud_sync"],
				issuedAt: "2026-10-25T00:00:00.000Z",
				expiresAt: "2026-11-25T00:00:00.000Z",
				gracePeriodDays: 14,
				issuer: "DENTE SaaS Control Plane",
			},
			privateKeyPem,
		);

		// Подмена maxChairs без переподписи обязана отклоняться (400 InvalidLicenseSignature)
		const tamperedCert = {
			...validCert,
			payload: {
				...validCert.payload,
				maxChairs: 99,
			},
		};
		const tamperRes = await app.inject({
			method: "POST",
			url: "/api/licensing/offline-certificate",
			headers: {
				...headersA,
				"idempotency-key": generateUuidV7(),
			},
			payload: { certificate: tamperedCert },
		});
		assert.equal(tamperRes.statusCode, 400, tamperRes.payload);
		assert.equal(parseJsonObject(tamperRes.payload).error, "InvalidLicenseSignature");

		// Сертификат для Организации A нельзя активировать в Организации B (403 LicenseTenantMismatch)
		const crossTenantActivateRes = await app.inject({
			method: "POST",
			url: "/api/licensing/offline-certificate",
			headers: {
				...headersB,
				"idempotency-key": generateUuidV7(),
			},
			payload: { certificate: validCert },
		});
		assert.equal(crossTenantActivateRes.statusCode, 403, crossTenantActivateRes.payload);
		assert.equal(parseJsonObject(crossTenantActivateRes.payload).error, "LicenseTenantMismatch");

		// 2.3 Активируем валидный Ed25519 сертификат
		const activateRes = await app.inject({
			method: "POST",
			url: "/api/licensing/offline-certificate",
			headers: {
				...headersA,
				"idempotency-key": generateUuidV7(),
			},
			payload: { certificate: validCert },
		});
		assert.equal(activateRes.statusCode, 200, activateRes.payload);
		const activatedLicense = getRecord(parseJsonObject(activateRes.payload), "license");
		assert.equal(activatedLicense.status, "active");
		assert.equal(activatedLicense.isOfflineVerified, true);
		assert.equal(activatedLicense.signatureValid, true);
		assert.equal(activatedLicense.daysRemaining, 5);
		assert.equal(activatedLicense.softBannerRequired, false);

		// 2.4 Перематываем время на +5 дней после истечения срока (внутри 14-дневного Grace Period)
		simulatedNow = new Date("2026-11-30T12:00:00.000Z");
		const graceRes = await app.inject({
			method: "GET",
			url: "/api/licensing/status",
			headers: headersA,
		});
		assert.equal(graceRes.statusCode, 200, graceRes.payload);
		const graceLicense = getRecord(parseJsonObject(graceRes.payload), "license");
		assert.equal(graceLicense.status, "grace_period");
		assert.equal(graceLicense.daysRemaining, 0);
		assert.equal(graceLicense.graceDaysRemaining, 9);
		assert.equal(graceLicense.canReadClinical, true);
		assert.equal(graceLicense.canWriteClinical, true);
		assert.equal(graceLicense.canCheckoutCashbox, true);
		assert.equal(graceLicense.softBannerRequired, true);
		assert.ok(String(graceLicense.bannerMessageRu).includes("льготный период"));

		// 2.5 Перематываем время за пределы 14-дневного Grace Period (+20 дней после expiresAt)
		simulatedNow = new Date("2026-12-15T12:00:00.000Z");
		const expiredRes = await app.inject({
			method: "GET",
			url: "/api/licensing/status",
			headers: headersA,
		});
		assert.equal(expiredRes.statusCode, 200, expiredRes.payload);
		const expiredLicense = getRecord(parseJsonObject(expiredRes.payload), "license");
		assert.equal(expiredLicense.status, "expired_soft_warning");
		assert.equal(expiredLicense.graceDaysRemaining, 0);
		assert.equal(expiredLicense.cloudSyncEnabled, false);
		assert.equal(expiredLicense.aiCloudEnabled, false);
		// Мандат 8e + B8 DoD: базовые клинические функции и касса НЕ блокируются даже после окончания Grace Period!
		assert.equal(expiredLicense.canReadClinical, true);
		assert.equal(expiredLicense.canWriteClinical, true);
		assert.equal(expiredLicense.canCheckoutCashbox, true);

		// 2.6 Доказываем на живой PG18: врач свободно сохраняет дневник приёма И кассир пробивает чек в кассе при истёкшей офлайн-лицензии
		const diarySaveRes = await app.inject({
			method: "POST",
			url: "/api/diaries",
			headers: {
				...headersA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				visitId: VISIT_A_ID,
				patientId: PATIENT_A_ID,
				status: "draft",
				complaint: "Контрольный осмотр после лечения зуба 16",
				statusLocalis: "Зуб 16: пломба герметична, перкуссия безболезненна",
				diagnosisIcd10: "K02.1",
				treatmentDescription: "Контрольный осмотр, полировка пломбы",
			},
		});
		assert.equal(diarySaveRes.statusCode, 200, diarySaveRes.payload);
		assert.equal(parseJsonObject(diarySaveRes.payload).success, true);

		const cashboxPayRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/payments",
			headers: {
				...headersA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PATIENT_A_ID,
				visitId: VISIT_A_ID,
				invoiceId: INVOICE_A_ID,
				method: "cash",
				amountKopecks: 500_000,
				note: "Оплата при истёкшей офлайн-лицензии",
			},
		});
		assert.equal(cashboxPayRes.statusCode, 200, cashboxPayRes.payload);
		const cashPayJson = parseJsonObject(cashboxPayRes.payload);
		assert.equal(cashPayJson.success, true);

		// 2.7 GOV-P0-2: owner с staffToken не может сам повысить тариф (403); обновление доступно Control Plane
		const ownerSubAttempt = await app.inject({
			method: "PUT",
			url: "/api/licensing/subscription",
			headers: {
				...headersA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				planTier: "network",
				maxChairs: 10,
				maxStaff: 50,
				monthlyPriceKopecks: 1_490_000,
				features: ["dms_registries", "cloud_sync", "analytics_pro"],
				expiresAt: "2027-01-15T00:00:00.000Z",
				gracePeriodDays: 14,
			},
		});
		assert.equal(ownerSubAttempt.statusCode, 403, ownerSubAttempt.payload);
		assert.equal(
			parseJsonObject(ownerSubAttempt.payload).error,
			"SubscriptionManagedByControlPlane",
		);

		const subUpdateRes = await app.inject({
			method: "PUT",
			url: "/api/licensing/subscription",
			headers: {
				[CLINIC_TOKEN_HEADER]: headersA[CLINIC_TOKEN_HEADER] ?? "",
				"x-dente-admin-secret": CP_ADMIN_SECRET,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				planTier: "network",
				maxChairs: 10,
				maxStaff: 50,
				monthlyPriceKopecks: 1_490_000,
				features: ["dms_registries", "cloud_sync", "analytics_pro"],
				expiresAt: "2027-01-15T00:00:00.000Z",
				gracePeriodDays: 14,
			},
		});
		assert.equal(subUpdateRes.statusCode, 200, subUpdateRes.payload);
		const updatedSub = getRecord(parseJsonObject(subUpdateRes.payload), "license");
		assert.equal(updatedSub.monthlyPriceKopecks, 1_490_000);
		assert.equal(updatedSub.status, "active");

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A_ID, selectTables: ["organization_subscriptions"] },
			async (tx) => {
				assert.ok(
					(
						await tx
							.select()
							.from(organizationSubscriptions)
							.where(eq(organizationSubscriptions.organizationId, ORG_A_ID))
					).length >= 1,
				);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B_ID, selectTables: ["organization_subscriptions"] },
			async (tx) => {
				const leakedSub = await tx
					.select()
					.from(organizationSubscriptions)
					.where(eq(organizationSubscriptions.organizationId, ORG_A_ID));
				assert.equal(leakedSub.length, 0);
			},
		);
	});
});
