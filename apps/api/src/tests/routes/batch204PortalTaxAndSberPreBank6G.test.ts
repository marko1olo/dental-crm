/**
 * Batch204 — Regression 6G suite under live PostgreSQL 18 + `FORCE RLS` (`NOSUPERUSER NOBYPASSRLS`).
 *
 * Covers:
 *  1. `portalTaxCertRoutes` never substitutes phantom `"Стоматологическая клиника"` or `"Руководитель клиники"`
 *     across `/tax-certificate/preview`, `/tax-certificate/html`, `/tax-certificate/download`, and `/clinical-extract/html`,
 *     while preserving real clinic names and real active owner signatories.
 *  2. `POST /api/sberbank/pay` pre-bank open card order guard (`409 CardOrderAlreadyPending`):
 *     - skips open `SBPA%` SBP QR rows (does NOT block card link creation),
 *     - blocks duplicate open `pending` and `WAITING_FOR_CARD` card orders with a NEW `Idempotency-Key` (`bankCallCount === 0`),
 *     - replays the SAME `Idempotency-Key` cleanly via `idempotencyPlugin` (`200`, zero extra bank calls),
 *     - skips self-conflict when bank echoes `orderId === idempotencyKey` without `idempotencyPlugin`,
 *     - allows different `amountKopecks` and ignores terminal `failed` rows,
 *     - enforces cross-tenant `FORCE RLS` isolation under `withTxLocalRlsTesterRole`.
 */

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	organizations,
	patientInvoices,
	patients,
	payments,
	sberbankTransactions,
	users,
} from "../../db/schema.js";
import { registerPortalTaxCertRoutes } from "../../routes/portal/portalTaxCertRoutes.js";
import { PORTAL_TOKEN_KIND } from "../../routes/portal/types.js";
import { registerSberbankPayRoute } from "../../routes/sberbankRoutes/sberbankPayRoute.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import {
	createIdempotentTenantTestApp,
	createTenantTestApp,
} from "../support/tenantTestApp.js";

const NS = `batch204_${randomBytes(4).toString("hex")}`;
const ORG_EMPTY = fixtureUuid(NS, 1);
const ORG_MAIN = fixtureUuid(NS, 2);
const ORG_FOREIGN = fixtureUuid(NS, 3);
const ALL_ORGS = [ORG_EMPTY, ORG_MAIN, ORG_FOREIGN] as const;

const OWNER_MAIN = fixtureUuid(NS, 10);
const OWNER_FOREIGN = fixtureUuid(NS, 11);

const PAT_EMPTY = fixtureUuid(NS, 20);
const PAT_MAIN = fixtureUuid(NS, 21);
const PAT_FOREIGN = fixtureUuid(NS, 22);

const INV_SBP_THEN_CARD = fixtureUuid(NS, 30);
const INV_WAITING_CARD = fixtureUuid(NS, 31);
const INV_REPLAY = fixtureUuid(NS, 32);
const INV_SELF_ECHO = fixtureUuid(NS, 33);
const INV_PARTIAL_AND_FAILED = fixtureUuid(NS, 34);
const INV_FOREIGN = fixtureUuid(NS, 35);

const ORDER_PORTAL_WAITING = `CARD-PORTAL-${NS.slice(-6)}`;
const ORDER_SBPA_QR = `SBPA${NS.slice(-6).toUpperCase()}00000000000000000001`;
const ORDER_FAILED = `CARD-FAIL-${NS.slice(-6)}`;
const ORDER_FOREIGN = `CARD-FOREIGN-${NS.slice(-6)}`;
const SELF_ECHO_KEY = generateUuidV7();

describe("Batch204 — portal tax cert honesty & sberbankPay pre-bank guard (6G)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let idempotentApp: FastifyInstance;
	let portalEmptyToken = "";
	let portalMainToken = "";
	let ownerMainHeaders: Record<string, string> = {};
	let bankCallCount = 0;
	let nextBankOrderId: string | undefined;

	const prevAppUrl = process.env.APP_URL;

	before(async () => {
		process.env.APP_URL = "https://clinic-b204.example.invalid";
		await purgeFixtureOrganizations([...ALL_ORGS]);

		await withFixtureTenant(ORG_EMPTY, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_EMPTY,
				name: "   ",
				medicalLicenseNumber: "Л041-01137-77/00999999",
			});
			await tx.insert(patients).values({
				id: PAT_EMPTY,
				organizationId: ORG_EMPTY,
				fullName: "Тестов Пациент Пустой",
				phone: "+79001002204",
			});
			await tx.insert(payments).values({
				id: fixtureUuid(NS, 40),
				organizationId: ORG_EMPTY,
				patientId: PAT_EMPTY,
				amountKopecks: 250_000n,
				method: "card",
				status: "paid",
				paidAt: new Date("2026-06-15T10:00:00.000Z"),
				note: "Терапевтический осмотр",
			});
		});

		await withFixtureTenant(ORG_MAIN, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_MAIN,
				name: "Клиника Синтетик 204",
				inn: "7701234567",
			});
			await tx.insert(users).values({
				id: OWNER_MAIN,
				organizationId: ORG_MAIN,
				fullName: "Владелец Главный 204",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_MAIN,
				organizationId: ORG_MAIN,
				fullName: "Пациент Основной 204",
				phone: "+79001002205",
			});
			await tx.insert(payments).values({
				id: fixtureUuid(NS, 41),
				organizationId: ORG_MAIN,
				patientId: PAT_MAIN,
				amountKopecks: 300_000n,
				method: "cash",
				status: "paid",
				paidAt: new Date("2026-07-10T10:00:00.000Z"),
				note: "Гигиена полости рта",
			});
			await tx.insert(patientInvoices).values([
				{ id: INV_SBP_THEN_CARD, organizationId: ORG_MAIN, patientId: PAT_MAIN, status: "issued", totalPriceKopecks: 500_000n },
				{ id: INV_WAITING_CARD, organizationId: ORG_MAIN, patientId: PAT_MAIN, status: "issued", totalPriceKopecks: 400_000n },
				{ id: INV_REPLAY, organizationId: ORG_MAIN, patientId: PAT_MAIN, status: "issued", totalPriceKopecks: 350_000n },
				{ id: INV_SELF_ECHO, organizationId: ORG_MAIN, patientId: PAT_MAIN, status: "issued", totalPriceKopecks: 420_000n },
				{ id: INV_PARTIAL_AND_FAILED, organizationId: ORG_MAIN, patientId: PAT_MAIN, status: "issued", totalPriceKopecks: 600_000n },
			]);
			await tx.insert(sberbankTransactions).values([
				{
					id: fixtureUuid(NS, 50),
					organizationId: ORG_MAIN,
					patientId: PAT_MAIN,
					invoiceId: INV_SBP_THEN_CARD,
					orderId: ORDER_SBPA_QR,
					amountKopecks: 500_000n,
					status: "WAITING_FOR_CARD",
				},
				{
					id: fixtureUuid(NS, 51),
					organizationId: ORG_MAIN,
					patientId: PAT_MAIN,
					invoiceId: INV_WAITING_CARD,
					orderId: ORDER_PORTAL_WAITING,
					amountKopecks: 400_000n,
					status: "WAITING_FOR_CARD",
				},
				{
					id: fixtureUuid(NS, 52),
					organizationId: ORG_MAIN,
					patientId: PAT_MAIN,
					invoiceId: INV_PARTIAL_AND_FAILED,
					orderId: ORDER_FAILED,
					amountKopecks: 600_000n,
					status: "failed",
				},
			]);
		});

		await withFixtureTenant(ORG_FOREIGN, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_FOREIGN,
				name: "Чужая Клиника 204",
			});
			await tx.insert(users).values({
				id: OWNER_FOREIGN,
				organizationId: ORG_FOREIGN,
				fullName: "Владелец Чужой 204",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_FOREIGN,
				organizationId: ORG_FOREIGN,
				fullName: "Чужой Пациент 204",
				phone: "+79001002299",
			});
			await tx.insert(patientInvoices).values({
				id: INV_FOREIGN,
				organizationId: ORG_FOREIGN,
				patientId: PAT_FOREIGN,
				status: "issued",
				totalPriceKopecks: 900_000n,
			});
			await tx.insert(sberbankTransactions).values({
				id: fixtureUuid(NS, 59),
				organizationId: ORG_FOREIGN,
				patientId: PAT_FOREIGN,
				invoiceId: INV_FOREIGN,
				orderId: ORDER_FOREIGN,
				amountKopecks: 900_000n,
				status: "pending",
			});
		});

		const secret = authTokenSecret();
		portalEmptyToken = signToken(
			{ sub: PAT_EMPTY, organizationId: ORG_EMPTY, kind: PORTAL_TOKEN_KIND, jti: randomUUID() },
			secret,
			3600,
		);
		portalMainToken = signToken(
			{ sub: PAT_MAIN, organizationId: ORG_MAIN, kind: PORTAL_TOKEN_KIND, jti: randomUUID() },
			secret,
			3600,
		);
		const mainClinicToken = signToken({ organizationId: ORG_MAIN, type: "clinic" }, secret, 3600);
		const mainStaffSession = await issueStaffSession({
			organizationId: ORG_MAIN,
			user: { id: OWNER_MAIN, fullName: "Владелец Главный 204", role: "owner" },
		});
		ownerMainHeaders = {
			[CLINIC_TOKEN_HEADER]: mainClinicToken,
			[STAFF_TOKEN_HEADER]: mainStaffSession.staffToken,
		};

		const createSpyClient = () => ({
			registerOrder: async (orderNumber: string) => {
				bankCallCount += 1;
				const orderId = nextBankOrderId ?? `sber-b204-${bankCallCount}-${orderNumber.slice(0, 6)}`;
				nextBankOrderId = undefined;
				return {
					orderId,
					formUrl: `https://ecomtest.sberbank.ru/payment/merchants/synthetic/${orderId}`,
				};
			},
		});

		app = createTenantTestApp();
		await app.register(registerPortalTaxCertRoutes, { prefix: "/api/portal" });
		await registerSberbankPayRoute(app, { createClient: createSpyClient });
		await app.ready();

		idempotentApp = await createIdempotentTenantTestApp();
		await registerSberbankPayRoute(idempotentApp, { createClient: createSpyClient });
		await idempotentApp.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_MAIN, ORG_MAIN);
		invalidateStaffSessionCache(OWNER_FOREIGN, ORG_FOREIGN);
		if (prevAppUrl === undefined) {
			delete process.env.APP_URL;
		} else {
			process.env.APP_URL = prevAppUrl;
		}
		await app.close();
		await idempotentApp.close();
		await purgeFixtureOrganizations([...ALL_ORGS]);
	});

	it("1. portalTaxCertRoutes omits phantom clinic name and phantom signatory when org.name and staff are empty", async () => {
		const previewRes = await app.inject({
			method: "GET",
			url: "/api/portal/tax-certificate/preview?year=2026",
			headers: { authorization: `Bearer ${portalEmptyToken}` },
		});
		assert.equal(previewRes.statusCode, 200, previewRes.body);
		const preview = previewRes.json();
		assert.equal(preview.certificate.clinic.name, "");
		assert.equal(preview.certificate.electronicSignatureAudit.signedBy, "");
		assert.equal(previewRes.body.includes("Стоматологическая клиника"), false);
		assert.equal(previewRes.body.includes("Руководитель клиники"), false);

		for (const url of [
			"/api/portal/tax-certificate/html?year=2026",
			"/api/portal/tax-certificate/download?year=2026",
		]) {
			const htmlRes = await app.inject({
				method: "GET",
				url,
				headers: { authorization: `Bearer ${portalEmptyToken}` },
			});
			assert.equal(htmlRes.statusCode, 200, `${url}: ${htmlRes.body}`);
			assert.equal(htmlRes.body.includes("Стоматологическая клиника"), false, url);
			assert.equal(htmlRes.body.includes("Руководитель клиники"), false, url);
			assert.equal(htmlRes.body.includes("Тестов Пациент Пустой"), true, url);
		}

		const extractRes = await app.inject({
			method: "GET",
			url: "/api/portal/clinical-extract/html",
			headers: { authorization: `Bearer ${portalEmptyToken}` },
		});
		assert.equal(extractRes.statusCode, 200, extractRes.body);
		assert.equal(extractRes.body.includes("Стоматологическая клиника"), false);
		assert.equal(extractRes.body.includes("• Лицензия"), false);
		assert.equal(extractRes.body.includes("Лицензия Л041-01137-77/00999999"), true);
		assert.equal(extractRes.body.includes("Тестов Пациент Пустой"), true);

		// Positive control: real clinic name and real active owner signatory preserved
		const mainPreviewRes = await app.inject({
			method: "GET",
			url: "/api/portal/tax-certificate/preview?year=2026",
			headers: { authorization: `Bearer ${portalMainToken}` },
		});
		assert.equal(mainPreviewRes.statusCode, 200, mainPreviewRes.body);
		const mainPreview = mainPreviewRes.json();
		assert.equal(mainPreview.certificate.clinic.name, "Клиника Синтетик 204");
		assert.equal(mainPreview.certificate.electronicSignatureAudit.signedBy, "Владелец Главный 204");
	});

	it("2. sberbankPayRoute ignores SBPA% QR, blocks duplicate pending/WAITING_FOR_CARD pre-bank (409), allows replay and distinct amounts/terminal failed rows", async () => {
		bankCallCount = 0;

		// A. Open SBPA% QR row on INV_SBP_THEN_CARD must NOT block card link creation
		const afterSbpRes = await app.inject({
			method: "POST",
			url: "/api/sberbank/pay",
			headers: { ...ownerMainHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PAT_MAIN,
				invoiceId: INV_SBP_THEN_CARD,
				amountKopecks: 500_000,
			},
		});
		assert.equal(afterSbpRes.statusCode, 200, afterSbpRes.body);
		const createdOrderId = afterSbpRes.json().orderId as string;
		assert.equal(bankCallCount, 1);

		// B. Second POST with NEW Idempotency-Key -> 409 CardOrderAlreadyPending, bankCallCount stays 1
		const dupPendingRes = await app.inject({
			method: "POST",
			url: "/api/sberbank/pay",
			headers: { ...ownerMainHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PAT_MAIN,
				invoiceId: INV_SBP_THEN_CARD,
				amountKopecks: 500_000,
			},
		});
		assert.equal(dupPendingRes.statusCode, 409, dupPendingRes.body);
		assert.equal(dupPendingRes.json().error, "CardOrderAlreadyPending");
		assert.equal(dupPendingRes.json().orderId, createdOrderId);
		assert.equal(bankCallCount, 1);

		// C. Existing portal WAITING_FOR_CARD row blocks staff sberbank/pay pre-bank (bankCallCount stays 1)
		const dupWaitingRes = await app.inject({
			method: "POST",
			url: "/api/sberbank/pay",
			headers: { ...ownerMainHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PAT_MAIN,
				invoiceId: INV_WAITING_CARD,
				amountKopecks: 400_000,
			},
		});
		assert.equal(dupWaitingRes.statusCode, 409, dupWaitingRes.body);
		assert.equal(dupWaitingRes.json().error, "CardOrderAlreadyPending");
		assert.equal(dupWaitingRes.json().orderId, ORDER_PORTAL_WAITING);
		assert.equal(bankCallCount, 1);

		// D. Different amountKopecks on INV_WAITING_CARD does NOT falsely collide
		const diffAmountRes = await app.inject({
			method: "POST",
			url: "/api/sberbank/pay",
			headers: { ...ownerMainHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PAT_MAIN,
				invoiceId: INV_WAITING_CARD,
				amountKopecks: 200_000,
			},
		});
		assert.equal(diffAmountRes.statusCode, 200, diffAmountRes.body);
		assert.equal(bankCallCount, 2);

		// E. Terminal failed row on INV_PARTIAL_AND_FAILED does NOT block creating a new payment link
		const afterFailedRes = await app.inject({
			method: "POST",
			url: "/api/sberbank/pay",
			headers: { ...ownerMainHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PAT_MAIN,
				invoiceId: INV_PARTIAL_AND_FAILED,
				amountKopecks: 600_000,
			},
		});
		assert.equal(afterFailedRes.statusCode, 200, afterFailedRes.body);
		assert.equal(bankCallCount, 3);

		// F. Same Idempotency-Key replay via idempotencyPlugin -> 200 replay, zero extra bank call
		const replayKey = generateUuidV7();
		const replay1 = await idempotentApp.inject({
			method: "POST",
			url: "/api/sberbank/pay",
			headers: { ...ownerMainHeaders, "idempotency-key": replayKey },
			payload: {
				patientId: PAT_MAIN,
				invoiceId: INV_REPLAY,
				amountKopecks: 350_000,
			},
		});
		const replay2 = await idempotentApp.inject({
			method: "POST",
			url: "/api/sberbank/pay",
			headers: { ...ownerMainHeaders, "idempotency-key": replayKey },
			payload: {
				patientId: PAT_MAIN,
				invoiceId: INV_REPLAY,
				amountKopecks: 350_000,
			},
		});
		assert.equal(replay1.statusCode, 200, replay1.body);
		assert.equal(replay2.statusCode, 200, replay2.body);
		assert.equal(replay2.headers["idempotency-replayed"], "true");
		assert.equal(replay2.json().orderId, replay1.json().orderId);
		assert.equal(bankCallCount, 4);

		// G. Without idempotencyPlugin, retry when bank echoed orderId === idempotencyKey does NOT self-conflict with 409
		nextBankOrderId = SELF_ECHO_KEY;
		const echo1 = await app.inject({
			method: "POST",
			url: "/api/sberbank/pay",
			headers: { ...ownerMainHeaders, "idempotency-key": SELF_ECHO_KEY },
			payload: {
				patientId: PAT_MAIN,
				invoiceId: INV_SELF_ECHO,
				amountKopecks: 420_000,
			},
		});
		nextBankOrderId = SELF_ECHO_KEY;
		const echo2 = await app.inject({
			method: "POST",
			url: "/api/sberbank/pay",
			headers: { ...ownerMainHeaders, "idempotency-key": SELF_ECHO_KEY },
			payload: {
				patientId: PAT_MAIN,
				invoiceId: INV_SELF_ECHO,
				amountKopecks: 420_000,
			},
		});
		assert.equal(echo1.statusCode, 200, echo1.body);
		assert.equal(echo2.statusCode, 200, echo2.body);
		assert.equal(echo2.json().orderId, SELF_ECHO_KEY);
		assert.equal(bankCallCount, 6);
	});

	it("3. FORCE RLS under NOSUPERUSER NOBYPASSRLS isolates foreign tenant rows", async () => {
		await withTxLocalRlsTesterRole({ tenantId: ORG_MAIN }, async (tx) => {
			const roleRes = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
				sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
			);
			assert.equal(roleRes.rows[0]?.rolsuper, false);
			assert.equal(roleRes.rows[0]?.rolbypassrls, false);

			const foreignInv = await tx
				.select({ id: patientInvoices.id })
				.from(patientInvoices)
				.where(eq(patientInvoices.id, INV_FOREIGN));
			assert.equal(foreignInv.length, 0);

			const foreignTx = await tx
				.select({ id: sberbankTransactions.id })
				.from(sberbankTransactions)
				.where(
					and(
						eq(sberbankTransactions.orderId, ORDER_FOREIGN),
						eq(sberbankTransactions.organizationId, ORG_FOREIGN),
					),
				);
			assert.equal(foreignTx.length, 0);

			const ownTx = await tx
				.select({ orderId: sberbankTransactions.orderId })
				.from(sberbankTransactions)
				.where(
					and(
						eq(sberbankTransactions.organizationId, ORG_MAIN),
						eq(sberbankTransactions.invoiceId, INV_WAITING_CARD),
						eq(sberbankTransactions.status, "WAITING_FOR_CARD"),
					),
				);
			assert.equal(ownTx.length, 1);
			assert.equal(ownTx[0]?.orderId, ORDER_PORTAL_WAITING);
		});

		// Verify API also rejects ORG_MAIN trying to initiate payment for foreign patient/invoice
		const crossRes = await app.inject({
			method: "POST",
			url: "/api/sberbank/pay",
			headers: { ...ownerMainHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PAT_FOREIGN,
				invoiceId: INV_FOREIGN,
				amountKopecks: 900_000,
			},
		});
		assert.equal(crossRes.statusCode, 404, crossRes.body);
		assert.equal(crossRes.json().error, "PatientNotFound");
	});
});
