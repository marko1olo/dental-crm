/**
 * batch586Audit50ShiftSandboxAndMicroCommit6G.test.ts
 * Real PG18 + Fastify 6G regression suite covering Audit50-RO + Batch578 tail fixes:
 *  1. shiftReconciliationEngine: excludes sandbox cashOperations (sandbox patient / sandbox invoice)
 *     and sandbox payments (sandbox patient / visit / invoice / document) from Z-report totals.
 *  2. shiftReconciliationEngine: keyset batching (> 500 cashOperations & > 500 payments) with
 *     identical timestamps and microsecond-level UTC offsets across the 500-row cursor boundary,
 *     plus scalar JSONB projections (extra large unused JSONB blob + real advance/offset/return/dms flags).
 *  3. reconcileSingleShift & shiftCloseHandler: silent Math.max replaced with explicit warning log
 *     and zReportData.reconciliation.shiftTotalsDiscrepancy (zero noise when counters match).
 *  4. shiftCloseHandler: corrupted/missing closingStartedAt recovers as stale lock instead of
 *     permanent 409 ShiftCloseInProgress, while valid fresh closingStartedAt still returns 409.
 *  5. shiftCloseHandler: Phase 2 alreadyPrintedZReport check executes inside READ ONLY transaction
 *     (withTenantReadCtx), observed at the pg pool wire level.
 *  6. receiptRefundHandler: Phase 3 non-balance failure (real PG18 23505 on return payment):
 *     - when hasFiscalDoc === true (FD/FP printed): micro-commits metadata and returns 200 OK with
 *       needsLedgerReconciliation: true + fiscalWarning + req.log.error (never invites duplicate check);
 *     - when hasFiscalDoc === false (hardware_offline): micro-commits offline status and throws honest 500.
 *  7. cloudKktRoutes webhook replay: identical fn/fd/fpd with existing fiscalReceiptNumber does NOT
 *     update payments.updatedAt; missing fiscalReceiptNumber or changed fpd DOES update.
 *     Fixture protocol (WebTruth): CloudKassir Content-HMAC Base64 HMAC-SHA256 https://cloudkassir.ru/
 *  8. cashTransferRoutes (handleCashBoxTransfer): FOR UPDATE concurrency serialization (same-key storm
 *     executes once; competing overdraft transfers allow only one) + 409 IdempotencyKeyConflict on
 *     mismatched amountKopecks, fromCashBoxId, toCashBoxId, and cross-endpoint operationType reuse.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { pool } from "../../db/client.js";
import {
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	clinicSettingsV2,
	clinics,
	fiscalReceiptQueue,
	idempotencyKeys,
	organizations,
	patientInvoices,
	patients,
	payments,
	users,
	visits,
} from "../../db/schema.js";
import { clearInMemoryIdempotencyCache } from "../../plugins/idempotencyModules/idempotencyStorageEngine.js";
import { registerCashTransferRoutes } from "../../routes/cashbox/cashboxShiftModules/cashTransferRoutes.js";
import { handleCloseCashShift } from "../../routes/cashbox/cashboxShiftModules/shiftCloseHandler.js";
import {
	calculateShiftTenderTotals,
	reconcileSingleShift,
} from "../../routes/cashbox/cashboxShiftModules/shiftReconciliationEngine.js";
import { registerCloudKktRoutes } from "../../routes/fiscal/cloudKktRoutes.js";
import { handleFiscalRefund } from "../../routes/fiscal/receiptRoutes/correction/receiptRefundHandler.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { LanKktDriverService } from "../../services/hardware/lanKktDriverService.js";
import { computeCloudKassirHmacBase64 } from "../../services/kkt/providers/index.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `b586_${randomUUID().slice(0, 8)}`;
const TEST_SECRET = "batch586-synthetic-auth-secret-minimum-48-chars-abc";
// gitleaks:allow
const CK_API_SECRET = "b586-synthetic-cloudkassir-api-secret";

const ORG_SB = fixtureUuid(NS, 1);
const CLINIC_SB = fixtureUuid(NS, 2);
const OWNER_SB = fixtureUuid(NS, 3);
const PAT_REAL = fixtureUuid(NS, 4);
const PAT_SANDBOX = fixtureUuid(NS, 5);
const VISIT_SANDBOX = fixtureUuid(NS, 6);
const INV_SANDBOX = fixtureUuid(NS, 7);
const DOC_SANDBOX = fixtureUuid(NS, 8);
const BOX_SB_MAIN = fixtureUuid(NS, 9);
const BOX_SB_CASHLESS = fixtureUuid(NS, 10);
const BOX_SB_SBP = fixtureUuid(NS, 11);
const SHIFT_SB_MAIN = fixtureUuid(NS, 12);

const ORG_BATCH = fixtureUuid(NS, 20);
const CLINIC_BATCH = fixtureUuid(NS, 21);
const OWNER_BATCH = fixtureUuid(NS, 22);
const PAT_BATCH = fixtureUuid(NS, 23);
const BOX_BATCH_MAIN = fixtureUuid(NS, 24);
const BOX_BATCH_CASHLESS = fixtureUuid(NS, 25);
const SHIFT_BATCH_MAIN = fixtureUuid(NS, 26);

const ORG_CLOSE = fixtureUuid(NS, 30);
const CLINIC_CLOSE = fixtureUuid(NS, 31);
const OWNER_CLOSE = fixtureUuid(NS, 32);
const PAT_CLOSE = fixtureUuid(NS, 33);
const BOX_CLOSE_MAIN = fixtureUuid(NS, 34);

const ORG_TR = fixtureUuid(NS, 40);
const CLINIC_TR = fixtureUuid(NS, 41);
const OWNER_TR = fixtureUuid(NS, 42);
const BOX_TR_A = fixtureUuid(NS, 43);
const BOX_TR_B = fixtureUuid(NS, 44);
const BOX_TR_C = fixtureUuid(NS, 45);

const ORG_KKT = fixtureUuid(NS, 50);
const CLINIC_KKT = fixtureUuid(NS, 51);
const PAT_KKT = fixtureUuid(NS, 52);

const ALL_ORGS = [ORG_SB, ORG_BATCH, ORG_CLOSE, ORG_TR, ORG_KKT];

function buildAuthHeaders(orgId: string, staffToken: string): Record<string, string> {
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: orgId }, TEST_SECRET, 3600),
		[STAFF_TOKEN_HEADER]: staffToken,
	};
}

describe("Batch586 — Audit50-RO + B578 tail: sandbox Z-report, keyset 500+, stale lock, Phase-3 200, cloudKkt replay & transfer 409 (6G)", { concurrency: 1 }, () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
	};

	let app: FastifyInstance;
	let headersClose: Record<string, string> = {};
	let headersTransfer: Record<string, string> = {};
	const warnLogs: Array<{ msg: string; fields: Record<string, unknown> }> = [];
	const errorLogs: Array<{ msg: string; fields: Record<string, unknown> }> = [];

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();
		await purgeFixtureOrganizations(ALL_ORGS);

		await withFixtureTenant(ORG_SB, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_SB, name: "B586 Sandbox Org", clinicMode: "solo_doctor" });
			await tx.insert(clinics).values({ id: CLINIC_SB, organizationId: ORG_SB, name: "Филиал Песочница", timezone: "Europe/Moscow" });
			await tx.insert(users).values({ id: OWNER_SB, organizationId: ORG_SB, fullName: "Владелец СБ", role: "owner", isActive: true });
			await tx.insert(patients).values([
				{ id: PAT_REAL, organizationId: ORG_SB, fullName: "Реальный Пациент", isTrainingSandbox: false },
				{ id: PAT_SANDBOX, organizationId: ORG_SB, fullName: "Учебный Пациент", isTrainingSandbox: true },
			]);
			await tx.insert(visits).values({
				id: VISIT_SANDBOX,
				organizationId: ORG_SB,
				patientId: PAT_REAL,
				status: "signed",
				isTrainingSandbox: true,
			});
			await tx.insert(patientInvoices).values([
				{ id: INV_SANDBOX, organizationId: ORG_SB, clinicId: CLINIC_SB, patientId: PAT_REAL, status: "paid", totalPriceKopecks: 100_000n, isTrainingSandbox: true },
				{ id: DOC_SANDBOX, organizationId: ORG_SB, clinicId: CLINIC_SB, patientId: PAT_REAL, status: "paid", totalPriceKopecks: 100_000n, isTrainingSandbox: true },
			]);
			await tx.insert(cashBoxes).values([
				{ id: BOX_SB_MAIN, organizationId: ORG_SB, name: "Основная", type: "main", isMain: true, isCashless: false, balanceKopecks: 500_000n },
				{ id: BOX_SB_CASHLESS, organizationId: ORG_SB, name: "Безнал", type: "cashless", isMain: false, isCashless: true, balanceKopecks: 500_000n },
				{ id: BOX_SB_SBP, organizationId: ORG_SB, name: "СБП", type: "sbp", isMain: false, isCashless: true, balanceKopecks: 500_000n },
			]);
			await tx.insert(cashBoxShifts).values({
				id: SHIFT_SB_MAIN,
				organizationId: ORG_SB,
				cashBoxId: BOX_SB_MAIN,
				shiftNumber: 1,
				status: "open",
				openedAt: new Date("2027-01-01T08:00:00.000Z"),
				openedByUserId: OWNER_SB,
				startBalanceKopecks: 100_000n,
			});
		});

		await withFixtureTenant(ORG_BATCH, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_BATCH, name: "B586 Batch Org", clinicMode: "solo_doctor" });
			await tx.insert(clinics).values({ id: CLINIC_BATCH, organizationId: ORG_BATCH, name: "Филиал Батч", timezone: "Europe/Moscow" });
			await tx.insert(users).values({ id: OWNER_BATCH, organizationId: ORG_BATCH, fullName: "Владелец Батч", role: "owner", isActive: true });
			await tx.insert(patients).values({ id: PAT_BATCH, organizationId: ORG_BATCH, fullName: "Пациент Батч", isTrainingSandbox: false });
			await tx.insert(cashBoxes).values([
				{ id: BOX_BATCH_MAIN, organizationId: ORG_BATCH, name: "Основная", type: "main", isMain: true, isCashless: false, balanceKopecks: 1_000_000n },
				{ id: BOX_BATCH_CASHLESS, organizationId: ORG_BATCH, name: "Безнал", type: "cashless", isMain: false, isCashless: true, balanceKopecks: 1_000_000n },
			]);
			await tx.insert(cashBoxShifts).values({
				id: SHIFT_BATCH_MAIN,
				organizationId: ORG_BATCH,
				cashBoxId: BOX_BATCH_MAIN,
				shiftNumber: 1,
				status: "open",
				openedAt: new Date("2027-01-01T00:00:00.000Z"),
				openedByUserId: OWNER_BATCH,
				startBalanceKopecks: 100_000n,
				incomeTotalKopecks: 0n,
				expenseTotalKopecks: 0n,
			});
		});

		await withFixtureTenant(ORG_CLOSE, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_CLOSE, name: "B586 Close Org", clinicMode: "small_clinic" });
			await tx.insert(clinics).values({ id: CLINIC_CLOSE, organizationId: ORG_CLOSE, name: "Филиал Закр", timezone: "Europe/Moscow" });
			await tx.insert(users).values({ id: OWNER_CLOSE, organizationId: ORG_CLOSE, fullName: "Владелец Закр", role: "owner", isActive: true });
			await tx.insert(patients).values({ id: PAT_CLOSE, organizationId: ORG_CLOSE, fullName: "Пациент Возврат", isTrainingSandbox: false });
			await tx.insert(cashBoxes).values([
				{ id: BOX_CLOSE_MAIN, organizationId: ORG_CLOSE, name: "Основная", type: "main", isMain: true, isCashless: false, balanceKopecks: 500_000n },
			]);
		});

		await withFixtureTenant(ORG_TR, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_TR, name: "B586 Transfer Org", clinicMode: "small_clinic" });
			await tx.insert(clinics).values({ id: CLINIC_TR, organizationId: ORG_TR, name: "Филиал Перевод", timezone: "Europe/Moscow" });
			await tx.insert(users).values({ id: OWNER_TR, organizationId: ORG_TR, fullName: "Владелец Перевод", role: "owner", isActive: true });
			await tx.insert(cashBoxes).values([
				{ id: BOX_TR_A, organizationId: ORG_TR, name: "Основная", type: "main", isMain: true, isCashless: false, balanceKopecks: 100_000n },
				{ id: BOX_TR_B, organizationId: ORG_TR, name: "Сейф", type: "extra", isMain: false, isCashless: false, balanceKopecks: 20_000n },
				{ id: BOX_TR_C, organizationId: ORG_TR, name: "Безнал", type: "cashless", isMain: false, isCashless: true, balanceKopecks: 50_000n },
			]);
		});

		await withFixtureTenant(ORG_KKT, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_KKT, name: "B586 CloudKkt Org", clinicMode: "small_clinic", inn: "7707083893" });
			await tx.insert(clinics).values({ id: CLINIC_KKT, organizationId: ORG_KKT, name: "Филиал ККТ", legalInn: "7707083893", timezone: "Europe/Moscow" });
			await tx.insert(patients).values({ id: PAT_KKT, organizationId: ORG_KKT, fullName: "Пациент Облако" });
			await tx.insert(clinicSettingsV2).values({
				organizationId: ORG_KKT,
				scopeType: "org",
				scopeId: ORG_KKT,
				settingKey: "hardware.kkt.cloud.cloud_kassir.public_id",
				valueJson: "pk-b586",
			});
		});
		await upsertClinicSecret({
			organizationId: ORG_KKT,
			scopeType: "org",
			scopeId: ORG_KKT,
			secretKey: "kkt.cloud_kassir.api_secret",
			providerGroup: "kkt",
			plaintextValue: CK_API_SECRET,
		});

		const sClose = await issueStaffSession({
			organizationId: ORG_CLOSE,
			user: { id: OWNER_CLOSE, fullName: "Владелец Закр", role: "owner" },
		});
		const sTransfer = await issueStaffSession({
			organizationId: ORG_TR,
			user: { id: OWNER_TR, fullName: "Владелец Перевод", role: "owner" },
		});
		headersClose = buildAuthHeaders(ORG_CLOSE, sClose.staffToken);
		headersTransfer = buildAuthHeaders(ORG_TR, sTransfer.staffToken);

		app = createTenantTestApp();
		app.addHook("onRequest", async (req) => {
			const origWarn = req.log.warn.bind(req.log);
			const origError = req.log.error.bind(req.log);
			req.log.warn = ((obj: unknown, msg?: string) => {
				if (typeof msg === "string") {
					warnLogs.push({ msg, fields: obj && typeof obj === "object" ? { ...obj } : {} });
				}
				return origWarn(obj as object, msg);
			}) as typeof req.log.warn;
			req.log.error = ((obj: unknown, msg?: string) => {
				if (typeof msg === "string") {
					errorLogs.push({ msg, fields: obj && typeof obj === "object" ? { ...obj } : {} });
				}
				return origError(obj as object, msg);
			}) as typeof req.log.error;
		});
		registerCashTransferRoutes(app);
		await registerCloudKktRoutes(app);
		app.post("/api/cashbox/shift/close-direct", (req, rep) => handleCloseCashShift(req, rep));
		app.post("/api/fiscal/refund", (req, rep) => handleFiscalRefund(req, rep));
		await app.ready();
	});

	after(async () => {
		await app.close();
		invalidateStaffSessionCache(OWNER_CLOSE, ORG_CLOSE);
		invalidateStaffSessionCache(OWNER_TR, ORG_TR);
		await purgeFixtureOrganizations(ALL_ORGS);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) Reflect.deleteProperty(process.env, k);
			else process.env[k] = v;
		}
		resetAuthSecretCacheForTests();
	});

	it("1. calculateShiftTenderTotals excludes sandbox cashOperations and sandbox payments from Z-report and expectedCashInDrawerRub", async () => {
		const payTime = new Date("2027-01-01T10:00:00.000Z");
		const endTime = new Date("2027-01-01T11:00:00.000Z");
		await withFixtureTenant(ORG_SB, async (tx) => {
			await tx.insert(payments).values([
				// Real payments
				{ organizationId: ORG_SB, patientId: PAT_REAL, method: "cash", status: "paid", amountKopecks: 100_000n, paidAt: payTime },
				{ organizationId: ORG_SB, patientId: PAT_REAL, method: "card", status: "paid", amountKopecks: 200_000n, paidAt: payTime },
				{ organizationId: ORG_SB, patientId: PAT_REAL, method: "online", status: "paid", amountKopecks: 50_000n, paidAt: payTime },
				// Sandbox payments (must ALL be excluded)
				{ organizationId: ORG_SB, patientId: PAT_SANDBOX, method: "cash", status: "paid", amountKopecks: 999_000n, paidAt: payTime },
				{ organizationId: ORG_SB, patientId: PAT_REAL, visitId: VISIT_SANDBOX, method: "card", status: "paid", amountKopecks: 888_000n, paidAt: payTime },
				{ organizationId: ORG_SB, patientId: PAT_REAL, invoiceId: INV_SANDBOX, method: "online", status: "paid", amountKopecks: 777_000n, paidAt: payTime },
				{ organizationId: ORG_SB, patientId: PAT_REAL, documentId: DOC_SANDBOX, method: "cash", status: "paid", amountKopecks: 666_000n, paidAt: payTime },
			]);
			await tx.insert(cashOperations).values([
				// Real cash ops
				{ organizationId: ORG_SB, cashBoxId: BOX_SB_MAIN, patientId: PAT_REAL, operationType: "introduction", amountKopecks: 30_000n, balanceBeforeKopecks: 0n, balanceAfterKopecks: 30_000n, createdAt: payTime },
				{ organizationId: ORG_SB, cashBoxId: BOX_SB_MAIN, patientId: PAT_REAL, operationType: "expense", amountKopecks: 10_000n, balanceBeforeKopecks: 30_000n, balanceAfterKopecks: 20_000n, reasonText: "Канцтовары", createdAt: payTime },
				{ organizationId: ORG_SB, cashBoxId: BOX_SB_MAIN, patientId: PAT_REAL, operationType: "income_return", amountKopecks: 15_000n, balanceBeforeKopecks: 20_000n, balanceAfterKopecks: 5_000n, createdAt: payTime },
				// Sandbox cash ops (must ALL be excluded)
				{ organizationId: ORG_SB, cashBoxId: BOX_SB_MAIN, patientId: PAT_SANDBOX, operationType: "income", amountKopecks: 555_000n, balanceBeforeKopecks: 0n, balanceAfterKopecks: 555_000n, createdAt: payTime },
				{ organizationId: ORG_SB, cashBoxId: BOX_SB_MAIN, patientId: PAT_SANDBOX, operationType: "introduction", amountKopecks: 444_000n, balanceBeforeKopecks: 0n, balanceAfterKopecks: 444_000n, createdAt: payTime },
				{ organizationId: ORG_SB, cashBoxId: BOX_SB_MAIN, patientId: PAT_REAL, invoiceId: INV_SANDBOX, operationType: "expense", amountKopecks: 333_000n, balanceBeforeKopecks: 0n, balanceAfterKopecks: 333_000n, reasonText: "Учебный расход", createdAt: payTime },
				{ organizationId: ORG_SB, cashBoxId: BOX_SB_MAIN, patientId: PAT_SANDBOX, operationType: "income_return", amountKopecks: 222_000n, balanceBeforeKopecks: 0n, balanceAfterKopecks: 222_000n, createdAt: payTime },
			]);

			const [shiftRow] = await tx.select().from(cashBoxShifts).where(eq(cashBoxShifts.id, SHIFT_SB_MAIN));
			const [mainBox] = await tx.select().from(cashBoxes).where(eq(cashBoxes.id, BOX_SB_MAIN));
			assert.ok(shiftRow && mainBox);

			const totals = await calculateShiftTenderTotals(tx, ORG_SB, shiftRow, mainBox, endTime);
			assert.equal(totals.incomeCashRub, 1000);
			assert.equal(totals.incomeElectronicRub, 2000);
			assert.equal(totals.incomeSbpRub, 500);
			assert.equal(totals.totalIntroductionsRub, 300);
			assert.equal(totals.operationalExpenseRub, 100);
			assert.equal(totals.returnTotalRub, 150);
			assert.equal(totals.netRevenueRub, 3350);
			// start 1000 + real cash 1000 + intro 300 - expense 100 - return 150 = 2050
			assert.equal(totals.expectedCashInDrawerRub, 2050);
		});
	});

	it("2. calculateShiftTenderTotals keyset-batches > 500 cashOperations and > 500 payments across microsecond boundaries with minimal projections", async () => {
		const bigUnused = "x".repeat(4096);
		const linkedAdvPayId = fixtureUuid(NS, 5001);
		const cashlessPayId = fixtureUuid(NS, 5002);
		const opRows: Array<typeof cashOperations.$inferInsert> = [];
		const payRows: Array<typeof payments.$inferInsert> = [];

		const microsecondOpInserts: Array<{ id: string; createdAtIso: string }> = [];
		const microsecondPayInserts: Array<{ id: string; paidAtIso: string }> = [];

		// Rows 498..503 share the exact same timestamp (zero offset) to prove composite (ts, id) tie-breaker
		// across the 500/501 boundary, while rows 505..510 carry distinct microseconds inside the same ms.
		for (let i = 0; i < 520; i += 1) {
			const isMicroBoundary = i >= 505 && i <= 510;
			const tsSql = i < 505
				? new Date(Date.UTC(2027, 0, 1, 2, 0, 0, 0))
				: new Date(Date.UTC(2027, 0, 1, 2, 0, 1, 0));
			if (isMicroBoundary) {
				const us = String(123001 + (i - 505)).padStart(6, "0");
				microsecondOpInserts.push({
					id: fixtureUuid(NS, 1000 + i),
					createdAtIso: `2027-01-01T02:00:00.${us}Z`,
				});
				microsecondPayInserts.push({
					id: fixtureUuid(NS, 3000 + i),
					paidAtIso: `2027-01-01T02:00:00.${us}Z`,
				});
				continue;
			}
			// Use 100 kopecks (1 RUB) per introduction row; replace special rows to verify JSONB scalar expressions
			if (i === 515) {
				opRows.push({
					id: fixtureUuid(NS, 1000 + i),
					organizationId: ORG_BATCH,
					cashBoxId: BOX_BATCH_MAIN,
					operationType: "expense",
					amountKopecks: 10_000n,
					balanceBeforeKopecks: 0n,
					balanceAfterKopecks: 0n,
					metadata: { catalogAlias: "return_product", unusedBlob: bigUnused },
					createdAt: tsSql,
				});
			} else if (i === 516) {
				opRows.push({
					id: fixtureUuid(NS, 1000 + i),
					organizationId: ORG_BATCH,
					cashBoxId: BOX_BATCH_MAIN,
					operationType: "income",
					amountKopecks: 20_000n,
					balanceBeforeKopecks: 0n,
					balanceAfterKopecks: 0n,
					metadata: { depositTagId: "tag-586", paymentId: linkedAdvPayId, unusedBlob: bigUnused },
					createdAt: tsSql,
				});
			} else if (i === 517) {
				opRows.push({
					id: fixtureUuid(NS, 1000 + i),
					organizationId: ORG_BATCH,
					cashBoxId: BOX_BATCH_CASHLESS,
					operationType: "income",
					amountKopecks: 30_000n,
					balanceBeforeKopecks: 0n,
					balanceAfterKopecks: 0n,
					metadata: { paymentId: cashlessPayId, unusedBlob: bigUnused },
					createdAt: tsSql,
				});
			} else {
				opRows.push({
					id: fixtureUuid(NS, 1000 + i),
					organizationId: ORG_BATCH,
					cashBoxId: BOX_BATCH_MAIN,
					operationType: "introduction",
					amountKopecks: 100n,
					balanceBeforeKopecks: 0n,
					balanceAfterKopecks: 0n,
					metadata: { unusedBlob: bigUnused },
					createdAt: tsSql,
				});
			}

			if (i === 516) {
				payRows.push({
					id: linkedAdvPayId,
					organizationId: ORG_BATCH,
					patientId: PAT_BATCH,
					method: "cash",
					status: "paid",
					amountKopecks: 20_000n,
					fiscalReceipt: { fn: "FN-ADV" },
					paidAt: tsSql,
				});
			} else if (i === 517) {
				payRows.push({
					id: cashlessPayId,
					organizationId: ORG_BATCH,
					patientId: PAT_BATCH,
					method: "card",
					status: "paid",
					amountKopecks: 30_000n,
					fiscalReceipt: { advanceOffsetKopecks: 500 },
					paidAt: tsSql,
				});
			} else if (i === 518) {
				payRows.push({
					id: fixtureUuid(NS, 3000 + i),
					organizationId: ORG_BATCH,
					patientId: PAT_BATCH,
					method: "card",
					status: "paid",
					amountKopecks: 400n,
					fiscalReceipt: { fn: "FN-STR" },
					paidAt: tsSql,
				});
			} else {
				payRows.push({
					id: fixtureUuid(NS, 3000 + i),
					organizationId: ORG_BATCH,
					patientId: PAT_BATCH,
					method: "cash",
					status: "paid",
					amountKopecks: 200n,
					fiscalReceipt: { fn: "FN-BULK" },
					paidAt: tsSql,
				});
			}
		}

		await withFixtureTenant(ORG_BATCH, async (tx) => {
			for (let offset = 0; offset < opRows.length; offset += 200) {
				await tx.insert(cashOperations).values(opRows.slice(offset, offset + 200));
			}
			for (let offset = 0; offset < payRows.length; offset += 200) {
				await tx.insert(payments).values(payRows.slice(offset, offset + 200));
			}
			for (const row of microsecondOpInserts) {
				await tx.execute(
					sql`INSERT INTO cash_operations (id, organization_id, cash_box_id, operation_type, amount_kopecks, balance_before_kopecks, balance_after_kopecks, metadata, created_at) VALUES (${row.id}::uuid, ${ORG_BATCH}::uuid, ${BOX_BATCH_MAIN}::uuid, 'introduction', 100, 0, 0, ${JSON.stringify({ unusedBlob: bigUnused })}::jsonb, ${row.createdAtIso}::timestamptz)`,
				);
			}
			for (const row of microsecondPayInserts) {
				await tx.execute(
					sql`INSERT INTO payments (id, organization_id, patient_id, method, status, amount_kopecks, fiscal_receipt, paid_at) VALUES (${row.id}::uuid, ${ORG_BATCH}::uuid, ${PAT_BATCH}::uuid, 'cash', 'paid', 200, ${JSON.stringify({ unusedBlob: bigUnused })}::jsonb, ${row.paidAtIso}::timestamptz)`,
				);
			}
			// Verify non-numeric string advanceOffsetKopecks and numeric string advanceOffsetKopecks safely evaluate in SQL
			await tx.execute(
				sql`UPDATE payments SET fiscal_receipt = '{"advanceOffsetKopecks":"500"}'::jsonb WHERE id = ${cashlessPayId}::uuid`,
			);
			await tx.execute(
				sql`UPDATE payments SET fiscal_receipt = '{"advanceOffsetKopecks":"not-a-number"}'::jsonb WHERE id = ${fixtureUuid(NS, 3000 + 518)}::uuid`,
			);

			const [shiftRow] = await tx.select().from(cashBoxShifts).where(eq(cashBoxShifts.id, SHIFT_BATCH_MAIN));
			const [mainBox] = await tx.select().from(cashBoxes).where(eq(cashBoxes.id, BOX_BATCH_MAIN));
			assert.ok(shiftRow && mainBox);

			const totals = await calculateShiftTenderTotals(
				tx,
				ORG_BATCH,
				shiftRow,
				mainBox,
				new Date("2027-01-01T03:00:00.000Z"),
			);
			// 517 introduction rows * 1 RUB = 517 RUB (no skipped rows, no double-count at #500!)
			assert.equal(totals.totalIntroductionsRub, 517, "All 517 introduction ops across keyset batches must be summed exactly once");
			assert.equal(totals.returnTotalRub, 100, "catalogAlias=return_product must map to returnTotalRub");
			assert.equal(totals.advanceDepositsRub, 200, "depositTagId=tag-586 linked payment must map to advanceDepositsRub");
			assert.equal(totals.advanceOffsetRub, 300, "String numeric advanceOffsetKopecks='500' must map to advanceOffsetRub");
			// 517 cash payments * 2 RUB = 1034 RUB
			assert.equal(totals.incomeCashRub, 1034, "All 517 cash payments across keyset batches must be summed exactly once");
			// invalid numeric string row #518 (4 RUB card) must safely count as electronic card
			assert.equal(totals.incomeElectronicRub, 4);
		});
	});

	it("3. reconcileSingleShift flags shiftTotalsDiscrepancy only when shift counters diverge from computed totals", async () => {
		await withFixtureTenant(ORG_BATCH, async (tx) => {
			const [shiftRow] = await tx.select().from(cashBoxShifts).where(eq(cashBoxShifts.id, SHIFT_BATCH_MAIN));
			const [mainBox] = await tx.select().from(cashBoxes).where(eq(cashBoxes.id, BOX_BATCH_MAIN));
			assert.ok(shiftRow && mainBox);

			// Exact matching counters (gross inflow 133800 + intro 51700 = 185500; return 10000 + withdraw 0 = 10000)
			const matchingShift = {
				...shiftRow,
				incomeTotalKopecks: 185_500n,
				expenseTotalKopecks: 10_000n,
			};
			const cleanRes = await reconcileSingleShift(
				tx,
				ORG_BATCH,
				matchingShift,
				mainBox,
				{},
				OWNER_BATCH,
				new Date("2027-01-01T03:00:00.000Z"),
			);
			assert.equal(
				Reflect.get(cleanRes.zReportData.reconciliation ?? {}, "shiftTotalsDiscrepancy"),
				undefined,
				"Matching shift counters must produce zero discrepancy noise",
			);

			// Diverged counters
			const divergedShift = {
				...shiftRow,
				incomeTotalKopecks: 500_000n,
				expenseTotalKopecks: 80_000n,
			};
			const divRes = await reconcileSingleShift(
				tx,
				ORG_BATCH,
				divergedShift,
				mainBox,
				{},
				OWNER_BATCH,
				new Date("2027-01-01T03:00:00.000Z"),
			);
			const discrepancy = Reflect.get(
				divRes.zReportData.reconciliation ?? {},
				"shiftTotalsDiscrepancy",
			) as Record<string, unknown> | undefined;
			assert.ok(discrepancy, "Diverged counters must record shiftTotalsDiscrepancy");
			assert.equal(discrepancy.hasIncomeMismatch, true);
			assert.equal(discrepancy.existingShiftIncomeKopecks, "500000");
			assert.equal(discrepancy.computedShiftIncomeKopecks, "185500");
			assert.equal(discrepancy.hasExpenseMismatch, true);
			assert.equal(discrepancy.existingShiftExpenseKopecks, "80000");
			assert.equal(discrepancy.computedShiftExpenseKopecks, "10000");
		});
	});

	it("4. shiftCloseHandler recovers corrupted/missing closingStartedAt (no permanent 409) and preserves 409 for fresh valid lock", async () => {
		const shiftCorruptId = fixtureUuid(NS, 301);
		const shiftFreshId = fixtureUuid(NS, 302);
		const origCloseShift = LanKktDriverService.closeShift.bind(LanKktDriverService);
		LanKktDriverService.closeShift = async () => ({
			success: true,
			status: "closed",
			fiscalDocumentNumber: "FD-586",
			fiscalSign: "FP-586",
		});

		try {
			await withFixtureTenant(ORG_CLOSE, async (tx) => {
				await tx.insert(cashBoxShifts).values({
					id: shiftCorruptId,
					organizationId: ORG_CLOSE,
					cashBoxId: BOX_CLOSE_MAIN,
					shiftNumber: 1,
					status: "closing",
					openedAt: new Date(Date.now() - 3600_000),
					openedByUserId: OWNER_CLOSE,
					startBalanceKopecks: 100_000n,
					incomeTotalKopecks: 50_000n,
					zReportData: {
						closedAtIso: new Date().toISOString(),
						cashierFullName: "Владелец Закр",
						startingBalanceRub: 1000,
						finalBalanceRub: 5000,
						incomeTotalRub: 500,
						expenseTotalRub: 0,
						countedCashRub: 5000,
						incomeCashRub: null,
						incomeElectronicRub: null,
						incomeSbpRub: null,
						advanceOffsetRub: null,
						netRevenueRub: null,
						differenceRub: 0,
						isBalanced: true,
						closingStartedAt: "not-a-valid-date",
						reconciliation: null,
					},
				});
			});

			warnLogs.length = 0;
			const recoverRes = await app.inject({
				method: "POST",
				url: "/api/cashbox/shift/close-direct",
				headers: { ...headersClose, "idempotency-key": generateUuidV7() },
				payload: {},
			});
			assert.equal(recoverRes.statusCode, 200, recoverRes.body);
			assert.ok(
				warnLogs.some((l) => l.msg.includes("Corrupted or missing closingStartedAt")),
				"Corrupted closingStartedAt must log a warning",
			);
			assert.ok(
				warnLogs.some((l) => l.msg.includes("Preserving higher accumulated cash_box_shifts.incomeTotalKopecks")),
				"Higher accumulated shift incomeTotalKopecks must log a warning on shift close",
			);
			await withFixtureTenant(ORG_CLOSE, async (tx) => {
				const [afterCorrupt] = await tx.select().from(cashBoxShifts).where(eq(cashBoxShifts.id, shiftCorruptId));
				assert.equal(afterCorrupt?.status, "closed");
			});

			// Fresh valid closingStartedAt MUST still return 409 ShiftCloseInProgress
			await withFixtureTenant(ORG_CLOSE, async (tx) => {
				await tx.insert(cashBoxShifts).values({
					id: shiftFreshId,
					organizationId: ORG_CLOSE,
					cashBoxId: BOX_CLOSE_MAIN,
					shiftNumber: 2,
					status: "closing",
					openedAt: new Date(Date.now() - 3600_000),
					openedByUserId: OWNER_CLOSE,
					startBalanceKopecks: 100_000n,
					zReportData: {
						closedAtIso: new Date().toISOString(),
						cashierFullName: "Владелец Закр",
						startingBalanceRub: 1000,
						finalBalanceRub: 5000,
						incomeTotalRub: 0,
						expenseTotalRub: 0,
						countedCashRub: 5000,
						incomeCashRub: null,
						incomeElectronicRub: null,
						incomeSbpRub: null,
						advanceOffsetRub: null,
						netRevenueRub: null,
						differenceRub: 0,
						isBalanced: true,
						closingStartedAt: new Date().toISOString(),
						reconciliation: null,
					},
				});
			});

			const freshRes = await app.inject({
				method: "POST",
				url: "/api/cashbox/shift/close-direct",
				headers: { ...headersClose, "idempotency-key": generateUuidV7() },
				payload: {},
			});
			assert.equal(freshRes.statusCode, 409, freshRes.body);
			assert.equal(freshRes.json().error, "ShiftCloseInProgress");

			await withFixtureTenant(ORG_CLOSE, async (tx) => {
				await tx.delete(cashBoxShifts).where(eq(cashBoxShifts.id, shiftFreshId));
			});
		} finally {
			LanKktDriverService.closeShift = origCloseShift;
		}
	});

	it("5. shiftCloseHandler Phase 2 alreadyPrintedZReport check executes inside READ ONLY transaction (withTenantReadCtx)", async () => {
		const shiftReadOnlyId = fixtureUuid(NS, 303);
		await withFixtureTenant(ORG_CLOSE, async (tx) => {
			await tx.insert(cashBoxShifts).values({
				id: shiftReadOnlyId,
				organizationId: ORG_CLOSE,
				cashBoxId: BOX_CLOSE_MAIN,
				shiftNumber: 3,
				status: "open",
				openedAt: new Date(Date.now() - 3600_000),
				openedByUserId: OWNER_CLOSE,
				startBalanceKopecks: 100_000n,
				zReportData: {
					closedAtIso: new Date().toISOString(),
					cashierFullName: "Владелец Закр",
					startingBalanceRub: 1000,
					finalBalanceRub: 5000,
					incomeTotalRub: 0,
					expenseTotalRub: 0,
					countedCashRub: 5000,
					incomeCashRub: null,
					incomeElectronicRub: null,
					incomeSbpRub: null,
					advanceOffsetRub: null,
					netRevenueRub: null,
					differenceRub: 0,
					isBalanced: true,
					fiscalDocNumber: "FD-RO-586",
					fiscalSign: "FP-RO-586",
					reconciliation: null,
				},
			});
			await tx.execute(
				sql`UPDATE cash_box_shifts SET z_report_data = jsonb_set(coalesce(z_report_data, '{}'::jsonb), '{kktZReportPrinted}', 'true'::jsonb) WHERE id = ${shiftReadOnlyId}::uuid`,
			);
		});

		// Observe pg pool transactions started during handleCloseCashShift (expect >=1 read only TX for alreadyPrintedZReport!)
		const origConnect = pool.connect.bind(pool);
		const capturedBeginSqls: string[] = [];
		const patchedClients5 = new Map<{ query: unknown }, unknown>();
		const origCloseShift = LanKktDriverService.closeShift.bind(LanKktDriverService);
		let kktCalled = false;
		LanKktDriverService.closeShift = async () => {
			kktCalled = true;
			return { success: true, status: "closed" };
		};
		pool.connect = (async () => {
			const client = await origConnect();
			const baseQuery = patchedClients5.get(client) ?? client.query;
			if (!patchedClients5.has(client)) {
				patchedClients5.set(client, baseQuery);
			}
			const origQuery = (baseQuery as typeof client.query).bind(client);
			client.query = ((...args: unknown[]) => {
				const first = args[0];
				const text = typeof first === "string" ? first : first && typeof first === "object" ? String(Reflect.get(first, "text") ?? "") : "";
				if (text.trim().toLowerCase().startsWith("begin")) {
					capturedBeginSqls.push(text.trim().toLowerCase());
				}
				return origQuery(...(args as Parameters<typeof origQuery>));
			}) as typeof client.query;
			return client;
		}) as typeof pool.connect;

		try {
			const res = await app.inject({
				method: "POST",
				url: "/api/cashbox/shift/close-direct",
				headers: { ...headersClose, "idempotency-key": generateUuidV7() },
				payload: {},
			});
			assert.equal(res.statusCode, 200, res.body);
			assert.equal(kktCalled, false, "Must skip KKT closeShift when kktZReportPrinted=true");
			assert.ok(
				capturedBeginSqls.some((q) => q.includes("read only")),
				`Expected Phase 2 alreadyPrintedZReport to use READ ONLY transaction, saw: ${JSON.stringify(capturedBeginSqls)}`,
			);
		} finally {
			pool.connect = origConnect;
			for (const [client, orig] of patchedClients5) {
				client.query = orig;
			}
			LanKktDriverService.closeShift = origCloseShift;
		}
	});

	it("6. receiptRefundHandler Phase 3 non-balance failure: 200 needsLedgerReconciliation when FD/FP printed (micro-commit ok & fail), honest 500 when offline without FD/FP", async () => {
		const origPayId = fixtureUuid(NS, 401);
		const mutPrinted = generateUuidV7();
		const mutMicroFail = generateUuidV7();
		const mutOffline = generateUuidV7();
		await withFixtureTenant(ORG_CLOSE, async (tx) => {
			await tx.insert(payments).values([
				{
					id: origPayId,
					organizationId: ORG_CLOSE,
					patientId: PAT_CLOSE,
					method: "cash",
					status: "paid",
					amountKopecks: 15_000n,
				},
				// Pre-insert conflicting clientMutationId for `${mut}:return` without linking to origPayId
				// so Phase 1 passes and Phase 3 hits a REAL PG18 23505 UNIQUE violation!
				{
					id: fixtureUuid(NS, 402),
					organizationId: ORG_CLOSE,
					patientId: PAT_CLOSE,
					method: "cash",
					status: "refunded",
					amountKopecks: -1_000n,
					clientMutationId: `${mutPrinted}:return`,
					note: "Конфликтная запись для теста Phase 3",
				},
				{
					id: fixtureUuid(NS, 404),
					organizationId: ORG_CLOSE,
					patientId: PAT_CLOSE,
					method: "cash",
					status: "refunded",
					amountKopecks: -1_000n,
					clientMutationId: `${mutMicroFail}:return`,
					note: "Конфликтная запись для теста micro-commit fail Phase 3",
				},
				{
					id: fixtureUuid(NS, 403),
					organizationId: ORG_CLOSE,
					patientId: PAT_CLOSE,
					method: "cash",
					status: "refunded",
					amountKopecks: -1_000n,
					clientMutationId: `${mutOffline}:return`,
					note: "Конфликтная запись для теста offline Phase 3",
				},
			]);
		});

		const origPrint = LanKktDriverService.printFiscalReceipt.bind(LanKktDriverService);
		try {
			// Case A: FD/FP printed on physical KKT -> Phase 3 fails -> MUST return 200 OK with needsLedgerReconciliation + fiscalWarning
			errorLogs.length = 0;
			LanKktDriverService.printFiscalReceipt = async () => ({
				success: true,
				status: "printed",
				fnSerial: "9999078900012345",
				fiscalDocumentNumber: "777",
				fiscalSign: "1234567890",
				ofdVerificationUrl: "https://ofd.example.ru/check/777",
				receiptIssuedAt: new Date().toISOString(),
			});
			const printedRes = await app.inject({
				method: "POST",
				url: "/api/fiscal/refund",
				headers: { ...headersClose, "idempotency-key": mutPrinted },
				payload: {
					originalPaymentId: origPayId,
					patientId: PAT_CLOSE,
					reason: "Проверка Phase 3 с пробитым чеком",
					cashierFullName: "Владелец Закр",
					totalRefundKopecks: 15_000,
					refundCashKopecks: 15_000,
					refundElectronicKopecks: 0,
					refundPrepaidKopecks: 0,
					items: [{ name: "Услуга", priceKopecks: 15_000, quantity: 1, amountKopecks: 15_000, subject: "service", method: "full_payment", vatRate: "vat_none", measure: "piece" }],
				},
			});
			assert.equal(printedRes.statusCode, 200, printedRes.body);
			const printedJson = printedRes.json();
			assert.equal(printedJson.success, true);
			assert.equal(printedJson.needsLedgerReconciliation, true);
			assert.equal(printedJson.fiscalDocumentNumber, "777");
			assert.equal(printedJson.fiscalSign, "1234567890");
			assert.equal(typeof printedJson.fiscalWarning, "string");
			assert.ok(printedJson.fiscalWarning.length > 20);
			assert.ok(errorLogs.some((l) => l.msg.includes("returning 200 with needsLedgerReconciliation")));

			await withFixtureTenant(ORG_CLOSE, async (tx) => {
				const [q] = await tx
					.select()
					.from(fiscalReceiptQueue)
					.where(eq(fiscalReceiptQueue.id, printedJson.refundQueueId));
				assert.equal(q?.status, "printed");
				assert.equal(Reflect.get((q?.payloadJson as object) ?? {}, "needsLedgerReconciliation"), true);
				assert.equal(Reflect.get((q?.payloadJson as object) ?? {}, "fiscalDocumentNumber"), "777");
			});

			// Case C: hasFiscalDoc === true AND isolated micro-commit ALSO fails -> STILL return 200 OK
			// so cashier never prints a duplicate 54-FZ return receipt, with explicit manual-check warning.
			errorLogs.length = 0;
			const origConnectForMicro = pool.connect.bind(pool);
			const patchedMicroClients = new Map<{ query: unknown }, unknown>();
			let interceptedMicroCommit = false;
			pool.connect = (async () => {
				const client = await origConnectForMicro();
				const baseQuery = patchedMicroClients.get(client) ?? client.query;
				if (!patchedMicroClients.has(client)) {
					patchedMicroClients.set(client, baseQuery);
				}
				const origQuery = (baseQuery as typeof client.query).bind(client);
				client.query = ((...args: unknown[]) => {
					const first = args[0];
					const text = typeof first === "string"
						? first
						: first && typeof first === "object"
							? String(Reflect.get(first, "text") ?? "")
							: "";
					const values =
						first && typeof first === "object" && Array.isArray(Reflect.get(first, "values"))
							? (Reflect.get(first, "values") as unknown[])
							: Array.isArray(args[1])
								? args[1]
								: [];
					const isMicroCommitUpdate =
						text.toLowerCase().includes("update \"fiscal_receipt_queue\"") &&
						values.some((v) => typeof v === "string" && v.includes("needsLedgerReconciliation"));
					if (isMicroCommitUpdate) {
						interceptedMicroCommit = true;
						return Promise.reject(new Error("MICRO_COMMIT_DISK_FULL"));
					}
					return origQuery(...(args as Parameters<typeof origQuery>));
				}) as typeof client.query;
				return client;
			}) as typeof pool.connect;

			LanKktDriverService.printFiscalReceipt = async () => ({
				success: true,
				status: "printed",
				fnSerial: "9999078900012345",
				fiscalDocumentNumber: "778",
				fiscalSign: "9988776655",
				ofdVerificationUrl: "https://ofd.example.ru/check/778",
				receiptIssuedAt: new Date().toISOString(),
			});
			try {
				const microFailRes = await app.inject({
					method: "POST",
					url: "/api/fiscal/refund",
					headers: { ...headersClose, "idempotency-key": mutMicroFail },
					payload: {
						originalPaymentId: origPayId,
						patientId: PAT_CLOSE,
						reason: "Проверка сбоя микро-коммита после печати чека",
						cashierFullName: "Владелец Закр",
						totalRefundKopecks: 15_000,
						refundCashKopecks: 15_000,
						refundElectronicKopecks: 0,
						refundPrepaidKopecks: 0,
						items: [{ name: "Услуга", priceKopecks: 15_000, quantity: 1, amountKopecks: 15_000, subject: "service", method: "full_payment", vatRate: "vat_none", measure: "piece" }],
					},
				});
				assert.equal(interceptedMicroCommit, true, "Test must hit the micro-commit failure path");
				assert.equal(microFailRes.statusCode, 200, microFailRes.body);
				const microFailJson = microFailRes.json();
				assert.equal(microFailJson.needsLedgerReconciliation, true);
				assert.equal(microFailJson.fiscalDocumentNumber, "778");
				assert.ok(
					typeof microFailJson.fiscalWarning === "string" &&
						microFailJson.fiscalWarning.includes("данные чека и учёт не сохранились") &&
						microFailJson.fiscalWarning.includes("Не пробивайте чек повторно"),
					`Unexpected warning on micro-commit failure: ${String(microFailJson.fiscalWarning)}`,
				);
				assert.ok(
					errorLogs.some((l) => l.msg.includes("Failed to micro-commit fiscal refund receipt metadata")),
					"Must log micro-commit failure",
				);
				assert.ok(
					errorLogs.some(
						(l) =>
							l.msg.includes("returning 200 with needsLedgerReconciliation") &&
							l.fields.microCommitSucceeded === false,
					),
					"Must log microCommitSucceeded=false",
				);
			} finally {
				pool.connect = origConnectForMicro;
				for (const [client, orig] of patchedMicroClients) {
					client.query = orig;
				}
			}

			// Case B: hardware_offline (hasFiscalDoc === false) -> Phase 3 fails -> MUST return honest 500
			LanKktDriverService.printFiscalReceipt = async () => ({
				success: false,
				status: "hardware_offline",
				fnSerial: null,
				fiscalDocumentNumber: null,
				fiscalSign: null,
				ofdVerificationUrl: null,
				receiptIssuedAt: null,
				errorMessage: "KKT offline",
			});
			const offlineRes = await app.inject({
				method: "POST",
				url: "/api/fiscal/refund",
				headers: { ...headersClose, "idempotency-key": mutOffline },
				payload: {
					originalPaymentId: origPayId,
					patientId: PAT_CLOSE,
					reason: "Проверка Phase 3 без чека",
					cashierFullName: "Владелец Закр",
					totalRefundKopecks: 15_000,
					refundCashKopecks: 15_000,
					refundElectronicKopecks: 0,
					refundPrepaidKopecks: 0,
					items: [{ name: "Услуга", priceKopecks: 15_000, quantity: 1, amountKopecks: 15_000, subject: "service", method: "full_payment", vatRate: "vat_none", measure: "piece" }],
				},
			});
			assert.equal(offlineRes.statusCode, 500, offlineRes.body);
			await withFixtureTenant(ORG_CLOSE, async (tx) => {
				const [qOff] = await tx
					.select()
					.from(fiscalReceiptQueue)
					.where(
						and(
							eq(fiscalReceiptQueue.organizationId, ORG_CLOSE),
							eq(fiscalReceiptQueue.clientMutationId, mutOffline),
						),
					);
				assert.equal(qOff?.status, "hardware_offline");
				assert.equal(qOff?.retryCount, 0, "Transient hardware_offline must keep retryCount=0 (backoff lives in offlineAttempts)");
				assert.equal(Reflect.get((qOff?.payloadJson as object) ?? {}, "offlineAttempts"), 1);
				assert.equal(typeof Reflect.get((qOff?.payloadJson as object) ?? {}, "nextRetryAt"), "string");
			});
		} finally {
			LanKktDriverService.printFiscalReceipt = origPrint;
		}
	});

	it("7. cloudKktRoutes webhook replay with identical fn/fd/fpd keeps payments.updatedAt unchanged; changed fpd or null receiptNumber updates", async () => {
		const payId = fixtureUuid(NS, 601);
		const extReqId = generateUuidV7();
		const initialUpdatedAt = new Date("2026-01-15T10:00:00.000Z");

		await withFixtureTenant(ORG_KKT, async (tx) => {
			await tx.insert(payments).values({
				id: payId,
				organizationId: ORG_KKT,
				patientId: PAT_KKT,
				method: "card",
				status: "paid",
				amountKopecks: 100_000n,
				fiscalReceiptNumber: "101",
				fiscalReceiptIssuedAt: initialUpdatedAt.toISOString(),
				fiscalReceipt: { fn: "9999078900012345", fd: "101", fpd: "1122334455" },
				updatedAt: initialUpdatedAt,
			});
			await tx.insert(fiscalReceiptQueue).values({
				organizationId: ORG_KKT,
				paymentId: payId,
				externalRequestId: extReqId,
				receiptType: "income",
				status: "printed",
				printedAt: initialUpdatedAt,
				payloadJson: { externalRequestId: extReqId },
			});
		});

		const replayBody = Buffer.from(
			JSON.stringify({
				Id: "ck-586-1",
				InvoiceId: extReqId,
				FnNumber: "9999078900012345",
				FiscalNumber: "101",
				FiscalSign: "1122334455",
			}),
			"utf8",
		);
		const replayRes = await app.inject({
			method: "POST",
			url: `/api/fiscal/cloud/webhooks/cloud_kassir?organizationId=${ORG_KKT}`,
			headers: {
				"content-type": "application/json",
				"content-hmac": computeCloudKassirHmacBase64(replayBody, CK_API_SECRET),
			},
			payload: replayBody,
		});
		assert.equal(replayRes.statusCode, 200, replayRes.body);
		assert.equal(replayRes.json().status, "printed");

		await withFixtureTenant(ORG_KKT, async (tx) => {
			const [p] = await tx.select({ updatedAt: payments.updatedAt }).from(payments).where(eq(payments.id, payId));
			assert.equal(
				p?.updatedAt.toISOString(),
				initialUpdatedAt.toISOString(),
				"Identical fn/fd/fpd replay with fiscalReceiptNumber already set MUST NOT bump payments.updatedAt",
			);

			// Clear fiscalReceiptNumber -> next webhook MUST update payments.updatedAt
			await tx
				.update(payments)
				.set({ fiscalReceiptNumber: null, updatedAt: initialUpdatedAt })
				.where(eq(payments.id, payId));
		});

		const missingNumRes = await app.inject({
			method: "POST",
			url: `/api/fiscal/cloud/webhooks/cloud_kassir?organizationId=${ORG_KKT}`,
			headers: {
				"content-type": "application/json",
				"content-hmac": computeCloudKassirHmacBase64(replayBody, CK_API_SECRET),
			},
			payload: replayBody,
		});
		assert.equal(missingNumRes.statusCode, 200, missingNumRes.body);
		await withFixtureTenant(ORG_KKT, async (tx) => {
			const [p] = await tx
				.select({ updatedAt: payments.updatedAt, fiscalReceiptNumber: payments.fiscalReceiptNumber })
				.from(payments)
				.where(eq(payments.id, payId));
			assert.equal(p?.fiscalReceiptNumber, "101");
			assert.ok(
				p && p.updatedAt.getTime() > initialUpdatedAt.getTime(),
				"Webhook filling missing fiscalReceiptNumber MUST update payments.updatedAt",
			);
		});
	});

	it("8. cashTransferRoutes handleCashBoxTransfer enforces FOR UPDATE serialization and 409 IdempotencyKeyConflict on all mismatches", async () => {
		const sameKey = generateUuidV7();
		const [r1, r2] = await Promise.all([
			app.inject({
				method: "POST",
				url: "/api/cash/cash-transfer",
				headers: { ...headersTransfer, "idempotency-key": sameKey },
				payload: { fromCashBoxId: BOX_TR_A, toCashBoxId: BOX_TR_B, amountRub: 100, reasonText: "В сейф" },
			}),
			app.inject({
				method: "POST",
				url: "/api/cash/cash-transfer",
				headers: { ...headersTransfer, "idempotency-key": sameKey },
				payload: { fromCashBoxId: BOX_TR_A, toCashBoxId: BOX_TR_B, amountRub: 100, reasonText: "В сейф" },
			}),
		]);
		assert.equal(r1.statusCode, 200, r1.body);
		assert.equal(r2.statusCode, 200, r2.body);
		const replayCount = [r1, r2].filter((r) => r.headers["idempotency-replayed"] === "true").length;
		assert.equal(replayCount, 1, "Concurrent duplicate transfer must execute strictly once and replay once");

		// Within 24h TTL, idempotencyPlugin rejects modified payload with 409 Conflict
		const diffAmountPlugin = await app.inject({
			method: "POST",
			url: "/api/cash/cash-transfer",
			headers: { ...headersTransfer, "idempotency-key": sameKey },
			payload: { fromCashBoxId: BOX_TR_A, toCashBoxId: BOX_TR_B, amountRub: 200, reasonText: "Другая сумма" },
		});
		assert.equal(diffAmountPlugin.statusCode, 409, diffAmountPlugin.body);

		// Simulate >24h TTL expiry of idempotency_keys so handleCashBoxTransfer's own ledger check executes
		await withFixtureTenant(ORG_TR, async (tx) => {
			await tx.delete(idempotencyKeys).where(eq(idempotencyKeys.clinicId, ORG_TR));
		});
		clearInMemoryIdempotencyCache();

		// Mismatches against transfer key -> 409 IdempotencyKeyConflict
		const diffAmount = await app.inject({
			method: "POST",
			url: "/api/cash/cash-transfer",
			headers: { ...headersTransfer, "idempotency-key": sameKey },
			payload: { fromCashBoxId: BOX_TR_A, toCashBoxId: BOX_TR_B, amountRub: 200, reasonText: "Другая сумма" },
		});
		assert.equal(diffAmount.statusCode, 409, diffAmount.body);
		assert.equal(diffAmount.json().error, "IdempotencyKeyConflict");

		const diffFromBox = await app.inject({
			method: "POST",
			url: "/api/cash/cash-transfer",
			headers: { ...headersTransfer, "idempotency-key": sameKey },
			payload: { fromCashBoxId: BOX_TR_C, toCashBoxId: BOX_TR_B, amountRub: 100, reasonText: "Другая исходная касса" },
		});
		assert.equal(diffFromBox.statusCode, 409, diffFromBox.body);
		assert.equal(diffFromBox.json().error, "IdempotencyKeyConflict");

		const diffToBox = await app.inject({
			method: "POST",
			url: "/api/cash/cash-transfer",
			headers: { ...headersTransfer, "idempotency-key": sameKey },
			payload: { fromCashBoxId: BOX_TR_A, toCashBoxId: BOX_TR_C, amountRub: 100, reasonText: "Другая целевая касса" },
		});
		assert.equal(diffToBox.statusCode, 409, diffToBox.body);
		assert.equal(diffToBox.json().error, "IdempotencyKeyConflict");

		// Cross-endpoint operationType reuse: transfer -> introduction
		const transferToIntro = await app.inject({
			method: "POST",
			url: "/api/cash/cash-introduction",
			headers: { ...headersTransfer, "idempotency-key": sameKey },
			payload: { cashBoxId: BOX_TR_A, amountRub: 100, reasonText: "Подмена типа" },
		});
		assert.equal(transferToIntro.statusCode, 409, transferToIntro.body);
		assert.equal(transferToIntro.json().error, "IdempotencyKeyConflict");

		// Cross-endpoint operationType reuse: introduction -> transfer (after idempotency_keys TTL expiry)
		const introKey = generateUuidV7();
		const introOk = await app.inject({
			method: "POST",
			url: "/api/cash/cash-introduction",
			headers: { ...headersTransfer, "idempotency-key": introKey },
			payload: { cashBoxId: BOX_TR_A, amountRub: 50, reasonText: "Размен" },
		});
		assert.equal(introOk.statusCode, 200, introOk.body);

		await withFixtureTenant(ORG_TR, async (tx) => {
			await tx.delete(idempotencyKeys).where(eq(idempotencyKeys.clinicId, ORG_TR));
		});
		clearInMemoryIdempotencyCache();

		const introToTransfer = await app.inject({
			method: "POST",
			url: "/api/cash/cash-transfer",
			headers: { ...headersTransfer, "idempotency-key": introKey },
			payload: { fromCashBoxId: BOX_TR_A, toCashBoxId: BOX_TR_B, amountRub: 50, reasonText: "Подмена" },
		});
		assert.equal(introToTransfer.statusCode, 409, introToTransfer.body);
		assert.equal(introToTransfer.json().error, "IdempotencyKeyConflict");

		// Concurrent overdraft race: BOX_TR_A currently has 1000 - 100 + 50 = 950 RUB -> two concurrent 600 RUB transfers
		const [race1, race2] = await Promise.all([
			app.inject({
				method: "POST",
				url: "/api/cash/cash-transfer",
				headers: { ...headersTransfer, "idempotency-key": generateUuidV7() },
				payload: { fromCashBoxId: BOX_TR_A, toCashBoxId: BOX_TR_B, amountRub: 600, reasonText: "Гонка 1" },
			}),
			app.inject({
				method: "POST",
				url: "/api/cash/cash-transfer",
				headers: { ...headersTransfer, "idempotency-key": generateUuidV7() },
				payload: { fromCashBoxId: BOX_TR_A, toCashBoxId: BOX_TR_B, amountRub: 600, reasonText: "Гонка 2" },
			}),
		]);
		const statuses = [race1.statusCode, race2.statusCode].sort((a, b) => a - b);
		assert.deepEqual(statuses, [200, 400], `Expected exactly one 200 and one 400 InsufficientFunds, got: ${JSON.stringify(statuses)}`);

		await withFixtureTenant(ORG_TR, async (tx) => {
			const [boxA] = await tx.select({ balanceKopecks: cashBoxes.balanceKopecks }).from(cashBoxes).where(eq(cashBoxes.id, BOX_TR_A));
			const [boxB] = await tx.select({ balanceKopecks: cashBoxes.balanceKopecks }).from(cashBoxes).where(eq(cashBoxes.id, BOX_TR_B));
			const transfers = await tx
				.select({ id: cashOperations.id })
				.from(cashOperations)
				.where(and(eq(cashOperations.organizationId, ORG_TR), eq(cashOperations.operationType, "transfer")));
			assert.equal(boxA?.balanceKopecks, 35_000n, "950 - 600 = 350 RUB remaining in BOX_TR_A");
			assert.equal(boxB?.balanceKopecks, 90_000n, "200 + 100 + 600 = 900 RUB in BOX_TR_B");
			assert.equal(transfers.length, 4, "Exactly 2 transfer pairs (4 cash_operations rows)");
		});
	});
});
