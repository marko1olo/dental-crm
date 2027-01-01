/**
 * batch514PaymentSagaFactoryScopes6G.test.ts — 6G PG18 Verification Suite for Batch514:
 * - Audit33-RO #8: `paymentFiscalSaga.ts` double-check prevention (pg_advisory_xact_lock + onConflictDoNothing,
 *   409 on KKT_DISPATCHING / KKT_UNKNOWN_TIMEOUT / DEAD_LETTER), real AbortSignal forwarding to LanKktDriverService,
 *   no IP in kktRegNumber, no phantom cashier, null patientId when no payment, fail-closed mapTaxSystem & idempotencyKey,
 *   full tag1214 / measure preservation, mandatory fnSerial for FISCAL_CONFIRMED, FOR UPDATE JSONB merge,
 *   and payment-date tax profile resolution.
 * - B504 wiring: `cloudKktFactory.ts` passes `organizationId` to ALL 6 remaining adapters + loads Komtet `webhookUrlForVerify`
 *   with strict (organizationId, scopeType, scopeId) isolation and fail-closed behavior when unconfigured.
 * - B494 catches: `acquiringAdapterFactory.ts` & `sberbankClient.ts` isolate `clinicSettingsV2` scopes in SQL + JS;
 *   `sberbankWebhookHandlers.ts` writes indexed `clientMutationId` column on `fiscal_receipt_queue` for both income and return;
 *   `hamiltonAllocator.ts` & `electron/src/kktTlvEncoder.cjs` contain zero phantom 10531/701 FFD 1.2 tags.
 *
 * Fixture protocol note (WebTruth):
 * - Komtet Kassa HMAC-MD5 `X-HMAC-Signature`: https://github.com/Komtet/komtet-kassa-python-sdk
 * - Sberbank callback checksum HMAC-SHA256: https://securepayments.sberbank.ru/wiki/
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import net from "node:net";
import { after, before, describe, it } from "node:test";
import { createRequire } from "node:module";
import {
	generateUuidV7,
} from "@dental/shared";
import {
	allocateDiscountBigInt,
	allocateHamiltonWeightsBigInt,
	splitMixedVatReceiptBigInt,
} from "../../../../../packages/shared/src/finance/hamiltonAllocator.js";
import { and, eq } from "drizzle-orm";
import Fastify from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { clinicEncryptedSecrets } from "../../db/schema/settingsV2.js";
import { registerCloudKktRoutes } from "../../routes/fiscal/cloudKktRoutes.js";
import { registerSberbankWebhookRoutes } from "../../routes/sberbankRoutes/sberbankWebhookHandlers.js";
import {
	loadClinicAcquiringContextInTx,
	loadSberbankEcomAdapterForOrganizationInTx,
} from "../../services/acquiring/acquiringAdapterFactory.js";
import {
	createDefaultKktSagaTransport,
	executePaymentFiscalSaga,
	PaymentFiscalSagaError,
} from "../../services/finance/paymentFiscalSaga.js";
import { upsertClinicTaxProfileInTx } from "../../services/fiscal/taxProfileResolver.js";
import { pingKktSocket, sendShtrikhCommand } from "../../services/hardware/kktModules/kktProtocolFraming.js";
import { LanKktDriverService } from "../../services/hardware/lanKktDriverService.js";
import type { KktLanConfig, KktPrintResult, KktShiftParams, KktShiftResult } from "../../services/hardware/types.js";
import {
	type CloudKktProviderCode,
	computeKomtetHmacMd5,
	loadClinicCloudKktContextInTx,
} from "../../services/kkt/providers/index.js";
import { SberbankClient } from "../../services/sberbankClient.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";

const require = createRequire(import.meta.url);
const kktTlv = require("../../../../../electron/src/kktTlvEncoder.cjs") as {
	encodeFfd12ReceiptTlv: (input: Record<string, unknown>) => {
		tlvBuffer: Buffer;
		orderedTagIds: number[];
	};
	orderReceiptTagEntries: (entries: Array<{ tagId: number; buf: Buffer }>) => Array<{ tagId: number; buf: Buffer }>;
};

const TEST_NS = `b514-saga-factory-scopes-${generateUuidV7()}`;
const ORG_A = fixtureUuid(TEST_NS, 1);
const ORG_B = fixtureUuid(TEST_NS, 2);
const CLINIC_A1 = fixtureUuid(TEST_NS, 11);
const CLINIC_A2 = fixtureUuid(TEST_NS, 12);
const WS_A1 = fixtureUuid(TEST_NS, 21);
const WS_A2 = fixtureUuid(TEST_NS, 22);
const PATIENT_A = fixtureUuid(TEST_NS, 31);
const PAYMENT_2026 = fixtureUuid(TEST_NS, 41);
const PAYMENT_MERGE = fixtureUuid(TEST_NS, 42);
const PAYMENT_RACE = fixtureUuid(TEST_NS, 43);
const CREATED_ORGS = [ORG_A, ORG_B];
// gitleaks:allow
const SBER_WH_SECRET = "b514-synthetic-sber-webhook-secret-2026";
const KOMTET_WH_SECRET = "b514-synthetic-komtet-secret-2026";

function signSberChecksum(params: Record<string, string>, secret: string): string {
	const sortedKeys = Object.keys(params).sort();
	const stringToSign = sortedKeys.map((k) => `${k}=${params[k]}`).join(";");
	return crypto.createHmac("sha256", secret).update(stringToSign).digest("hex");
}

function parseBodyRecord(raw: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(raw);
	return parsed && typeof parsed === "object" && !Array.isArray(parsed)
		? (parsed as Record<string, unknown>)
		: {};
}

function makeSagaBaseInput(clinicId: string, idempotencyKey: string, paymentId?: string) {
	return {
		clinicId,
		...(paymentId ? { paymentId } : {}),
		idempotencyKey,
		operationType: "income" as const,
		autoRotateShift: false,
		globalDiscountKopecks: 0,
		loyaltyBonusKopecks: 0,
		tenders: {
			cashKopecks: 0,
			cardKopecks: 200_000,
			sbpKopecks: 0,
			advanceKopecks: 0,
			creditKopecks: 0,
		},
		items: [
			{
				lineId: "b514-item-1",
				name: "Консультация врача",
				fiscalCategory: "medical_service" as const,
				unitPriceKopecks: 200_000,
				quantity: 1,
				lineDiscountKopecks: 0,
				allowCheckDiscount: true,
				isMedicalTaxDeductible: true,
			},
		],
	};
}

describe("Batch514 6G: paymentFiscalSaga + cloudKktFactory + settings scope isolation + sberbank clientMutationId + FFD 1.2 10531 ban", () => {
	before(async () => {
		await purgeFixtureOrganizations(CREATED_ORGS);

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_A,
				name: "Клиника Тест B514 A",
				inn: "7707083893",
			});
			await tx.insert(schema.clinics).values([
				{
					id: CLINIC_A1,
					organizationId: ORG_A,
					name: "Филиал A1",
					legalInn: "7707083893",
					timezone: "Europe/Moscow",
				},
				{
					id: CLINIC_A2,
					organizationId: ORG_A,
					name: "Филиал A2",
					legalInn: "7707083893",
					timezone: "Europe/Moscow",
				},
			]);
			await tx.insert(schema.patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Тестов Пациент Пятьсот",
				phone: "+79991112233",
			});
			await tx.insert(schema.payments).values([
				{
					id: PAYMENT_2026,
					organizationId: ORG_A,
					clinicId: CLINIC_A1,
					patientId: PATIENT_A,
					amountKopecks: 200_000n,
					method: "card",
					status: "paid",
					paidAt: new Date("2026-12-20T10:00:00.000Z"),
					createdAt: new Date("2026-12-20T10:00:00.000Z"),
				},
				{
					id: PAYMENT_MERGE,
					organizationId: ORG_A,
					clinicId: CLINIC_A1,
					patientId: PATIENT_A,
					amountKopecks: 200_000n,
					method: "card",
					status: "paid",
					fiscalReceipt: {
						cardKopecks: 200_000,
						provider: "sberpos",
					},
				},
				{
					id: PAYMENT_RACE,
					organizationId: ORG_A,
					clinicId: CLINIC_A1,
					patientId: PATIENT_A,
					amountKopecks: 200_000n,
					method: "card",
					status: "paid",
				},
			]);
			// Historical tax profile in 2026 (osn) vs 2027 (usn_income)
			await upsertClinicTaxProfileInTx(tx, ORG_A, {
				clinicId: CLINIC_A1,
				taxSystem: "osn",
				usnVatRegime: "standard_10_22",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_22",
				effectiveFrom: "2026-01-01",
				effectiveTo: "2026-12-31",
			});
			await upsertClinicTaxProfileInTx(tx, ORG_A, {
				clinicId: CLINIC_A1,
				taxSystem: "usn_income",
				usnVatRegime: "exempt",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_none",
				effectiveFrom: "2027-01-01",
				effectiveTo: null,
			});
		});

		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_B,
				name: "Клиника Тест B514 B",
				inn: "7707083893",
			});
			await tx.insert(schema.clinics).values({
				id: fixtureUuid(TEST_NS, 13),
				organizationId: ORG_B,
				name: "Филиал B1",
				legalInn: "7707083893",
				timezone: "Europe/Moscow",
			});
		});
	});

	after(async () => {
		for (const orgId of CREATED_ORGS) {
			await withTenantWriteCtx(orgId, (tx) =>
				tx
					.delete(clinicEncryptedSecrets)
					.where(eq(clinicEncryptedSecrets.organizationId, orgId)),
			);
		}
		await purgeFixtureOrganizations(CREATED_ORGS);
	});

	it("1. paymentFiscalSaga blocks duplicate dispatch on KKT_DISPATCHING/KKT_UNKNOWN_TIMEOUT/DEAD_LETTER, requires fnSerial, merges JSONB, fails closed on missing idempotencyKey & unknown taxSystem, and uses payment date", async () => {
		// Missing idempotencyKey -> 400 fail-closed (no randomUUID fallback)
		await assert.rejects(
			() =>
				executePaymentFiscalSaga({
					runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
					runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
					organizationId: ORG_A,
					input: {
						...makeSagaBaseInput(CLINIC_A1, "unused"),
						idempotencyKey: undefined,
					},
				}),
			(err: unknown) =>
				err instanceof PaymentFiscalSagaError &&
				err.statusCode === 400 &&
				err.code === "IDEMPOTENCY_KEY_REQUIRED",
		);

		// Existing KKT_DISPATCHING job -> 409 FISCAL_DISPATCH_IN_PROGRESS, 0 printReceipt calls
		const dispatchingKey = generateUuidV7();
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(schema.fiscalSagaJobs).values({
				organizationId: ORG_A,
				clinicId: CLINIC_A1,
				paymentId: PAYMENT_RACE,
				idempotencyKey: dispatchingKey,
				operationType: "income",
				state: "KKT_DISPATCHING",
				attempts: 0,
				receiptTotalKopecks: 200_000n,
			});
		});
		let dispatchPrintCalls = 0;
		await assert.rejects(
			() =>
				executePaymentFiscalSaga({
					runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
					runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
					organizationId: ORG_A,
					input: makeSagaBaseInput(CLINIC_A1, dispatchingKey, PAYMENT_RACE),
					transport: {
						rotateShift: async () => ({ newShiftOpenedAt: new Date().toISOString() }),
						printReceipt: async () => {
							dispatchPrintCalls += 1;
							return { status: "confirmed", fdNumber: "1", fpd: "2", fnSerial: "3" };
						},
					},
				}),
			(err: unknown) =>
				err instanceof PaymentFiscalSagaError &&
				err.statusCode === 409 &&
				err.code === "FISCAL_DISPATCH_IN_PROGRESS",
		);
		assert.equal(dispatchPrintCalls, 0);

		// Concurrent double start with same idempotencyKey -> 1 succeeds, 1 gets 409 (no 23505!)
		const concurrentKey = generateUuidV7();
		let concurrentPrints = 0;
		let releasePrint: (() => void) | undefined;
		const printGate = new Promise<void>((resolve) => {
			releasePrint = resolve;
		});
		const slowTransport = {
			rotateShift: async () => ({ newShiftOpenedAt: new Date().toISOString() }),
			printReceipt: async () => {
				concurrentPrints += 1;
				await printGate;
				return {
					status: "confirmed" as const,
					fdNumber: "7001",
					fpd: "8002",
					fnSerial: "996001122334455",
				};
			},
		};
		const p1 = executePaymentFiscalSaga({
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
			organizationId: ORG_A,
			input: makeSagaBaseInput(CLINIC_A1, concurrentKey, PAYMENT_RACE),
			transport: slowTransport,
		});
		await new Promise((r) => setTimeout(r, 80));
		const p2 = executePaymentFiscalSaga({
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
			organizationId: ORG_A,
			input: makeSagaBaseInput(CLINIC_A1, concurrentKey, PAYMENT_RACE),
			transport: slowTransport,
		});
		releasePrint?.();
		const settled = await Promise.allSettled([p1, p2]);
		const fulfilled = settled.filter((s) => s.status === "fulfilled");
		const rejected = settled.filter((s) => s.status === "rejected");
		assert.equal(fulfilled.length, 1);
		assert.equal(rejected.length, 1);
		assert.equal(concurrentPrints, 1);
		const rejReason = rejected[0]?.status === "rejected" ? rejected[0].reason : null;
		assert.ok(rejReason instanceof PaymentFiscalSagaError && rejReason.statusCode === 409);

		// Timeout / dropped HTTP during Phase 2 -> KKT_UNKNOWN_TIMEOUT; retry with same key MUST return 409 (no second receipt!)
		const timeoutKey = generateUuidV7();
		let timeoutPrintCalls = 0;
		const timeoutTransport = {
			rotateShift: async () => ({ newShiftOpenedAt: new Date().toISOString() }),
			printReceipt: async () => {
				timeoutPrintCalls += 1;
				const err = new Error("HTTP socket aborted after dispatch");
				err.name = "AbortError";
				throw err;
			},
		};
		const timeoutRes = await executePaymentFiscalSaga({
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
			organizationId: ORG_A,
			input: makeSagaBaseInput(CLINIC_A1, timeoutKey, PAYMENT_RACE),
			transport: timeoutTransport,
		});
		assert.equal(timeoutRes.job.state, "KKT_UNKNOWN_TIMEOUT");
		assert.equal(timeoutPrintCalls, 1);
		await assert.rejects(
			() =>
				executePaymentFiscalSaga({
					runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
					runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
					organizationId: ORG_A,
					input: makeSagaBaseInput(CLINIC_A1, timeoutKey, PAYMENT_RACE),
					transport: timeoutTransport,
				}),
			(err: unknown) =>
				err instanceof PaymentFiscalSagaError &&
				err.statusCode === 409 &&
				err.code === "FISCAL_RECONCILIATION_REQUIRED",
		);
		assert.equal(timeoutPrintCalls, 1, "Must NEVER send a second receipt after KKT_UNKNOWN_TIMEOUT");

		// DEAD_LETTER job -> 409 FISCAL_JOB_DEAD_LETTER
		const deadKey = generateUuidV7();
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(schema.fiscalSagaJobs).values({
				organizationId: ORG_A,
				clinicId: CLINIC_A1,
				idempotencyKey: deadKey,
				operationType: "income",
				state: "DEAD_LETTER",
				attempts: 5,
				receiptTotalKopecks: 200_000n,
			});
		});
		await assert.rejects(
			() =>
				executePaymentFiscalSaga({
					runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
					runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
					organizationId: ORG_A,
					input: makeSagaBaseInput(CLINIC_A1, deadKey),
				}),
			(err: unknown) =>
				err instanceof PaymentFiscalSagaError &&
				err.statusCode === 409 &&
				err.code === "FISCAL_JOB_DEAD_LETTER",
		);

		// Missing fnSerial on confirmed outcome -> NOT FISCAL_CONFIRMED (goes to FAILED_REVERSIBLE)
		const missingFnRes = await executePaymentFiscalSaga({
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
			organizationId: ORG_A,
			input: makeSagaBaseInput(CLINIC_A1, generateUuidV7(), PAYMENT_MERGE),
			transport: {
				rotateShift: async () => ({ newShiftOpenedAt: new Date().toISOString() }),
				printReceipt: async () => ({
					status: "confirmed",
					fdNumber: "555",
					fpd: "999",
				}),
			},
		});
		assert.equal(missingFnRes.job.state, "FAILED_REVERSIBLE");
		assert.match(missingFnRes.job.lastKktError ?? "", /ФН/);

		// Payment-date tax profile (2026-12-20 -> OSN tag1055=1 even when today is 2027!) + JSONB merge
		let seenTax1055 = -1;
		let seenMethod = -1;
		let seenMeasure = -1;
		const mergeInput = {
			...makeSagaBaseInput(CLINIC_A1, generateUuidV7(), PAYMENT_MERGE),
			tenders: {
				cashKopecks: 0,
				cardKopecks: 100_000,
				sbpKopecks: 0,
				advanceKopecks: 0,
				creditKopecks: 100_000,
			},
		};
		const merge2026Res = await executePaymentFiscalSaga({
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
			organizationId: ORG_A,
			input: {
				...mergeInput,
				paymentId: PAYMENT_2026,
				tenders: {
					cashKopecks: 0,
					cardKopecks: 200_000,
					sbpKopecks: 0,
					advanceKopecks: 0,
					creditKopecks: 0,
				},
			},
			transport: {
				rotateShift: async () => ({ newShiftOpenedAt: new Date().toISOString() }),
				printReceipt: async ({ receiptPayload }) => {
					seenTax1055 = receiptPayload.tag1055_taxationSystem;
					return {
						status: "confirmed",
						fdNumber: "20261",
						fpd: "20262",
						fnSerial: "99600000002026",
					};
				},
			},
		});
		assert.equal(merge2026Res.job.state, "FISCAL_CONFIRMED");
		assert.equal(seenTax1055, 1, "Payment dated 2026-12-20 must resolve OSN (tag 1055 = 1), not 2027 USN");

		// Credit tender preserves tag1214=5 (partial_payment_and_credit) + JSONB merge keeps prior keys
		const mergeConfirmed = await executePaymentFiscalSaga({
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
			organizationId: ORG_A,
			input: {
				...mergeInput,
				idempotencyKey: generateUuidV7(),
				items: [
					{
						...mergeInput.items[0],
						// Verify runtime forwarding of explicit measure when supplied (typed after @dental/shared rebuild)
						...({ measure: "hour" } as Record<string, unknown>),
					},
				] as typeof mergeInput.items,
			},
			transport: {
				rotateShift: async () => ({ newShiftOpenedAt: new Date().toISOString() }),
				printReceipt: async ({ receiptPayload }) => {
					seenMethod = receiptPayload.items[0]?.tag1214_paymentMethod ?? -1;
					seenMeasure = receiptPayload.items[0]?.tag2108_quantityMeasure ?? -1;
					return {
						status: "confirmed",
						fdNumber: "9001",
						fpd: "9002",
						fnSerial: "99600000009001",
					};
				},
			},
		});
		assert.equal(mergeConfirmed.job.state, "FISCAL_CONFIRMED");
		assert.equal(seenMethod, 5, "Partial card+credit tender must produce tag 1214 = 5");
		assert.equal(seenMeasure, 71, "Explicit measure 'hour' must map to FNS Table 114 code 71");

		const [mergedPay] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(schema.payments)
				.where(and(eq(schema.payments.organizationId, ORG_A), eq(schema.payments.id, PAYMENT_MERGE)))
				.limit(1),
		);
		assert.equal(mergedPay?.fiscalReceipt?.cardKopecks, 200_000);
		assert.equal(mergedPay?.fiscalReceipt?.provider, "sberpos");
		assert.equal(mergedPay?.fiscalReceipt?.fn, "99600000009001");
		assert.equal(mergedPay?.fiscalReceipt?.fd, "9001");
		assert.equal(mergedPay?.fiscalReceipt?.fpd, "9002");

		// Invalid explicit taxSystem -> 400 fail-closed (no silent fallback to usn_income)
		await assert.rejects(
			() =>
				executePaymentFiscalSaga({
					runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
					runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
					organizationId: ORG_A,
					input: {
						...makeSagaBaseInput(CLINIC_A1, generateUuidV7()),
						taxationSystem: "envd_abolished" as "usn_income",
					},
				}),
			(err: unknown) =>
				err instanceof PaymentFiscalSagaError &&
				err.statusCode === 400 &&
				err.code === "UNSUPPORTED_TAX_SYSTEM",
		);
	});

	it("2. createDefaultKktSagaTransport forwards AbortSignal, omits IP from kktRegNumber, and omits phantom cashier names", async (t) => {
		const seenSignals: Array<{ op: string; aborted: boolean | undefined; cashier?: string | undefined }> = [];
		t.mock.method(
			LanKktDriverService,
			"closeShift",
			async (params?: KktShiftParams, cfg?: Partial<KktLanConfig>): Promise<KktShiftResult> => {
				seenSignals.push({ op: "closeShift", aborted: cfg?.signal?.aborted, cashier: params?.cashierName });
				return { success: true, status: "closed", issuedAt: new Date().toISOString() };
			},
		);
		t.mock.method(
			LanKktDriverService,
			"openShift",
			async (params?: KktShiftParams, cfg?: Partial<KktLanConfig>): Promise<KktShiftResult> => {
				seenSignals.push({ op: "openShift", aborted: cfg?.signal?.aborted, cashier: params?.cashierName });
				return { success: true, status: "opened", issuedAt: new Date().toISOString() };
			},
		);
		t.mock.method(
			LanKktDriverService,
			"printFiscalReceipt",
			async (_r: Parameters<typeof LanKktDriverService.printFiscalReceipt>[0], cfg?: Partial<KktLanConfig>): Promise<KktPrintResult> => {
				seenSignals.push({ op: "printFiscalReceipt", aborted: cfg?.signal?.aborted });
				return {
					success: true,
					status: "printed",
					fnSerial: "996001",
					fiscalDocumentNumber: "77",
					fiscalSign: "88",
					receiptIssuedAt: new Date().toISOString(),
				};
			},
		);

		const controller = new AbortController();
		const transport = createDefaultKktSagaTransport();
		await transport.rotateShift({
			clinicId: CLINIC_A1,
			signal: controller.signal,
		});
		const printed = await transport.printReceipt({
			clinicId: CLINIC_A1,
			idempotencyKey: generateUuidV7(),
			operationType: "income",
			receiptPayload: {
				tag1054_operationType: 1,
				tag1055_taxationSystem: 2,
				tag1021_cashierName: "",
				tag1008_customerContact: "",
				tag1020_totalRub: "100.00",
				totalKopecks: 10_000,
				payments: {
					tag1031_cashRub: "100.00",
					cashKopecks: 10_000,
					tag1081_electronicRub: "0.00",
					electronicCardKopecks: 0,
					sbpKopecks: 0,
					tag1215_prepaidAdvanceOffsetRub: "0.00",
					prepaidKopecks: 0,
				},
				items: [],
				taxDeductionCategory: "1",
			},
			tlvTags: [],
			signal: controller.signal,
		});
		assert.equal(printed.status, "confirmed");
		assert.equal(printed.kktRegNumber, undefined, "Must NEVER store LAN IP host inside kktRegNumber");
		assert.deepEqual(
			seenSignals.map((s) => ({ op: s.op, aborted: s.aborted, cashier: s.cashier })),
			[
				{ op: "closeShift", aborted: false, cashier: undefined },
				{ op: "openShift", aborted: false, cashier: undefined },
				{ op: "printFiscalReceipt", aborted: false, cashier: undefined },
			],
		);

		// Verify aborted signal short-circuits real TCP helpers cleanly
		const abortedCtrl = new AbortController();
		abortedCtrl.abort();
		const pingRes = await pingKktSocket("127.0.0.1", 1, 500, abortedCtrl.signal);
		assert.equal(pingRes.reachable, false);
		assert.match(pingRes.error ?? "", /aborted/i);

		const server = net.createServer();
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const addr = server.address();
		const port = typeof addr === "object" && addr ? addr.port : 0;
		try {
			const shtRes = await sendShtrikhCommand("127.0.0.1", port, Buffer.from([0x02]), 500, abortedCtrl.signal);
			assert.equal(shtRes.success, false);
			assert.match(shtRes.errorMessage ?? "", /aborted/i);
		} finally {
			server.close();
		}
	});

	it("3. cloudKktFactory forwards organizationId to all 6 remaining adapters and loads Komtet webhookUrlForVerify with scope isolation", async () => {
		const komtetHookUrlA1 = "https://crm-a1.example.ru/api/fiscal/cloud/webhooks/komtet_kassa";
		const komtetHookUrlA2 = "https://crm-a2.example.ru/api/fiscal/cloud/webhooks/komtet_kassa";

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(schema.clinicSettingsV2).values([
				{ organizationId: ORG_A, scopeType: "org", scopeId: ORG_A, settingKey: "hardware.kkt.cloud.cloud_kassir.public_id", valueJson: "pk-a" },
				{ organizationId: ORG_A, scopeType: "org", scopeId: ORG_A, settingKey: "hardware.kkt.cloud.komtet.shop_id", valueJson: "shop-a" },
				{ organizationId: ORG_A, scopeType: "org", scopeId: ORG_A, settingKey: "hardware.kkt.cloud.komtet.queue_id", valueJson: "queue-a" },
				{ organizationId: ORG_A, scopeType: "branch", scopeId: CLINIC_A1, settingKey: "hardware.kkt.cloud.komtet.webhook_url", valueJson: komtetHookUrlA1 },
				{ organizationId: ORG_A, scopeType: "branch", scopeId: CLINIC_A2, settingKey: "hardware.kkt.cloud.komtet.webhook_url", valueJson: komtetHookUrlA2 },
				{ organizationId: ORG_A, scopeType: "org", scopeId: ORG_A, settingKey: "hardware.kkt.cloud.modul.username", valueJson: "modul-u" },
				{ organizationId: ORG_A, scopeType: "org", scopeId: ORG_A, settingKey: "hardware.kkt.cloud.lifepay.login", valueJson: "lp-login" },
				{ organizationId: ORG_A, scopeType: "org", scopeId: ORG_A, settingKey: "hardware.kkt.cloud.ofd_ru_ferma.login", valueJson: "ferma-u" },
				{ organizationId: ORG_A, scopeType: "org", scopeId: ORG_A, settingKey: "hardware.kkt.cloud.evotor.mode", valueJson: "inventory_readonly" },
				{ organizationId: ORG_A, scopeType: "org", scopeId: ORG_A, settingKey: "hardware.kkt.cloud.evotor.store_uuid", valueJson: "store-uuid-a" },
			]);
		});

		for (const [secretKey, plaintextValue] of [
			["kkt.cloud_kassir.api_secret", "sec-ck"],
			["kkt.komtet.secret_key", KOMTET_WH_SECRET],
			["kkt.modul.password", "sec-mk"],
			["kkt.lifepay.api_key", "sec-lp"],
			["kkt.ofd_ru_ferma.password", "sec-fm"],
			["kkt.evotor.cloud_token", "sec-ev"],
		] as const) {
			await upsertClinicSecret({
				organizationId: ORG_A,
				scopeType: "org",
				scopeId: ORG_A,
				secretKey,
				providerGroup: "kkt",
				plaintextValue,
			});
		}

		const providers: readonly CloudKktProviderCode[] = [
			"cloud_kassir",
			"komtet_kassa",
			"modul_kassa",
			"life_pay",
			"ofd_ru_ferma",
			"evotor_cloud",
		];
		for (const provider of providers) {
			const ctx = await withTenantReadCtx(ORG_A, (tx) =>
				loadClinicCloudKktContextInTx(tx, ORG_A, provider, { clinicId: CLINIC_A1 }),
			);
			assert.equal(
				ctx.providerConfig.organizationId,
				ORG_A,
				`${provider} must receive organizationId from cloudKktFactory`,
			);
			if (ctx.providerConfig.providerCode === "komtet_kassa") {
				assert.equal(ctx.providerConfig.webhookUrlForVerify, komtetHookUrlA1);
			}
		}

		// Live Komtet webhook route verifies HMAC against clinic A1's configured webhook_url and rejects A2's URL signature
		const app = Fastify({ logger: false });
		await registerCloudKktRoutes(app, {
			serviceDeps: { clinicId: CLINIC_A1 },
		});
		await app.ready();
		try {
			const payload = JSON.stringify({
				id: "kt-b514-1",
				external_id: generateUuidV7(),
				state: "done",
				fiscal_data: { fn_number: "996001", i: "101", fp: "202" },
			});
			const okRes = await app.inject({
				method: "POST",
				url: `/api/fiscal/cloud/webhooks/komtet_kassa?organizationId=${ORG_A}`,
				headers: {
					"content-type": "application/json",
					"x-hmac-signature": computeKomtetHmacMd5("POST", komtetHookUrlA1, payload, KOMTET_WH_SECRET),
				},
				payload,
			});
			assert.equal(okRes.statusCode, 200, okRes.body);
			assert.equal(parseBodyRecord(okRes.body).status, "printed");

			const wrongBranchSigRes = await app.inject({
				method: "POST",
				url: `/api/fiscal/cloud/webhooks/komtet_kassa?organizationId=${ORG_A}`,
				headers: {
					"content-type": "application/json",
					"x-hmac-signature": computeKomtetHmacMd5("POST", komtetHookUrlA2, payload, KOMTET_WH_SECRET),
				},
				payload,
			});
			assert.equal(wrongBranchSigRes.statusCode, 401);

			// Unconfigured webhook_url (no clinic setting, no KOMTET_WEBHOOK_URL, no DENTE_PUBLIC_ORIGIN) -> fail-closed 401
			const prevKomtetEnv = process.env.KOMTET_WEBHOOK_URL;
			const prevOriginEnv = process.env.DENTE_PUBLIC_ORIGIN;
			const prevPublicOriginEnv = process.env.PUBLIC_ORIGIN;
			delete process.env.KOMTET_WEBHOOK_URL;
			delete process.env.DENTE_PUBLIC_ORIGIN;
			delete process.env.PUBLIC_ORIGIN;
			await withTenantWriteCtx(ORG_A, (tx) =>
				tx
					.delete(schema.clinicSettingsV2)
					.where(
						and(
							eq(schema.clinicSettingsV2.organizationId, ORG_A),
							eq(schema.clinicSettingsV2.scopeType, "branch"),
							eq(schema.clinicSettingsV2.scopeId, CLINIC_A1),
							eq(schema.clinicSettingsV2.settingKey, "hardware.kkt.cloud.komtet.webhook_url"),
						),
					),
			);
			try {
				const missingUrlCtx = await withTenantReadCtx(ORG_A, (tx) =>
					loadClinicCloudKktContextInTx(tx, ORG_A, "komtet_kassa", { clinicId: CLINIC_A1 }),
				);
				assert.equal(
					missingUrlCtx.providerConfig.providerCode === "komtet_kassa"
						? missingUrlCtx.providerConfig.webhookUrlForVerify
						: undefined,
					undefined,
				);
				const unconfiguredRes = await app.inject({
					method: "POST",
					url: `/api/fiscal/cloud/webhooks/komtet_kassa?organizationId=${ORG_A}`,
					headers: {
						"content-type": "application/json",
						"x-hmac-signature": computeKomtetHmacMd5("POST", komtetHookUrlA1, payload, KOMTET_WH_SECRET),
					},
					payload,
				});
				assert.equal(unconfiguredRes.statusCode, 401);
			} finally {
				if (prevKomtetEnv !== undefined) process.env.KOMTET_WEBHOOK_URL = prevKomtetEnv;
				if (prevOriginEnv !== undefined) process.env.DENTE_PUBLIC_ORIGIN = prevOriginEnv;
				if (prevPublicOriginEnv !== undefined) process.env.PUBLIC_ORIGIN = prevPublicOriginEnv;
			}
		} finally {
			await app.close();
		}
	});

	it("4. acquiringAdapterFactory & sberbankClient isolate clinicSettingsV2 strictly by (organizationId, scopeType, scopeId)", async () => {
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(schema.clinicSettingsV2).values([
				{ organizationId: ORG_A, scopeType: "org", scopeId: ORG_A, settingKey: "finance.acquiring.fiscalization_owner", valueJson: "local_kkt" },
				// Foreign branch/workstation overrides MUST NOT bleed into CLINIC_A1 / WS_A1!
				{ organizationId: ORG_A, scopeType: "branch", scopeId: CLINIC_A2, settingKey: "finance.acquiring.fiscalization_owner", valueJson: "acquirer_cloud_kkt" },
				{ organizationId: ORG_A, scopeType: "workstation", scopeId: WS_A2, settingKey: "finance.acquiring.fiscalization_owner", valueJson: "acquirer_cloud_kkt" },
				{ organizationId: ORG_A, scopeType: "org", scopeId: ORG_A, settingKey: "finance.acquiring.sberbank.username", valueJson: "org-user" },
				{ organizationId: ORG_A, scopeType: "branch", scopeId: CLINIC_A2, settingKey: "finance.acquiring.sberbank.base_url", valueJson: "https://foreign-branch.example.ru/payment/rest" },
				{ organizationId: ORG_A, scopeType: "workstation", scopeId: WS_A2, settingKey: "finance.acquiring.sberbank.base_url", valueJson: "https://foreign-ws.example.ru/payment/rest" },
			]);
		});
		await upsertClinicSecret({
			organizationId: ORG_A,
			scopeType: "org",
			scopeId: ORG_A,
			secretKey: "acquiring.sberbank.user",
			providerGroup: "acquiring",
			plaintextValue: "sber-user-a",
		});
		await upsertClinicSecret({
			organizationId: ORG_A,
			scopeType: "org",
			scopeId: ORG_A,
			secretKey: "acquiring.sberbank.password",
			providerGroup: "acquiring",
			plaintextValue: "sber-pass-a",
		});
		await upsertClinicSecret({
			organizationId: ORG_A,
			scopeType: "org",
			scopeId: ORG_A,
			secretKey: "acquiring.sberbank.webhook_secret",
			providerGroup: "acquiring",
			plaintextValue: SBER_WH_SECRET,
		});

		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx.insert(schema.clinicSettingsV2).values([
				{ organizationId: ORG_B, scopeType: "org", scopeId: ORG_B, settingKey: "finance.acquiring.fiscalization_owner", valueJson: "acquirer_cloud_kkt" },
				{ organizationId: ORG_B, scopeType: "org", scopeId: ORG_B, settingKey: "finance.acquiring.sberbank.base_url", valueJson: "https://org-b.example.ru/payment/rest" },
			]);
		});

		const acqCtx = await withTenantReadCtx(ORG_A, (tx) =>
			loadClinicAcquiringContextInTx(tx, ORG_A, "sberbank", {
				clinicId: CLINIC_A1,
				workstationId: WS_A1,
			}),
		);
		assert.equal(acqCtx.fiscalizationOwner, "local_kkt");
		assert.equal(acqCtx.providerConfig.providerCode, "sberbank");
		if (acqCtx.providerConfig.providerCode === "sberbank") {
			assert.equal(acqCtx.providerConfig.baseUrl, undefined);
		}

		// Explicit CLINIC_A2 DOES receive its own branch override
		const acqCtxA2 = await withTenantReadCtx(ORG_A, (tx) =>
			loadClinicAcquiringContextInTx(tx, ORG_A, "sberbank", {
				clinicId: CLINIC_A2,
				workstationId: WS_A1,
			}),
		);
		assert.equal(acqCtxA2.fiscalizationOwner, "acquirer_cloud_kkt");

		const sberAdapter = await withTenantReadCtx(ORG_A, (tx) =>
			loadSberbankEcomAdapterForOrganizationInTx(tx, ORG_A, {
				clinicId: CLINIC_A1,
				workstationId: WS_A1,
			}),
		);
		assert.ok(sberAdapter);

		// SberbankClient.forOrganization must NOT pick up foreign branch/workstation fiscalization_owner
		const clientA1 = await SberbankClient.forOrganization(ORG_A, {
			clinicId: CLINIC_A1,
			workstationId: WS_A1,
		});
		const ownerA1 = Reflect.get(clientA1, "fiscalizationOwner");
		assert.equal(ownerA1, "local_kkt");

		const clientA2 = await SberbankClient.forOrganization(ORG_A, {
			clinicId: CLINIC_A2,
			workstationId: WS_A1,
		});
		const ownerA2 = Reflect.get(clientA2, "fiscalizationOwner");
		assert.equal(ownerA2, "acquirer_cloud_kkt");

		// Tenant-scoped circuitKey prevents Clinic A from tripping Clinic B's circuit breaker
		const readCircuitKey = (client: SberbankClient): string | undefined => {
			const adapterObj: unknown = Reflect.get(client, "adapter");
			if (!adapterObj || typeof adapterObj !== "object") return undefined;
			const cfgObj: unknown = Reflect.get(adapterObj, "config");
			if (!cfgObj || typeof cfgObj !== "object") return undefined;
			const keyVal: unknown = Reflect.get(cfgObj, "circuitKey");
			return typeof keyVal === "string" ? keyVal : undefined;
		};
		const clientB = new SberbankClient({
			userName: "sber-user-b",
			password: "sber-pass-b",
			organizationId: ORG_B,
			taxSystem: "usn_income",
			fiscalizationOwner: "local_kkt",
		});
		const keyA = readCircuitKey(clientA1);
		const keyB = readCircuitKey(clientB);
		assert.equal(keyA, `acquiring:${ORG_A}:sberbank`);
		assert.equal(keyB, `acquiring:${ORG_B}:sberbank`);
		assert.notEqual(keyA, keyB);
	});

	it("5. sberbankWebhookHandlers populates indexed fiscal_receipt_queue.client_mutation_id for both income and return webhooks", async () => {
		const orderId = `b514-ord-${generateUuidV7().slice(0, 8)}`;
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(schema.sberbankTransactions).values({
				organizationId: ORG_A,
				orderId,
				amountKopecks: 150_000n,
				status: "registered",
				patientId: PATIENT_A,
			});
		});

		const app = Fastify({ logger: false });
		await registerSberbankWebhookRoutes(app);
		await app.ready();
		const prevSecret = process.env.SBERBANK_WEBHOOK_SECRET;
		process.env.SBERBANK_WEBHOOK_SECRET = SBER_WH_SECRET;
		try {
			const incomeParams = { orderId, operation: "deposited", amount: "150000" };
			const incomeRes = await app.inject({
				method: "POST",
				url: "/api/sberbank/webhook",
				payload: {
					...incomeParams,
					checksum: signSberChecksum(incomeParams, SBER_WH_SECRET),
				},
			});
			assert.equal(incomeRes.statusCode, 200, incomeRes.body);

			const [incomeQueueRow] = await withTenantReadCtx(ORG_A, (tx) =>
				tx
					.select()
					.from(schema.fiscalReceiptQueue)
					.where(
						and(
							eq(schema.fiscalReceiptQueue.organizationId, ORG_A),
							eq(schema.fiscalReceiptQueue.clientMutationId, `sberbank:${orderId}`),
						),
					)
					.limit(1),
			);
			assert.ok(incomeQueueRow, "Income webhook must populate indexed client_mutation_id column");
			assert.equal(incomeQueueRow.receiptType, "income");

			// Replay same webhook -> 200 already_processed, zero duplicate payment/queue rows
			const replayRes = await app.inject({
				method: "POST",
				url: "/api/sberbank/webhook",
				payload: {
					...incomeParams,
					checksum: signSberChecksum(incomeParams, SBER_WH_SECRET),
				},
			});
			assert.equal(replayRes.statusCode, 200, replayRes.body);
			assert.equal(parseBodyRecord(replayRes.body).reason, "already_processed");
			const incomeQueueRows = await withTenantReadCtx(ORG_A, (tx) =>
				tx
					.select()
					.from(schema.fiscalReceiptQueue)
					.where(
						and(
							eq(schema.fiscalReceiptQueue.organizationId, ORG_A),
							eq(schema.fiscalReceiptQueue.clientMutationId, `sberbank:${orderId}`),
						),
					),
			);
			assert.equal(incomeQueueRows.length, 1);

			// Same orderId with mismatched amount -> rejected with 400 AmountMismatch
			const mismatchParams = { orderId, operation: "deposited", amount: "150001" };
			const mismatchRes = await app.inject({
				method: "POST",
				url: "/api/sberbank/webhook",
				payload: {
					...mismatchParams,
					checksum: signSberChecksum(mismatchParams, SBER_WH_SECRET),
				},
			});
			assert.equal(mismatchRes.statusCode, 400, mismatchRes.body);
			assert.equal(parseBodyRecord(mismatchRes.body).error, "AmountMismatch");

			const refundParams = { orderId, operation: "refunded", amount: "150000" };
			const refundRes = await app.inject({
				method: "POST",
				url: "/api/sberbank/webhook",
				payload: {
					...refundParams,
					checksum: signSberChecksum(refundParams, SBER_WH_SECRET),
				},
			});
			assert.equal(refundRes.statusCode, 200, refundRes.body);

			const [returnQueueRow] = await withTenantReadCtx(ORG_A, (tx) =>
				tx
					.select()
					.from(schema.fiscalReceiptQueue)
					.where(
						and(
							eq(schema.fiscalReceiptQueue.organizationId, ORG_A),
							eq(schema.fiscalReceiptQueue.clientMutationId, `sberbank:${orderId}:return`),
						),
					)
					.limit(1),
			);
			assert.ok(returnQueueRow, "Refund webhook must populate indexed client_mutation_id column");
			assert.equal(returnQueueRow.receiptType, "income_return");
		} finally {
			if (prevSecret === undefined) {
				delete process.env.SBERBANK_WEBHOOK_SECRET;
			} else {
				process.env.SBERBANK_WEBHOOK_SECRET = prevSecret;
			}
			await app.close();
		}
	});

	it("6. hamiltonAllocator and electron kktTlvEncoder.cjs emit tag 1020 and reject phantom 10531/701 FFD 1.2 tags", () => {
		const res = splitMixedVatReceiptBigInt({
			items: [
				{
					lineId: "h-1",
					name: "Консультация",
					unitPriceKopecks: 100_000n,
					quantity: 1n,
					vatRate: "none",
				},
			],
			tenders: {
				cashKopecks: 100_000n,
				cardKopecks: 0n,
				sbpKopecks: 0n,
				advanceKopecks: 0n,
				creditKopecks: 0n,
			},
		});
		assert.equal("tag1020_receiptTotalKopecks" in res.ffd12Summary, true);
		assert.equal("tag10531_receiptTotalKopecks" in res.ffd12Summary, false);
		assert.equal(res.ffd12Summary.tag1020_receiptTotalKopecks, 100_000n);

		const tlv = kktTlv.encodeFfd12ReceiptTlv({
			operationType: "income",
			items: [{ name: "Консультация", priceKopecks: 100_000n, quantity: 1, vatRate: "vat_none" }],
		});
		assert.equal(tlv.orderedTagIds.includes(1020), true);
		assert.equal(tlv.orderedTagIds.includes(10531), false);
		assert.equal(tlv.orderedTagIds.includes(701), false);
		assert.throws(
			() =>
				kktTlv.encodeFfd12ReceiptTlv({
					operationType: "income",
					items: [{ name: "Тест", priceKopecks: 10_000n, quantity: 1, vatRate: "vat_none" }],
					tag10531: "10531",
				}),
			RangeError,
		);
		assert.throws(
			() => kktTlv.orderReceiptTagEntries([{ tagId: 701, buf: Buffer.alloc(0) }]),
			RangeError,
		);

		// Edge cases: 0n target, negative discount rejection, 1 kopeck remainder (34+33+33), > Number.MAX_SAFE_INTEGER
		assert.deepEqual(allocateHamiltonWeightsBigInt(0n, [10n, 20n, 30n]), [0n, 0n, 0n]);
		assert.deepEqual(allocateHamiltonWeightsBigInt(100n, [1n, 1n, 1n], { capToWeights: false }), [34n, 33n, 33n]);
		assert.throws(
			() =>
				allocateDiscountBigInt(
					[{ lineId: "neg-1", grossKopecks: 1000n }],
					-1n,
				),
			RangeError,
		);
		const huge = BigInt(Number.MAX_SAFE_INTEGER) + 1n; // 9_007_199_254_740_992n
		const hugeRes = splitMixedVatReceiptBigInt({
			items: [
				{ lineId: "big-1", name: "Этап А", unitPriceKopecks: huge, quantity: 1n, vatRate: "none" },
				{ lineId: "big-2", name: "Этап Б", unitPriceKopecks: huge, quantity: 1n, vatRate: "none" },
			],
			tenders: {
				cashKopecks: 0n,
				cardKopecks: huge * 2n,
				sbpKopecks: 0n,
				advanceKopecks: 0n,
				creditKopecks: 0n,
			},
		});
		assert.equal(hugeRes.ffd12Summary.tag1020_receiptTotalKopecks, huge * 2n);
		assert.equal(hugeRes.ffd12Summary.invariantDeltaKopecks, 0n);
	});
});
