import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import {
	inventoryQuery,
	serializeInventoryItem,
} from "../../db/inventoryQuery.js";
import {
	createPatientReclamationInDb,
	getPatientReclamationsFromDb,
} from "../../db/patientReclamationsQuery.js";
import {
	getServiceBomFromDb,
	upsertServiceBomInDb,
} from "../../db/pricelistModules/pricelistBomQueries.js";
import {
	getSingleServiceCatalogItemFromDb,
	projectServiceCatalogRows,
} from "../../db/pricelistModules/pricelistReadQueries.js";
import * as schema from "../../db/schema.js";
import {
	ensureAndLockDailySmsQuota,
	getDailySmsQuota,
	incrementDailySmsQuota,
} from "../../db/uisSmsChatQuotasQuery.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = `b248SafeKop-${crypto.randomUUID().slice(0, 8)}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const CLINIC_B = fixtureUuid(NS, 4);
const USER_A = fixtureUuid(NS, 10);
const PAT_A = fixtureUuid(NS, 20);
const INV_VALID = fixtureUuid(NS, 30);
const INV_FALLBACK_UNIT = fixtureUuid(NS, 31);
const INV_FALLBACK_RUB = fixtureUuid(NS, 32);
const SVC_VALID = fixtureUuid(NS, 40);
const SVC_BOM = fixtureUuid(NS, 41);
const SVC_BOM_FALLBACK = fixtureUuid(NS, 42);
const TECH_CARD_A = fixtureUuid(NS, 50);

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE = BigInt(Number.MIN_SAFE_INTEGER);
const OVERFLOW_POS = MAX_SAFE + 1n;
const OVERFLOW_NEG = MIN_SAFE - 1n;
const FIXED_NOW = new Date("2026-12-30T10:00:00.000Z");

function cloneWithPatch<T extends object>(base: T, patch: Record<string, unknown>): T {
	const copy: T = { ...base };
	for (const [key, value] of Object.entries(patch)) {
		Reflect.set(copy, key, value);
	}
	return copy;
}

describe("Batch248 — DB toSafeKopecksNumber Wave 2 (last 5 files, PG18 + FORCE RLS)", { concurrency: 1 }, () => {
	let baseInventoryRow: typeof schema.inventoryItems.$inferSelect;
	let baseServiceRow: typeof schema.serviceCatalogItems.$inferSelect;
	let reclamationIdA = "";

	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_B,
				name: "Batch248 Org B (Isolation)",
			});
			await tx.insert(schema.clinics).values({
				id: CLINIC_B,
				organizationId: ORG_B,
				name: "Филиал B Batch248",
				timezone: "Europe/Moscow",
			});
		});

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_A,
				name: "Batch248 Org A",
			});
			await tx.insert(schema.clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал A Batch248",
				timezone: "Europe/Moscow",
			});
			await tx.insert(schema.users).values({
				id: USER_A,
				organizationId: ORG_A,
				fullName: "Врач Тестовый Wave2",
				role: "doctor",
				isActive: true,
			});
			await tx.insert(schema.patients).values({
				id: PAT_A,
				organizationId: ORG_A,
				fullName: "Пациент Рекламации Wave2",
			});

			const [invValid] = await tx
				.insert(schema.inventoryItems)
				.values([
					{
						id: INV_VALID,
						organizationId: ORG_A,
						name: "Материал основной Batch248",
						category: "material",
						unit: "шт",
						pricePerUnit: "0.00",
						pricePerUnitKopecks: 150050n,
						unitCostKopecks: 75025n,
					},
					{
						id: INV_FALLBACK_UNIT,
						organizationId: ORG_A,
						name: "Материал fallback unitCost",
						category: "material",
						unit: "шт",
						pricePerUnit: "0.00",
						pricePerUnitKopecks: 0n,
						unitCostKopecks: 25000n,
					},
					{
						id: INV_FALLBACK_RUB,
						organizationId: ORG_A,
						name: "Материал fallback rub",
						category: "material",
						unit: "шт",
						pricePerUnit: "125.50",
						pricePerUnitKopecks: 0n,
						unitCostKopecks: 0n,
					},
				])
				.returning();
			assert.ok(invValid);
			baseInventoryRow = invValid;

			const [svcValid] = await tx
				.insert(schema.serviceCatalogItems)
				.values([
					{
						id: SVC_VALID,
						organizationId: ORG_A,
						code: "B248-READ",
						title: "Консультация Wave2",
						category: "consultation",
						specialty: "therapist",
						priceKopecks: 200050n,
						basePriceKopecks: 200050n,
						materialsCostKopecks: 30000n,
						labCostKopecks: 10000n,
						salaryPriceKopecks: 50000n,
						durationMinutes: 30,
						isActive: true,
					},
					{
						id: SVC_BOM,
						organizationId: ORG_A,
						code: "B248-BOM",
						title: "Услуга техкарты Wave2",
						category: "therapy",
						specialty: "therapist",
						priceKopecks: 500000n,
						basePriceKopecks: 500000n,
						materialsCostKopecks: 0n,
						labCostKopecks: 0n,
						salaryPriceKopecks: null,
						durationMinutes: 45,
						isActive: true,
					},
					{
						id: SVC_BOM_FALLBACK,
						organizationId: ORG_A,
						code: "B248-BOM-FB",
						title: "Услуга техкарты Fallback",
						category: "therapy",
						specialty: "therapist",
						priceKopecks: 300000n,
						basePriceKopecks: 300000n,
						materialsCostKopecks: 0n,
						labCostKopecks: 0n,
						salaryPriceKopecks: null,
						durationMinutes: 30,
						isActive: true,
					},
				])
				.returning();
			assert.ok(svcValid);
			baseServiceRow = svcValid;

			await tx.insert(schema.procedureTechCards).values({
				id: TECH_CARD_A,
				organizationId: ORG_A,
				serviceId: SVC_BOM,
				serviceCode: "B248-BOM",
				title: "Техкарта B248",
				status: "active",
			});
			await tx.insert(schema.procedureTechCardItems).values({
				techCardId: TECH_CARD_A,
				inventoryItemId: INV_VALID,
				quantity: "1",
				unit: "шт",
			});

			const createdRec = await createPatientReclamationInDb(
				ORG_A,
				PAT_A,
				{
					complicationDetails: "Проверка безопасного расчёта возврата",
					proposedAction: "Повторный осмотр",
					doctorId: USER_A,
				},
				tx,
			);
			reclamationIdA = createdRec.id;

			await incrementDailySmsQuota(ORG_A, tx, 12550, FIXED_NOW);
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("1. inventoryQuery.serializeInventoryItem: preserves null/0/±MAX_SAFE, rejects overflow & non-finite, isolates FORCE RLS", async () => {
		const valid = serializeInventoryItem(baseInventoryRow);
		assert.equal(valid.pricePerUnitKopecks, 150050);
		assert.equal(valid.unitCostKopecks, 75025);

		const zeroRow = serializeInventoryItem(
			cloneWithPatch(baseInventoryRow, {
				pricePerUnitKopecks: 0n,
				unitCostKopecks: 0n,
			}),
		);
		assert.equal(zeroRow.pricePerUnitKopecks, 0);
		assert.equal(zeroRow.unitCostKopecks, 0);

		const nullRow = serializeInventoryItem(
			cloneWithPatch(baseInventoryRow, {
				pricePerUnitKopecks: null,
				unitCostKopecks: undefined,
			}),
		);
		assert.equal(nullRow.pricePerUnitKopecks, null);
		assert.equal(nullRow.unitCostKopecks, null);

		const maxRow = serializeInventoryItem(
			cloneWithPatch(baseInventoryRow, {
				pricePerUnitKopecks: MAX_SAFE,
				unitCostKopecks: MIN_SAFE,
			}),
		);
		assert.equal(maxRow.pricePerUnitKopecks, Number.MAX_SAFE_INTEGER);
		assert.equal(maxRow.unitCostKopecks, Number.MIN_SAFE_INTEGER);

		assert.throws(
			() =>
				serializeInventoryItem(
					cloneWithPatch(baseInventoryRow, { pricePerUnitKopecks: OVERFLOW_POS }),
				),
			RangeError,
		);
		assert.throws(
			() =>
				serializeInventoryItem(
					cloneWithPatch(baseInventoryRow, { unitCostKopecks: OVERFLOW_NEG }),
				),
			RangeError,
		);
		assert.throws(
			() =>
				serializeInventoryItem(
					cloneWithPatch(baseInventoryRow, { pricePerUnitKopecks: Number.NaN }),
				),
			RangeError,
		);
		assert.throws(
			() =>
				serializeInventoryItem(
					cloneWithPatch(baseInventoryRow, { unitCostKopecks: Number.POSITIVE_INFINITY }),
				),
			RangeError,
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: ["inventory_items"] },
			async (tx) => {
				const cross = await inventoryQuery.getInventoryItemById(ORG_A, INV_VALID, tx);
				assert.equal(cross, null);
				const own = await inventoryQuery.getInventoryItemById(ORG_B, INV_VALID, tx);
				assert.equal(own, null);
			},
		);
	});

	it("2. patientReclamationsQuery: PG18 valid/0/negative/±MAX_SAFE, RangeError on overflow, FORCE RLS isolation", async () => {
		await withFixtureTenant(ORG_A, async (tx) => {
			for (const [val, expected] of [
				[0n, 0],
				[150050n, 150050],
				[-50050n, -50050],
				[MAX_SAFE, Number.MAX_SAFE_INTEGER],
				[MIN_SAFE, Number.MIN_SAFE_INTEGER],
			] as const) {
				await tx
					.update(schema.patientReclamations)
					.set({ refundApprovedKopecks: val })
					.where(
						and(
							eq(schema.patientReclamations.organizationId, ORG_A),
							eq(schema.patientReclamations.id, reclamationIdA),
						),
					);
				const list = await getPatientReclamationsFromDb(ORG_A, PAT_A, tx);
				assert.equal(list.length, 1);
				assert.equal(list[0]?.refundApprovedKopecks, expected);
			}

			for (const badVal of [OVERFLOW_POS, OVERFLOW_NEG]) {
				await tx
					.update(schema.patientReclamations)
					.set({ refundApprovedKopecks: badVal })
					.where(
						and(
							eq(schema.patientReclamations.organizationId, ORG_A),
							eq(schema.patientReclamations.id, reclamationIdA),
						),
					);
				await assert.rejects(
					() => getPatientReclamationsFromDb(ORG_A, PAT_A, tx),
					RangeError,
				);
			}

			await tx
				.update(schema.patientReclamations)
				.set({ refundApprovedKopecks: 150050n })
				.where(
					and(
						eq(schema.patientReclamations.organizationId, ORG_A),
						eq(schema.patientReclamations.id, reclamationIdA),
					),
				);
		});

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: ["patient_reclamations"] },
			async (tx) => {
				const cross = await getPatientReclamationsFromDb(ORG_A, PAT_A, tx);
				assert.deepEqual(cross, []);
			},
		);
	});

	it("3. pricelistBomQueries: PG18 valid & fallback chains, ±MAX_SAFE, RangeError on overflow (read+upsert), FORCE RLS", async () => {
		await withFixtureTenant(ORG_A, async (tx) => {
			const bom = await getServiceBomFromDb(ORG_A, SVC_BOM, tx);
			assert.ok(bom);
			assert.equal(bom.items[0]?.costRub, 1500.5);
			assert.equal(bom.totalMaterialsCostRub, 1500.5);

			const bomFb = await upsertServiceBomInDb(
				ORG_A,
				SVC_BOM_FALLBACK,
				{
					title: "Техкарта Fallback",
					items: [
						{ inventoryItemId: INV_FALLBACK_UNIT, quantity: 1 },
						{ inventoryItemId: INV_FALLBACK_RUB, quantity: 1 },
					],
				},
				tx,
			);
			assert.equal(bomFb.items[0]?.costRub, 250);
			assert.equal(bomFb.items[1]?.costRub, 125.5);
			assert.equal(bomFb.totalMaterialsCostRub, 375.5);

			await tx
				.update(schema.inventoryItems)
				.set({ pricePerUnitKopecks: MAX_SAFE })
				.where(
					and(
						eq(schema.inventoryItems.organizationId, ORG_A),
						eq(schema.inventoryItems.id, INV_VALID),
					),
				);
			const bomMax = await getServiceBomFromDb(ORG_A, SVC_BOM, tx);
			assert.equal(bomMax?.items[0]?.costRub, Number.MAX_SAFE_INTEGER / 100);

			for (const badVal of [OVERFLOW_POS, OVERFLOW_NEG]) {
				await tx
					.update(schema.inventoryItems)
					.set({ pricePerUnitKopecks: badVal })
					.where(
						and(
							eq(schema.inventoryItems.organizationId, ORG_A),
							eq(schema.inventoryItems.id, INV_VALID),
						),
					);
				await assert.rejects(() => getServiceBomFromDb(ORG_A, SVC_BOM, tx), RangeError);
				await assert.rejects(
					() =>
						upsertServiceBomInDb(
							ORG_A,
							SVC_BOM,
							{ items: [{ inventoryItemId: INV_VALID, quantity: 1 }] },
							tx,
						),
					RangeError,
				);
			}

			await tx
				.update(schema.inventoryItems)
				.set({ pricePerUnitKopecks: 0n, unitCostKopecks: OVERFLOW_POS })
				.where(
					and(
						eq(schema.inventoryItems.organizationId, ORG_A),
						eq(schema.inventoryItems.id, INV_VALID),
					),
				);
			await assert.rejects(() => getServiceBomFromDb(ORG_A, SVC_BOM, tx), RangeError);

			await tx
				.update(schema.inventoryItems)
				.set({ pricePerUnitKopecks: 150050n, unitCostKopecks: 75025n })
				.where(
					and(
						eq(schema.inventoryItems.organizationId, ORG_A),
						eq(schema.inventoryItems.id, INV_VALID),
					),
				);
		});

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_B,
				selectTables: [
					"service_catalog_items",
					"procedure_tech_cards",
					"procedure_tech_card_items",
					"inventory_items",
				],
			},
			async (tx) => {
				const cross = await getServiceBomFromDb(ORG_A, SVC_BOM, tx);
				assert.equal(cross, null);
			},
		);
	});

	it("4. pricelistReadQueries: preserves null/0/MAX_SAFE salaryPriceKopecks, rejects overflow on all kopecks cols, FORCE RLS", async () => {
		const validProj = projectServiceCatalogRows([baseServiceRow]);
		assert.equal(validProj.items.length, 1);
		assert.equal(validProj.items[0]?.salaryPriceKopecks, 50000);
		assert.equal(validProj.items[0]?.basePriceKopecks, 200050);
		assert.equal(validProj.items[0]?.materialsCostKopecks, 30000);
		assert.equal(validProj.items[0]?.labCostKopecks, 10000);

		const nullSalaryProj = projectServiceCatalogRows([
			cloneWithPatch(baseServiceRow, { salaryPriceKopecks: null }),
		]);
		assert.equal(nullSalaryProj.items[0]?.salaryPriceKopecks, null);

		const zeroSalaryProj = projectServiceCatalogRows([
			cloneWithPatch(baseServiceRow, { salaryPriceKopecks: 0n }),
		]);
		assert.equal(zeroSalaryProj.items[0]?.salaryPriceKopecks, 0);

		const maxSalaryProj = projectServiceCatalogRows([
			cloneWithPatch(baseServiceRow, { salaryPriceKopecks: MAX_SAFE }),
		]);
		assert.equal(maxSalaryProj.items[0]?.salaryPriceKopecks, Number.MAX_SAFE_INTEGER);

		const maxSafeRubBoundary = 9_007_199_254_740_900n;
		const maxPriceProj = projectServiceCatalogRows([
			cloneWithPatch(baseServiceRow, {
				priceKopecks: maxSafeRubBoundary,
				basePriceKopecks: maxSafeRubBoundary,
				materialsCostKopecks: MAX_SAFE,
				labCostKopecks: MAX_SAFE,
			}),
		]);
		assert.equal(maxPriceProj.items[0]?.basePriceKopecks, Number(maxSafeRubBoundary));
		assert.equal(maxPriceProj.items[0]?.materialsCostKopecks, Number.MAX_SAFE_INTEGER);
		assert.equal(maxPriceProj.items[0]?.labCostKopecks, Number.MAX_SAFE_INTEGER);

		for (const col of [
			"salaryPriceKopecks",
			"basePriceKopecks",
			"priceKopecks",
			"materialsCostKopecks",
			"labCostKopecks",
		] as const) {
			assert.throws(
				() =>
					projectServiceCatalogRows([
						cloneWithPatch(baseServiceRow, { [col]: OVERFLOW_POS }),
					]),
				RangeError,
				`Expected RangeError for ${col} = OVERFLOW_POS`,
			);
			assert.throws(
				() =>
					projectServiceCatalogRows([
						cloneWithPatch(baseServiceRow, { [col]: OVERFLOW_NEG }),
					]),
				RangeError,
				`Expected RangeError for ${col} = OVERFLOW_NEG`,
			);
		}

		assert.throws(
			() =>
				projectServiceCatalogRows([
					cloneWithPatch(baseServiceRow, { salaryPriceKopecks: Number.NaN }),
				]),
			RangeError,
		);
		assert.throws(
			() =>
				projectServiceCatalogRows([
					cloneWithPatch(baseServiceRow, { basePriceKopecks: OVERFLOW_POS.toString() }),
				]),
			RangeError,
		);

		const emptyStrRejected = projectServiceCatalogRows([
			cloneWithPatch(baseServiceRow, { basePriceKopecks: "", priceKopecks: "" }),
		]);
		assert.equal(emptyStrRejected.items.length, 0);
		assert.equal(emptyStrRejected.rejected.length, 1);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: ["service_catalog_items"] },
			async (tx) => {
				const cross = await getSingleServiceCatalogItemFromDb(ORG_A, SVC_VALID, tx);
				assert.equal(cross, null);
			},
		);
	});

	it("5. uisSmsChatQuotasQuery: PG18 valid/0/MAX_SAFE, RangeError on overflow (get+lock), FORCE RLS isolation", async () => {
		await withFixtureTenant(ORG_A, async (tx) => {
			const qValid = await getDailySmsQuota(ORG_A, tx, FIXED_NOW);
			assert.equal(qValid.smsSentCount, 1);
			assert.equal(qValid.costKopecks, 12550);
			assert.equal(qValid.costRub, 125.5);

			for (const [val, expected] of [
				[0n, 0],
				[MAX_SAFE, Number.MAX_SAFE_INTEGER],
			] as const) {
				await tx
					.update(schema.uisSmsChatQuotas)
					.set({ costKopecks: val })
					.where(eq(schema.uisSmsChatQuotas.organizationId, ORG_A));
				const q = await getDailySmsQuota(ORG_A, tx, FIXED_NOW);
				assert.equal(q.costKopecks, expected);
				const locked = await ensureAndLockDailySmsQuota(ORG_A, tx, FIXED_NOW);
				assert.equal(locked.costKopecks, expected);
			}

			for (const badVal of [OVERFLOW_POS, OVERFLOW_NEG]) {
				await tx
					.update(schema.uisSmsChatQuotas)
					.set({ costKopecks: badVal })
					.where(eq(schema.uisSmsChatQuotas.organizationId, ORG_A));
				await assert.rejects(() => getDailySmsQuota(ORG_A, tx, FIXED_NOW), RangeError);
				await assert.rejects(
					() => ensureAndLockDailySmsQuota(ORG_A, tx, FIXED_NOW),
					RangeError,
				);
			}

			await tx
				.update(schema.uisSmsChatQuotas)
				.set({ costKopecks: 12550n })
				.where(eq(schema.uisSmsChatQuotas.organizationId, ORG_A));
		});

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: ["clinics", "uis_sms_chat_quotas"] },
			async (tx) => {
				const cross = await getDailySmsQuota(ORG_A, tx, FIXED_NOW);
				assert.equal(cross.smsSentCount, 0);
				assert.equal(cross.costKopecks, 0);
			},
		);
	});
});
