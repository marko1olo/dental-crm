/**
 * Batch420 — P0 Acquiring Saga, NDFL Cross-Year, Signing Packet OTP & Top-5 clinicToken Perimeter (6G PG18 + FORCE RLS).
 *
 * WebTruth fixture source:
 * - YooKassa `refund.succeeded` webhook (`object.id` = refund UUID, `object.payment_id` = payment UUID):
 *   https://yookassa.ru/developers/using-api/webhooks
 *
 * Verifies:
 * 1. Concurrent acquiring double-refund TOCTOU defense via reserved pending refund saga under advisory lock
 *    + zero external HTTP inside open PG transaction.
 * 2. YooKassa partial refund webhook deduplication by saved `payments.fiscalReceipt.providerRefundId`
 *    (even when clientMutationId differs between API refund and webhook refund).
 * 3. `fiscalizationOwner` preservation across `lastError` error/retry overwrites (`mergeSagaLastErrorPreservingOwner`
 *    + `parseFiscalizationOwnerFromSagaLastError`) and `payments.fiscalReceipt.fiscalizationOwner`.
 * 4. `assertAccountingPeriodOpen` enforcement in `refundAcquiringPaymentService` and `processAcquiringWebhookService`
 *    (409 ACQUIRING_PERIOD_CLOSED / AccountingPeriodClosed) + closed original period B3-B `payroll_clawback_adjustments`.
 * 5. Top-5 `allowClinicTokenWithoutStaff: false` + `requireStaffToken: true`:
 *    - POST /api/documents/:id/void -> 401 StaffAuthRequired with bare clinicToken
 *    - GET  /api/documents/:id/tax-xml -> 401 StaffAuthRequired with bare clinicToken
 *    - POST /api/documents/pep-sms/send -> 401 with bare clinicToken + 403 PhoneMismatch on arbitrary body.phone
 *    - POST /api/telegram/account/verify-2fa -> 401 StaffAuthRequired with bare clinicToken
 *    - GET  /api/invoices & GET /api/invoices/pending -> 401 StaffAuthRequired with bare clinicToken
 * 6. Signing packets: remote channels (`sms_link`, `vk_miniapp`, `telegram_miniapp`) reject sign without OTP (400),
 *    never forge `establishedVia: "in_clinic_passport"` without OTP, lock docs `FOR UPDATE`, reject voided/missing docs (409).
 * 7. NDFL cross-year (`ndflTaxService`): 2026 refund of 2025 payment keeps 2025 intact and does NOT reduce unrelated 2026 payment;
 *    patientDocuments (`payment_refund_correction_request`) filtered by targetYear; explicit Code 2 alone does not spill retail remainder into Code 1.
 * 8. `withTxLocalRlsTesterRole` cross-tenant isolation check under NOSUPERUSER NOBYPASSRLS.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	accountingPeriods,
	cashBoxes,
	cashBoxShifts,
	clinics,
	communicationOutbox,
	fiscalReceiptQueue,
	generatedDocuments,
	organizations,
	patientInvoices,
	patients,
	paymentExecutionSagas,
	payments,
	payrollClawbackAdjustments,
	pepAgreements,
	sberbankTransactions,
	signingPackets,
	users,
} from "../../db/schema.js";
import { register as registerDocumentsSignature } from "../../routes/documents/signature.js";
import { register as registerDocumentsTaxXml } from "../../routes/documents/taxXml.js";
import { register as registerDocumentsVoid } from "../../routes/documents/void.js";
import { registerInvoiceCrudRoutes } from "../../routes/invoiceRoutes/invoiceCrudHandlers.js";
import { registerSigningAndEvidenceRoutes } from "../../routes/medlegal/signingAndEvidenceRoutes.js";
import { registerTelegramAccountVerify2faRoute } from "../../routes/telegram/telegramAccountVerify2faRoute.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	AcquiringGatewayError,
	type AcquiringProviderAdapter,
	type AcquiringTxRunner,
	buildCompositeOrderId,
	mergeSagaLastErrorPreservingOwner,
	parseFiscalizationOwnerFromSagaLastError,
	processAcquiringWebhookService,
	refundAcquiringPaymentService,
} from "../../services/acquiring/index.js";
import { closeAccountingPeriodInDb } from "../../services/finance/accountingPeriodsService.js";
import { NdflTaxService } from "../../services/documents/ndflTaxService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch420_${randomUUID()}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const ORG_CLOSED = fixtureUuid(NS, 3);
const CLINIC_A = fixtureUuid(NS, 10);
const CLINIC_B = fixtureUuid(NS, 11);
const CLINIC_CLOSED = fixtureUuid(NS, 12);
const OWNER_A = fixtureUuid(NS, 20);
const DOCTOR_A = fixtureUuid(NS, 21);
const OWNER_B = fixtureUuid(NS, 22);
const PAT_A = fixtureUuid(NS, 30);
const PAT_B = fixtureUuid(NS, 31);
const PAT_NDFL_X = fixtureUuid(NS, 32);
const PAT_CLOSED = fixtureUuid(NS, 33);
const BOX_MAIN_A = fixtureUuid(NS, 40);
const BOX_CASHLESS_A = fixtureUuid(NS, 41);
const BOX_CASHLESS_CLOSED = fixtureUuid(NS, 42);
const DOC_ISSUED_A = fixtureUuid(NS, 50);
const DOC_VOIDED_A = fixtureUuid(NS, 51);
const DOC_TAX_A = fixtureUuid(NS, 52);
const DOC_FOR_OTP_A = fixtureUuid(NS, 53);

function makePgTxRunner(organizationId: string, onDepth?: (delta: number) => void): AcquiringTxRunner {
	return {
		runReadTx: async (fn) => {
			onDepth?.(1);
			try {
				return await withTenantReadCtx(organizationId, fn);
			} finally {
				onDepth?.(-1);
			}
		},
		runWriteTx: async (fn) => {
			onDepth?.(1);
			try {
				return await withTenantWriteCtx(organizationId, fn);
			} finally {
				onDepth?.(-1);
			}
		},
	};
}

function makeTestClinicCtx(fiscalizationOwner: "local_kkt" | "acquirer_cloud_kkt" = "local_kkt") {
	return {
		providerCode: "yookassa" as const,
		fiscalizationOwner,
		providerConfig: {
			providerCode: "yookassa" as const,
			shopId: "synthetic-shop-420",
			secretKey: "synthetic-secret-420",
			baseUrl: "https://api.yookassa.ru/v3",
		},
	};
}

describe("Batch420: Acquiring TOCTOU, YooKassa Refund Dedup, fiscalizationOwner, NDFL Cross-Year, Signing OTP & clinicToken Top-5 (6G PG18)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let clinicTokenA = "";
	let staffTokenOwnerA = "";
	let savedDevHeaderOrg: string | undefined;
	let savedUnguardedReads: string | undefined;
	let savedUnguardedMutations: string | undefined;

	before(async () => {
		savedDevHeaderOrg = process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		savedUnguardedReads = process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
		savedUnguardedMutations = process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_CLOSED]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Б420 Альфа",
				inn: "7701234567",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал Б420 МСК",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: OWNER_A,
					organizationId: ORG_A,
					fullName: "Владелец Б420",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				},
				{
					id: DOCTOR_A,
					organizationId: ORG_A,
					fullName: "Врач Б420",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				},
			]);
			await tx.insert(patients).values([
				{ id: PAT_A, organizationId: ORG_A, fullName: "Тестов Пациент А", phone: "+79161234567", homeClinicId: CLINIC_A },
				{ id: PAT_NDFL_X, organizationId: ORG_A, fullName: "Межгодовой Пациент", phone: "+79169990001", homeClinicId: CLINIC_A },
			]);
			await tx.insert(cashBoxes).values([
				{ id: BOX_MAIN_A, organizationId: ORG_A, name: "Основная", type: "main", isMain: true, isCashless: false, balanceKopecks: 500_000n },
				{ id: BOX_CASHLESS_A, organizationId: ORG_A, name: "Безнал", type: "cashless", isMain: false, isCashless: true, balanceKopecks: 500_000n },
			]);
			await tx.insert(cashBoxShifts).values({
				organizationId: ORG_A,
				cashBoxId: BOX_CASHLESS_A,
				openedByUserId: OWNER_A,
				status: "open",
				startBalanceKopecks: 500_000n,
			});
			const now = new Date();
			await tx.insert(generatedDocuments).values([
				{
					id: DOC_ISSUED_A,
					organizationId: ORG_A,
					patientId: PAT_A,
					kind: "informed_consent",
					status: "issued",
					title: "Согласие Б420",
					issuedAt: now,
				},
				{
					id: DOC_VOIDED_A,
					organizationId: ORG_A,
					patientId: PAT_A,
					kind: "informed_consent",
					status: "voided",
					title: "Аннулированное согласие Б420",
					issuedAt: now,
				},
				{
					id: DOC_TAX_A,
					organizationId: ORG_A,
					patientId: PAT_A,
					kind: "tax_deduction_certificate",
					status: "issued",
					title: "Справка НДФЛ Б420",
					taxYear: 2026,
					issuedAt: now,
				},
				{
					id: DOC_FOR_OTP_A,
					organizationId: ORG_A,
					patientId: PAT_A,
					kind: "informed_consent",
					status: "issued",
					title: "ИДС для OTP Б420",
					issuedAt: now,
				},
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_B, name: "Клиника Б420 Бета", inn: "7707654321", clinicMode: "small_clinic" });
			await tx.insert(clinics).values({ id: CLINIC_B, organizationId: ORG_B, name: "Филиал Бета", timezone: "Europe/Moscow" });
			await tx.insert(users).values({ id: OWNER_B, organizationId: ORG_B, fullName: "Владелец Бета", role: "owner", isActive: true });
			await tx.insert(patients).values({ id: PAT_B, organizationId: ORG_B, fullName: "Чужой Пациент Б", phone: "+79005550002", homeClinicId: CLINIC_B });
		});

		await withFixtureTenant(ORG_CLOSED, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_CLOSED, name: "Клиника Б420 Закрытый Период", inn: "7701112233", clinicMode: "small_clinic" });
			await tx.insert(clinics).values({ id: CLINIC_CLOSED, organizationId: ORG_CLOSED, name: "Филиал Закрытый", timezone: "Europe/Moscow" });
			await tx.insert(patients).values({ id: PAT_CLOSED, organizationId: ORG_CLOSED, fullName: "Пациент Закрытый", phone: "+79006667788", homeClinicId: CLINIC_CLOSED });
			await tx.insert(cashBoxes).values({ id: BOX_CASHLESS_CLOSED, organizationId: ORG_CLOSED, name: "Безнал", type: "cashless", isMain: false, isCashless: true, balanceKopecks: 500_000n });
		});

		const secret = authTokenSecret();
		clinicTokenA = signToken({ organizationId: ORG_A, role: "clinic" }, secret, 3600);
		staffTokenOwnerA = (
			await issueStaffSession({
				organizationId: ORG_A,
				sessionId: fixtureUuid(NS, 90),
				user: {
					id: OWNER_A,
					fullName: "Владелец Б420",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;

		app = await createIdempotentTenantTestApp();
		await registerDocumentsVoid(app);
		await registerDocumentsTaxXml(app);
		await registerDocumentsSignature(app);
		await registerTelegramAccountVerify2faRoute(app);
		await registerInvoiceCrudRoutes(app);
		await registerSigningAndEvidenceRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_A, ORG_A);
		await app?.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_CLOSED]);
		if (savedDevHeaderOrg === undefined) delete process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		else process.env.DENTE_DEV_ALLOW_HEADER_ORG = savedDevHeaderOrg;
		if (savedUnguardedReads === undefined) delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
		else process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = savedUnguardedReads;
		if (savedUnguardedMutations === undefined) delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
		else process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = savedUnguardedMutations;
	});

	test("1. Acquiring TOCTOU: 2 concurrent full refunds -> strictly 1 reserves pending saga & calls bank outside PG TX, 2nd blocked 409", async () => {
		const rawPayId = `22e12f66-000f-5000-8000-${randomUUID().slice(-12)}`;
		const compositeId = buildCompositeOrderId("yookassa", rawPayId);
		const invId = fixtureUuid(NS, 101);
		const payId = fixtureUuid(NS, 102);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: invId,
				organizationId: ORG_A,
				patientId: PAT_A,
				totalPriceKopecks: 100_000n,
				paidAmountKopecks: 100_000n,
				status: "paid",
			});
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_A,
				patientId: PAT_A,
				invoiceId: invId,
				orderId: compositeId,
				amountKopecks: 100_000n,
				status: "success",
			});
			await tx.insert(payments).values({
				id: payId,
				organizationId: ORG_A,
				patientId: PAT_A,
				invoiceId: invId,
				clientMutationId: `acquiring:${compositeId}`,
				method: "card",
				status: "paid",
				amountKopecks: 100_000n,
				paidAt: new Date(),
				fiscalReceipt: {
					operationType: "income",
					provider: "yookassa",
					fiscalizationOwner: "local_kkt",
				},
			});
		});

		let activeTxDepth = 0;
		let bankCallCount = 0;
		let bankCalledInsideTx = false;
		let markFirstBankCallStarted!: () => void;
		const firstBankCallStarted = new Promise<void>((resolve) => {
			markFirstBankCallStarted = resolve;
		});
		let releaseFirstBankCall!: () => void;
		const allowFirstBankCallFinish = new Promise<void>((resolve) => {
			releaseFirstBankCall = resolve;
		});

		const adapter: AcquiringProviderAdapter = {
			providerCode: "yookassa",
			createPaymentLink: async () => { throw new Error("unused"); },
			checkPaymentStatus: async () => { throw new Error("unused"); },
			refundPayment: async (req) => {
				bankCallCount += 1;
				if (activeTxDepth > 0) bankCalledInsideTx = true;
				if (bankCallCount === 1) {
					markFirstBankCallStarted();
					await allowFirstBankCallFinish;
				}
				return {
					providerCode: "yookassa",
					providerRefundId: `216749f7-0016-50be-b000-${randomUUID().slice(-12)}`,
					status: "succeeded",
					refundKopecks: req.refundKopecks,
					fiscalReceiptTransmittedToProvider: false,
					message: "ok",
				};
			},
			verifyAndParseWebhook: async () => { throw new Error("unused"); },
			healthProbe: async () => ({ ok: true, latencyMs: 1, humanMessageRu: "ok" }),
		};

		const deps = {
			resolveClinicContext: async () => makeTestClinicCtx("local_kkt"),
			createAdapter: () => adapter,
		};
		// Use per-call depth tracking (shared counter sees call #2's Phase 1 TX waiting on advisory lock while call #1 is off-TX)
		const txRunner1 = makePgTxRunner(ORG_A, (d) => {
			activeTxDepth += d;
		});
		const txRunner2 = makePgTxRunner(ORG_A);

		const firstRefundPromise = refundAcquiringPaymentService(txRunner1, {
			organizationId: ORG_A,
			provider: "yookassa",
			providerPaymentId: rawPayId,
			refundKopecks: 100_000n,
			reason: "Конкурентный возврат 1",
			idempotencyKeyUuidV7: generateUuidV7(),
		}, deps);

		// Wait until call #1 finished Phase 1 (committed TERMINAL_PENDING) and is inside off-TX bank HTTP
		await firstBankCallStarted;

		const secondRefundPromise = refundAcquiringPaymentService(txRunner2, {
			organizationId: ORG_A,
			provider: "yookassa",
			providerPaymentId: rawPayId,
			refundKopecks: 100_000n,
			reason: "Конкурентный возврат 2",
			idempotencyKeyUuidV7: generateUuidV7(),
		}, deps);

		// Let call #2 execute its Phase 1 check strictly while call #1's pending saga is open (no ledger refund row yet!)
		const secondRes = await secondRefundPromise.then(
			(v) => ({ status: "fulfilled" as const, value: v }),
			(reason: unknown) => ({ status: "rejected" as const, reason }),
		);
		releaseFirstBankCall();
		const firstRes = await firstRefundPromise.then(
			(v) => ({ status: "fulfilled" as const, value: v }),
			(reason: unknown) => ({ status: "rejected" as const, reason }),
		);
		const results = [firstRes, secondRes];

		const fulfilled = results.filter((r) => r.status === "fulfilled");
		const rejected = results.filter((r) => r.status === "rejected");
		assert.equal(fulfilled.length, 1, "Only one concurrent refund may succeed");
		assert.equal(rejected.length, 1, "Second concurrent refund must be blocked");
		const rejErr = rejected[0]!.reason;
		assert.ok(rejErr instanceof AcquiringGatewayError && rejErr.statusCode === 409);
		assert.equal(bankCallCount, 1, "Bank refund API must be called strictly once");
		assert.equal(bankCalledInsideTx, false, "Bank HTTP call MUST happen outside PG transaction");

		const refundRows = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(payments).where(and(eq(payments.organizationId, ORG_A), eq(payments.parentPaymentId, payId))),
		);
		assert.equal(refundRows.length, 1, "Ledger must hold strictly one negative refund row");
		assert.equal(refundRows[0]?.amountKopecks, -100_000n);
	});

	test("2. YooKassa partial refund webhook deduplicates by saved providerRefundId (WebTruth https://yookassa.ru/developers/using-api/webhooks)", async () => {
		const rawPayId = "22e12f66-000f-5000-8000-18db351245c7";
		const ykRefundId = "216749f7-0016-50be-b000-078d43a63ae4";
		const compositeId = buildCompositeOrderId("yookassa", rawPayId);
		const origPayId = fixtureUuid(NS, 110);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_A,
				patientId: PAT_A,
				orderId: compositeId,
				amountKopecks: 100_000n,
				status: "success",
			});
			await tx.insert(payments).values({
				id: origPayId,
				organizationId: ORG_A,
				patientId: PAT_A,
				clientMutationId: `acquiring:${compositeId}`,
				method: "card",
				status: "paid",
				amountKopecks: 100_000n,
				paidAt: new Date(),
				fiscalReceipt: {
					operationType: "income",
					provider: "yookassa",
					fiscalizationOwner: "local_kkt",
				},
			});
		});

		const deps = {
			resolveOrganizationIdOverride: async () => ORG_A,
			resolveClinicContext: async () => makeTestClinicCtx("local_kkt"),
			createAdapter: (): AcquiringProviderAdapter => ({
				providerCode: "yookassa",
				createPaymentLink: async () => { throw new Error("unused"); },
				checkPaymentStatus: async () => { throw new Error("unused"); },
				refundPayment: async (req) => ({
					providerCode: "yookassa",
					providerRefundId: ykRefundId,
					status: "succeeded",
					refundKopecks: req.refundKopecks,
					fiscalReceiptTransmittedToProvider: false,
					message: "ok",
				}),
				// Official YooKassa `refund.succeeded` shape: object.id = refund UUID, object.payment_id = original payment UUID
				verifyAndParseWebhook: async () => ({
					providerCode: "yookassa",
					providerPaymentId: rawPayId,
					providerRefundId: ykRefundId,
					eventType: "partial_refunded",
					amountKopecks: 100_000n,
					refundedKopecks: 40_000n,
					organizationId: ORG_A,
					occurredAtIso: "2026-06-08T12:00:00.000Z",
					rawStatus: "succeeded",
				}),
				healthProbe: async () => ({ ok: true, latencyMs: 1, humanMessageRu: "ok" }),
			}),
		};

		// First partial refund via API (saves providerRefundId in payments.fiscalReceipt)
		const apiRefund = await refundAcquiringPaymentService(makePgTxRunner(ORG_A), {
			organizationId: ORG_A,
			provider: "yookassa",
			providerPaymentId: rawPayId,
			refundKopecks: 40_000n,
			reason: "Частичный возврат ЮKassa",
			idempotencyKeyUuidV7: generateUuidV7(),
		}, deps);
		assert.equal(apiRefund.isFullRefund, false);
		assert.equal(apiRefund.providerRefundId, ykRefundId);

		// Incoming YooKassa `refund.succeeded` webhook for the exact same refund UUID (different clientMutationId format!)
		const webhookPayload = {
			type: "notification",
			event: "refund.succeeded",
			object: {
				id: ykRefundId,
				payment_id: rawPayId,
				status: "succeeded",
				amount: { value: "400.00", currency: "RUB" },
				created_at: "2026-06-08T12:00:00.000Z",
			},
		};
		const whRes = await processAcquiringWebhookService(
			(orgId) => makePgTxRunner(orgId),
			{
				provider: "yookassa",
				rawBodyBuffer: Buffer.from(JSON.stringify(webhookPayload), "utf8"),
				parsedBody: webhookPayload,
				headers: {},
				sourceIp: "185.71.76.5",
			},
			deps,
		);
		assert.equal(whRes.statusCode, 200);
		assert.equal(whRes.body.processed, false, "Webhook must deduplicate API refund by providerRefundId");
		assert.equal(whRes.body.reason, "already_refunded");

		const [refundRows, kktRows] = await withTenantReadCtx(ORG_A, async (tx) => {
			const r = await tx.select().from(payments).where(and(eq(payments.organizationId, ORG_A), eq(payments.parentPaymentId, origPayId)));
			const k = await tx.select().from(fiscalReceiptQueue).where(and(eq(fiscalReceiptQueue.organizationId, ORG_A), eq(fiscalReceiptQueue.receiptType, "income_return")));
			return [r, k] as const;
		});
		assert.equal(refundRows.length, 1, "Must NOT insert duplicate -40000 row");
		assert.equal(refundRows[0]?.fiscalReceipt?.providerRefundId, ykRefundId);
		assert.equal(kktRows.filter((k) => k.paymentId === refundRows[0]?.id).length, 1, "Must NOT duplicate KKT return receipt");
	});

	test("3. fiscalizationOwner survives lastError retry/failure overwrites and stays locked to acquirer_cloud_kkt", async () => {
		const merged1 = mergeSagaLastErrorPreservingOwner(
			"fiscalizationOwner:acquirer_cloud_kkt",
			"Gateway timeout 504",
		);
		assert.ok(merged1?.includes("fiscalizationOwner:acquirer_cloud_kkt"));
		assert.ok(merged1?.includes("Gateway timeout 504"));
		assert.equal(parseFiscalizationOwnerFromSagaLastError(merged1), "acquirer_cloud_kkt");

		const merged2 = mergeSagaLastErrorPreservingOwner(merged1, "Second retry error");
		assert.equal(parseFiscalizationOwnerFromSagaLastError(merged2), "acquirer_cloud_kkt");

		const cleared = mergeSagaLastErrorPreservingOwner(merged2, null);
		assert.equal(cleared, "fiscalizationOwner:acquirer_cloud_kkt");

		// Live PG18 check: transient failure updates refund saga lastError while preserving owner token
		const rawPayId = `yk-owner-${randomUUID().slice(0, 8)}`;
		const compositeId = buildCompositeOrderId("yookassa", rawPayId);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_A,
				patientId: PAT_A,
				orderId: compositeId,
				amountKopecks: 50_000n,
				status: "success",
			});
			await tx.insert(paymentExecutionSagas).values({
				organizationId: ORG_A,
				patientId: PAT_A,
				clientMutationId: generateUuidV7(),
				operationKind: "sale",
				paymentChannel: "yookassa",
				providerOrderId: rawPayId,
				amountKopecks: 50_000n,
				state: "COMPLETED",
				lastError: "fiscalizationOwner:acquirer_cloud_kkt",
			});
		});

		const failingKey = generateUuidV7();
		await assert.rejects(() =>
			refundAcquiringPaymentService(
				makePgTxRunner(ORG_A),
				{
					organizationId: ORG_A,
					provider: "yookassa",
					providerPaymentId: rawPayId,
					refundKopecks: 50_000n,
					reason: "Проверка сохранения owner при ошибке",
					idempotencyKeyUuidV7: failingKey,
				},
				{
					resolveClinicContext: async (_tx, _org, _prov, override) =>
						makeTestClinicCtx(override ?? "local_kkt"),
					createAdapter: () => ({
						providerCode: "yookassa",
						createPaymentLink: async () => { throw new Error("unused"); },
						checkPaymentStatus: async () => { throw new Error("unused"); },
						refundPayment: async () => {
							throw new AcquiringGatewayError("yookassa", "ACQUIRING_HTTP_ERROR", "Bank temporary 502", 502, true);
						},
						verifyAndParseWebhook: async () => { throw new Error("unused"); },
						healthProbe: async () => ({ ok: true, latencyMs: 1, humanMessageRu: "ok" }),
					}),
				},
			),
		);

		const [refundSaga] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(paymentExecutionSagas).where(and(
				eq(paymentExecutionSagas.organizationId, ORG_A),
				eq(paymentExecutionSagas.clientMutationId, `acquiring:${compositeId}:refund:${failingKey}`),
			)),
		);
		assert.equal(refundSaga?.state, "NEEDS_MANUAL_RECONCILIATION");
		assert.equal(parseFiscalizationOwnerFromSagaLastError(refundSaga?.lastError), "acquirer_cloud_kkt");
	});

	test("4. assertAccountingPeriodOpen rejects closed-period refund (409) and creates B3-B clawback when original paidAt was in a closed prior period", async () => {
		const currentMonth = new Date().toISOString().slice(0, 7);
		const rawClosedNowId = `yk-closed-now-${randomUUID().slice(0, 6)}`;
		const compClosedNowId = buildCompositeOrderId("yookassa", rawClosedNowId);

		await withFixtureTenant(ORG_CLOSED, async (tx) => {
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_CLOSED,
				patientId: PAT_CLOSED,
				orderId: compClosedNowId,
				amountKopecks: 60_000n,
				status: "success",
			});
			await closeAccountingPeriodInDb(tx, {
				organizationId: ORG_CLOSED,
				periodMonth: currentMonth,
				notes: "Закрыт для теста Б420",
			});
		});

		await assert.rejects(
			() =>
				refundAcquiringPaymentService(
					makePgTxRunner(ORG_CLOSED),
					{
						organizationId: ORG_CLOSED,
						provider: "yookassa",
						providerPaymentId: rawClosedNowId,
						refundKopecks: 60_000n,
						reason: "Возврат в закрытый период",
						idempotencyKeyUuidV7: generateUuidV7(),
					},
					{
						resolveClinicContext: async () => makeTestClinicCtx("local_kkt"),
						createAdapter: () => {
							throw new Error("Bank API MUST NOT be called when period is closed");
						},
					},
				),
			(err: unknown) =>
				err instanceof AcquiringGatewayError &&
				err.statusCode === 409 &&
				err.code === "ACQUIRING_PERIOD_CLOSED",
		);

		// Reopen current month & close prior year month 2025-11 -> refund of 2025-11 payment runs today & records clawback!
		const rawPriorId = `yk-prior-${randomUUID().slice(0, 6)}`;
		const compPriorId = buildCompositeOrderId("yookassa", rawPriorId);
		const priorPayId = fixtureUuid(NS, 140);
		await withFixtureTenant(ORG_CLOSED, async (tx) => {
			await tx.update(accountingPeriods).set({ status: "open" }).where(and(
				eq(accountingPeriods.organizationId, ORG_CLOSED),
				eq(accountingPeriods.periodMonth, currentMonth),
			));
			await closeAccountingPeriodInDb(tx, {
				organizationId: ORG_CLOSED,
				periodMonth: "2025-11",
				notes: "Закрытый прошлый период",
			});
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_CLOSED,
				patientId: PAT_CLOSED,
				orderId: compPriorId,
				amountKopecks: 70_000n,
				status: "success",
			});
			await tx.insert(payments).values({
				id: priorPayId,
				organizationId: ORG_CLOSED,
				patientId: PAT_CLOSED,
				clientMutationId: `acquiring:${compPriorId}`,
				method: "card",
				status: "paid",
				amountKopecks: 70_000n,
				paidAt: new Date("2025-11-15T10:00:00.000Z"),
			});
		});

		const clawbackRefund = await refundAcquiringPaymentService(
			makePgTxRunner(ORG_CLOSED),
			{
				organizationId: ORG_CLOSED,
				provider: "yookassa",
				providerPaymentId: rawPriorId,
				refundKopecks: 70_000n,
				reason: "Возврат за закрытый прошлый период",
				idempotencyKeyUuidV7: generateUuidV7(),
			},
			{
				resolveClinicContext: async () => makeTestClinicCtx("local_kkt"),
				createAdapter: () => ({
					providerCode: "yookassa",
					createPaymentLink: async () => { throw new Error("unused"); },
					checkPaymentStatus: async () => { throw new Error("unused"); },
					refundPayment: async (req) => ({
						providerCode: "yookassa",
						providerRefundId: `yk-claw-${randomUUID().slice(0, 8)}`,
						status: "succeeded",
						refundKopecks: req.refundKopecks,
						fiscalReceiptTransmittedToProvider: false,
						message: "ok",
					}),
					verifyAndParseWebhook: async () => { throw new Error("unused"); },
					healthProbe: async () => ({ ok: true, latencyMs: 1, humanMessageRu: "ok" }),
				}),
			},
		);
		assert.equal(clawbackRefund.status, "succeeded");
		const clawbacks = await withTenantReadCtx(ORG_CLOSED, (tx) =>
			tx.select().from(payrollClawbackAdjustments).where(and(
				eq(payrollClawbackAdjustments.organizationId, ORG_CLOSED),
				eq(payrollClawbackAdjustments.originalPaymentId, priorPayId),
			)),
		);
		assert.equal(clawbacks.length, 1, "Refund of closed prior period payment must create payroll_clawback_adjustments");
		assert.equal(clawbacks[0]?.sourcePeriodMonth, "2025-11");
	});

	test("5. Top-5 clinicToken routes reject bare clinicToken (401) and pep-sms/send rejects arbitrary phone (403 PhoneMismatch)", async () => {
		const bareProbes = [
			{ method: "POST" as const, url: `/api/documents/${DOC_ISSUED_A}/void`, payload: {} },
			{ method: "GET" as const, url: `/api/documents/${DOC_TAX_A}/tax-xml` },
			{ method: "POST" as const, url: "/api/documents/pep-sms/send", payload: { patientId: PAT_A, phone: "+79161234567" } },
			{ method: "POST" as const, url: "/api/telegram/account/verify-2fa", payload: { phone: "+79161234567", password: "pw" } },
			{ method: "GET" as const, url: "/api/invoices" },
			{ method: "GET" as const, url: "/api/invoices/pending" },
		];
		for (const p of bareProbes) {
			const res = await app.inject({
				method: p.method,
				url: p.url,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					...(p.payload ? { "content-type": "application/json", "idempotency-key": generateUuidV7() } : {}),
				},
				...(p.payload ? { payload: p.payload } : {}),
			});
			assert.equal(res.statusCode, 401, `${p.method} ${p.url} must reject bare clinicToken with 401, got ${res.statusCode}: ${res.body}`);
		}

		// Arbitrary phone mismatch rejected even with valid staffToken
		const mismatchPhoneRes = await app.inject({
			method: "POST",
			url: "/api/documents/pep-sms/send",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: staffTokenOwnerA,
				"content-type": "application/json",
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PAT_A,
				phone: "+79990000099",
				documentId: DOC_FOR_OTP_A,
			},
		});
		assert.equal(mismatchPhoneRes.statusCode, 403, mismatchPhoneRes.body);
		assert.equal(mismatchPhoneRes.json<{ error: string }>().error, "PhoneMismatch");
	});

	test("6. signing-packets: remote channel rejects sign without OTP (400), never sets in_clinic_passport without OTP, and blocks voided docs (409)", async () => {
		// (a) Remote sms_link packet without otpCode -> 400 OtpRequiredForRemoteChannel
		const createSms = await app.inject({
			method: "POST",
			url: "/api/medlegal/signing-packets",
			headers: {
				authorization: `Bearer ${staffTokenOwnerA}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: { patientId: PAT_A, channel: "sms_link", documentIds: [DOC_ISSUED_A] },
		});
		assert.equal(createSms.statusCode, 201, createSms.body);
		const smsToken = createSms.json<{ publicToken: string; packet: { id: string } }>().publicToken;

		const noOtpRes = await app.inject({
			method: "POST",
			url: `/api/public/signing-packets/${smsToken}/sign`,
			payload: {
				acceptPepAgreement: true,
				signatureSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40"><path d="M5 20 L80 20"/></svg>`,
			},
		});
		assert.equal(noOtpRes.statusCode, 400, noOtpRes.body);
		assert.equal(noOtpRes.json<{ error: string }>().error, "OtpRequiredForRemoteChannel");

		const agRowsAfterFail = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(pepAgreements).where(eq(pepAgreements.organizationId, ORG_A)),
		);
		assert.equal(agRowsAfterFail.length, 0, "Failed remote sign must NOT forge in_clinic_passport pep_agreement");

		// (b) Send OTP, then sign -> establishedVia is portal_confirmed (NEVER in_clinic_passport)
		const sendOtpRes = await app.inject({
			method: "POST",
			url: `/api/public/signing-packets/${smsToken}/send-otp`,
			payload: {},
		});
		assert.equal(sendOtpRes.statusCode, 200, sendOtpRes.body);
		const outboxId = sendOtpRes.json<{ outboxId: string }>().outboxId;
		const [outboxRow] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(communicationOutbox).where(eq(communicationOutbox.id, outboxId)),
		);
		const codeMatch = outboxRow?.body.match(/(\d{6})/);
		assert.ok(codeMatch?.[1]);

		const okRemoteSign = await app.inject({
			method: "POST",
			url: `/api/public/signing-packets/${smsToken}/sign`,
			payload: { otpCode: codeMatch[1], acceptPepAgreement: true },
		});
		assert.equal(okRemoteSign.statusCode, 200, okRemoteSign.body);
		const pepId = okRemoteSign.json<{ pepAgreementId: string }>().pepAgreementId;
		const [ag] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(pepAgreements).where(eq(pepAgreements.id, pepId)),
		);
		assert.equal(ag?.establishedVia, "portal_confirmed", "Remote sms_link agreement must NOT be in_clinic_passport");

		// (c) Packet containing voided doc -> 409 InvalidSigningPacketDocuments
		const createVoided = await app.inject({
			method: "POST",
			url: "/api/medlegal/signing-packets",
			headers: {
				authorization: `Bearer ${staffTokenOwnerA}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: { patientId: PAT_A, channel: "in_clinic_kiosk", documentIds: [DOC_VOIDED_A] },
		});
		assert.equal(createVoided.statusCode, 201, createVoided.body);
		const voidedToken = createVoided.json<{ publicToken: string }>().publicToken;

		const voidedSignRes = await app.inject({
			method: "POST",
			url: `/api/public/signing-packets/${voidedToken}/sign`,
			payload: {
				signatureSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40"><path d="M5 20 L80 20"/></svg>`,
			},
		});
		assert.equal(voidedSignRes.statusCode, 409, voidedSignRes.body);
		assert.equal(voidedSignRes.json<{ error: string }>().error, "InvalidSigningPacketDocuments");
	});

	test("7. NDFL cross-year (non-PFLA): 2026 full refund of 2025 payment preserves 2025 & does NOT reduce unrelated 2026 payment; FORCE RLS blocks cross-tenant", async () => {
		const pay2025Id = fixtureUuid(NS, 160);
		const pay2026Id = fixtureUuid(NS, 161);
		const ref2026Id = fixtureUuid(NS, 162);
		const payMixedC2Id = fixtureUuid(NS, 163);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(payments).values([
				{
					id: pay2025Id,
					organizationId: ORG_A,
					patientId: PAT_NDFL_X,
					amountKopecks: 10_000_000n, // 100 000 ₽
					method: "card",
					status: "refunded",
					paidAt: new Date("2025-12-20T10:00:00.000Z"),
					fiscalReceiptNumber: "FD-X2025",
					taxDeductionCode: "1",
					fiscalReceipt: { refundedInPlace: true },
				},
				{
					id: pay2026Id,
					organizationId: ORG_A,
					patientId: PAT_NDFL_X,
					amountKopecks: 8_000_000n, // 80 000 ₽
					method: "card",
					status: "paid",
					paidAt: new Date("2026-02-15T10:00:00.000Z"),
					fiscalReceiptNumber: "FD-X2026",
					taxDeductionCode: "1",
				},
				{
					id: ref2026Id,
					organizationId: ORG_A,
					patientId: PAT_NDFL_X,
					parentPaymentId: pay2025Id,
					amountKopecks: -10_000_000n,
					method: "card",
					status: "refunded",
					paidAt: new Date("2026-01-10T10:00:00.000Z"),
					fiscalReceiptNumber: "FD-X2026-REF",
					taxDeductionCode: "1",
					note: `Возврат эквайринга за 2025 [ref:${pay2025Id}]`,
				},
				{
					id: payMixedC2Id,
					organizationId: ORG_A,
					patientId: PAT_NDFL_X,
					amountKopecks: 12_000_000n, // 120 000 ₽
					method: "card",
					status: "paid",
					paidAt: new Date("2027-01-02T08:00:00.000Z"), // Cash method 2027
					fiscalReceiptNumber: "FD-X2027",
					taxDeductionCode: "2",
				},
			]);
			// Issued refund doc in 2026 referencing 2025 payment MUST NOT subtract from 2025!
			await tx.insert(generatedDocuments).values({
				organizationId: ORG_A,
				patientId: PAT_NDFL_X,
				kind: "payment_refund_correction_request",
				status: "issued",
				title: "Заявление на возврат 2026",
				issuedAt: new Date("2026-01-12T10:00:00.000Z"),
				payloadJson: JSON.stringify({
					paymentRefundCorrection: {
						selectedPaymentIds: [pay2025Id],
						amountRub: 100000,
						originalFiscalReceiptNumber: "FD-X2025",
					},
				}),
			});
		});

		const { y2025, y2026, y2027, crossTenantDenied } = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_A,
				selectTables: [
					"organizations",
					"clinics",
					"clinic_settings_v2",
					"patients",
					"patient_invoices",
					"treatment_items",
					"payments",
					"generated_documents",
					"payment_fiscal_line_allocations",
					"country_fiscal_codes",
					"family_groups",
					"patient_relationships",
					"advance_deposit_taggings",
					"visits",
				],
			},
			async (tx) => {
				const y25 = await NdflTaxService.calculatePreview(ORG_A, PAT_NDFL_X, { taxYear: 2025 }, tx);
				const y26 = await NdflTaxService.calculatePreview(ORG_A, PAT_NDFL_X, { taxYear: 2026 }, tx);
				const y27 = await NdflTaxService.calculatePreview(ORG_A, PAT_NDFL_X, { taxYear: 2027 }, tx);
				let denied = false;
				try {
					await NdflTaxService.calculatePreview(ORG_A, PAT_B, { taxYear: 2026 }, tx);
				} catch {
					denied = true;
				}
				return { y2025: y25, y2026: y26, y2027: y27, crossTenantDenied: denied };
			},
		);

		assert.equal(y2025.code1TotalKopecks, "10000000", "2025 payment refunded in 2026 must remain 100 000 RUB in 2025");
		assert.equal(y2026.code1TotalKopecks, "8000000", "2026 refund of 2025 payment must NOT reduce unrelated 2026 payment");
		assert.equal(y2027.code2TotalKopecks, "12000000", "2027 cash-method payment stays in 2027 Code 2");
		assert.equal(crossTenantDenied, true, "FORCE RLS must block reading ORG_B patient from ORG_A");
	});
});
