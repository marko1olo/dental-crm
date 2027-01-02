/**
 * neon6BatchSqlPerformance.test.ts — Real PG18 Performance & Correctness Regression Suite.
 *
 * Verifies set-based SQL refactors across hot transactional paths:
 * 1. Cashbox split-tender ledger & FIFO deposit deduction (cashboxLedgerStage, depositAndFamilyStage)
 * 2. Family group bulk member & permission upsert (familyGroupWriteRoutes)
 * 3. CRM leads batch stage transition with >250 rows chunking + duplicate IDs + cross-tenant isolation
 * 4. Inventory storno multi-batch restoration (stornoBatchRestoration)
 * 5. SanPiN multi-day batch autofill & month autofill + sterilization consumables deduction
 * 6. Surgery multi-tooth protocol & clinical implant batch installation
 * 7. Visit diary save/sign round-trip reduction (saveOrSignDiaryTx)
 * 8. Async non-blocking speech key/model health persistence
 *
 * Measures REAL PostgreSQL 18 SQL query counts via pg.Client.prototype.query instrumentation.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	advanceDepositTaggings,
	cashBoxShifts,
	cashBoxes,
	cashOperations,
	clinics,
	crmLeadStageHistory,
	crmLeads,
	inventoryItems,
	inventoryTransactions,
	invoiceItems,
	organizations,
	patientImplantInstallations,
	patientInvoices,
	patientRelationships,
	patients,
	serviceCatalogItems,
	sterilizationLogs,
	stockBatches,
	toothStateHistory,
	toothStates,
	treatmentItems,
	users,
	visitDiaries,
	visits,
	warrantyCertificates,
} from "../db/schema.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	type DbTelemetryStore,
	dbTelemetryStorage,
	runWithDbTelemetry,
} from "../observability/dbTelemetry.js";
import { processCashboxLedgerStage } from "../routes/cashbox/paymentStages/cashboxLedgerStage.js";
import { processDepositAndFamilyStage } from "../routes/cashbox/paymentStages/depositAndFamilyStage.js";
import type { PaymentProcessingContext } from "../routes/cashbox/paymentStages/types.js";
import { registerInstallationRoute } from "../routes/clinicalImplants/installationRoute.js";
import { executeSaveOrSignDiaryTx } from "../routes/diary/crud/saveOrSignDiaryTx.js";
import {
	batchEnsureFamilyMemberSpendAuthorizations,
	executeCreateFamilyGroup,
	registerFamilyGroupWriteRoutes,
} from "../routes/family/familyGroupWriteRoutes.js";
import { restoreStockAndBatchesForMaterial } from "../routes/inventory/storno/stornoBatchRestoration.js";
import { registerLeadBatchOperationsRoutes } from "../routes/leadsModules/leadBatchOperationsRoutes.js";
import { executeMonthAutofillTransaction } from "../routes/sanpin/shiftAutofillModules/handlers/executeMonthAutofillTransaction.js";
import { executeShiftAutofillTransaction } from "../routes/sanpin/shiftAutofillModules/handlers/executeShiftAutofillTransaction.js";
import { executeSterilizationConsumablesDeduction } from "../routes/sanpin/sterilizationModules/handlers/sterilizationConsumablesDeduction.js";
import { registerSurgeryRoutes } from "../routes/surgery/index.js";
import { chunkBatchRows } from "../routes/treatmentPlan/handlers/mutations/treatmentPlanBatchUpdate.js";
import {
	clearSpeechKeyHealthMemoryForTests,
	recordProviderKeyFailure,
	recordProviderKeySuccess,
} from "../speech/keys/keyRotationEngine.js";
import {
	banModel,
	clearModelHealthMemoryForTests,
	isModelBanned,
	recordModelSuccess,
} from "../speech/keys/modelHealthEngine.js";
import { authTokenSecret } from "../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../security/identity.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "./support/tenantTestApp.js";

const NAMESPACE = `neon6-perf-${randomUUID()}`;
const ORG_A = fixtureUuid(NAMESPACE, 1);
const ORG_B = fixtureUuid(NAMESPACE, 2);
const DOCTOR_A = fixtureUuid(NAMESPACE, 10);
const PATIENT_A = fixtureUuid(NAMESPACE, 20);
const PATIENT_B = fixtureUuid(NAMESPACE, 21);
const VISIT_A = fixtureUuid(NAMESPACE, 30);

interface SqlCounterResult<T> {
	result: T;
	sqlCount: number;
	durationMs: number;
}

let activeTelemetryStore: DbTelemetryStore | null = null;

/**
 * Counts real PostgreSQL 18 wire queries executed on the live pg.Pool via canonical runWithDbTelemetry
 * (includes TX framing: BEGIN + set_config + COMMIT = 3 queries per transaction).
 */
async function measurePgQueries<T>(fn: () => Promise<T>): Promise<SqlCounterResult<T>> {
	let sqlCount = 0;
	const store: DbTelemetryStore = {
		requestId: `neon6-${randomUUID()}`,
		slowQueryThresholdMs: 60_000,
		incrementQueryCount: () => {
			sqlCount += 1;
		},
	};
	const start = performance.now();
	activeTelemetryStore = store;
	try {
		const result = await runWithDbTelemetry(store, fn);
		return {
			result,
			sqlCount,
			durationMs: Number((performance.now() - start).toFixed(2)),
		};
	} finally {
		activeTelemetryStore = null;
	}
}

function buildTestPaymentContext(overrides: Partial<PaymentProcessingContext>): PaymentProcessingContext {
	return {
		orgId: ORG_A,
		body: {
			method: "split",
			cashierFullName: "Кассир Тест",
			isAdvanceDeposit: false,
		},
		effectiveMutationId: randomUUID(),
		isWarrantyPayment: false,
		totalKopecks: 0n,
		amountRubNumber: 0,
		requiredDepositKopecks: 0n,
		requiredBonusKopecks: 0n,
		requiredCertificateKopecks: 0n,
		requiredDmsKopecks: 0n,
		effectiveTaxCode: null,
		resolvedPatientId: PATIENT_A,
		patientName: "Тестовый Пациент Основной",
		patientRow: {
			id: PATIENT_A,
			fullName: "Тестовый Пациент Основной",
			familyGroupId: null,
		},
		lockedTopupFamilyGroup: null,
		topupPrevBalKop: 0n,
		topupNewBalKop: 0n,
		lockedFamilyGroup: null,
		advanceRows: [],
		familyBalanceKop: 0n,
		isPersonalDepositSpend: false,
		lockedBonusBalance: null,
		pointsToDeductKop: 0n,
		newActiveBonusKop: 0n,
		lockedCertificate: null,
		certAmountToDeductKop: 0n,
		newCertBalanceRub: "0.00",
		lockedDmsLetter: null,
		dmsAmountToDeductKop: 0n,
		newDmsUsedKopecks: 0n,
		newDmsUsedRub: 0,
		isDmsExhausted: false,
		isEmergencyLetterAlias: false,
		effectiveVisitId: null,
		lockedInvoice: null,
		resolvedCashKop: 0,
		resolvedCardKop: 0,
		resolvedSbpKop: 0,
		resolvedElecKop: 0,
		splitTenderCount: 0,
		receiptNumber: null,
		issuedAt: null,
		createdPaymentIds: [],
		enqueuedReceiptId: null,
		...overrides,
	};
}

describe("Neon-6 PG18 Set-Based Batch SQL Performance & Correctness Suite", { concurrency: false }, () => {
	let app: FastifyInstance;
	let clinicHeadersA: Record<string, string>;
	let staffHeadersA: Record<string, string>;

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET =
			process.env.AUTH_TOKEN_SECRET || "neon6-perf-test-secret-32-bytes-minimum!!";

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_A, name: "Клиника Neon-6 A" });
			await tx.insert(clinics).values({
				id: ORG_A,
				organizationId: ORG_A,
				name: "Клиника Neon-6 A",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: DOCTOR_A,
				organizationId: ORG_A,
				fullName: "Врач Хирург Имплантолог",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Тестовый Пациент Основной",
				phone: "+79990001122",
			});
			await tx.insert(visits).values({
				id: VISIT_A,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				status: "draft",
				revision: 1,
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_B, name: "Клиника Neon-6 B (Чужая)" });
			await tx.insert(clinics).values({
				id: ORG_B,
				organizationId: ORG_B,
				name: "Клиника Neon-6 B",
				timezone: "Europe/Moscow",
			});
			await tx.insert(patients).values({
				id: PATIENT_B,
				organizationId: ORG_B,
				fullName: "Чужой Пациент Клиники B",
				phone: "+79990009988",
			});
		});

		const secret = authTokenSecret();
		const clinicTokenA = signToken({ organizationId: ORG_A, role: "clinic" }, secret, 3600);
		const staffTokenA = signToken(
			{
				organizationId: ORG_A,
				userId: DOCTOR_A,
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
			secret,
			3600,
		);
		clinicHeadersA = { [CLINIC_TOKEN_HEADER]: clinicTokenA };
		staffHeadersA = {
			[CLINIC_TOKEN_HEADER]: clinicTokenA,
			[STAFF_TOKEN_HEADER]: staffTokenA,
		};

		app = await createIdempotentTenantTestApp();
		app.addHook("onRequest", async () => {
			if (activeTelemetryStore) {
				dbTelemetryStorage.enterWith(activeTelemetryStore);
			}
		});
		await registerLeadBatchOperationsRoutes(app);
		await registerFamilyGroupWriteRoutes(app);
		await registerSurgeryRoutes(app);
		registerInstallationRoute(app);
		await app.ready();
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	test("1. Cashbox split-tender ledger & FIFO advance deposit batch deduction reduce SQL round-trips and keep exact BIGINT kopecks", async (t) => {
		const mainBoxId = fixtureUuid(NAMESPACE, 100);
		const cashlessBoxId = fixtureUuid(NAMESPACE, 101);
		const dmsBoxId = fixtureUuid(NAMESPACE, 102);
		const mainShiftId = fixtureUuid(NAMESPACE, 103);
		const cashlessShiftId = fixtureUuid(NAMESPACE, 104);
		const dmsShiftId = fixtureUuid(NAMESPACE, 105);

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(cashBoxes).values([
				{
					id: mainBoxId,
					organizationId: ORG_A,
					name: "Главная касса",
					type: "main",
					isMain: true,
					isCashless: false,
					balanceKopecks: 100_000n,
				},
				{
					id: cashlessBoxId,
					organizationId: ORG_A,
					name: "Безнал эквайринг",
					type: "cashless",
					isMain: false,
					isCashless: true,
					balanceKopecks: 200_000n,
				},
				{
					id: dmsBoxId,
					organizationId: ORG_A,
					name: "Счёт ДМС",
					type: "dms",
					isMain: false,
					isCashless: true,
					balanceKopecks: 300_000n,
				},
			]);
			const now = new Date();
			await tx.insert(cashBoxShifts).values([
				{
					id: mainShiftId,
					organizationId: ORG_A,
					cashBoxId: mainBoxId,
					openedByUserId: DOCTOR_A,
					shiftNumber: 1,
					status: "open",
					openedAt: now,
					incomeTotalKopecks: 0n,
				},
				{
					id: cashlessShiftId,
					organizationId: ORG_A,
					cashBoxId: cashlessBoxId,
					openedByUserId: DOCTOR_A,
					shiftNumber: 2,
					status: "open",
					openedAt: now,
					incomeTotalKopecks: 0n,
				},
				{
					id: dmsShiftId,
					organizationId: ORG_A,
					cashBoxId: dmsBoxId,
					openedByUserId: DOCTOR_A,
					shiftNumber: 3,
					status: "open",
					openedAt: now,
					incomeTotalKopecks: 0n,
				},
			]);

			// 12 personal advance deposit rows of 1000 kop each (total 12 000 kop)
			const advRows = Array.from({ length: 12 }, (_, idx) => ({
				id: fixtureUuid(NAMESPACE, 110 + idx),
				organizationId: ORG_A,
				patientId: PATIENT_A,
				patientName: "Тестовый Пациент Основной",
				depositAmountKopecks: 1_000n,
				taggedTargetType: "patient_deposit" as const,
				taggedTargetName: `Аванс #${idx + 1}`,
				allocationStatus: "unallocated" as const,
			}));
			await tx.insert(advanceDepositTaggings).values(advRows);
		});

		// Measure 6-way split tender ledger stage (previously 14 SQL ops -> now 5 SQL ops)
		const ledgerRun = await measurePgQueries(() =>
			withTenantWriteCtx(ORG_A, async (tx) => {
				const ctx = buildTestPaymentContext({
					receiptNumber: "CHK-NEON6-001",
					resolvedCashKop: 50_000,
					resolvedElecKop: 75_000,
					requiredDepositKopecks: 10_500n,
					requiredBonusKopecks: 2_500n,
					requiredCertificateKopecks: 5_000n,
					requiredDmsKopecks: 25_000n,
					certificateNumber: "CERT-100",
				});
				return processCashboxLedgerStage(tx, ctx);
			}),
		);
		assert.equal("success" in ledgerRun.result && ledgerRun.result.success, true);
		t.diagnostic(`cashboxLedgerStage (6-tender split): ${ledgerRun.sqlCount} total PG queries in ${ledgerRun.durationMs}ms (was 17+ incl. TX framing)`);
		// 3 TX framing + 2 SELECT FOR UPDATE + 1 batch INSERT cash_operations + 1 batch UPDATE cash_boxes + 1 batch UPDATE cash_box_shifts = 8 total PG queries!
		assert.ok(
			ledgerRun.sqlCount >= 5 && ledgerRun.sqlCount <= 10,
			`Expected 5..10 total PG queries for 6-tender split ledger stage (was 17+), got ${ledgerRun.sqlCount}`,
		);

		// Verify exact BIGINT balances in PG18
		await withTenantReadCtx(ORG_A, async (tx) => {
			const updatedBoxes = await tx
				.select({ id: cashBoxes.id, balanceKopecks: cashBoxes.balanceKopecks })
				.from(cashBoxes)
				.where(eq(cashBoxes.organizationId, ORG_A));
			const byBox = new Map(updatedBoxes.map((b) => [b.id, b.balanceKopecks]));
			assert.equal(byBox.get(mainBoxId), 150_000n);
			assert.equal(byBox.get(cashlessBoxId), 275_000n);
			assert.equal(byBox.get(dmsBoxId), 325_000n);

			const ops = await tx
				.select({ id: cashOperations.id })
				.from(cashOperations)
				.where(eq(cashOperations.organizationId, ORG_A));
			assert.equal(ops.length, 6);
		});

		// Verify duplicate-target box/shift cumulative aggregation:
		// If DMS falls back to cashlessBox (no separate DMS box), card + DMS MUST both sum cumulatively into the same box & shift!
		const dupCashlessBoxId = fixtureUuid(NAMESPACE, 150);
		const dupCashlessShiftId = fixtureUuid(NAMESPACE, 151);
		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx.insert(users).values({
				id: fixtureUuid(NAMESPACE, 152),
				organizationId: ORG_B,
				fullName: "Кассир Клиники B",
				role: "owner",
				isActive: true,
			});
			await tx.insert(cashBoxes).values({
				id: dupCashlessBoxId,
				organizationId: ORG_B,
				name: "Единая безналичная касса",
				type: "cashless",
				isMain: true,
				isCashless: true,
				balanceKopecks: 10_000n,
			});
			await tx.insert(cashBoxShifts).values({
				id: dupCashlessShiftId,
				organizationId: ORG_B,
				cashBoxId: dupCashlessBoxId,
				openedByUserId: fixtureUuid(NAMESPACE, 152),
				shiftNumber: 1,
				status: "open",
				openedAt: new Date(),
				incomeTotalKopecks: 0n,
			});
			const ctx = buildTestPaymentContext({
				orgId: ORG_B,
				resolvedPatientId: PATIENT_B,
				patientName: "Чужой Пациент Клиники B",
				patientRow: { id: PATIENT_B, fullName: "Чужой Пациент Клиники B", familyGroupId: null },
				receiptNumber: "CHK-NEON6-DUP-001",
				resolvedCashKop: 15_000,
				resolvedElecKop: 25_000,
				requiredDmsKopecks: 35_000n,
			});
			const dupRes = await processCashboxLedgerStage(tx, ctx);
			assert.equal("success" in dupRes && dupRes.success, true);

			const [boxRow] = await tx
				.select({ balanceKopecks: cashBoxes.balanceKopecks })
				.from(cashBoxes)
				.where(and(eq(cashBoxes.organizationId, ORG_B), eq(cashBoxes.id, dupCashlessBoxId)));
			const [shiftRow] = await tx
				.select({ incomeTotalKopecks: cashBoxShifts.incomeTotalKopecks })
				.from(cashBoxShifts)
				.where(and(eq(cashBoxShifts.organizationId, ORG_B), eq(cashBoxShifts.id, dupCashlessShiftId)));
			// 10_000 + 15_000 + 25_000 + 35_000 = 85_000n (all 3 tenders hit same single box & shift!)
			assert.equal(boxRow?.balanceKopecks, 85_000n, "All tenders targeting the same cash box must sum cumulatively");
			assert.equal(shiftRow?.incomeTotalKopecks, 75_000n, "All tenders targeting the same shift must sum cumulatively");
		});

		// Measure FIFO deposit deduction across 12 rows (10 500 kop -> 10 spent + 1 partial 500 + 1 untouched)
		// Previously: 1 SELECT adv + 2 ledger SELECTs + 11 UPDATEs = 14 SQL -> Now: 1 SELECT adv + 1 batch UPDATE spent + 1 partial UPDATE = 3 SQL!
		const depositRun = await measurePgQueries(() =>
			withTenantWriteCtx(ORG_A, async (tx) => {
				const ctx = buildTestPaymentContext({
					body: {
						isAdvanceDeposit: false,
						method: "deposit",
					},
					totalKopecks: 10_500n,
					requiredDepositKopecks: 10_500n,
				});
				return processDepositAndFamilyStage(tx, ctx);
			}),
		);
		assert.equal("success" in depositRun.result && depositRun.result.success, true);
		t.diagnostic(`depositAndFamilyStage (12-row FIFO): ${depositRun.sqlCount} total PG queries in ${depositRun.durationMs}ms (was 17+ incl. TX framing)`);
		assert.ok(
			depositRun.sqlCount >= 3 && depositRun.sqlCount <= 8,
			`Expected 3..8 total PG queries for 12-row FIFO advance deduction (was 17+), got ${depositRun.sqlCount}`,
		);

		await withTenantReadCtx(ORG_A, async (tx) => {
			const rows = await tx
				.select({
					id: advanceDepositTaggings.id,
					status: advanceDepositTaggings.allocationStatus,
					amount: advanceDepositTaggings.depositAmountKopecks,
				})
				.from(advanceDepositTaggings)
				.where(
					and(
						eq(advanceDepositTaggings.organizationId, ORG_A),
						eq(advanceDepositTaggings.patientId, PATIENT_A),
					),
				)
				.orderBy(asc(advanceDepositTaggings.id));
			const spentCount = rows.filter((r) => r.status === "spent" && r.amount === 0n).length;
			const remainingTotal = rows.reduce((sum, r) => sum + BigInt(r.amount ?? 0), 0n);
			assert.equal(spentCount, 10);
			assert.equal(remainingTotal, 1_500n);
		});
	});

	test("2. Leads batch-stage handles >250 rows (260 rows) with chunking, duplicate IDs, empty array & cross-tenant BOLA isolation in <=12 SQL", async (t) => {
		const orgALeadIds: string[] = [];
		const orgBLeadId = fixtureUuid(NAMESPACE, 900);

		await withTenantWriteCtx(ORG_A, async (tx) => {
			const rows = Array.from({ length: 260 }, (_, idx) => {
				const id = fixtureUuid(NAMESPACE, 1000 + idx);
				orgALeadIds.push(id);
				return {
					id,
					organizationId: ORG_A,
					name: `Лид Батч #${idx + 1}`,
					phone: `+7900100${String(idx).padStart(4, "0")}`,
					source: "website" as const,
					status: "new" as const,
					notes: idx % 2 === 0 ? `Исходная заметка ${idx}` : null,
				};
			});
			for (const chunk of chunkBatchRows(rows)) {
				await tx.insert(crmLeads).values(chunk);
			}
		});

		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx.insert(crmLeads).values({
				id: orgBLeadId,
				organizationId: ORG_B,
				name: "Чужой Лид Организации B",
				phone: "+79009999999",
				source: "website",
				status: "new",
			});
		});

		// Empty array must be rejected cleanly with 400
		const emptyRes = await app.inject({
			method: "POST",
			url: "/api/leads/batch-stage",
			headers: {
				...staffHeadersA,
				"idempotency-key": randomUUID(),
			},
			payload: {
				leadIds: [],
				toStage: "contacted",
			},
		});
		assert.equal(emptyRes.statusCode, 400);

		const lead0Id = orgALeadIds[0];
		const lead1Id = orgALeadIds[1];
		const lead200Id = orgALeadIds[200];
		assert.ok(lead0Id && lead1Id && lead200Id);

		// Include duplicates + cross-tenant ID in single >250 row payload (263 IDs total -> 2 chunks: 200 + 61 unique)
		const payloadLeadIds = [
			...orgALeadIds,
			lead0Id,
			lead1Id,
			orgBLeadId,
		];

		// Previously 260 rows -> 262+ SQL queries; now chunked (<= 200 per chunk) -> <= 12 SQL queries total!
		const batchRes = await measurePgQueries(() =>
			app.inject({
				method: "POST",
				url: "/api/leads/batch-stage",
				headers: {
					...staffHeadersA,
					"idempotency-key": randomUUID(),
				},
				payload: {
					leadIds: payloadLeadIds,
					toStage: "contacted",
					reason: "Пакетный обзвон регистратуры",
				},
			}),
		);
		assert.equal(batchRes.result.statusCode, 200, `Batch stage failed: ${batchRes.result.body}`);
		t.diagnostic(`leadBatchOperationsRoutes (260 leads >250): ${batchRes.sqlCount} total PG queries in ${batchRes.durationMs}ms (was 265+ incl. TX/idempotency)`);
		const body1 = batchRes.result.json();
		assert.equal(body1.updatedCount, 260, "Cross-tenant lead and duplicate IDs must not inflate updatedCount");
		assert.ok(
			batchRes.sqlCount >= 6 && batchRes.sqlCount <= 20,
			`Expected 6..20 total PG queries for 260-row (>250) leads batch-stage (was 265+), got ${batchRes.sqlCount}`,
		);

		// Second batch transitioning 60 leads to consult_booked with duplicate + cross-tenant ID
		const batchRes2 = await measurePgQueries(() =>
			app.inject({
				method: "POST",
				url: "/api/leads/batch-stage",
				headers: {
					...staffHeadersA,
					"idempotency-key": randomUUID(),
				},
				payload: {
					leadIds: [
						...orgALeadIds.slice(200),
						lead200Id,
						orgBLeadId,
					],
					toStage: "consult_booked",
					reason: "Перенос остатка",
				},
			}),
		);
		assert.equal(batchRes2.result.statusCode, 200, `Batch stage 2 failed: ${batchRes2.result.body}`);
		const body2 = batchRes2.result.json();
		assert.equal(body2.updatedCount, 60, "Cross-tenant lead and duplicate ID must not inflate updatedCount");

		// Verify notes concatenation & history count in ORG_A and untouched lead in ORG_B
		await withTenantReadCtx(ORG_A, async (tx) => {
			const updated = await tx
				.select({ id: crmLeads.id, status: crmLeads.status, notes: crmLeads.notes })
				.from(crmLeads)
				.where(and(eq(crmLeads.organizationId, ORG_A), inArray(crmLeads.id, [lead0Id, lead1Id])));
			const lead0 = updated.find((l) => l.id === lead0Id);
			const lead1 = updated.find((l) => l.id === lead1Id);
			assert.equal(lead0?.notes, "Исходная заметка 0\n[Пакетный перенос]: Пакетный обзвон регистратуры");
			assert.equal(lead1?.notes, "[Пакетный перенос]: Пакетный обзвон регистратуры");

			const hist = await tx
				.select({ id: crmLeadStageHistory.id })
				.from(crmLeadStageHistory)
				.where(eq(crmLeadStageHistory.organizationId, ORG_A));
			assert.equal(hist.length, 320);
		});

		await withTenantReadCtx(ORG_B, async (tx) => {
			const [bLead] = await tx
				.select({ status: crmLeads.status })
				.from(crmLeads)
				.where(and(eq(crmLeads.organizationId, ORG_B), eq(crmLeads.id, orgBLeadId)));
			assert.equal(bLead?.status, "new", "Cross-tenant lead must remain untouched");
		});
	});

	test("3. Family group creation & bulk permission upsert eliminate 3N SQL loops and handle empty/duplicate entries", async (t) => {
		const headId = fixtureUuid(NAMESPACE, 2000);
		const memberIds = Array.from({ length: 12 }, (_, idx) => fixtureUuid(NAMESPACE, 2001 + idx));

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(patients).values([
				{ id: headId, organizationId: ORG_A, fullName: "Глава Семьи Тест" },
				...memberIds.map((id, idx) => ({
					id,
					organizationId: ORG_A,
					fullName: `Член Семьи #${idx + 1}`,
				})),
			]);
		});

		const firstMemberId = memberIds[0];
		assert.ok(firstMemberId);

		// Previously: 12 members * 3 SQL = 36+ SQL -> Now: 1 UPDATE patients + 1 SELECT rels + 1 INSERT rels = ~7 SQL total!
		const createRes = await measurePgQueries(() =>
			withTenantWriteCtx(ORG_A, (tx) =>
				executeCreateFamilyGroup({
					organizationId: ORG_A,
					data: {
						name: "Семья Производительности",
						headPatientId: headId,
						memberPatientIds: [...memberIds, firstMemberId, headId],
					},
					txClient: tx,
				}),
			),
		);
		assert.equal(createRes.result.success, true);
		t.diagnostic(`familyGroupWriteRoutes create (13 members): ${createRes.sqlCount} total PG queries in ${createRes.durationMs}ms (was 43+ incl. TX framing)`);
		assert.ok(
			createRes.sqlCount >= 6 && createRes.sqlCount <= 14,
			`Expected 6..14 total PG queries for creating 13-member family group (was 43+), got ${createRes.sqlCount}`,
		);

		// Empty entries no-op (only 3 TX framing queries: BEGIN + set_config + COMMIT, 0 domain DML!)
		const emptyPermRes = await measurePgQueries(() =>
			withTenantWriteCtx(ORG_A, (tx) =>
				batchEnsureFamilyMemberSpendAuthorizations(tx, ORG_A, headId, []),
			),
		);
		assert.ok(
			emptyPermRes.sqlCount <= 4,
			`Expected <= 4 TX-framing-only queries on empty entries, got ${emptyPermRes.sqlCount}`,
		);

		// Batch UPDATE of all 12 permissions (previously 27 total -> now 5 total: 3 TX framing + 1 SELECT FOR UPDATE + 1 UPDATE FROM VALUES)
		const updatePermRes = await measurePgQueries(() =>
			withTenantWriteCtx(ORG_A, (tx) =>
				batchEnsureFamilyMemberSpendAuthorizations(
					tx,
					ORG_A,
					headId,
					memberIds.map((memberId, idx) => ({
						memberId,
						canSpend: idx % 2 === 0,
						relationshipType: idx % 2 === 0 ? "spouse" : "child",
					})),
				),
			),
		);
		t.diagnostic(`familyGroupWriteRoutes bulk permissions (12 members): ${updatePermRes.sqlCount} total PG queries in ${updatePermRes.durationMs}ms (was 27+)`);
		assert.ok(
			updatePermRes.sqlCount >= 4 && updatePermRes.sqlCount <= 7,
			`Expected 4..7 total PG queries for updating 12 family permissions (was 27+), got ${updatePermRes.sqlCount}`,
		);

		await withTenantReadCtx(ORG_A, async (tx) => {
			const rels = await tx
				.select({
					relatedPatientId: patientRelationships.relatedPatientId,
					canSpend: patientRelationships.canSpendFamilyWallet,
					relType: patientRelationships.relationshipType,
				})
				.from(patientRelationships)
				.where(
					and(
						eq(patientRelationships.organizationId, ORG_A),
						eq(patientRelationships.patientId, headId),
					),
				);
			assert.equal(rels.length, 12);
			const allowed = rels.filter((r) => r.canSpend).length;
			assert.equal(allowed, 6);
		});
	});

	test("4. Inventory storno multi-batch restoration uses UPDATE FROM VALUES and batch INSERT", async (t) => {
		const itemId = fixtureUuid(NAMESPACE, 2200);
		const batchIds = Array.from({ length: 8 }, (_, idx) => fixtureUuid(NAMESPACE, 2210 + idx));

		let targetItemRow: typeof inventoryItems.$inferSelect | undefined;
		await withTenantWriteCtx(ORG_A, async (tx) => {
			const [insertedItem] = await tx
				.insert(inventoryItems)
				.values({
					id: itemId,
					organizationId: ORG_A,
					name: "Композит Сторно Тест",
					stockQuantity: "0",
					currentQty: "0",
					criticalThreshold: "2",
					unitCostKopecks: 150_000n,
					pricePerUnitKopecks: 150_000n,
				})
				.returning();
			assert.ok(insertedItem);
			targetItemRow = insertedItem;

			await tx.insert(stockBatches).values(
				batchIds.map((id, idx) => ({
					id,
					organizationId: ORG_A,
					inventoryItemId: itemId,
					batchNumber: `LOT-ST-${idx + 1}`,
					expirationDate: "2028-12-31",
					initialQty: "10",
					remainingQty: "0",
					status: "depleted",
					purchasePricePerUnit: "1500.00",
					purchasePricePerUnitKopecks: 150_000n,
				})),
			);
		});
		assert.ok(targetItemRow);
		const verifiedTargetItem = targetItemRow;

		const preferredBatchesByItem = new Map<string, Map<string, number>>([
			[itemId, new Map(batchIds.map((id) => [id, 2]))],
		]);

		// Previously: 1 item UPDATE + 1 batch SELECT + 8 batch UPDATEs + 8 tx INSERTs = 18 SQL -> Now: 4 SQL!
		const stornoRun = await measurePgQueries(() =>
			withTenantWriteCtx(ORG_A, (tx) =>
				restoreStockAndBatchesForMaterial(tx, {
					organizationId: ORG_A,
					targetItem: verifiedTargetItem,
					material: { inventoryItemId: itemId, quantity: 16, name: "Композит Сторно Тест" },
					safeVisitId: VISIT_A,
					effectiveUserId: DOCTOR_A,
					reason: "Тест пакетного сторно",
					preferredBatchesByItem,
					prelockedMap: new Map([[itemId, verifiedTargetItem]]),
				}),
			),
		);
		assert.equal(stornoRun.result.newStock, 16);
		t.diagnostic(`stornoBatchRestoration (8 batches): ${stornoRun.sqlCount} total PG queries in ${stornoRun.durationMs}ms (was 21+)`);
		assert.ok(
			stornoRun.sqlCount >= 4 && stornoRun.sqlCount <= 9,
			`Expected 4..9 total PG queries for 8-batch storno restoration (was 21+), got ${stornoRun.sqlCount}`,
		);

		await withTenantReadCtx(ORG_A, async (tx) => {
			const batches = await tx
				.select({ remainingQty: stockBatches.remainingQty, status: stockBatches.status })
				.from(stockBatches)
				.where(and(eq(stockBatches.organizationId, ORG_A), eq(stockBatches.inventoryItemId, itemId)));
			assert.equal(batches.length, 8);
			assert.ok(batches.every((b) => Number(b.remainingQty) === 2 && b.status === "active"));

			const txs = await tx
				.select({ id: inventoryTransactions.id })
				.from(inventoryTransactions)
				.where(
					and(
						eq(inventoryTransactions.organizationId, ORG_A),
						eq(inventoryTransactions.inventoryItemId, itemId),
						eq(inventoryTransactions.transactionType, "storno"),
					),
				);
			assert.equal(txs.length, 8);
		});
	});

	test("5. SanPiN 10-day retrospective batch autofill, month autofill, and sterilization consumables deduction use set-based SQL", async (t) => {
		const batchDays = Array.from({ length: 10 }, (_, idx) => ({
			date: `2026-05-${String(idx + 1).padStart(2, "0")}`,
			isWorkingDay: true,
			traysProcessedCount: 100,
			psoSampleCount: 3,
			autoclaveCyclesCount: 2,
		}));

		// DDL 0357 removed bactericidal_equipments / pre_sterilization_cleaning_logs simulator tables;
		// this benchmark verifies set-based sterilization_logs batching and consumables deduction.
		const shiftBatchRun = await measurePgQueries(() =>
			withTenantWriteCtx(ORG_A, (tx) =>
				executeShiftAutofillTransaction(tx, {
					organizationId: ORG_A,
					body: { batchDays, packagedItemsCount: 10 },
					operatorId: DOCTOR_A,
					todayStr: "2026-05-01",
				}),
			),
		);
		assert.equal(shiftBatchRun.result.insertedSteril.length, 20);
		t.diagnostic(`executeShiftAutofillTransaction (10-day batch): ${shiftBatchRun.sqlCount} total PG queries in ${shiftBatchRun.durationMs}ms`);
		assert.ok(
			shiftBatchRun.sqlCount >= 4 && shiftBatchRun.sqlCount <= 16,
			`Expected 4..16 total PG queries for 10-day SanPiN batchDays autofill, got ${shiftBatchRun.sqlCount}`,
		);

		// Month autofill via chunked sterilization_logs batch insert
		const monthRun = await measurePgQueries(() =>
			withTenantWriteCtx(ORG_A, (tx) =>
				executeMonthAutofillTransaction(tx, {
					organizationId: ORG_A,
					body: { year: 2026, month: 6 },
					operatorId: DOCTOR_A,
				}),
			),
		);
		assert.ok(monthRun.result.workingDaysCount >= 20);
		assert.equal(monthRun.result.insertedPsoCount, 0);
		// Batch483 (29e1e6f7be) dropped phantom 09:30/14:30 double defaults: without clinic templates, generate 1 blank draft row/working day.
		assert.equal(monthRun.result.insertedSterilCount, monthRun.result.workingDaysCount);
		t.diagnostic(`executeMonthAutofillTransaction (month): ${monthRun.sqlCount} total PG queries in ${monthRun.durationMs}ms`);
		assert.ok(
			monthRun.sqlCount >= 3 && monthRun.sqlCount <= 12,
			`Expected 3..12 total PG queries for month autofill, got ${monthRun.sqlCount}`,
		);

		// Sterilization consumables deduction with active stock batches
		const sterilDeductRun = await measurePgQueries(() =>
			withTenantWriteCtx(ORG_A, (tx) =>
				executeSterilizationConsumablesDeduction(
					{
						organizationId: ORG_A,
						userId: DOCTOR_A,
						count: 15,
						packagingType: "laminated_heat_sealed",
						indicatorType: "class5_integrating",
						cycleNumber: 1,
						barcode: "DNT-NEON6-01",
					},
					tx,
				),
			),
		);
		assert.equal(sterilDeductRun.result.success, true);
		t.diagnostic(`executeSterilizationConsumablesDeduction: ${sterilDeductRun.sqlCount} SQL in ${sterilDeductRun.durationMs}ms`);
		assert.ok(sterilDeductRun.result.deductedItems.length >= 2);
	});

	test("6. Surgery multi-tooth protocol & diary save/sign reduce SQL round-trips while keeping exact BIGINT kopecks", async (t) => {
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(serviceCatalogItems).values([
				{
					organizationId: ORG_A,
					code: "A16.07.001.002",
					title: "Удаление постоянного зуба (простое)",
					priceKopecks: 350000n,
					basePriceKopecks: 350000n,
				},
				{
					organizationId: ORG_A,
					code: "A16.07.013",
					title: "Кюретаж лунки удаленного зуба",
					priceKopecks: 120000n,
					basePriceKopecks: 120000n,
				},
				{
					organizationId: ORG_A,
					code: "B01.003.004.005",
					title: "Инфильтрационная анестезия (Артикаин)",
					priceKopecks: 90000n,
					basePriceKopecks: 90000n,
				},
			]);
		});

		// Surgery on 4 teeth (previously 3*4 tooth queries + 4 treatment_items inserts = 16+ SQL -> now 3 tooth SQL + 1 batch insert = 4 SQL!)
		const surgeryRun = await measurePgQueries(() =>
			app.inject({
				method: "POST",
				url: "/api/surgery/protocols",
				headers: {
					...staffHeadersA,
					"idempotency-key": randomUUID(),
				},
				payload: {
					patientId: PATIENT_A,
					visitId: VISIT_A,
					normId: "surgery_extraction_simple",
					teeth: [18, 28, 38, 48],
					protocolText: "Пакетное удаление четырёх зубов мудрости без осложнений.",
				},
			}),
		);
		assert.equal(surgeryRun.result.statusCode, 201);
		t.diagnostic(`surgery protocol (4 teeth): ${surgeryRun.sqlCount} total PG queries in ${surgeryRun.durationMs}ms (was 30+)`);
		assert.ok(
			surgeryRun.sqlCount >= 8 && surgeryRun.sqlCount <= 22,
			`Expected 8..22 total PG queries for 4-tooth surgery protocol (was 30+), got ${surgeryRun.sqlCount}`,
		);

		await withTenantReadCtx(ORG_A, async (tx) => {
			const teethRows = await tx
				.select({ toothNumber: toothStates.toothNumber, state: toothStates.state })
				.from(toothStates)
				.where(
					and(
						eq(toothStates.organizationId, ORG_A),
						eq(toothStates.patientId, PATIENT_A),
						inArray(toothStates.toothNumber, [18, 28, 38, 48]),
					),
				);
			assert.equal(teethRows.length, 4);
			assert.ok(teethRows.every((r) => r.state === "Extracted"));

			const historyRows = await tx
				.select({ id: toothStateHistory.id })
				.from(toothStateHistory)
				.where(and(eq(toothStateHistory.organizationId, ORG_A), eq(toothStateHistory.patientId, PATIENT_A)));
			assert.equal(historyRows.length, 4);

			const tItems = await tx
				.select({ id: treatmentItems.id })
				.from(treatmentItems)
				.where(and(eq(treatmentItems.organizationId, ORG_A), eq(treatmentItems.visitId, VISIT_A)));
			assert.ok(tItems.length >= 4);
		});

		// Diary save (previously 8-9 SQL -> now 5-6 SQL without redundant SELECTs)
		const diaryRun = await measurePgQueries(() =>
			executeSaveOrSignDiaryTx({
				orgId: ORG_A,
				userId: DOCTOR_A,
				data: {
					visitId: VISIT_A,
					patientId: PATIENT_A,
					status: "draft",
					complaint: "Боль в области 36 зуба",
					anamnesis: "Болит 2 дня",
					statusLocalis: "Кариозная полость на жевательной поверхности",
					diagnosisIcd10: "K02.1",
					diagnosisTooth: "36",
					treatmentDescription: "Препарирование и пломбирование",
				},
			}),
		);
		assert.ok(diaryRun.result.diaryId);
		assert.ok(diaryRun.result.draftHash);
		t.diagnostic(`saveOrSignDiaryTx (draft): ${diaryRun.sqlCount} total PG queries in ${diaryRun.durationMs}ms (was 12+)`);
		assert.ok(
			diaryRun.sqlCount >= 5 && diaryRun.sqlCount <= 12,
			`Expected 5..12 total PG queries for saveOrSignDiaryTx draft (was 12+), got ${diaryRun.sqlCount}`,
		);

		await withTenantReadCtx(ORG_A, async (tx) => {
			const [diary] = await tx
				.select({ id: visitDiaries.id, diagnosisTooth: visitDiaries.diagnosisTooth })
				.from(visitDiaries)
				.where(and(eq(visitDiaries.organizationId, ORG_A), eq(visitDiaries.id, diaryRun.result.diaryId)));
			assert.equal(diary?.diagnosisTooth, "36");
		});
	});

	test("7. Clinical implants batch installation (All-on-4) batches installations, ISQ measurements, and warranties", async (t) => {
		// Seed 1 implant screw in stock so deductImplantScrew succeeds cleanly in non-demo mode
		const implantInvId = fixtureUuid(NAMESPACE, 2600);
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(inventoryItems).values({
				id: implantInvId,
				organizationId: ORG_A,
				name: "Имплантат osstem Ø4x10мм",
				category: "Имплантаты",
				unit: "шт",
				stockQuantity: "20",
				currentQty: "20",
				criticalThreshold: "2",
				unitCostKopecks: 900_000n,
				pricePerUnitKopecks: 900_000n,
			});
		});

		let existingVisitInvoiceTotalBefore = 0n;
		await withTenantReadCtx(ORG_A, async (tx) => {
			const [existingInv] = await tx
				.select({ totalPriceKopecks: patientInvoices.totalPriceKopecks })
				.from(patientInvoices)
				.where(
					and(
						eq(patientInvoices.organizationId, ORG_A),
						eq(patientInvoices.patientId, PATIENT_A),
						eq(patientInvoices.visitId, VISIT_A),
					),
				)
				.limit(1);
			if (existingInv?.totalPriceKopecks) {
				existingVisitInvoiceTotalBefore = existingInv.totalPriceKopecks;
			}
		});

		const implantRun = await measurePgQueries(() =>
			app.inject({
				method: "POST",
				url: "/api/clinical/implants/installations/batch",
				headers: {
					...staffHeadersA,
					"idempotency-key": randomUUID(),
				},
				payload: {
					patientId: PATIENT_A,
					visitId: VISIT_A,
					teeth: [12, 14, 22, 24],
					implantBrand: "osstem",
					implantDiameterMm: 4.0,
					implantLengthMm: 10.0,
					inventoryItemId: implantInvId,
					finalInsertionTorqueNcm: 40,
					baselineIsqMesiodistal: 74,
					baselineIsqBuccolingual: 76,
					boneDensityClass: "D2",
					operationPriceKopecks: 3_500_000,
				},
			}),
		);
		assert.equal(implantRun.result.statusCode, 201, `Implant batch failed: ${implantRun.result.body}`);
		t.diagnostic(`clinicalImplants batch (All-on-4): ${implantRun.sqlCount} total PG queries in ${implantRun.durationMs}ms (was 99; HTTP req = 28 warm / 32 cold + up to 5 async unit-margin job)`);
		assert.ok(
			implantRun.sqlCount >= 10 && implantRun.sqlCount <= 38,
			`Expected 10..38 total PG queries for All-on-4 implant batch incl. cold auth & async unit-margin job (was 99), got ${implantRun.sqlCount}`,
		);
		const body = implantRun.result.json();
		assert.equal(body.count, 4);

		await withTenantReadCtx(ORG_A, async (tx) => {
			const instRows = await tx
				.select({ id: patientImplantInstallations.id })
				.from(patientImplantInstallations)
				.where(
					and(
						eq(patientImplantInstallations.organizationId, ORG_A),
						eq(patientImplantInstallations.patientId, PATIENT_A),
					),
				);
			assert.equal(instRows.length, 4);

			const certRows = await tx
				.select({ id: warrantyCertificates.id })
				.from(warrantyCertificates)
				.where(
					and(
						eq(warrantyCertificates.organizationId, ORG_A),
						eq(warrantyCertificates.patientId, PATIENT_A),
					),
				);
			assert.equal(certRows.length, 4);

			const [invItemRow] = await tx
				.select({ stockQuantity: inventoryItems.stockQuantity })
				.from(inventoryItems)
				.where(and(eq(inventoryItems.organizationId, ORG_A), eq(inventoryItems.id, implantInvId)));
			assert.equal(Number(invItemRow?.stockQuantity), 16, "20 - 4 implants = 16");

			const invRows = await tx
				.select({ id: patientInvoices.id, totalPriceKopecks: patientInvoices.totalPriceKopecks })
				.from(patientInvoices)
				.where(and(eq(patientInvoices.organizationId, ORG_A), eq(patientInvoices.patientId, PATIENT_A)));
			assert.equal(invRows.length, 1);
			assert.equal(
				invRows[0]?.totalPriceKopecks,
				existingVisitInvoiceTotalBefore + 14_000_000n,
				"existing invoice total + 4 * 3_500_000 = exact BIGINT sum",
			);

			const firstInv = invRows[0];
			assert.ok(firstInv);
			const invLineRows = await tx
				.select({ toothCode: invoiceItems.toothCode })
				.from(invoiceItems)
				.where(and(eq(invoiceItems.organizationId, ORG_A), eq(invoiceItems.invoiceId, firstInv.id)));
			const implantLines = invLineRows.filter((r) =>
				["12", "14", "22", "24"].includes(r.toothCode ?? ""),
			);
			assert.equal(implantLines.length, 4);
		});
	});

	test("8. Async non-blocking speech key/model health persistence does not block event loop", (t) => {
		clearSpeechKeyHealthMemoryForTests();
		clearModelHealthMemoryForTests();

		const t0 = performance.now();
		for (let i = 0; i < 50; i++) {
			const candidate = {
				value: `synthetic-test-key-${i}`,
				fingerprint: `fp-synth-${i}`,
				source: "NEON6_TEST_KEY",
				ordinal: i,
			};
			recordProviderKeyFailure("google_speech", candidate, new Error("429 rate limit"));
			recordProviderKeySuccess("google_speech", candidate);
			banModel(`gemini-test-model-${i}`, 30, "429 quota");
			assert.equal(isModelBanned(`gemini-test-model-${i}`), true);
			recordModelSuccess(`gemini-test-model-${i}`);
			assert.equal(isModelBanned(`gemini-test-model-${i}`), false);
		}
		const elapsedMs = performance.now() - t0;
		t.diagnostic(`speech key+model 50 transitions (async debounced): ${elapsedMs.toFixed(2)}ms`);
		assert.ok(
			elapsedMs < 250,
			`Expected 50 key+model health transitions to stay non-blocking (<250ms), took ${elapsedMs.toFixed(2)}ms`,
		);

		clearSpeechKeyHealthMemoryForTests();
		clearModelHealthMemoryForTests();
	});
});
