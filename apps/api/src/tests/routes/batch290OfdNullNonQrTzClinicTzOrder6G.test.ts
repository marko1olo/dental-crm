/**
 * Batch290 6G PG18 Regression Suite:
 * 1. Empty / whitespace `ofdVerificationUrl` normalizes to `null` (never `""` or `"   "`) in:
 *    - `FiscalQueueRetryWorker.retrySingleReceipt` (`payments.fiscalReceiptUrl` + `payments.fiscalReceipt.receiptUrl`)
 *    - `FiscalQueueRetryWorker.flushOrganizationQueue` (`payments.fiscalReceiptUrl` + `payments.fiscalReceipt.receiptUrl`)
 *    - `buildFiscalReceiptDetails` (`receiptUrl`)
 *    - `FiscalRetryPolicy.retryFiscalizeTransaction` (`payments.fiscalReceiptUrl` + `payments.fiscalReceipt.receiptUrl`)
 *    - `POST /api/fiscal/refund` (`receiptRefundHandler.ts` -> `payments.fiscalReceiptUrl` + `cashOperations.kkmReceiptUrl`)
 *    While valid URLs are trimmed and preserved.
 * 2. Non-QR KKT `timeZone` propagation:
 *    - `POST /api/cashbox/shift/open` passes `clinicTimeZone` to `LanKktDriverService.openShift`
 *    - `POST /api/fiscal/x-report` passes `clinicTimeZone` to `LanKktDriverService.printXReport` (and `GET` never calls KKT)
 *    - `getDefaultKktConfig(overrides)` preserves trimmed `overrides.timeZone` and omits blank/undefined values
 * 3. Deterministic `clinicTimeZone(orgId, tx)` ordering (`ORDER BY created_at ASC, id ASC`):
 *    - Multiple clinics stay deterministic even after `UPDATE` moves the earliest tuple's heap ctid
 *    - Equal `created_at` ties break deterministically by `id ASC`
 * 4. PG18 `FORCE RLS` cross-tenant isolation via `withTxLocalRlsTesterRole`.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	cashBoxes,
	cashOperations,
	clinics,
	fiscalReceiptQueue,
	organizations,
	patients,
	payments,
	users,
} from "../../db/schema.js";
import { registerShiftLifecycleRoutes } from "../../routes/cashbox/cashboxShiftModules/shiftLifecycleRoutes.js";
import { registerShiftReconciliationRoutes } from "../../routes/cashbox/cashboxShiftModules/shiftReconciliationRoutes.js";
import { registerFiscalReceiptRoutes } from "../../routes/fiscal/fiscalReceiptRoutes.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { FiscalRetryPolicy } from "../../services/fiscalResilience/fiscalRetryPolicy.js";
import { upsertClinicTaxProfileInTx } from "../../services/fiscal/taxProfileResolver.js";
import { getDefaultKktConfig } from "../../services/hardware/kktModules/kktProtocolFraming.js";
import { LanKktDriverService } from "../../services/hardware/lanKktDriverService.js";
import { FiscalQueueRetryWorker } from "../../services/hardware/queueModules/fiscalQueueWorker.js";
import {
	buildFiscalReceiptDetails,
	parseFfd12Payload,
} from "../../services/hardware/queueModules/queuePayloadUtils.js";
import type {
	KktDeviceStatus,
	KktLanConfig,
	KktPrintResult,
	KktShiftParams,
	KktShiftResult,
} from "../../services/hardware/types.js";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch290OfdNullNonQrTzClinicTzOrder6G";
const TEST_SECRET = "batch290-synthetic-jwt-secret-key-at-least-32-chars!!";

const ORG_VLAD = fixtureUuid(NS, 1);
const ORG_SAMARA = fixtureUuid(NS, 2);
const ORG_TIE = fixtureUuid(NS, 3);

const CLINIC_VLAD_FIRST = fixtureUuid(NS, 11);
const CLINIC_VLAD_SECOND = fixtureUuid(NS, 12);
const CLINIC_SAMARA = fixtureUuid(NS, 13);
// Deterministic UUID pair for equal createdAt tie-breaker (sort lexically to avoid assuming fixtureUuid ordering)
const TIE_PAIR = [fixtureUuid(NS, 14), fixtureUuid(NS, 15)].sort((a, b) => a.localeCompare(b));
const CLINIC_TIE_LOW = TIE_PAIR[0] ?? fixtureUuid(NS, 14);
const CLINIC_TIE_HIGH = TIE_PAIR[1] ?? fixtureUuid(NS, 15);

const USER_VLAD = fixtureUuid(NS, 21);
const USER_SAMARA = fixtureUuid(NS, 22);
const PAT_VLAD = fixtureUuid(NS, 31);
const PAT_SAMARA = fixtureUuid(NS, 32);

const PAY_SINGLE_EMPTY = fixtureUuid(NS, 41);
const PAY_SINGLE_SPACES = fixtureUuid(NS, 42);
const PAY_FLUSH_EMPTY = fixtureUuid(NS, 43);
const PAY_FLUSH_VALID = fixtureUuid(NS, 44);
const PAY_RETRY_EMPTY = fixtureUuid(NS, 45);
const PAY_RETRY_SPACES = fixtureUuid(NS, 46);
const PAY_REFUND_EMPTY = fixtureUuid(NS, 47);
const PAY_REFUND_SPACES = fixtureUuid(NS, 48);

const Q_SINGLE_EMPTY = fixtureUuid(NS, 51);
const Q_SINGLE_SPACES = fixtureUuid(NS, 52);
const Q_FLUSH_EMPTY = fixtureUuid(NS, 53);
const Q_FLUSH_VALID = fixtureUuid(NS, 54);
const Q_RETRY_EMPTY = fixtureUuid(NS, 55);
const Q_RETRY_SPACES = fixtureUuid(NS, 56);

function makeQueuedPayload(patientId: string, amountKopecks: number, title: string) {
	return {
		operationType: "income",
		tag1054_operationType: 1,
		tag1055_taxationSystem: 2,
		cashierFullName: "Кассирова Ольга Игоревна",
		tag1021_cashierName: "Кассирова Ольга Игоревна",
		patientId,
		totalKopecks: amountKopecks,
		cashKopecks: 0,
		electronicCardKopecks: amountKopecks,
		sbpKopecks: 0,
		prepaidKopecks: 0,
		payments: {
			cashKopecks: 0,
			electronicCardKopecks: amountKopecks,
			sbpKopecks: 0,
			prepaidKopecks: 0,
		},
		items: [
			{
				name: title,
				tag1030_subjectName: title,
				priceKopecks: amountKopecks,
				quantity: 1,
				amountKopecks,
				tag1212_paymentSubject: 4,
				tag1214_paymentMethod: 4,
				tag1199_vatRate: 6,
				tag2108_quantityMeasure: 0,
			},
		],
	};
}

function makeOnlineStatus(): KktDeviceStatus {
	return {
		online: true,
		paperOk: true,
		coverClosed: true,
		fnPresent: true,
		fnFiscalized: true,
		modelName: "Emulator",
		fnSerial: "0000000000000001",
		kktSerialNumber: "",
		lastCheckAt: new Date().toISOString(),
		latencyMs: 1,
	};
}

function readReceiptUrlFromJsonb(raw: unknown): unknown {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
	return Reflect.get(raw, "receiptUrl");
}

describe("Batch290: ofdVerificationUrl empty/whitespace -> null, non-QR KKT timeZone, clinicTimeZone ORDER BY", () => {
	let app: FastifyInstance | undefined;
	let vladHeaders: Record<string, string> = {};
	let samaraHeaders: Record<string, string> = {};
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		KKT_MODEL: process.env.KKT_MODEL,
		KKT_FN_SERIAL: process.env.KKT_FN_SERIAL,
		KKM_FORCE_OFFLINE: process.env.KKM_FORCE_OFFLINE,
		KKM_OUT_OF_PAPER: process.env.KKM_OUT_OF_PAPER,
	};

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.KKT_MODEL = "emulator";
		process.env.KKT_FN_SERIAL = "0000000000000001";
		delete process.env.KKM_FORCE_OFFLINE;
		delete process.env.KKM_OUT_OF_PAPER;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_VLAD, ORG_SAMARA, ORG_TIE]);

		await withFixtureTenant(ORG_VLAD, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_VLAD,
				name: "Клиника Восток Б290",
				inn: "2501000290",
				clinicMode: "small_clinic",
			});
			// Insert later branch FIRST and earlier branch SECOND so physical heap order differs from createdAt ASC
			await tx.insert(clinics).values([
				{
					id: CLINIC_VLAD_SECOND,
					organizationId: ORG_VLAD,
					name: "Второй филиал Самара",
					timezone: "Europe/Samara",
					createdAt: new Date("2026-06-01T10:00:00.000Z"),
				},
				{
					id: CLINIC_VLAD_FIRST,
					organizationId: ORG_VLAD,
					name: "Первый филиал Владивосток",
					timezone: "Asia/Vladivostok",
					createdAt: new Date("2026-01-01T10:00:00.000Z"),
				},
			]);
			await upsertClinicTaxProfileInTx(tx, ORG_VLAD, {
				clinicId: CLINIC_VLAD_FIRST,
				taxSystem: "usn_income",
				usnVatRegime: "exempt",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_none",
				effectiveFrom: "2026-01-01",
			});
			await tx.insert(users).values({
				id: USER_VLAD,
				organizationId: ORG_VLAD,
				fullName: "Кассирова Ольга Игоревна",
				role: "admin",
				passwordHash: "synthetic-hash-b290-vlad",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_VLAD,
				organizationId: ORG_VLAD,
				fullName: "Восточный Пациент Б290",
				birthDate: "1991-04-12",
				phone: "+79142900001",
			});
			await tx.insert(cashBoxes).values([
				{
					organizationId: ORG_VLAD,
					name: "Основная",
					type: "main",
					isMain: true,
					isCashless: false,
					balanceKopecks: 2_000_000n,
				},
				{
					organizationId: ORG_VLAD,
					name: "Безналичный расчёт",
					type: "cashless",
					isMain: false,
					isCashless: true,
					balanceKopecks: 2_000_000n,
				},
			]);
			await tx.insert(payments).values([
				{
					id: PAY_SINGLE_EMPTY,
					organizationId: ORG_VLAD,
					clinicId: CLINIC_VLAD_FIRST,
					patientId: PAT_VLAD,
					amountKopecks: 101_000n,
					method: "card",
					status: "paid",
					clientMutationId: "b290-single-empty",
				},
				{
					id: PAY_SINGLE_SPACES,
					organizationId: ORG_VLAD,
					clinicId: CLINIC_VLAD_FIRST,
					patientId: PAT_VLAD,
					amountKopecks: 102_000n,
					method: "card",
					status: "paid",
					clientMutationId: "b290-single-spaces",
				},
				{
					id: PAY_FLUSH_EMPTY,
					organizationId: ORG_VLAD,
					clinicId: CLINIC_VLAD_FIRST,
					patientId: PAT_VLAD,
					amountKopecks: 103_000n,
					method: "card",
					status: "paid",
					clientMutationId: "b290-flush-empty",
				},
				{
					id: PAY_FLUSH_VALID,
					organizationId: ORG_VLAD,
					clinicId: CLINIC_VLAD_FIRST,
					patientId: PAT_VLAD,
					amountKopecks: 104_000n,
					method: "card",
					status: "paid",
					clientMutationId: "b290-flush-valid",
				},
				{
					id: PAY_RETRY_EMPTY,
					organizationId: ORG_VLAD,
					clinicId: CLINIC_VLAD_FIRST,
					patientId: PAT_VLAD,
					amountKopecks: 105_000n,
					method: "card",
					status: "paid",
					clientMutationId: "b290-retry-empty",
				},
				{
					id: PAY_RETRY_SPACES,
					organizationId: ORG_VLAD,
					clinicId: CLINIC_VLAD_FIRST,
					patientId: PAT_VLAD,
					amountKopecks: 106_000n,
					method: "card",
					status: "paid",
					clientMutationId: "b290-retry-spaces",
				},
				{
					id: PAY_REFUND_EMPTY,
					organizationId: ORG_VLAD,
					clinicId: CLINIC_VLAD_FIRST,
					patientId: PAT_VLAD,
					amountKopecks: 200_000n,
					method: "card",
					status: "paid",
					fiscalReceiptNumber: "FD-B290-1",
					clientMutationId: "b290-refund-empty",
				},
				{
					id: PAY_REFUND_SPACES,
					organizationId: ORG_VLAD,
					clinicId: CLINIC_VLAD_FIRST,
					patientId: PAT_VLAD,
					amountKopecks: 200_000n,
					method: "card",
					status: "paid",
					fiscalReceiptNumber: "FD-B290-2",
					clientMutationId: "b290-refund-spaces",
				},
			]);
			await tx.insert(fiscalReceiptQueue).values([
				{
					id: Q_SINGLE_EMPTY,
					organizationId: ORG_VLAD,
					paymentId: PAY_SINGLE_EMPTY,
					receiptType: "income",
					status: "hardware_offline",
					payloadJson: makeQueuedPayload(PAT_VLAD, 101_000, "Осмотр 1"),
					retryCount: 0,
				},
				{
					id: Q_SINGLE_SPACES,
					organizationId: ORG_VLAD,
					paymentId: PAY_SINGLE_SPACES,
					receiptType: "income",
					status: "hardware_offline",
					payloadJson: makeQueuedPayload(PAT_VLAD, 102_000, "Осмотр 2"),
					retryCount: 0,
				},
				{
					id: Q_FLUSH_EMPTY,
					organizationId: ORG_VLAD,
					paymentId: PAY_FLUSH_EMPTY,
					receiptType: "income",
					status: "printed",
					payloadJson: makeQueuedPayload(PAT_VLAD, 103_000, "Осмотр 3"),
					retryCount: 0,
				},
				{
					id: Q_FLUSH_VALID,
					organizationId: ORG_VLAD,
					paymentId: PAY_FLUSH_VALID,
					receiptType: "income",
					status: "printed",
					payloadJson: makeQueuedPayload(PAT_VLAD, 104_000, "Осмотр 4"),
					retryCount: 0,
				},
				{
					id: Q_RETRY_EMPTY,
					organizationId: ORG_VLAD,
					paymentId: PAY_RETRY_EMPTY,
					receiptType: "income",
					status: "hardware_offline",
					payloadJson: makeQueuedPayload(PAT_VLAD, 105_000, "Осмотр 5"),
					retryCount: 0,
				},
				{
					id: Q_RETRY_SPACES,
					organizationId: ORG_VLAD,
					paymentId: PAY_RETRY_SPACES,
					receiptType: "income",
					status: "hardware_offline",
					payloadJson: makeQueuedPayload(PAT_VLAD, 106_000, "Осмотр 6"),
					retryCount: 0,
				},
			]);
		});

		await withFixtureTenant(ORG_SAMARA, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SAMARA,
				name: "Клиника Самара Б290",
				inn: "6301000290",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_SAMARA,
				organizationId: ORG_SAMARA,
				name: "Самара Б290",
				timezone: "Europe/Samara",
			});
			await tx.insert(users).values({
				id: USER_SAMARA,
				organizationId: ORG_SAMARA,
				fullName: "Смирнова Анна Сергеевна",
				role: "admin",
				passwordHash: "synthetic-hash-b290-samara",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_SAMARA,
				organizationId: ORG_SAMARA,
				fullName: "Волжский Пациент Б290",
				birthDate: "1986-08-19",
				phone: "+79272900001",
			});
		});

		await withFixtureTenant(ORG_TIE, async (tx) => {
			const sameCreatedAt = new Date("2026-03-01T12:00:00.000Z");
			await tx.insert(organizations).values({
				id: ORG_TIE,
				name: "Клиника Равный Дата-Штамп Б290",
				inn: "7701000290",
				clinicMode: "small_clinic",
			});
			// Insert higher UUID first and lower UUID second with identical createdAt
			await tx.insert(clinics).values([
				{
					id: CLINIC_TIE_HIGH,
					organizationId: ORG_TIE,
					name: "Старший UUID",
					timezone: "Europe/Samara",
					createdAt: sameCreatedAt,
				},
				{
					id: CLINIC_TIE_LOW,
					organizationId: ORG_TIE,
					name: "Младший UUID",
					timezone: "Asia/Yekaterinburg",
					createdAt: sameCreatedAt,
				},
			]);
		});

		const sessionTtl = 3600;
		const [vladSession, samaraSession] = await Promise.all([
			issueStaffSession({
				organizationId: ORG_VLAD,
				ttlSeconds: sessionTtl,
				user: { id: USER_VLAD, fullName: "Кассирова Ольга Игоревна", role: "admin" },
			}),
			issueStaffSession({
				organizationId: ORG_SAMARA,
				ttlSeconds: sessionTtl,
				user: { id: USER_SAMARA, fullName: "Смирнова Анна Сергеевна", role: "admin" },
			}),
		]);
		vladHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_VLAD }, TEST_SECRET, sessionTtl),
			[STAFF_TOKEN_HEADER]: vladSession.staffToken,
		};
		samaraHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_SAMARA }, TEST_SECRET, sessionTtl),
			[STAFF_TOKEN_HEADER]: samaraSession.staffToken,
		};

		app = await createIdempotentTenantTestApp();
		registerShiftLifecycleRoutes(app);
		registerShiftReconciliationRoutes(app);
		await registerFiscalReceiptRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		await purgeFixtureOrganizations([ORG_VLAD, ORG_SAMARA, ORG_TIE]);
		for (const [key, val] of Object.entries(savedEnv)) {
			if (val === undefined) Reflect.deleteProperty(process.env, key);
			else process.env[key] = val;
		}
		resetAuthSecretCacheForTests();
	});

	it("1. buildFiscalReceiptDetails normalizes empty and whitespace-only ofdVerificationUrl to null and trims valid URL", () => {
		const payload = parseFfd12Payload(makeQueuedPayload(PAT_VLAD, 100_000, "Тест"));
		const basePrint: KktPrintResult = {
			success: true,
			status: "printed",
			fnSerial: "0000000000000001",
			fiscalDocumentNumber: "9001",
			fiscalSign: "1112223334",
			receiptIssuedAt: "2026-12-30T10:00:00.000Z",
		};

		assert.equal(buildFiscalReceiptDetails(payload, { ...basePrint, ofdVerificationUrl: "" }).receiptUrl, null);
		assert.equal(buildFiscalReceiptDetails(payload, { ...basePrint, ofdVerificationUrl: "   \t  " }).receiptUrl, null);
		assert.equal(buildFiscalReceiptDetails(payload, { ...basePrint, ofdVerificationUrl: undefined }).receiptUrl, null);
		assert.equal(
			buildFiscalReceiptDetails(payload, { ...basePrint, ofdVerificationUrl: "  https://ofd.test/9001  " }).receiptUrl,
			"https://ofd.test/9001",
		);
	});

	it("2. FiscalQueueRetryWorker (single + flush) persists null for empty/whitespace ofdVerificationUrl and trims valid URL", async (t) => {
		t.mock.method(LanKktDriverService, "checkDeviceStatus", async () => makeOnlineStatus());
		t.mock.method(
			LanKktDriverService,
			"printFiscalReceipt",
			async (receipt: ReturnType<typeof parseFfd12Payload>): Promise<KktPrintResult> => {
				const urlByTotal = new Map<number, string>([
					[101_000, ""],
					[102_000, "   "],
					[103_000, "   \n "],
					[104_000, "  https://ofd.test/flush-valid  "],
				]);
				return {
					success: true,
					status: "printed",
					fnSerial: "0000000000000001",
					fiscalDocumentNumber: String(receipt.totalKopecks),
					fiscalSign: "5556667778",
					ofdVerificationUrl: urlByTotal.get(receipt.totalKopecks),
					receiptIssuedAt: "2026-12-30T10:05:00.000Z",
				};
			},
		);

		const singleEmpty = await FiscalQueueRetryWorker.retrySingleReceipt(ORG_VLAD, Q_SINGLE_EMPTY);
		assert.equal(singleEmpty.success, true);
		const singleSpaces = await FiscalQueueRetryWorker.retrySingleReceipt(ORG_VLAD, Q_SINGLE_SPACES);
		assert.equal(singleSpaces.success, true);

		// Activate flush queue items only
		await withFixtureTenant(ORG_VLAD, async (tx) => {
			await tx
				.update(fiscalReceiptQueue)
				.set({ status: "printed" })
				.where(eq(fiscalReceiptQueue.id, Q_RETRY_EMPTY));
			await tx
				.update(fiscalReceiptQueue)
				.set({ status: "printed" })
				.where(eq(fiscalReceiptQueue.id, Q_RETRY_SPACES));
			await tx
				.update(fiscalReceiptQueue)
				.set({ status: "hardware_offline", retryCount: 0 })
				.where(eq(fiscalReceiptQueue.id, Q_FLUSH_EMPTY));
			await tx
				.update(fiscalReceiptQueue)
				.set({ status: "hardware_offline", retryCount: 0 })
				.where(eq(fiscalReceiptQueue.id, Q_FLUSH_VALID));
		});

		const flushRes = await FiscalQueueRetryWorker.flushOrganizationQueue(ORG_VLAD, undefined, {
			ignoreBackoff: true,
		});
		assert.equal(flushRes.printedCount, 2);
		assert.equal(flushRes.failedCount, 0);

		await withFixtureTenant(ORG_VLAD, async (tx) => {
			const rows = await tx
				.select({
					id: payments.id,
					fiscalReceiptUrl: payments.fiscalReceiptUrl,
					fiscalReceipt: payments.fiscalReceipt,
				})
				.from(payments)
				.where(eq(payments.organizationId, ORG_VLAD));
			const byId = new Map(rows.map((r) => [r.id, r]));

			assert.equal(byId.get(PAY_SINGLE_EMPTY)?.fiscalReceiptUrl, null);
			assert.equal(readReceiptUrlFromJsonb(byId.get(PAY_SINGLE_EMPTY)?.fiscalReceipt), null);
			assert.equal(byId.get(PAY_SINGLE_SPACES)?.fiscalReceiptUrl, null);
			assert.equal(readReceiptUrlFromJsonb(byId.get(PAY_SINGLE_SPACES)?.fiscalReceipt), null);
			assert.equal(byId.get(PAY_FLUSH_EMPTY)?.fiscalReceiptUrl, null);
			assert.equal(readReceiptUrlFromJsonb(byId.get(PAY_FLUSH_EMPTY)?.fiscalReceipt), null);
			assert.equal(byId.get(PAY_FLUSH_VALID)?.fiscalReceiptUrl, "https://ofd.test/flush-valid");
			assert.equal(
				readReceiptUrlFromJsonb(byId.get(PAY_FLUSH_VALID)?.fiscalReceipt),
				"https://ofd.test/flush-valid",
			);
		});
	});

	it("3. FiscalRetryPolicy normalizes empty and whitespace ofdVerificationUrl to null in both column and JSONB", async (t) => {
		await withFixtureTenant(ORG_VLAD, async (tx) => {
			await tx
				.update(fiscalReceiptQueue)
				.set({ status: "hardware_offline", retryCount: 0 })
				.where(eq(fiscalReceiptQueue.id, Q_RETRY_EMPTY));
			await tx
				.update(fiscalReceiptQueue)
				.set({ status: "hardware_offline", retryCount: 0 })
				.where(eq(fiscalReceiptQueue.id, Q_RETRY_SPACES));
		});

		t.mock.method(LanKktDriverService, "checkDeviceStatus", async () => makeOnlineStatus());
		t.mock.method(
			LanKktDriverService,
			"printFiscalReceipt",
			async (receipt: ReturnType<typeof parseFfd12Payload>): Promise<KktPrintResult> => ({
				success: true,
				status: "printed",
				fnSerial: "0000000000000001",
				fiscalDocumentNumber: String(receipt.totalKopecks),
				fiscalSign: "9998887776",
				ofdVerificationUrl: receipt.totalKopecks === 105_000 ? "" : "   \t ",
				receiptIssuedAt: "2026-12-30T10:10:00.000Z",
			}),
		);

		const rEmpty = await FiscalRetryPolicy.retryFiscalizeTransaction(ORG_VLAD, PAY_RETRY_EMPTY);
		assert.equal(rEmpty.success, true);
		const rSpaces = await FiscalRetryPolicy.retryFiscalizeTransaction(ORG_VLAD, PAY_RETRY_SPACES);
		assert.equal(rSpaces.success, true);

		await withFixtureTenant(ORG_VLAD, async (tx) => {
			const [pEmpty] = await tx
				.select({ url: payments.fiscalReceiptUrl, receipt: payments.fiscalReceipt })
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_VLAD), eq(payments.id, PAY_RETRY_EMPTY)));
			const [pSpaces] = await tx
				.select({ url: payments.fiscalReceiptUrl, receipt: payments.fiscalReceipt })
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_VLAD), eq(payments.id, PAY_RETRY_SPACES)));

			assert.equal(pEmpty?.url, null);
			assert.equal(readReceiptUrlFromJsonb(pEmpty?.receipt), null);
			assert.equal(pSpaces?.url, null);
			assert.equal(readReceiptUrlFromJsonb(pSpaces?.receipt), null);
		});
	});

	it("4. POST /api/fiscal/refund stores null (never '' or '   ') in payments.fiscalReceiptUrl and cashOperations.kkmReceiptUrl", async (t) => {
		if (!app) assert.fail("Fastify test app was not initialized");
		let callIdx = 0;
		t.mock.method(
			LanKktDriverService,
			"printFiscalReceipt",
			async (): Promise<KktPrintResult> => {
				callIdx += 1;
				return {
					success: true,
					status: "printed",
					fnSerial: "0000000000000001",
					fiscalDocumentNumber: String(9200 + callIdx),
					fiscalSign: "4443332221",
					ofdVerificationUrl: callIdx === 1 ? "" : "   ",
					receiptIssuedAt: "2026-12-30T10:15:00.000Z",
				};
			},
		);

		for (const [parentId, reason] of [
			[PAY_REFUND_EMPTY, "Возврат пустой URL B290"],
			[PAY_REFUND_SPACES, "Возврат пробелы URL B290"],
		] as const) {
			const res = await app.inject({
				method: "POST",
				url: "/api/fiscal/refund",
				headers: { ...vladHeaders, "idempotency-key": generateUuidV7() },
				payload: {
					originalPaymentId: parentId,
					originalReceiptNumber: "FD-B290",
					patientId: PAT_VLAD,
					cashierFullName: "Кассирова Ольга Игоревна",
					refundCashKopecks: 0,
					refundElectronicKopecks: 50_000,
					refundPrepaidKopecks: 0,
					totalRefundKopecks: 50_000,
					reason,
					items: [
						{
							name: "Консультация",
							priceKopecks: 50_000,
							quantity: 1,
							amountKopecks: 50_000,
							subject: "service",
							method: "full_payment",
							vatRate: "vat_none",
							measure: "piece",
						},
					],
				},
			});
			assert.equal(res.statusCode, 200, res.body);
		}

		await withFixtureTenant(ORG_VLAD, async (tx) => {
			const refundRows = await tx
				.select({ parentPaymentId: payments.parentPaymentId, url: payments.fiscalReceiptUrl })
				.from(payments)
				.where(eq(payments.organizationId, ORG_VLAD));
			const r1 = refundRows.find((r) => r.parentPaymentId === PAY_REFUND_EMPTY);
			const r2 = refundRows.find((r) => r.parentPaymentId === PAY_REFUND_SPACES);
			assert.ok(r1 && r2);
			assert.equal(r1.url, null);
			assert.equal(r2.url, null);

			const ops = await tx
				.select({ kkmDocNumber: cashOperations.kkmDocNumber, kkmReceiptUrl: cashOperations.kkmReceiptUrl })
				.from(cashOperations)
				.where(eq(cashOperations.organizationId, ORG_VLAD));
			const op1 = ops.find((o) => o.kkmDocNumber === "9201");
			const op2 = ops.find((o) => o.kkmDocNumber === "9202");
			assert.ok(op1 && op2);
			assert.equal(op1.kkmReceiptUrl, null);
			assert.equal(op2.kkmReceiptUrl, null);
		});
	});

	it("5. Non-QR KKT timeZone: openShift, POST x-report (GET never hits KKT), and getDefaultKktConfig(overrides)", async (t) => {
		if (!app) assert.fail("Fastify test app was not initialized");
		assert.equal(getDefaultKktConfig({ timeZone: "Asia/Vladivostok" }).timeZone, "Asia/Vladivostok");
		assert.equal(getDefaultKktConfig({ timeZone: "  Europe/Samara  " }).timeZone, "Europe/Samara");
		assert.equal("timeZone" in getDefaultKktConfig({ timeZone: "   " }), false);
		assert.equal("timeZone" in getDefaultKktConfig({ timeZone: "" }), false);
		assert.equal("timeZone" in getDefaultKktConfig(), false);

		const openCalls: Array<string | undefined> = [];
		const xCalls: Array<string | undefined> = [];
		t.mock.method(
			LanKktDriverService,
			"openShift",
			async (_params?: KktShiftParams, cfg?: Partial<KktLanConfig>): Promise<KktShiftResult> => {
				openCalls.push(cfg?.timeZone);
				return {
					success: true,
					status: "opened",
					shiftNumber: 1,
					issuedAt: new Date().toISOString(),
				};
			},
		);
		t.mock.method(
			LanKktDriverService,
			"printXReport",
			async (_params?: KktShiftParams, cfg?: Partial<KktLanConfig>): Promise<KktShiftResult> => {
				xCalls.push(cfg?.timeZone);
				return {
					success: true,
					status: "printed",
					shiftNumber: 1,
					issuedAt: new Date().toISOString(),
				};
			},
		);

		const openVlad = await app.inject({
			method: "POST",
			url: "/api/cashbox/shift/open",
			headers: { ...vladHeaders, "idempotency-key": generateUuidV7() },
			payload: {},
		});
		assert.equal(openVlad.statusCode, 200, openVlad.body);

		const openSamara = await app.inject({
			method: "POST",
			url: "/api/cashbox/shift/open",
			headers: { ...samaraHeaders, "idempotency-key": generateUuidV7() },
			payload: {},
		});
		assert.equal(openSamara.statusCode, 200, openSamara.body);

		assert.deepEqual(openCalls, ["Asia/Vladivostok", "Europe/Samara"]);

		const xGet = await app.inject({
			method: "GET",
			url: "/api/fiscal/x-report",
			headers: vladHeaders,
		});
		assert.equal(xGet.statusCode, 200, xGet.body);
		assert.deepEqual(xCalls, [], "GET /api/fiscal/x-report must never call hardware KKT");

		const xVlad = await app.inject({
			method: "POST",
			url: "/api/fiscal/x-report",
			headers: { ...vladHeaders, "idempotency-key": generateUuidV7() },
			payload: {},
		});
		assert.equal(xVlad.statusCode, 200, xVlad.body);

		const xSamara = await app.inject({
			method: "POST",
			url: "/api/fiscal/x-report",
			headers: { ...samaraHeaders, "idempotency-key": generateUuidV7() },
			payload: {},
		});
		assert.equal(xSamara.statusCode, 200, xSamara.body);

		assert.deepEqual(xCalls, ["Asia/Vladivostok", "Europe/Samara"]);
	});

	it("6. clinicTimeZone uses deterministic ORDER BY (created_at ASC, id ASC) even after UPDATE moves tuple, and FORCE RLS isolates tenants", async () => {
		await withFixtureTenant(ORG_VLAD, async (tx) => {
			assert.equal(await clinicTimeZone(ORG_VLAD, tx), "Asia/Vladivostok");
			// UPDATE moves CLINIC_VLAD_FIRST to a newer heap page in PG18 — ORDER BY must keep it first!
			await tx
				.update(clinics)
				.set({ name: "Первый филиал Владивосток (перенесён)" })
				.where(and(eq(clinics.organizationId, ORG_VLAD), eq(clinics.id, CLINIC_VLAD_FIRST)));
			assert.equal(await clinicTimeZone(ORG_VLAD, tx), "Asia/Vladivostok");
		});

		await withFixtureTenant(ORG_TIE, async (tx) => {
			assert.equal(await clinicTimeZone(ORG_TIE, tx), "Asia/Yekaterinburg");
			await tx
				.update(clinics)
				.set({ name: "Младший UUID (перенесён)" })
				.where(and(eq(clinics.organizationId, ORG_TIE), eq(clinics.id, CLINIC_TIE_LOW)));
			assert.equal(await clinicTimeZone(ORG_TIE, tx), "Asia/Yekaterinburg");
		});

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_VLAD,
				selectTables: ["clinics", "payments", "cash_operations", "fiscal_receipt_queue"],
			},
			async (tx) => {
				const seenClinics = await tx.select({ id: clinics.id }).from(clinics);
				assert.equal(seenClinics.length, 2);
				assert.equal(seenClinics.some((c) => c.id === CLINIC_SAMARA), false);
				assert.equal(seenClinics.some((c) => c.id === CLINIC_TIE_LOW), false);
				assert.equal(await clinicTimeZone(ORG_VLAD, tx), "Asia/Vladivostok");
			},
		);
	});
});
