/**
 * apps/api/src/tests/routes/batch454ImplantAllOn4Batching6G.test.ts
 *
 * Batch454 PG18 6G suite for All-on-4 batch SQL optimization:
 * 1. deductImplantScrewsBatch: 4 identical SKUs run in <= 5 SQL (1 lock, 1 batch select, 1 item update, 1 tx insert; 0 duplicate clinicTz or FOR UPDATE).
 * 2. linkBillingAndOdontogramBatch: 4 teeth run in <= 12 SQL (1 multi-lock, 1 catalog, 1 invoices, 1 dup-check, 1 invoice insert, 1 invoice_items, 1 treatment_items, 1 tooth lock, 1 history insert, 1 tooth upsert; skipReadBack).
 * 3. Paid invoice dedup (A16.07.054.001) with brand-new visitId skips duplicate tooth billing while still billing other teeth in same batch.
 * 4. Mixed SKUs & mixed per-tooth prices compute exact BIGINT stock, unitCostKopecks, invoice total, and gross margin.
 * 5. Multi-lot FEFO order allocates earliest expiring lots unit-by-unit and updates inventory_items.lotNumber/expirationDate in memory without findNextActiveBatchInfo.
 * 6. Partial overdraft across batch sets per-tooth isOverdraft flags accurately and records emergency_overdraft qty.
 * 7. Duplicate teeth inside a single batch avoid PG 21000, bill once, and keep both tooth_state_history rows.
 * 8. Concurrent overlapping All-on-4 batches (ascending vs descending order) complete with 0 deadlock (40P01) and no duplicate billing.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { ResolvedImplantInstallationInput } from "@dental/shared";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	clinics,
	inventoryItems,
	inventoryTransactions,
	invoiceItems,
	organizations,
	patientInvoices,
	patients,
	serviceCatalogItems,
	stockBatches,
	toothStateHistory,
	toothStates,
	treatmentItems,
	users,
	visits,
} from "../../db/schema.js";
import { type DbTelemetryStore, runWithDbTelemetry } from "../../observability/dbTelemetry.js";
import { deductImplantScrewsBatch } from "../../routes/clinicalImplants/deductImplantScrew.js";
import { linkBillingAndOdontogramBatch } from "../../routes/clinicalImplants/installationBillingAndOdontogram.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = `batch454-${randomUUID()}`;
const ORG_ID = fixtureUuid(NS, 1);
const DOCTOR_ID = fixtureUuid(NS, 2);
const PATIENT_PAID_DEDUP = fixtureUuid(NS, 10);
const PATIENT_MIXED = fixtureUuid(NS, 11);
const PATIENT_FEFO = fixtureUuid(NS, 12);
const PATIENT_OVERDRAFT = fixtureUuid(NS, 13);
const PATIENT_DUP_TEETH = fixtureUuid(NS, 14);
const PATIENT_CONCURRENT = fixtureUuid(NS, 15);
const PATIENT_SQL = fixtureUuid(NS, 16);
const PATIENT_OPEN_DEDUP = fixtureUuid(NS, 17);
const PATIENT_CONC_CROSS = fixtureUuid(NS, 18);

const VISIT_OLD = fixtureUuid(NS, 20);
const VISIT_NEW = fixtureUuid(NS, 21);
const VISIT_MIXED = fixtureUuid(NS, 22);
const VISIT_FEFO = fixtureUuid(NS, 23);
const VISIT_OVERDRAFT = fixtureUuid(NS, 24);
const VISIT_CONC_A = fixtureUuid(NS, 25);
const VISIT_CONC_B = fixtureUuid(NS, 26);
const VISIT_SQL = fixtureUuid(NS, 27);
const VISIT_OPEN_A = fixtureUuid(NS, 28);
const VISIT_OPEN_B = fixtureUuid(NS, 29);
const VISIT_CROSS_A = fixtureUuid(NS, 30);
const VISIT_CROSS_B = fixtureUuid(NS, 31);

const SKU_HIGH = fixtureUuid(NS, 40);
const SKU_LOW = fixtureUuid(NS, 39);
const SKU_FEFO = fixtureUuid(NS, 41);
const SKU_OVERDRAFT = fixtureUuid(NS, 42);
const SKU_SQL = fixtureUuid(NS, 43);

const PAID_INV_ID = fixtureUuid(NS, 50);
const CAT_IMPLANT_ID = fixtureUuid(NS, 51);

function makeSpec(
	overrides: Partial<ResolvedImplantInstallationInput> & {
		patientId: string;
		toothNumberFdi: number;
	},
): ResolvedImplantInstallationInput {
	return {
		implantBrand: "osstem",
		implantDiameterMm: 4.0,
		implantLengthMm: 10.0,
		finalInsertionTorqueNcm: 40,
		isGuidedSurgery: false,
		boneDensityClass: "D2",
		connectionType: "internal_hex",
		implantConnectionType: "internal_hex",
		corticalTapUsed: false,
		underdrillingUsed: false,
		torqueCurveSamples: [],
		...overrides,
	};
}

async function measureQueries<T>(fn: () => Promise<T>): Promise<{ result: T; sqlCount: number }> {
	let sqlCount = 0;
	const store: DbTelemetryStore = {
		requestId: `b454-${randomUUID()}`,
		slowQueryThresholdMs: 60_000,
		incrementQueryCount: () => {
			sqlCount += 1;
		},
	};
	const result = await runWithDbTelemetry(store, fn);
	return { result, sqlCount };
}

describe("Batch454 — All-on-4 Batch SQL, FEFO Multi-Lot, Paid Dedup & Concurrency (PG18 6G)", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_ID, name: "Клиника Батч454" });
			await tx.insert(clinics).values({
				id: ORG_ID,
				organizationId: ORG_ID,
				name: "Клиника Батч454",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: DOCTOR_ID,
				organizationId: ORG_ID,
				fullName: "Хирург Батч454",
				role: "doctor",
				isActive: true,
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			});
			await tx.insert(patients).values([
				{ id: PATIENT_PAID_DEDUP, organizationId: ORG_ID, fullName: "Пациент Оплата Дедуп" },
				{ id: PATIENT_MIXED, organizationId: ORG_ID, fullName: "Пациент Смешанные SKU" },
				{ id: PATIENT_FEFO, organizationId: ORG_ID, fullName: "Пациент FEFO Мультилот" },
				{ id: PATIENT_OVERDRAFT, organizationId: ORG_ID, fullName: "Пациент Частичный Минус" },
				{ id: PATIENT_DUP_TEETH, organizationId: ORG_ID, fullName: "Пациент Дубль Зубов" },
				{ id: PATIENT_CONCURRENT, organizationId: ORG_ID, fullName: "Пациент Конкурентные Батчи" },
				{ id: PATIENT_SQL, organizationId: ORG_ID, fullName: "Пациент SQL Бюджет" },
				{ id: PATIENT_OPEN_DEDUP, organizationId: ORG_ID, fullName: "Пациент Открытые Счета Дедуп" },
				{ id: PATIENT_CONC_CROSS, organizationId: ORG_ID, fullName: "Пациент Кросс-Визит Гонка" },
			]);
			await tx.insert(visits).values([
				{ id: VISIT_OLD, organizationId: ORG_ID, patientId: PATIENT_PAID_DEDUP, status: "signed", revision: 1 },
				{ id: VISIT_NEW, organizationId: ORG_ID, patientId: PATIENT_PAID_DEDUP, status: "draft", revision: 1 },
				{ id: VISIT_MIXED, organizationId: ORG_ID, patientId: PATIENT_MIXED, status: "draft", revision: 1 },
				{ id: VISIT_FEFO, organizationId: ORG_ID, patientId: PATIENT_FEFO, status: "draft", revision: 1 },
				{ id: VISIT_OVERDRAFT, organizationId: ORG_ID, patientId: PATIENT_OVERDRAFT, status: "draft", revision: 1 },
				{ id: VISIT_CONC_A, organizationId: ORG_ID, patientId: PATIENT_CONCURRENT, status: "draft", revision: 1 },
				{ id: VISIT_CONC_B, organizationId: ORG_ID, patientId: PATIENT_CONCURRENT, status: "draft", revision: 1 },
				{ id: VISIT_SQL, organizationId: ORG_ID, patientId: PATIENT_SQL, status: "draft", revision: 1 },
				{ id: VISIT_OPEN_A, organizationId: ORG_ID, patientId: PATIENT_OPEN_DEDUP, status: "signed", revision: 1 },
				{ id: VISIT_OPEN_B, organizationId: ORG_ID, patientId: PATIENT_OPEN_DEDUP, status: "draft", revision: 1 },
				{ id: VISIT_CROSS_A, organizationId: ORG_ID, patientId: PATIENT_CONC_CROSS, status: "draft", revision: 1 },
				{ id: VISIT_CROSS_B, organizationId: ORG_ID, patientId: PATIENT_CONC_CROSS, status: "draft", revision: 1 },
			]);
			await tx.insert(inventoryItems).values([
				{
					id: SKU_LOW,
					organizationId: ORG_ID,
					name: "Имплантат Премиум B Ø4.2x10мм",
					category: "Имплантология",
					unit: "шт",
					stockQuantity: "3",
					currentQty: "3",
					unitCostKopecks: 1_500_000n,
					pricePerUnitKopecks: 1_500_000n,
				},
				{
					id: SKU_HIGH,
					organizationId: ORG_ID,
					name: "Имплантат Стандарт A Ø4.0x10мм",
					category: "Имплантология",
					unit: "шт",
					stockQuantity: "5",
					currentQty: "5",
					unitCostKopecks: 1_100_000n,
					pricePerUnitKopecks: 1_100_000n,
				},
				{
					id: SKU_FEFO,
					organizationId: ORG_ID,
					name: "Имплантат FEFO Ø4.0x11.5мм",
					category: "Имплантология",
					unit: "шт",
					stockQuantity: "8",
					currentQty: "8",
					unitCostKopecks: 950_000n,
					pricePerUnitKopecks: 950_000n,
					lotNumber: "LOT-EXP-EARLY",
					expirationDate: "2027-03-01",
				},
				{
					id: SKU_OVERDRAFT,
					organizationId: ORG_ID,
					name: "Имплантат Овердрафт Ø3.5x10мм",
					category: "Имплантология",
					unit: "шт",
					stockQuantity: "2",
					currentQty: "2",
					unitCostKopecks: 800_000n,
					pricePerUnitKopecks: 800_000n,
				},
				{
					id: SKU_SQL,
					organizationId: ORG_ID,
					name: "Имплантат SQL Ø4.0x10мм",
					category: "Имплантология",
					unit: "шт",
					stockQuantity: "10",
					currentQty: "10",
					unitCostKopecks: 900_000n,
					pricePerUnitKopecks: 900_000n,
				},
			]);
			await tx.insert(stockBatches).values([
				{
					id: fixtureUuid(NS, 60),
					organizationId: ORG_ID,
					inventoryItemId: SKU_FEFO,
					batchNumber: "LOT-EXP-LATE",
					expirationDate: "2028-12-01",
					initialQty: "5",
					remainingQty: "5",
					purchasePricePerUnitKopecks: 970_000n,
					status: "active",
				},
				{
					id: fixtureUuid(NS, 61),
					organizationId: ORG_ID,
					inventoryItemId: SKU_FEFO,
					batchNumber: "LOT-EXP-EARLY",
					expirationDate: "2027-03-01",
					initialQty: "1",
					remainingQty: "1",
					purchasePricePerUnitKopecks: 950_000n,
					status: "active",
				},
				{
					id: fixtureUuid(NS, 62),
					organizationId: ORG_ID,
					inventoryItemId: SKU_FEFO,
					batchNumber: "LOT-EXP-MID",
					expirationDate: "2027-09-01",
					initialQty: "2",
					remainingQty: "2",
					purchasePricePerUnitKopecks: 960_000n,
					status: "active",
				},
				{
					id: fixtureUuid(NS, 63),
					organizationId: ORG_ID,
					inventoryItemId: SKU_OVERDRAFT,
					batchNumber: "LOT-OVD-1",
					expirationDate: "2028-05-01",
					initialQty: "2",
					remainingQty: "2",
					purchasePricePerUnitKopecks: 800_000n,
					status: "active",
				},
			]);
			await tx.insert(serviceCatalogItems).values({
				id: CAT_IMPLANT_ID,
				organizationId: ORG_ID,
				code: "A16.07.054.001",
				title: "Внутрикостная дентальная имплантация",
				priceKopecks: 4_200_000n,
				isActive: true,
			});
			await tx.insert(patientInvoices).values({
				id: PAID_INV_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_PAID_DEDUP,
				visitId: VISIT_OLD,
				totalPriceKopecks: 4_200_000n,
				status: "paid",
				issuedAt: new Date(),
			});
			await tx.insert(invoiceItems).values({
				organizationId: ORG_ID,
				invoiceId: PAID_INV_ID,
				priceListItemId: CAT_IMPLANT_ID,
				name: "Имплантация #14",
				quantity: "1",
				unitPriceKopecks: 4_200_000n,
				discountPercent: "0",
				totalPriceKopecks: 4_200_000n,
				serviceCode: "A16.07.054.001",
				toothCode: "14",
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("1. Paid A16.07.054.001 invoice blocks duplicate tooth billing even on a new visitId while billing sibling tooth", async () => {
		const summaries = await withTenantWriteCtx(ORG_ID, (tx) =>
			linkBillingAndOdontogramBatch(
				tx,
				ORG_ID,
				[
					{
						input: makeSpec({ patientId: PATIENT_PAID_DEDUP, visitId: VISIT_NEW, toothNumberFdi: 14 }),
						implantCost: 900_000n,
						consumablesCost: 0n,
						effectiveLot: "LOT-14",
						isqMean: 74,
						protocol: "one_stage",
					},
					{
						input: makeSpec({ patientId: PATIENT_PAID_DEDUP, visitId: VISIT_NEW, toothNumberFdi: 24 }),
						implantCost: 900_000n,
						consumablesCost: 0n,
						effectiveLot: "LOT-24",
						isqMean: 75,
						protocol: "one_stage",
					},
				],
				DOCTOR_ID,
				{ shareNewInvoiceAcrossBatch: true },
			),
		);

		assert.equal(summaries[0]?.duplicateBillingSkipped, true);
		assert.equal(summaries[0]?.invoiceCreated, false);
		assert.equal(summaries[0]?.invoiceId, PAID_INV_ID);

		assert.equal(summaries[1]?.duplicateBillingSkipped, undefined);
		assert.equal(summaries[1]?.invoiceCreated, true);
		assert.notEqual(summaries[1]?.invoiceId, PAID_INV_ID);
		assert.equal(summaries[1]?.operationPriceKopecks, "4200000");

		await withTenantReadCtx(ORG_ID, async (tx) => {
			const items14 = await tx
				.select()
				.from(invoiceItems)
				.where(and(eq(invoiceItems.organizationId, ORG_ID), eq(invoiceItems.toothCode, "14")));
			assert.equal(items14.length, 1);

			const newInvId = summaries[1]?.invoiceId;
			assert.ok(newInvId);
			const [newInv] = await tx
				.select()
				.from(patientInvoices)
				.where(eq(patientInvoices.id, newInvId));
			assert.equal(newInv?.totalPriceKopecks, 4_200_000n);
		});
	});

	test("2. Mixed SKUs and mixed per-tooth prices deduct exact BIGINT stock and sum exact invoice total", async () => {
		const specs = [
			makeSpec({
				patientId: PATIENT_MIXED,
				visitId: VISIT_MIXED,
				toothNumberFdi: 12,
				inventoryItemId: SKU_HIGH,
				operationPriceKopecks: "3100000",
			}),
			makeSpec({
				patientId: PATIENT_MIXED,
				visitId: VISIT_MIXED,
				toothNumberFdi: 14,
				inventoryItemId: SKU_LOW,
				operationPriceKopecks: "4200000",
			}),
			makeSpec({
				patientId: PATIENT_MIXED,
				visitId: VISIT_MIXED,
				toothNumberFdi: 22,
				inventoryItemId: SKU_HIGH,
				operationPriceKopecks: "3100000",
			}),
			makeSpec({
				patientId: PATIENT_MIXED,
				visitId: VISIT_MIXED,
				toothNumberFdi: 24,
				inventoryItemId: SKU_LOW,
				operationPriceKopecks: "4200000",
			}),
		];

		// Temporarily deactivate org catalog item so mixed explicit operationPriceKopecks apply
		const { screws, summaries } = await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.update(serviceCatalogItems)
				.set({ isActive: false })
				.where(eq(serviceCatalogItems.id, CAT_IMPLANT_ID));
			const screws = await deductImplantScrewsBatch(tx, ORG_ID, DOCTOR_ID, specs, {
				clinicTz: "Europe/Moscow",
			});
			const summaries = await linkBillingAndOdontogramBatch(
				tx,
				ORG_ID,
				specs.map((input, idx) => {
					const screw = screws[idx];
					assert.ok(screw);
					return {
						input,
						implantCost: screw.implantUnitCostKopecksBigInt,
						consumablesCost: 0n,
						effectiveLot: screw.effectiveLotNumber,
						isqMean: 74,
						protocol: "two_stage",
					};
				}),
				DOCTOR_ID,
				{ shareNewInvoiceAcrossBatch: true },
			);
			await tx
				.update(serviceCatalogItems)
				.set({ isActive: true })
				.where(eq(serviceCatalogItems.id, CAT_IMPLANT_ID));
			return { screws, summaries };
		});

		assert.equal(screws[0]?.invItem.id, SKU_HIGH);
		assert.equal(screws[0]?.implantUnitCostKopecks, "1100000");
		assert.equal(screws[0]?.currentStock, 5);
		assert.equal(screws[0]?.newStock, 4);
		assert.equal(screws[2]?.currentStock, 4);
		assert.equal(screws[2]?.newStock, 3);

		assert.equal(screws[1]?.invItem.id, SKU_LOW);
		assert.equal(screws[1]?.implantUnitCostKopecks, "1500000");
		assert.equal(screws[1]?.currentStock, 3);
		assert.equal(screws[1]?.newStock, 2);
		assert.equal(screws[3]?.currentStock, 2);
		assert.equal(screws[3]?.newStock, 1);

		assert.equal(summaries[0]?.doctorGrossMarginKopecks, "2000000");
		assert.equal(summaries[1]?.doctorGrossMarginKopecks, "2700000");
		const invoiceId = summaries[0]?.invoiceId;
		assert.ok(invoiceId);
		assert.ok(summaries.every((s) => s.invoiceId === invoiceId));

		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [inv] = await tx.select().from(patientInvoices).where(eq(patientInvoices.id, invoiceId));
			assert.equal(inv?.totalPriceKopecks, 14_600_000n);

			const items = await tx
				.select()
				.from(inventoryItems)
				.where(and(eq(inventoryItems.organizationId, ORG_ID), inArray(inventoryItems.id, [SKU_LOW, SKU_HIGH])));
			const byId = new Map(items.map((i) => [i.id, Number(i.stockQuantity)]));
			assert.equal(byId.get(SKU_HIGH), 3);
			assert.equal(byId.get(SKU_LOW), 1);
		});
	});

	test("3. Multi-lot FEFO allocates earliest expiring lots unit-by-unit and updates inventory_items metadata in memory", async () => {
		const specs = [31, 32, 33, 34].map((toothNumberFdi) =>
			makeSpec({
				patientId: PATIENT_FEFO,
				visitId: VISIT_FEFO,
				toothNumberFdi,
				inventoryItemId: SKU_FEFO,
			}),
		);

		const screws = await withTenantWriteCtx(ORG_ID, (tx) =>
			deductImplantScrewsBatch(tx, ORG_ID, DOCTOR_ID, specs, { clinicTz: "Europe/Moscow" }),
		);

		assert.equal(screws[0]?.effectiveLotNumber, "LOT-EXP-EARLY");
		assert.equal(screws[1]?.effectiveLotNumber, "LOT-EXP-MID");
		assert.equal(screws[2]?.effectiveLotNumber, "LOT-EXP-MID");
		assert.equal(screws[3]?.effectiveLotNumber, "LOT-EXP-LATE");
		assert.notEqual(screws[0]?.implantTx?.id, screws[1]?.implantTx?.id);
		assert.equal(screws[1]?.implantTx?.id, screws[2]?.implantTx?.id);
		assert.notEqual(screws[2]?.implantTx?.id, screws[3]?.implantTx?.id);

		await withTenantReadCtx(ORG_ID, async (tx) => {
			const batches = await tx
				.select()
				.from(stockBatches)
				.where(and(eq(stockBatches.organizationId, ORG_ID), eq(stockBatches.inventoryItemId, SKU_FEFO)))
				.orderBy(asc(stockBatches.expirationDate));
			assert.equal(batches[0]?.batchNumber, "LOT-EXP-EARLY");
			assert.equal(Number(batches[0]?.remainingQty), 0);
			assert.equal(batches[0]?.status, "depleted");
			assert.equal(batches[1]?.batchNumber, "LOT-EXP-MID");
			assert.equal(Number(batches[1]?.remainingQty), 0);
			assert.equal(batches[1]?.status, "depleted");
			assert.equal(batches[2]?.batchNumber, "LOT-EXP-LATE");
			assert.equal(Number(batches[2]?.remainingQty), 4);
			assert.equal(batches[2]?.status, "active");

			const [item] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, SKU_FEFO));
			assert.equal(item?.lotNumber, "LOT-EXP-LATE");
			assert.equal(item?.expirationDate, "2028-12-01");
			assert.equal(Number(item?.stockQuantity), 4);
		});
	});

	test("4. Partial overdraft sets per-tooth isOverdraft flags and writes emergency_overdraft qty accurately", async () => {
		const specs = [42, 43, 44, 45].map((toothNumberFdi) =>
			makeSpec({
				patientId: PATIENT_OVERDRAFT,
				visitId: VISIT_OVERDRAFT,
				toothNumberFdi,
				inventoryItemId: SKU_OVERDRAFT,
			}),
		);
		const screws = await withTenantWriteCtx(ORG_ID, (tx) =>
			deductImplantScrewsBatch(tx, ORG_ID, DOCTOR_ID, specs, { clinicTz: "Europe/Moscow" }),
		);

		assert.deepEqual(
			screws.map((s) => ({ prev: s.currentStock, next: s.newStock, ovd: s.isOverdraft })),
			[
				{ prev: 2, next: 1, ovd: false },
				{ prev: 1, next: 0, ovd: false },
				{ prev: 0, next: -1, ovd: true },
				{ prev: -1, next: -2, ovd: true },
			],
		);

		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [item] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, SKU_OVERDRAFT));
			assert.equal(Number(item?.stockQuantity), -2);
			const txs = await tx
				.select()
				.from(inventoryTransactions)
				.where(
					and(
						eq(inventoryTransactions.organizationId, ORG_ID),
						eq(inventoryTransactions.inventoryItemId, SKU_OVERDRAFT),
						eq(inventoryTransactions.transactionType, "emergency_overdraft"),
					),
				);
			assert.equal(txs.length, 1);
			assert.equal(Number(txs[0]?.qty), -2);
		});
	});

	test("5. Duplicate tooth in one batch avoids PG 21000, bills once, and appends both history rows", async () => {
		const summaries = await withTenantWriteCtx(ORG_ID, (tx) =>
			linkBillingAndOdontogramBatch(
				tx,
				ORG_ID,
				[
					{
						input: makeSpec({ patientId: PATIENT_DUP_TEETH, toothNumberFdi: 41 }),
						implantCost: 900_000n,
						consumablesCost: 0n,
						effectiveLot: "LOT-A",
						isqMean: 72,
						protocol: "one_stage",
					},
					{
						input: makeSpec({ patientId: PATIENT_DUP_TEETH, toothNumberFdi: 41 }),
						implantCost: 900_000n,
						consumablesCost: 0n,
						effectiveLot: "LOT-B",
						isqMean: 75,
						protocol: "one_stage",
					},
				],
				DOCTOR_ID,
				{ shareNewInvoiceAcrossBatch: true },
			),
		);

		assert.equal(summaries[0]?.invoiceCreated, true);
		assert.equal(summaries[0]?.duplicateBillingSkipped, undefined);
		assert.equal(summaries[1]?.invoiceCreated, false);
		assert.equal(summaries[1]?.duplicateBillingSkipped, true);
		assert.equal(summaries[1]?.invoiceId, summaries[0]?.invoiceId);

		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [tooth] = await tx
				.select()
				.from(toothStates)
				.where(
					and(
						eq(toothStates.organizationId, ORG_ID),
						eq(toothStates.patientId, PATIENT_DUP_TEETH),
						eq(toothStates.toothNumber, 41),
					),
				);
			assert.equal(tooth?.state, "Implant");
			assert.equal(tooth?.version, 2);
			assert.ok(tooth?.notes?.includes("LOT-A") && tooth?.notes?.includes("LOT-B"));

			const hist = await tx
				.select()
				.from(toothStateHistory)
				.where(
					and(
						eq(toothStateHistory.organizationId, ORG_ID),
						eq(toothStateHistory.patientId, PATIENT_DUP_TEETH),
						eq(toothStateHistory.toothNumber, 41),
					),
				);
			assert.equal(hist.length, 2);

			const firstInvoiceId = summaries[0]?.invoiceId;
			assert.ok(firstInvoiceId);
			const invItems = await tx
				.select()
				.from(invoiceItems)
				.where(
					and(
						eq(invoiceItems.organizationId, ORG_ID),
						eq(invoiceItems.invoiceId, firstInvoiceId),
					),
				);
			assert.equal(invItems.length, 1);
		});
	});

	test("6. Concurrent overlapping batches in opposite tooth orders complete without deadlock or double-billing", async () => {
		const buildEntries = (teeth: number[], visitId: string) =>
			teeth.map((toothNumberFdi) => ({
				input: makeSpec({ patientId: PATIENT_CONCURRENT, visitId, toothNumberFdi }),
				implantCost: 900_000n,
				consumablesCost: 0n,
				effectiveLot: "LOT-CONC",
				isqMean: 74,
				protocol: "one_stage",
			}));

		const [resA, resB] = await Promise.all([
			withTenantWriteCtx(ORG_ID, (tx) =>
				linkBillingAndOdontogramBatch(
					tx,
					ORG_ID,
					buildEntries([11, 13, 21, 23], VISIT_CONC_A),
					DOCTOR_ID,
					{ shareNewInvoiceAcrossBatch: true },
				),
			),
			withTenantWriteCtx(ORG_ID, (tx) =>
				linkBillingAndOdontogramBatch(
					tx,
					ORG_ID,
					buildEntries([23, 21, 13, 11], VISIT_CONC_A),
					DOCTOR_ID,
					{ shareNewInvoiceAcrossBatch: true },
				),
			),
		]);

		const billedCount = [...resA, ...resB].filter((s) => !s.duplicateBillingSkipped).length;
		const skippedCount = [...resA, ...resB].filter((s) => s.duplicateBillingSkipped === true).length;
		assert.equal(billedCount, 4);
		assert.equal(skippedCount, 4);

		await withTenantReadCtx(ORG_ID, async (tx) => {
			const invRows = await tx
				.select({ id: patientInvoices.id, totalPriceKopecks: patientInvoices.totalPriceKopecks })
				.from(patientInvoices)
				.where(and(eq(patientInvoices.organizationId, ORG_ID), eq(patientInvoices.patientId, PATIENT_CONCURRENT)));
			assert.equal(invRows.length, 1);
			assert.equal(invRows[0]?.totalPriceKopecks, 16_800_000n);
			const tItems = await tx
				.select({ id: treatmentItems.id })
				.from(treatmentItems)
				.where(and(eq(treatmentItems.organizationId, ORG_ID), eq(treatmentItems.patientId, PATIENT_CONCURRENT)));
			assert.equal(tItems.length, 4);
		});
	});

	test("7. Direct SQL budgets for deductImplantScrewsBatch and linkBillingAndOdontogramBatch (incl. TX framing)", async (t) => {
		const specs = [15, 16, 25, 26].map((toothNumberFdi) =>
			makeSpec({
				patientId: PATIENT_SQL,
				visitId: VISIT_SQL,
				toothNumberFdi,
				inventoryItemId: SKU_SQL,
			}),
		);

		const screwRun = await measureQueries(() =>
			withTenantWriteCtx(ORG_ID, (tx) =>
				deductImplantScrewsBatch(tx, ORG_ID, DOCTOR_ID, specs, { clinicTz: "Europe/Moscow" }),
			),
		);
		t.diagnostic(`deductImplantScrewsBatch (4 same SKU): ${screwRun.sqlCount} total PG queries (incl. 3 TX framing)`);
		assert.ok(
			screwRun.sqlCount <= 7,
			`Expected <= 7 total PG queries (3 TX + 4 domain), got ${screwRun.sqlCount}`,
		);

		const billingRun = await measureQueries(() =>
			withTenantWriteCtx(ORG_ID, (tx) =>
				linkBillingAndOdontogramBatch(
					tx,
					ORG_ID,
					specs.map((input, idx) => {
						const screw = screwRun.result[idx];
						assert.ok(screw);
						return {
							input,
							implantCost: screw.implantUnitCostKopecksBigInt,
							consumablesCost: 0n,
							effectiveLot: screw.effectiveLotNumber,
							isqMean: 74,
							protocol: "one_stage",
						};
					}),
					DOCTOR_ID,
					{ shareNewInvoiceAcrossBatch: true },
				),
			),
		);
		t.diagnostic(`linkBillingAndOdontogramBatch (4 teeth): ${billingRun.sqlCount} total PG queries (incl. 3 TX framing)`);
		assert.ok(
			billingRun.sqlCount <= 13,
			`Expected <= 13 total PG queries (3 TX + 10 domain), got ${billingRun.sqlCount}`,
		);
	});

	test("8. Open issued/partially_paid invoices block cross-visit duplicate implant billing while cancelled/voided do not", async () => {
		const issuedInvId = fixtureUuid(NS, 70);
		const partialInvId = fixtureUuid(NS, 71);
		const cancelledInvId = fixtureUuid(NS, 72);
		const voidedInvId = fixtureUuid(NS, 73);

		await withFixtureTenant(ORG_ID, async (tx) => {
			const now = new Date();
			await tx.insert(patientInvoices).values([
				{ id: issuedInvId, organizationId: ORG_ID, patientId: PATIENT_OPEN_DEDUP, visitId: VISIT_OPEN_A, totalPriceKopecks: 4_200_000n, status: "issued", issuedAt: now },
				{ id: partialInvId, organizationId: ORG_ID, patientId: PATIENT_OPEN_DEDUP, visitId: VISIT_OPEN_A, totalPriceKopecks: 4_200_000n, status: "partially_paid", issuedAt: now },
				{ id: cancelledInvId, organizationId: ORG_ID, patientId: PATIENT_OPEN_DEDUP, visitId: VISIT_OPEN_A, totalPriceKopecks: 4_200_000n, status: "cancelled", issuedAt: now },
				{ id: voidedInvId, organizationId: ORG_ID, patientId: PATIENT_OPEN_DEDUP, visitId: VISIT_OPEN_A, totalPriceKopecks: 4_200_000n, status: "voided", issuedAt: now },
			]);
			await tx.insert(invoiceItems).values([
				{ organizationId: ORG_ID, invoiceId: issuedInvId, priceListItemId: CAT_IMPLANT_ID, name: "Имплант #14", quantity: "1", unitPriceKopecks: 4_200_000n, discountPercent: "0", totalPriceKopecks: 4_200_000n, serviceCode: "A16.07.054", toothCode: "14" },
				{ organizationId: ORG_ID, invoiceId: partialInvId, priceListItemId: CAT_IMPLANT_ID, name: "Имплант #15", quantity: "1", unitPriceKopecks: 4_200_000n, discountPercent: "0", totalPriceKopecks: 4_200_000n, serviceCode: "A16.07.054.001", toothCode: "15" },
				{ organizationId: ORG_ID, invoiceId: cancelledInvId, priceListItemId: CAT_IMPLANT_ID, name: "Имплант #16", quantity: "1", unitPriceKopecks: 4_200_000n, discountPercent: "0", totalPriceKopecks: 4_200_000n, serviceCode: "A16.07.054", toothCode: "16" },
				{ organizationId: ORG_ID, invoiceId: voidedInvId, priceListItemId: CAT_IMPLANT_ID, name: "Имплант #17", quantity: "1", unitPriceKopecks: 4_200_000n, discountPercent: "0", totalPriceKopecks: 4_200_000n, serviceCode: "A16.07.054.001", toothCode: "17" },
			]);
		});

		const summaries = await withTenantWriteCtx(ORG_ID, (tx) =>
			linkBillingAndOdontogramBatch(
				tx,
				ORG_ID,
				[14, 15, 16, 17, 24].map((toothNumberFdi) => ({
					input: makeSpec({ patientId: PATIENT_OPEN_DEDUP, visitId: VISIT_OPEN_B, toothNumberFdi }),
					implantCost: 900_000n,
					consumablesCost: 0n,
					effectiveLot: `LOT-OPEN-${toothNumberFdi}`,
					isqMean: 74,
					protocol: "one_stage",
				})),
				DOCTOR_ID,
				{ shareNewInvoiceAcrossBatch: true },
			),
		);

		assert.equal(summaries[0]?.duplicateBillingSkipped, true, "issued on another visit must block duplicate");
		assert.equal(summaries[0]?.invoiceCreated, false);
		assert.equal(summaries[0]?.invoiceId, issuedInvId);

		assert.equal(summaries[1]?.duplicateBillingSkipped, true, "partially_paid on another visit must block duplicate");
		assert.equal(summaries[1]?.invoiceCreated, false);
		assert.equal(summaries[1]?.invoiceId, partialInvId);

		assert.equal(summaries[2]?.duplicateBillingSkipped, undefined, "cancelled invoice must allow re-billing");
		assert.notEqual(summaries[2]?.invoiceId, cancelledInvId);
		assert.equal(summaries[3]?.duplicateBillingSkipped, undefined, "voided invoice must allow re-billing");
		assert.notEqual(summaries[3]?.invoiceId, voidedInvId);
		assert.equal(summaries[4]?.duplicateBillingSkipped, undefined, "sibling tooth must be billed");
		assert.equal(summaries[2]?.invoiceId, summaries[4]?.invoiceId);

		await withTenantReadCtx(ORG_ID, async (tx) => {
			const newInvId = summaries[4]?.invoiceId;
			assert.ok(newInvId);
			const [newInv] = await tx.select().from(patientInvoices).where(eq(patientInvoices.id, newInvId));
			assert.equal(newInv?.totalPriceKopecks, 12_600_000n);
		});

		const [resCrossA, resCrossB] = await Promise.all([
			withTenantWriteCtx(ORG_ID, (tx) =>
				linkBillingAndOdontogramBatch(
					tx,
					ORG_ID,
					[11, 21].map((toothNumberFdi) => ({
						input: makeSpec({ patientId: PATIENT_CONC_CROSS, visitId: VISIT_CROSS_A, toothNumberFdi }),
						implantCost: 900_000n,
						consumablesCost: 0n,
						effectiveLot: "LOT-CROSS-A",
						isqMean: 74,
						protocol: "one_stage",
					})),
					DOCTOR_ID,
					{ shareNewInvoiceAcrossBatch: true },
				),
			),
			withTenantWriteCtx(ORG_ID, (tx) =>
				linkBillingAndOdontogramBatch(
					tx,
					ORG_ID,
					[21, 11].map((toothNumberFdi) => ({
						input: makeSpec({ patientId: PATIENT_CONC_CROSS, visitId: VISIT_CROSS_B, toothNumberFdi }),
						implantCost: 900_000n,
						consumablesCost: 0n,
						effectiveLot: "LOT-CROSS-B",
						isqMean: 74,
						protocol: "one_stage",
					})),
					DOCTOR_ID,
					{ shareNewInvoiceAcrossBatch: true },
				),
			),
		]);

		const billedCross = [...resCrossA, ...resCrossB].filter((s) => !s.duplicateBillingSkipped).length;
		const skippedCross = [...resCrossA, ...resCrossB].filter((s) => s.duplicateBillingSkipped === true).length;
		assert.equal(billedCross, 2);
		assert.equal(skippedCross, 2);
		await withTenantReadCtx(ORG_ID, async (tx) => {
			const rows = await tx
				.select({ id: invoiceItems.id })
				.from(invoiceItems)
				.innerJoin(patientInvoices, eq(patientInvoices.id, invoiceItems.invoiceId))
				.where(and(eq(invoiceItems.organizationId, ORG_ID), eq(patientInvoices.patientId, PATIENT_CONC_CROSS)));
			assert.equal(rows.length, 2, "Cross-visit concurrent batches must never double-bill same teeth");
		});
	});
});
