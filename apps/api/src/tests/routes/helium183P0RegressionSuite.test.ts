import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	bankStatements,
	bankStatementTransactions,
	cashBoxes,
	cashOperations,
	clinics,
	dmsCoverageRules,
	dmsGuaranteeLetters,
	fiscalReceiptQueue,
	insuranceContracts,
	organizations,
	patients,
	payments,
	periodontogramSnapshots,
	sberbankTransactions,
	serviceCatalogItems,
	treatmentItems,
	users,
} from "../../db/schema.js";
import { reconciliationReportCsv } from "../../migration/reconcileModules/reconcileFormatters.pure.js";
import { registerAcquiringRoutes } from "../../routes/acquiring/acquiringRoutes.js";
import { applyAcquiringCashboxLedgerInTx } from "../../routes/cashbox/cashlessAcquiringLedger.js";
import { registerCloudKktRoutes } from "../../routes/fiscal/cloudKktRoutes.js";
import { registerInsuranceRoutes } from "../../routes/insurance.js";
import { registerImportRoutes } from "../../routes/imports.js";
import { registerSberPosWebhookRoutes } from "../../routes/payments/sberWebhook/index.js";
import { sberPosTransactionHandler } from "../../routes/payments/sberWebhook/idempotencyHandler.js";
import { registerPeriodontogramRoutes } from "../../routes/periodontogram/index.js";
import { verifySberbankChecksum } from "../../routes/sberbankRoutes/sberbankSecurityHelpers.js";
import { registerDmsAndCorporateRoutes } from "../../routes/v3b4/dmsAndCorporateRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import {
	addCorporateContractMemberInTx,
	CorporateContractDomainError,
	createCorporateContractInTx,
} from "../../services/corporate/corporateContractsService.js";
import {
	addItemsToDmsBillingRegistry,
	createDmsBillingRegistry,
	DmsClaimsRegistryError,
	reconcileDmsRegistryWithBankStatement,
} from "../../services/insurance/dmsClaimsRegistryService.js";
import { checkDmsCoverageInTx } from "../../services/insurance/dmsCoverageCheckService.js";
import {
	DmsGuaranteeParserError,
	parseDmsGuaranteeDocumentContent,
	persistParsedDmsGuaranteeInTx,
} from "../../services/insurance/dmsGuaranteeParserService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import {
	createIdempotentTenantTestApp,
	createTenantTestApp,
} from "../support/tenantTestApp.js";

const NS = "helium183P0Reg";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const OWNER_A = fixtureUuid(NS, 10);
const CURATOR_A = fixtureUuid(NS, 11);
const DOCTOR_A = fixtureUuid(NS, 12);
const PATIENT_A1 = fixtureUuid(NS, 20);
const PATIENT_A2 = fixtureUuid(NS, 21);
const PATIENT_B1 = fixtureUuid(NS, 22);
const CONTRACT_B1 = fixtureUuid(NS, 30);
const MAIN_BOX_A = fixtureUuid(NS, 40);
const SERVICE_A1 = fixtureUuid(NS, 50);
const TREATMENT_A1 = fixtureUuid(NS, 51);
const STATEMENT_A1 = fixtureUuid(NS, 60);
const BANK_TX_A1 = fixtureUuid(NS, 61);
const SBER_POS_SECRET = "helium183-pos-webhook-secret-2026";

function signHmac(data: string, secret: string): string {
	return crypto.createHmac("sha256", secret).update(data, "utf8").digest("hex");
}

function makeStaffToken(orgId: string, userId: string, role: string): string {
	return signToken({ organizationId: orgId, userId, role }, authTokenSecret(), 3600);
}

describe("Helium-183 P0/P1 Regression Suite (Real PG18 + Fastify)", () => {
	let app: FastifyInstance;
	let clinicTokenA = "";
	let ownerTokenA = "";
	let curatorTokenA = "";
	let doctorTokenA = "";
	const prevPosSecret = process.env.SBER_POS_WEBHOOK_SECRET;
	const prevCkPub = process.env.CLOUDKASSIR_PUBLIC_ID;
	const prevCkSec = process.env.CLOUDKASSIR_API_SECRET;

	before(async () => {
		process.env.SBER_POS_WEBHOOK_SECRET = SBER_POS_SECRET;
		process.env.CLOUDKASSIR_PUBLIC_ID = "pk_test_helium183";
		process.env.CLOUDKASSIR_API_SECRET = "ck_secret_helium183";
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_A,
					name: "Клиника Гелиум-183 Альфа",
					inn: "7701234567",
					email: "info@helium183.test",
					signatoryName: "Соколова Елена Петровна",
					sberPosWebhookSecret: SBER_POS_SECRET,
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: {
						inn: "7701234567",
						email: "info@helium183.test",
						signatoryName: "Соколова Елена Петровна",
						sberPosWebhookSecret: SBER_POS_SECRET,
					},
				});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Основной филиал",
				timezone: "Europe/Moscow",
			}).onConflictDoNothing();
			await tx.insert(users).values([
				{
					id: OWNER_A,
					organizationId: ORG_A,
					fullName: "Владелец Альфа",
					role: "owner",
					isActive: true,
				},
				{
					id: CURATOR_A,
					organizationId: ORG_A,
					fullName: "Куратор Лечения",
					role: "curator",
					isActive: true,
				},
				{
					id: DOCTOR_A,
					organizationId: ORG_A,
					fullName: "Врач Терапевт",
					role: "doctor",
					isActive: true,
				},
			]).onConflictDoNothing();
			await tx.insert(patients).values([
				{
					id: PATIENT_A1,
					organizationId: ORG_A,
					fullName: "Пациент Первый",
					phone: "+79001000001",
					email: "pat1@helium183.test",
					birthDate: "1991-01-10",
				},
				{
					id: PATIENT_A2,
					organizationId: ORG_A,
					fullName: "Пациент Второй",
					phone: "+79001000002",
					birthDate: "1985-06-20",
				},
			]).onConflictDoNothing();
			await tx.insert(cashBoxes).values({
				id: MAIN_BOX_A,
				organizationId: ORG_A,
				name: "Основная наличная",
				type: "main",
				balanceKopecks: 500_000n,
				isMain: true,
				isCashless: false,
			}).onConflictDoUpdate({
				target: cashBoxes.id,
				set: { balanceKopecks: 500_000n },
			});
			await tx.insert(serviceCatalogItems).values({
				id: SERVICE_A1,
				organizationId: ORG_A,
				code: "A16.07.002",
				title: "Пломба композитная",
				category: "therapy",
				specialty: "universal",
				basePriceKopecks: 450_000n,
				priceKopecks: 450_000n,
				durationMinutes: 40,
				isActive: true,
			}).onConflictDoNothing();
			await tx.insert(treatmentItems).values({
				id: TREATMENT_A1,
				organizationId: ORG_A,
				patientId: PATIENT_A1,
				serviceId: SERVICE_A1,
				title: "Пломба композитная",
				quantity: "1",
				unitPriceKopecks: 450_000n,
				priceKopecks: 450_000n,
				discountKopecks: 0n,
				status: "completed",
			}).onConflictDoNothing();
			await tx.insert(bankStatements).values({
				id: STATEMENT_A1,
				organizationId: ORG_A,
				sourceFilename: "dms-statement.txt",
				sourceHash: "h183-statement-hash-001",
			}).onConflictDoNothing();
			await tx.insert(bankStatementTransactions).values({
				id: BANK_TX_A1,
				organizationId: ORG_A,
				statementId: STATEMENT_A1,
				txFingerprint: "h183-tx-fp-001",
				documentNumber: "PP-183",
				documentDate: "2026-12-20",
				direction: "incoming",
				amountKopecks: 450_000n,
				payerName: "СК Тест",
				matchStatus: "unmatched",
			}).onConflictDoUpdate({
				target: bankStatementTransactions.id,
				set: { matchStatus: "unmatched", matchedCashOperationId: null },
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_B,
					name: "Клиника Гелиум-183 Бета",
				})
				.onConflictDoNothing();
			await tx.insert(patients).values({
				id: PATIENT_B1,
				organizationId: ORG_B,
				fullName: "Чужой Пациент",
				phone: "+79002000001",
			}).onConflictDoNothing();
			await tx.insert(insuranceContracts).values({
				id: CONTRACT_B1,
				organizationId: ORG_B,
				companyName: "Чужая СК",
				isActive: true,
			}).onConflictDoNothing();
		});

		clinicTokenA = signToken({ organizationId: ORG_A }, authTokenSecret(), 3600);
		ownerTokenA = makeStaffToken(ORG_A, OWNER_A, "owner");
		curatorTokenA = makeStaffToken(ORG_A, CURATOR_A, "curator");
		doctorTokenA = makeStaffToken(ORG_A, DOCTOR_A, "doctor");

		app = await createIdempotentTenantTestApp();
		await registerSberPosWebhookRoutes(app);
		await registerAcquiringRoutes(app);
		await registerInsuranceRoutes(app);
		await registerDmsAndCorporateRoutes(app);
		await registerPeriodontogramRoutes(app);
		await registerImportRoutes(app);
		await app.ready();
	});

	after(async () => {
		if (prevPosSecret !== undefined) {
			process.env.SBER_POS_WEBHOOK_SECRET = prevPosSecret;
		} else {
			delete process.env.SBER_POS_WEBHOOK_SECRET;
		}
		if (prevCkPub !== undefined) {
			process.env.CLOUDKASSIR_PUBLIC_ID = prevCkPub;
		} else {
			delete process.env.CLOUDKASSIR_PUBLIC_ID;
		}
		if (prevCkSec !== undefined) {
			process.env.CLOUDKASSIR_API_SECRET = prevCkSec;
		} else {
			delete process.env.CLOUDKASSIR_API_SECRET;
		}
		await app?.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	test("Block 1.1: cashlessAcquiringLedger never touches main cash drawer on income or refund", async () => {
		await withFixtureTenant(ORG_A, async (tx) => {
			const incomeRes = await applyAcquiringCashboxLedgerInTx(tx, {
				organizationId: ORG_A,
				direction: "income",
				amountKopecks: 120_000,
				paymentMethod: "card",
				patientId: PATIENT_A1,
				paymentId: null,
				reasonText: "Тест безнал приход",
				sourceTag: "h183-test-cashless-1",
			});
			assert.ok(incomeRes);
			assert.notEqual(incomeRes.cashBoxId, MAIN_BOX_A);

			const refundRes = await applyAcquiringCashboxLedgerInTx(tx, {
				organizationId: ORG_A,
				direction: "refund",
				amountKopecks: 20_000,
				paymentMethod: "online",
				patientId: PATIENT_A1,
				paymentId: null,
				reasonText: "Тест безнал возврат",
				sourceTag: "h183-test-cashless-1",
			});
			assert.ok(refundRes);
			assert.notEqual(refundRes.cashBoxId, MAIN_BOX_A);

			const [mainBox] = await tx
				.select({ balanceKopecks: cashBoxes.balanceKopecks })
				.from(cashBoxes)
				.where(and(eq(cashBoxes.organizationId, ORG_A), eq(cashBoxes.id, MAIN_BOX_A)));
			assert.equal(mainBox?.balanceKopecks, 500_000n);

			const ops = await tx
				.select({ cashBoxId: cashOperations.cashBoxId })
				.from(cashOperations)
				.where(eq(cashOperations.organizationId, ORG_A));
			assert.ok(ops.length >= 2);
			for (const op of ops) {
				assert.notEqual(op.cashBoxId, MAIN_BOX_A);
			}
		});
	});

	test("Block 1.2: sberPosTransactionHandler enqueues income receipt, rejects PatientMismatch & AmountMismatch", async () => {
		const orderId = `H183-POS-${crypto.randomUUID().slice(0, 8)}`;
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_A,
				patientId: PATIENT_A1,
				orderId,
				amountKopecks: 300_000n,
				status: "WAITING_FOR_CARD",
			});
		});

		const wrongPatientRes = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/transaction",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: {
				orderId,
				patientId: PATIENT_A2,
				amountKopecks: 300_000,
				operation: "sale",
				originalRrn: "111222333444",
				originalAuthCode: "AB1234",
			},
		});
		assert.equal(wrongPatientRes.statusCode, 400, wrongPatientRes.body);
		assert.equal(wrongPatientRes.json<{ error?: string }>().error, "PatientMismatch");

		const wrongAmountRes = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/transaction",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: {
				orderId,
				patientId: PATIENT_A1,
				amountKopecks: 100_000,
				operation: "sale",
				originalRrn: "111222333444",
				originalAuthCode: "AB1234",
			},
		});
		assert.equal(wrongAmountRes.statusCode, 400, wrongAmountRes.body);
		assert.equal(wrongAmountRes.json<{ error?: string }>().error, "AmountMismatch");

		const settleRes = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/transaction",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: {
				orderId,
				patientId: PATIENT_A1,
				amountKopecks: 300_000,
				operation: "sale",
				originalRrn: "111222333444",
				originalAuthCode: "AB1234",
			},
		});
		assert.equal(settleRes.statusCode, 200, settleRes.body);

		await withFixtureTenant(ORG_A, async (tx) => {
			const [storedTx] = await tx
				.select()
				.from(sberbankTransactions)
				.where(and(eq(sberbankTransactions.organizationId, ORG_A), eq(sberbankTransactions.orderId, orderId)));
			assert.equal(storedTx?.amountKopecks, 300_000n);
			assert.equal(storedTx?.status, "SETTLED");

			const receipts = await tx
				.select()
				.from(fiscalReceiptQueue)
				.where(
					and(
						eq(fiscalReceiptQueue.organizationId, ORG_A),
						eq(fiscalReceiptQueue.clientMutationId, `sberpos:${orderId}`),
					),
				);
			assert.equal(receipts.length, 1);
			assert.equal(receipts[0]?.receiptType, "income");
			const payloadJson = receipts[0]?.payloadJson;
			assert.ok(payloadJson && typeof payloadJson === "object");
			assert.equal(Reflect.get(payloadJson, "tag1008_customerContact"), "+79001000001");
			assert.equal(Reflect.get(payloadJson, "tag1021_cashierName"), "Владелец Альфа");
		});
		assert.equal(typeof sberPosTransactionHandler, "function");
	});

	test("Block 1.3: POS refund webhook updates strictly ONE payment row when both prefixes exist", async () => {
		const orderId = `H183-DUP-PAY-${crypto.randomUUID().slice(0, 8)}`;
		const p1Id = crypto.randomUUID();
		const p2Id = crypto.randomUUID();
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_A,
				patientId: PATIENT_A1,
				orderId,
				amountKopecks: 200_000n,
				status: "SETTLED",
			});
			await tx.insert(payments).values([
				{
					id: p1Id,
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					method: "card",
					status: "paid",
					amountKopecks: 200_000n,
					clientMutationId: `sberpos:${orderId}`,
				},
				{
					id: p2Id,
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					method: "card",
					status: "paid",
					amountKopecks: 200_000n,
					clientMutationId: `sberbank:${orderId}`,
				},
			]);
		});

		const params = { orderId, status: "REFUNDED", amount: "200000" };
		const strToSign = `amount=${params.amount};orderId=${params.orderId};status=${params.status}`;
		const res = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/webhook",
			payload: { ...params, checksum: signHmac(strToSign, SBER_POS_SECRET) },
		});
		assert.equal(res.statusCode, 200, res.body);

		await withFixtureTenant(ORG_A, async (tx) => {
			const rows = await tx
				.select({ id: payments.id, status: payments.status })
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_A), eq(payments.patientId, PATIENT_A1)));
			const targetRows = rows.filter((r) => r.id === p1Id || r.id === p2Id);
			const refundedCount = targetRows.filter((r) => r.status === "refunded").length;
			const paidCount = targetRows.filter((r) => r.status === "paid").length;
			assert.equal(refundedCount, 1);
			assert.equal(paidCount, 1);
		});
	});

	test("Block 1.4 & 1.5: acquiring/cloudKkt webhooks reject >1MB with 413; cloudKkt keeps printed over late failed", async () => {
		const extReqId = `h183-kkt-${crypto.randomUUID().slice(0, 8)}`;
		const queueId = crypto.randomUUID();
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(fiscalReceiptQueue).values({
				id: queueId,
				organizationId: ORG_A,
				externalRequestId: extReqId,
				receiptType: "income",
				status: "pending_print",
				payloadJson: { test: true },
				retryCount: 0,
			});
		});

		let nextStatus: "printed" | "failed" = "printed";
		const kktApp = createTenantTestApp();
		await registerCloudKktRoutes(kktApp, {
			txRunnerFactory: (orgId) => ({
				runReadTx: (fn) => withFixtureTenant(orgId, fn),
				runWriteTx: (fn) => withFixtureTenant(orgId, fn),
			}),
			serviceDeps: {
				adapterFactory: () => ({
					providerCode: "cloud_kassir",
					sendReceipt: async () => {
						throw new Error("Unused");
					},
					getReceiptStatus: async () => {
						throw new Error("Unused");
					},
					healthProbe: async () => ({
						providerCode: "cloud_kassir",
						ok: true,
						latencyMs: 1,
						humanMessageRu: "OK",
					}),
					verifyWebhook: () => ({
						providerCode: "cloud_kassir",
						providerReceiptId: "rec-183",
						externalRequestId: extReqId,
						status: nextStatus,
						fnSerial: "9960440300998877",
						fiscalDocumentNumber: "4201",
						fiscalSign: "7788990011",
						issuedAtIso: "2026-12-22T08:00:00.000Z",
					}),
				}),
			},
		});
		await kktApp.ready();

		try {
			const oversizedBody = JSON.stringify({ padding: "x".repeat(1_048_600) });
			const acqTooLarge = await app.inject({
				method: "POST",
				url: "/api/acquiring/webhooks/yookassa",
				headers: { "content-type": "application/json" },
				payload: oversizedBody,
			});
			assert.equal(acqTooLarge.statusCode, 413, acqTooLarge.body);

			const kktTooLarge = await kktApp.inject({
				method: "POST",
				url: `/api/fiscal/cloud/webhooks/cloud_kassir?organizationId=${ORG_A}`,
				headers: { "content-type": "application/json" },
				payload: oversizedBody,
			});
			assert.equal(kktTooLarge.statusCode, 413, kktTooLarge.body);

			const printedWh = await kktApp.inject({
				method: "POST",
				url: `/api/fiscal/cloud/webhooks/cloud_kassir?organizationId=${ORG_A}`,
				headers: { "content-type": "application/json" },
				payload: JSON.stringify({ id: "rec-183" }),
			});
			assert.equal(printedWh.statusCode, 200, printedWh.body);

			nextStatus = "failed";
			const lateFailedWh = await kktApp.inject({
				method: "POST",
				url: `/api/fiscal/cloud/webhooks/cloud_kassir?organizationId=${ORG_A}`,
				headers: { "content-type": "application/json" },
				payload: JSON.stringify({ id: "rec-183" }),
			});
			assert.equal(lateFailedWh.statusCode, 200, lateFailedWh.body);

			await withFixtureTenant(ORG_A, async (tx) => {
				const [row] = await tx
					.select()
					.from(fiscalReceiptQueue)
					.where(and(eq(fiscalReceiptQueue.organizationId, ORG_A), eq(fiscalReceiptQueue.id, queueId)));
				assert.equal(row?.status, "printed");
				assert.ok(row?.printedAt);
				assert.ok(row?.payloadJson && typeof row.payloadJson === "object");
				assert.equal(Reflect.get(row.payloadJson, "fnSerial"), "9960440300998877");
				assert.equal(Reflect.get(row.payloadJson, "fiscalDocumentNumber"), "4201");
				assert.equal(Reflect.get(row.payloadJson, "fiscalSign"), "7788990011");
			});
		} finally {
			await kktApp.close();
		}
	});

	test("Block 1.6: verifySberbankChecksum accepts HMAC Formats 1-3 and rejects raw SHA-256 Formats 4-5", () => {
		const secret = "sber-hmac-secret-183";
		const params = { amount: "150000", orderId: "ORD-183", status: "deposited" };
		const sorted = ["amount", "orderId", "status"] as const;

		const fmt1 = signHmac(
			`${sorted.map((k) => `${k};${params[k]}`).join(";")};`,
			secret,
		);
		const fmt2 = signHmac(
			sorted.map((k) => `${k}=${params[k]}`).join(";"),
			secret,
		);
		const fmt3 = signHmac(
			sorted.map((k) => `${k}=${params[k]}`).join("&"),
			secret,
		);
		assert.equal(verifySberbankChecksum(params, secret, fmt1), true);
		assert.equal(verifySberbankChecksum(params, secret, fmt2), true);
		assert.equal(verifySberbankChecksum(params, secret, fmt3), true);

		const rawFmt4 = crypto
			.createHash("sha256")
			.update(`${sorted.map((k) => `${k}=${params[k]}`).join(";")};${secret}`)
			.digest("hex");
		const rawFmt5 = crypto
			.createHash("sha256")
			.update(`${secret}${sorted.map((k) => `${k}${params[k]}`).join("")}`)
			.digest("hex");
		assert.equal(verifySberbankChecksum(params, secret, rawFmt4), false);
		assert.equal(verifySberbankChecksum(params, secret, rawFmt5), false);
	});

	test("Block 2.8: dmsClaimsRegistryService rejects double-matched bank tx (409) and wrong patient letter (400)", async () => {
		await withFixtureTenant(ORG_A, async (tx) => {
			const [otherLetter] = await tx
				.insert(dmsGuaranteeLetters)
				.values({
					organizationId: ORG_A,
					patientId: PATIENT_A2,
					patientFullName: "Пациент Второй",
					policyNumber: "POL-OTHER",
					insurerKey: "sogaz",
					insurerName: "СОГАЗ",
					letterNumber: `GP-OTHER-${crypto.randomUUID().slice(0, 6)}`,
					issueDate: "2026-01-01",
					validFrom: "2026-01-01",
					validUntil: "2027-12-31",
					maxCoverageKopecks: 500_000n,
					usedAmountKopecks: 0n,
					status: "active",
				})
				.returning();
			assert.ok(otherLetter);

			const reg1 = await createDmsBillingRegistry(tx, ORG_A, OWNER_A, {
				insurerKey: "sogaz",
				insurerName: "СОГАЗ",
				insurerInn: "7701234567",
				periodStart: "2026-12-01",
				periodEnd: "2026-12-31",
			});
			const reg2 = await createDmsBillingRegistry(tx, ORG_A, OWNER_A, {
				insurerKey: "sogaz",
				insurerName: "СОГАЗ",
				insurerInn: "7701234567",
				periodStart: "2026-12-01",
				periodEnd: "2026-12-31",
			});

			await assert.rejects(
				() =>
					addItemsToDmsBillingRegistry(tx, ORG_A, reg1.registry.id, {
						guaranteeLetterId: otherLetter.id,
						treatmentItemIds: [TREATMENT_A1],
					}),
				(err: unknown) =>
					err instanceof DmsClaimsRegistryError &&
					err.statusCode === 400 &&
					err.code === "GuaranteeLetterPatientMismatch",
			);

			await reconcileDmsRegistryWithBankStatement(tx, ORG_A, reg1.registry.id, {
				bankStatementTransactionId: BANK_TX_A1,
			});
			await assert.rejects(
				() =>
					reconcileDmsRegistryWithBankStatement(tx, ORG_A, reg2.registry.id, {
						bankStatementTransactionId: BANK_TX_A1,
					}),
				(err: unknown) =>
					err instanceof DmsClaimsRegistryError &&
					err.statusCode === 409 &&
					err.code === "BankTxAlreadyMatched",
			);
		});
	});

	test("Block 2.10: dmsGuaranteeParserService handles Cyrillic exclusions list, missing limit, FlateDecode PDF & cross-org contract", async () => {
		const parsed = parseDmsGuaranteeDocumentContent(
			{
				patientId: PATIENT_A1,
				fileName: "gp.txt",
				mimeType: "text/plain",
				documentText: [
					"Гарантийное письмо № GP-CYR-183",
					"Разрешено: A16.07.002 K02.1",
					"Исключены: A16.07.001, A16.07.002",
					"Исключены: K02.1, K04.0",
				].join("\n"),
			},
			"Europe/Moscow",
		);
		assert.equal(parsed.maxCoverageKopecks, 0);
		assert.equal(parsed.needsManualLimit, true);
		assert.ok(parsed.warnings.length > 0);
		const excluded804n = parsed.rules
			.filter((r) => r.ruleKind === "exclude_804n_prefix")
			.map((r) => r.codePattern);
		assert.deepEqual(excluded804n.sort(), ["A16.07.001", "A16.07.002"]);
		const excludedIcd = parsed.rules
			.filter((r) => r.ruleKind === "exclude_icd10_prefix")
			.map((r) => r.codePattern);
		assert.deepEqual(excludedIcd.sort(), ["K02.1", "K04.0"]);

		const pdfBuf = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode >>\nstream\nxyz\nendstream\nendobj\n", "utf8");
		const parsedPdf = parseDmsGuaranteeDocumentContent(
			{
				patientId: PATIENT_A1,
				fileName: "scan.pdf",
				mimeType: "application/pdf",
				documentBase64: pdfBuf.toString("base64"),
			},
			"Europe/Moscow",
		);
		assert.ok(parsedPdf.warnings.some((w) => w.includes("FlateDecode")));

		await withFixtureTenant(ORG_A, async (tx) => {
			await assert.rejects(
				() =>
					persistParsedDmsGuaranteeInTx(tx, {
						organizationId: ORG_A,
						patientId: PATIENT_A1,
						insuranceContractId: CONTRACT_B1,
						parsed,
					}),
				(err: unknown) =>
					err instanceof DmsGuaranteeParserError &&
					err.statusCode === 404 &&
					err.code === "ContractNotFound",
			);

			const saved = await persistParsedDmsGuaranteeInTx(tx, {
				organizationId: ORG_A,
				patientId: PATIENT_A1,
				parsed,
			});
			assert.ok(saved);
			assert.equal(saved.letter.status, "draft");
			assert.equal(saved.letter.maxCoverageKopecks, 0n);
		});
	});

	test("Block 2.11: dmsCoverageCheckService enforces allowlist on empty codes, date validity, franchiseFixed, maxQty & specific coPayBps", async () => {
		await withFixtureTenant(ORG_A, async (tx) => {
			const [expiredLetter] = await tx
				.insert(dmsGuaranteeLetters)
				.values({
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					patientFullName: "Пациент Первый",
					policyNumber: "POL-EXP",
					insurerKey: "sogaz",
					insurerName: "СОГАЗ",
					letterNumber: `GP-EXP-${crypto.randomUUID().slice(0, 6)}`,
					issueDate: "2020-01-01",
					validFrom: "2020-01-01",
					validUntil: "2021-01-01",
					maxCoverageKopecks: 1_000_000n,
					usedAmountKopecks: 0n,
					status: "active",
				})
				.returning();
			assert.ok(expiredLetter);

			const expiredRes = await checkDmsCoverageInTx(tx, ORG_A, {
				patientId: PATIENT_A1,
				guaranteeLetterId: expiredLetter.id,
				items: [
					{
						serviceCode804n: "A16.07.002",
						serviceTitle: "Пломба",
						quantity: 1,
						unitPriceKopecks: 100_000,
					},
				],
			});
			assert.equal(expiredRes.hasActiveLetter, false);

			const [activeLetter] = await tx
				.insert(dmsGuaranteeLetters)
				.values({
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					patientFullName: "Пациент Первый",
					policyNumber: "POL-ACT",
					insurerKey: "sogaz",
					insurerName: "СОГАЗ",
					letterNumber: `GP-ACT-${crypto.randomUUID().slice(0, 6)}`,
					issueDate: "2026-01-01",
					validFrom: "2026-01-01",
					validUntil: "2028-12-31",
					maxCoverageKopecks: 5_000_000n,
					usedAmountKopecks: 0n,
					franchiseType: "fixed_rub",
					franchiseFixedKopecks: 50_000n,
					status: "active",
				})
				.returning();
			assert.ok(activeLetter);

			await tx.insert(dmsCoverageRules).values([
				{
					organizationId: ORG_A,
					guaranteeLetterId: activeLetter.id,
					ruleKind: "allow_804n_prefix",
					codePattern: "A16.07.002",
					maxQty: 1,
				},
				{
					organizationId: ORG_A,
					guaranteeLetterId: activeLetter.id,
					ruleKind: "co_pay_bps",
					codePattern: "*",
					coPayBps: 1000,
				},
				{
					organizationId: ORG_A,
					guaranteeLetterId: activeLetter.id,
					ruleKind: "co_pay_bps",
					codePattern: "A16.07.002",
					coPayBps: 3000,
				},
			]);

			const cov = await checkDmsCoverageInTx(tx, ORG_A, {
				patientId: PATIENT_A1,
				guaranteeLetterId: activeLetter.id,
				items: [
					{
						serviceTitle: "Без кода услуги",
						quantity: 1,
						unitPriceKopecks: 100_000,
					},
					{
						serviceCode804n: "A16.07.002",
						serviceTitle: "Пломба",
						quantity: 2,
						unitPriceKopecks: 200_000,
					},
				],
			});
			assert.equal(cov.hasActiveLetter, true);
			assert.equal(cov.items[0]?.covered, false);
			assert.equal(cov.items[1]?.covered, true);
			// Eligible qty capped at 1 (200_000), specific coPayBps 30% = 60_000, fixed franchise 50_000 > max?
			// Insurer covers 140_000 - 50_000 fixed franchise = 90_000; patient pays 400_000 - 90_000 = 310_000
			assert.equal(cov.items[1]?.coPayBpsApplied, 3000);
			assert.equal(cov.items[1]?.insurerShareKopecks, 90_000);
			assert.equal(cov.items[1]?.patientCoPayKopecks, 310_000);
		});
	});

	test("Block 2.9, 2.12, 2.13, 2.14: RBAC 403, transition state-machine, persisted:false usage, cross-org corp member, parse-document idempotency", async () => {
		const [paidLetter] = await withFixtureTenant(ORG_A, async (tx) =>
			tx
				.insert(dmsGuaranteeLetters)
				.values({
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					patientFullName: "Пациент Первый",
					policyNumber: "POL-PAID",
					insurerKey: "sogaz",
					insurerName: "СОГАЗ",
					letterNumber: `GP-PAID-${crypto.randomUUID().slice(0, 6)}`,
					issueDate: "2026-01-01",
					validFrom: "2026-01-01",
					validUntil: "2027-12-31",
					maxCoverageKopecks: 100_000n,
					usedAmountKopecks: 100_000n,
					status: "paid",
				})
				.returning(),
		);
		assert.ok(paidLetter);

		// Curator has patients.write + finance.read, NO finance.write / clinical.write
		const curatorTransition = await app.inject({
			method: "POST",
			url: "/api/insurance/claims/transition-status",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: curatorTokenA,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: { letterId: paidLetter.id, status: "draft" },
		});
		assert.equal(curatorTransition.statusCode, 403, curatorTransition.body);

		const badTransition = await app.inject({
			method: "POST",
			url: "/api/insurance/claims/transition-status",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: { letterId: paidLetter.id, status: "draft" },
		});
		assert.equal(badTransition.statusCode, 409, badTransition.body);
		assert.equal(badTransition.json<{ error?: string }>().error, "InvalidStatusTransition");

		const exhaustedUsage = await app.inject({
			method: "POST",
			url: `/api/insurance/guarantee-letters/${paidLetter.id}/record-usage`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: { amountKopecks: 50_000 },
		});
		assert.equal(exhaustedUsage.statusCode, 200, exhaustedUsage.body);
		const usageJson = exhaustedUsage.json<{
			persisted?: boolean;
			debitedAmountKopecks?: number;
		}>();
		assert.equal(usageJson.persisted, false);
		assert.equal(usageJson.debitedAmountKopecks, 0);

		const quickNoLimit = await app.inject({
			method: "POST",
			url: "/api/insurance/quick-attach",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: {
				patientId: PATIENT_A1,
				insurerKey: "sogaz",
				policyNumber: "POL-QUICK-183",
			},
		});
		assert.equal(quickNoLimit.statusCode, 201, quickNoLimit.body);
		const quickLetter = quickNoLimit.json<{
			letter?: { status?: string; maxCoverageKopecks?: number };
		}>().letter;
		assert.equal(quickLetter?.status, "draft");
		assert.equal(quickLetter?.maxCoverageKopecks, 0);

		const monthlyActCurator = await app.inject({
			method: "POST",
			url: `/api/corporate-contracts/${fixtureUuid(NS, 90)}/monthly-act`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: curatorTokenA,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: { periodStart: "2026-12-01", periodEnd: "2026-12-31" },
		});
		assert.equal(monthlyActCurator.statusCode, 403, monthlyActCurator.body);

		await withFixtureTenant(ORG_A, async (tx) => {
			await assert.rejects(
				() =>
					createCorporateContractInTx(tx, ORG_A, {
						companyName: "ООО КроссТенант",
						companyInn: "7701234567",
						depositBalanceKopecks: 100_000,
						defaultEmployeeLimitKopecks: 50_000,
						defaultCopayCompanyBps: 5000,
						validFrom: "2026-01-01",
						validTo: "2027-12-31",
						isActive: true,
						members: [{ patientId: PATIENT_B1, personalLimitKopecks: 50_000, isActive: true }],
					}),
				(err: unknown) =>
					err instanceof CorporateContractDomainError &&
					err.statusCode === 404 &&
					err.errorCode === "PatientNotFound",
			);

			const corp = await createCorporateContractInTx(tx, ORG_A, {
				companyName: "ООО Валидный",
				companyInn: "7701234568",
				depositBalanceKopecks: 100_000,
				defaultEmployeeLimitKopecks: 50_000,
				defaultCopayCompanyBps: 5000,
				validFrom: "2026-01-01",
				validTo: "2027-12-31",
				isActive: true,
				members: [],
			});
			await assert.rejects(
				() =>
					addCorporateContractMemberInTx(tx, ORG_A, corp.contract.id, {
						patientId: PATIENT_B1,
						personalLimitKopecks: 50_000,
						isActive: true,
					}),
				(err: unknown) =>
					err instanceof CorporateContractDomainError &&
					err.statusCode === 404 &&
					err.errorCode === "PatientNotFound",
			);
		});

		const parseKey = crypto.randomUUID();
		const parseBody = {
			patientId: PATIENT_A1,
			fileName: "idem.txt",
			mimeType: "text/plain" as const,
			documentText: "Гарантийное письмо № GP-IDEM-183\nЛимит: 25000 руб\n",
		};
		const parse1 = await app.inject({
			method: "POST",
			url: "/api/insurance/guarantee-letters/parse-document",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
				"idempotency-key": parseKey,
			},
			payload: parseBody,
		});
		assert.equal(parse1.statusCode, 201, parse1.body);
		const parse2 = await app.inject({
			method: "POST",
			url: "/api/insurance/guarantee-letters/parse-document",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
				"idempotency-key": parseKey,
			},
			payload: parseBody,
		});
		assert.equal(parse2.statusCode, 201, parse2.body);
		assert.equal(parse2.headers["idempotency-replayed"], "true");
		const parseConflict = await app.inject({
			method: "POST",
			url: "/api/insurance/guarantee-letters/parse-document",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
				"idempotency-key": parseKey,
			},
			payload: { ...parseBody, documentText: "Другое письмо\nЛимит: 99999 руб\n" },
		});
		assert.equal(parseConflict.statusCode, 409, parseConflict.body);
	});

	test("Block 3.15: periodontogram enforces clinical.write (curator 403), serializes close vs DELETE, uses Russian errors", async () => {
		const curatorDraft = await app.inject({
			method: "POST",
			url: `/api/periodontogram/patients/${PATIENT_A1}/draft`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: curatorTokenA,
				"idempotency-key": crypto.randomUUID(),
			},
		});
		assert.equal(curatorDraft.statusCode, 403, curatorDraft.body);

		const snapId = crypto.randomUUID();
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(periodontogramSnapshots).values({
				id: snapId,
				organizationId: ORG_A,
				patientId: PATIENT_A1,
				status: "draft",
				recordedAt: new Date(),
				recordedByUserId: DOCTOR_A,
			});
		});

		const [closeRes, deleteRes] = await Promise.all([
			app.inject({
				method: "POST",
				url: `/api/periodontogram/snapshots/${snapId}/close`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
					"idempotency-key": crypto.randomUUID(),
				},
				payload: { notes: "Конкурентное закрытие" },
			}),
			app.inject({
				method: "DELETE",
				url: `/api/periodontogram/snapshots/${snapId}`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
					"idempotency-key": crypto.randomUUID(),
				},
			}),
		]);

		const statuses = [closeRes.statusCode, deleteRes.statusCode].sort();
		assert.ok(
			(closeRes.statusCode === 200 && (deleteRes.statusCode === 409 || deleteRes.statusCode === 404)) ||
				(deleteRes.statusCode === 204 && closeRes.statusCode === 404),
			`Unexpected race outcomes: ${statuses.join(",")}`,
		);
		if (closeRes.statusCode === 200) {
			const [existsAfter] = await withFixtureTenant(ORG_A, async (tx) =>
				tx
					.select({ status: periodontogramSnapshots.status })
					.from(periodontogramSnapshots)
					.where(and(eq(periodontogramSnapshots.organizationId, ORG_A), eq(periodontogramSnapshots.id, snapId))),
			);
			assert.equal(existsAfter?.status, "closed");
			assert.match(deleteRes.json<{ message?: string }>().message ?? "", /[А-Яа-я]/);
		}
	});

	test("Block 4.17 & 4.19: CSV formula injection neutralized; /api/imports/patients/commit handles idempotency, homonyms & encoding", async () => {
		const csv = reconciliationReportCsv({
			runId: "=CMD('calc')",
			generatedAt: "2026-12-22T08:00:00.000Z",
			balanced: false,
			checks: [
				{
					key: "formula",
					title: "+1+1",
					expected: "@SUM(A1)",
					actual: "-1+2",
					passed: false,
					detail: "ok",
				},
			],
			entityBreakdown: [],
			sourceMoneyTotalRub: null,
			loadedMoneyTotalRub: null,
			quarantinedMoneyTotalRub: null,
		});
		assert.ok(csv.includes("'=CMD('calc')"));
		assert.ok(csv.includes("'+1+1"));
		assert.ok(csv.includes("'@SUM(A1)"));
		assert.ok(csv.includes("'-1+2"));

		const idemKey = crypto.randomUUID();
		const impRunTag = crypto.randomUUID().slice(0, 6);
		const payload = {
			sourceName: `homonyms-${impRunTag}.csv`,
			sourceKind: "csv_text" as const,
			rawText: [
				"ФИО,Телефон,Дата рождения",
				`Тёзка Иван,+7900${Math.floor(1000000 + Math.random() * 8999999)},1990-01-01`,
				`Тёзка Иван,+7900${Math.floor(1000000 + Math.random() * 8999999)},1992-02-02`,
				`Тёзка Иван,,1995-03-03`,
			].join("\n"),
		};

		const imp1 = await app.inject({
			method: "POST",
			url: "/api/imports/patients/commit",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
				"idempotency-key": idemKey,
			},
			payload,
		});
		assert.equal(imp1.statusCode, 200, imp1.body);
		const json1 = imp1.json<{
			importedCount?: number;
		}>();
		assert.equal(json1.importedCount, 3);

		const impReplay = await app.inject({
			method: "POST",
			url: "/api/imports/patients/commit",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
				"idempotency-key": idemKey,
			},
			payload,
		});
		assert.equal(impReplay.statusCode, 200, impReplay.body);
		assert.equal(impReplay.headers["idempotency-replayed"], "true");

		const impConflict = await app.inject({
			method: "POST",
			url: "/api/imports/patients/commit",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
				"idempotency-key": idemKey,
			},
			payload: { ...payload, sourceName: "different.csv" },
		});
		assert.equal(impConflict.statusCode, 409, impConflict.body);
	});
});
