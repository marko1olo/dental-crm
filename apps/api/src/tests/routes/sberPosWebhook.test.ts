import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db, dbRaw } from "../../db/client.js";
import {
	auditEvents,
	fiscalReceiptQueue,
	generatedDocuments,
	organizations,
	patientInvoices,
	patients,
	payments,
	sberbankTransactions,
	users,
	visits,
} from "../../db/schema.js";
import { registerSberPosWebhookRoutes } from "../../routes/payments/sberWebhook/index.js";
import { verifySberPosWebhookChecksum } from "../../routes/payments/sberWebhook/signatureVerifier.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const TEST_NS = "sberPosWebhookTest";
const ORG_ID = fixtureUuid(TEST_NS, 1);
const USER_ID = fixtureUuid(TEST_NS, 2);
const PATIENT_ID = fixtureUuid(TEST_NS, 3);
const VISIT_ID = fixtureUuid(TEST_NS, 4);
const DOC_ID = fixtureUuid(TEST_NS, 5);
const INVOICE_ID = fixtureUuid(TEST_NS, 6);
const DOCTOR_USER_ID = fixtureUuid(TEST_NS, 7);
const REGISTRAR_USER_ID = fixtureUuid(TEST_NS, 8);
const SENIOR_ADMIN_USER_ID = fixtureUuid(TEST_NS, 9);
const SECRET_KEY = "test-sber-pos-webhook-secret-key-42";

function generatePosChecksum(
	params: Record<string, string>,
	secret: string,
): string {
	const sortedKeys = Object.keys(params).sort();
	const stringToSign = `${sortedKeys.map((k) => `${k};${params[k]}`).join(";")};`;
	return crypto.createHmac("sha256", secret).update(stringToSign).digest("hex");
}

describe("POST /api/payments/sberbank/pos/webhook — Security & Checksum Tests", () => {
	test("verifySberPosWebhookChecksum accepts valid HMAC-SHA256 checksum", () => {
		const params = { orderId: "pos-test-101", status: "SETTLED", amount: "350000" };
		const checksum = generatePosChecksum(params, SECRET_KEY);
		const result = verifySberPosWebhookChecksum(
			{ ...params, checksum },
			SECRET_KEY,
			checksum,
		);
		assert.equal(result, true);
	});

	test("verifySberPosWebhookChecksum rejects forged checksum or tampered params", () => {
		const params = { orderId: "pos-test-101", status: "SETTLED", amount: "350000" };
		const checksum = generatePosChecksum(params, SECRET_KEY);
		const resultWrongSecret = verifySberPosWebhookChecksum(
			{ ...params, checksum },
			"wrong-secret-key",
			checksum,
		);
		assert.equal(resultWrongSecret, false);

		const resultTampered = verifySberPosWebhookChecksum(
			{ ...params, amount: "999999", checksum },
			SECRET_KEY,
			checksum,
		);
		assert.equal(resultTampered, false);
	});
});

describe("Sber POS Webhook & Acquiring Endpoints Integration Suite", () => {
	let app: FastifyInstance;
	let staffToken = "";
	const originalSecret = process.env.SBERBANK_POS_WEBHOOK_SECRET;

	before(async () => {
		process.env.SBERBANK_POS_WEBHOOK_SECRET = SECRET_KEY;
		app = createTenantTestApp();
		await registerSberPosWebhookRoutes(app);
		staffToken = signToken(
			{ organizationId: ORG_ID, userId: USER_ID, role: "owner" },
			authTokenSecret(),
		);

		await dbRaw.execute(
			sql`ALTER TABLE "sberbank_transactions" ADD COLUMN IF NOT EXISTS "visit_id" text;`,
		);
		await dbRaw.execute(
			sql`ALTER TABLE "sberbank_transactions" ADD COLUMN IF NOT EXISTS "document_id" text;`,
		);
		await dbRaw.execute(
			sql`ALTER TABLE "sberbank_transactions" ADD COLUMN IF NOT EXISTS "invoice_id" text;`,
		);
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async () => {
				await db
					.insert(organizations)
					.values({
						id: ORG_ID,
						name: "Sber POS Webhook Integration Test Clinic",
						clinicMode: "small_clinic",
					})
					.onConflictDoNothing();
				await db
					.insert(users)
					.values([
						{
							id: USER_ID,
							organizationId: ORG_ID,
							fullName: "Владелец Тестовой Клиники",
							role: "owner",
						},
						{
							id: DOCTOR_USER_ID,
							organizationId: ORG_ID,
							fullName: "Врач Тестовой Клиники",
							role: "doctor",
						},
						{
							id: REGISTRAR_USER_ID,
							organizationId: ORG_ID,
							fullName: "Регистратор Тестовой Клиники",
							role: "registrar",
						},
						{
							id: SENIOR_ADMIN_USER_ID,
							organizationId: ORG_ID,
							fullName: "Старший Админ Тестовой Клиники",
							role: "senior_admin",
						},
					])
					.onConflictDoNothing();
				await db
					.insert(patients)
					.values({
						id: PATIENT_ID,
						organizationId: ORG_ID,
						fullName: "Иван Тестовый Пос",
					})
					.onConflictDoNothing();
				await db
					.insert(visits)
					.values({
						id: VISIT_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						status: "signed",
					})
					.onConflictDoNothing();
				await db
					.insert(generatedDocuments)
					.values({
						id: DOC_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						visitId: VISIT_ID,
						kind: "completed_works_act",
						status: "draft",
						title: "Акт услуг POS",
					})
					.onConflictDoNothing();
				await db
					.insert(patientInvoices)
					.values({
						id: INVOICE_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						visitId: VISIT_ID,
						status: "draft",
						totalPriceKopecks: 350000n,
					})
					.onConflictDoNothing();
			});
	});

	after(async () => {
		if (originalSecret !== undefined) {
			process.env.SBERBANK_POS_WEBHOOK_SECRET = originalSecret;
		} else {
			delete process.env.SBERBANK_POS_WEBHOOK_SECRET;
		}

		await purgeFixtureOrganizations([ORG_ID]);
		await app.close();
	});

	test("1. Reject webhook with missing checksum (HTTP 400)", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/webhook",
			payload: { orderId: "pos-order-no-sig", status: "SETTLED" },
		});
		assert.equal(response.statusCode, 400);
		assert.equal(response.json().error, "MissingChecksum");
	});

	test("2. Reject webhook with invalid checksum (HTTP 401)", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/webhook",
			payload: {
				orderId: "pos-order-bad-sig",
				status: "SETTLED",
				checksum: "bad_signature_value",
			},
		});
		assert.equal(response.statusCode, 401);
		assert.equal(response.json().error, "InvalidChecksum");
	});

	test("3. Return 404 for non-existent orderId", async () => {
		const params = { orderId: "pos-order-unknown-999", status: "SETTLED" };
		const checksum = generatePosChecksum(params, SECRET_KEY);
		const response = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/webhook",
			payload: { ...params, checksum },
		});
		assert.equal(response.statusCode, 404);
		assert.equal(response.json().error, "TransactionNotFound");
	});

	test("4. Process SETTLED webhook atomically with amountKopecks, invoice reconciliation, and fiscal receipt", async () => {

		const orderId = "pos-order-settle-001";
		const amountKopecks = 350000; // 3,500.00 RUB

		// Seed pending transaction
		await withFixtureTenant(ORG_ID, async () => {
			await db.insert(sberbankTransactions).values({
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				visitId: VISIT_ID,
				documentId: DOC_ID,
				invoiceId: INVOICE_ID,
				orderId,
				amountKopecks: BigInt(amountKopecks),
				status: "pending",
			});
		});

		const params = {
			orderId,
			status: "SETTLED",
			amount: String(amountKopecks),
		};
		const checksum = generatePosChecksum(params, SECRET_KEY);

		const response = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/webhook",
			payload: { ...params, checksum },
		});

		assert.equal(response.statusCode, 200);
		const body = response.json();
		assert.equal(body.success, true);
		assert.equal(body.status, "SETTLED");

		// Verify payments row has exact amountKopecks
		const [pRow] = await withFixtureTenant(ORG_ID, async () =>
			db
				.select()
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, ORG_ID),
						eq(payments.clientMutationId, `sberpos:${orderId}`),
					),
				),
		);
		assert.ok(pRow);
		assert.equal(pRow.status, "paid");
		assert.equal(Number(pRow.amountKopecks), 350000);

		// Verify generated document marked as issued
		const [doc] = await withFixtureTenant(ORG_ID, async () =>
			db
				.select()
				.from(generatedDocuments)
				.where(
					and(
						eq(generatedDocuments.organizationId, ORG_ID),
						eq(generatedDocuments.id, DOC_ID),
					),
				),
		);
		assert.ok(doc);
		assert.equal(doc.status, "issued");

		// Verify patient invoice reconciled to paid
		const [inv] = await withFixtureTenant(ORG_ID, async () =>
			db
				.select()
				.from(patientInvoices)
				.where(
					and(
						eq(patientInvoices.organizationId, ORG_ID),
						eq(patientInvoices.id, INVOICE_ID),
					),
				),
		);
		assert.ok(inv);
		assert.equal(inv.status, "paid");

		// Verify 54-FZ receipt queued
		const [receipt] = await withFixtureTenant(ORG_ID, async () =>
			db
				.select()
				.from(fiscalReceiptQueue)
				.where(
					and(
						eq(fiscalReceiptQueue.organizationId, ORG_ID),
						eq(fiscalReceiptQueue.paymentId, pRow.id),
					),
				),
		);
		assert.ok(receipt);
		assert.equal(receipt.receiptType, "income");
		assert.equal(receipt.status, "pending_print");
	});

	test("5. Idempotent repeat webhook returns 200 without creating duplicate payment rows", async () => {

		const orderId = "pos-order-settle-001";
		const params = {
			orderId,
			status: "SETTLED",
			amount: "350000",
		};
		const checksum = generatePosChecksum(params, SECRET_KEY);

		const response = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/webhook",
			payload: { ...params, checksum },
		});

		assert.equal(response.statusCode, 200);
		const body = response.json();
		assert.equal(body.success, true);
		assert.equal(body.processed, false);
		assert.equal(body.reason, "already_processed");

		// Ensure payments count is still exactly 1
		const pRows = await withFixtureTenant(ORG_ID, async () =>
			db
				.select()
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, ORG_ID),
						eq(payments.clientMutationId, `sberpos:${orderId}`),
					),
				),
		);
		assert.equal(pRows.length, 1);
	});

	test("6. Handle REFUNDED webhook transition", async () => {

		const orderId = "pos-order-settle-001";
		const params = {
			orderId,
			status: "REFUNDED",
		};
		const checksum = generatePosChecksum(params, SECRET_KEY);

		const response = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/webhook",
			payload: { ...params, checksum },
		});

		assert.equal(response.statusCode, 200);
		const body = response.json();
		assert.equal(body.success, true);
		assert.equal(body.status, "REFUNDED");

		// Verify payments row is marked refunded
		const [pRow] = await withFixtureTenant(ORG_ID, async () =>
			db
				.select()
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, ORG_ID),
						eq(payments.clientMutationId, `sberpos:${orderId}`),
					),
				),
		);
		assert.ok(pRow);
		assert.equal(pRow.status, "refunded");
	});

	test("7. Void / Reversal endpoint rejects non-existent transaction with 404", async () => {

		const staffToken = signToken(
			{
				organizationId: ORG_ID,
				userId: USER_ID,
				role: "administrator",
			},
			authTokenSecret(),
			3600,
		);

		const response = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/void",
			headers: {
				"x-dente-staff-token": staffToken,
			},
			payload: { orderId: "pos-order-nonexistent-777", reason: "Customer changed mind" },
		});

		assert.equal(response.statusCode, 404);
		assert.equal(response.json().error, "TransactionNotFound");
	});

	test("8. [W12-FIN-05] SETTLED transaction refuses downgrade back to AUTHORIZED or FAILED", async () => {

		const orderId = "pos-order-lock-settled-008";
		const amountKopecks = 250000;
		await withFixtureTenant(ORG_ID, async () => {
			await db.insert(sberbankTransactions).values({
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				orderId,
				amountKopecks: BigInt(amountKopecks),
				status: "SETTLED",
			});
		});

		const authParams = { orderId, status: "AUTHORIZED", amount: String(amountKopecks) };
		const authRes = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/webhook",
			payload: { ...authParams, checksum: generatePosChecksum(authParams, SECRET_KEY) },
		});
		assert.equal(authRes.statusCode, 200);
		assert.equal(authRes.json().processed, false);
		assert.equal(authRes.json().reason, "already_processed");

		const failParams = { orderId, status: "FAILED" };
		const failRes = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/webhook",
			payload: { ...failParams, checksum: generatePosChecksum(failParams, SECRET_KEY) },
		});
		assert.equal(failRes.statusCode, 200);
		assert.equal(failRes.json().processed, false);
		assert.equal(failRes.json().reason, "already_processed");

		const [txAfter] = await withFixtureTenant(ORG_ID, async () =>
			db
				.select()
				.from(sberbankTransactions)
				.where(and(eq(sberbankTransactions.organizationId, ORG_ID), eq(sberbankTransactions.orderId, orderId))),
		);
		assert.equal(txAfter?.status, "SETTLED");
	});

	test("9. [DeadRoutes-Zero] POS status/transaction/void enforce RBAC (401/403) and write audit_events without PAN secrets", async () => {
		const orderId = `pos-audit-${crypto.randomUUID().slice(0, 8)}`;
		const doctorToken = signToken(
			{ organizationId: ORG_ID, userId: DOCTOR_USER_ID, role: "doctor" },
			authTokenSecret(),
			3600,
		);
		const registrarToken = signToken(
			{ organizationId: ORG_ID, userId: REGISTRAR_USER_ID, role: "registrar" },
			authTokenSecret(),
			3600,
		);
		const seniorAdminToken = signToken(
			{ organizationId: ORG_ID, userId: SENIOR_ADMIN_USER_ID, role: "senior_admin" },
			authTokenSecret(),
			3600,
		);

		const unauthStatus = await app.inject({
			method: "GET",
			url: `/api/payments/sberbank/pos/status/${orderId}`,
		});
		assert.equal(unauthStatus.statusCode, 401);

		const doctorStatus = await app.inject({
			method: "GET",
			url: `/api/payments/sberbank/pos/status/${orderId}`,
			headers: { "x-dente-staff-token": doctorToken },
		});
		assert.equal(doctorStatus.statusCode, 403);

		const doctorVoid = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/void",
			headers: { "x-dente-staff-token": doctorToken, "idempotency-key": crypto.randomUUID() },
			payload: { orderId },
		});
		assert.equal(doctorVoid.statusCode, 403);

		const txRes = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/transaction",
			headers: { "x-dente-staff-token": staffToken, "idempotency-key": crypto.randomUUID() },
			payload: {
				orderId,
				patientId: PATIENT_ID,
				amountKopecks: 123456,
				operation: "sale",
				originalRrn: "445566778899",
				originalAuthCode: "AB1234",
				cardHash: "2200********1234",
				cardIssuer: "МИР",
			},
		});
		assert.equal(txRes.statusCode, 200, txRes.body);

		const statusRes = await app.inject({
			method: "GET",
			url: `/api/payments/sberbank/pos/status/${orderId}`,
			headers: { "x-dente-staff-token": staffToken },
		});
		assert.equal(statusRes.statusCode, 200, statusRes.body);
		assert.equal(statusRes.json().status, "SETTLED");
		assert.equal(statusRes.json().amountKopecks, 123456);

		const registrarStatus = await app.inject({
			method: "GET",
			url: `/api/payments/sberbank/pos/status/${orderId}`,
			headers: { "x-dente-staff-token": registrarToken },
		});
		assert.equal(registrarStatus.statusCode, 200, registrarStatus.body);

		const seniorAdminStatus = await app.inject({
			method: "GET",
			url: `/api/payments/sberbank/pos/status/${orderId}`,
			headers: { "x-dente-staff-token": seniorAdminToken },
		});
		assert.equal(seniorAdminStatus.statusCode, 200, seniorAdminStatus.body);

		const voidRes = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/void",
			headers: { "x-dente-staff-token": staffToken, "idempotency-key": crypto.randomUUID() },
			payload: { orderId, reason: "Тестовая отмена" },
		});
		assert.equal(voidRes.statusCode, 200, voidRes.body);
		assert.equal(voidRes.json().status, "REVERSED");

		const auditRows = await withFixtureTenant(ORG_ID, async () =>
			db
				.select()
				.from(auditEvents)
				.where(eq(auditEvents.organizationId, ORG_ID)),
		);
		const settledAudit = auditRows.find(
			(a) => a.action === "sber_pos_settled" && a.reason?.includes(orderId),
		);
		const voidedAudit = auditRows.find(
			(a) => a.action === "sber_pos_voided" && a.reason?.includes(orderId),
		);
		assert.ok(settledAudit, "sber_pos_settled audit event must be written");
		assert.ok(voidedAudit, "sber_pos_voided audit event must be written");
		assert.equal(settledAudit.reason?.includes("22001234"), false);
		assert.equal(voidedAudit.reason?.includes("Тестовая отмена"), true);
	});
});
