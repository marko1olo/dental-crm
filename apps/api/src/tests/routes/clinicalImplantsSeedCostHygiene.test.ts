import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq, sql } from "drizzle-orm";
import { inventoryItems, organizations, patients, users, visits } from "../../db/schema.js";
import { deductConsumables } from "../../routes/clinicalImplants/deductConsumables.js";
import {
	deductImplantScrew,
	resolveInventoryItemUnitCostKopecks,
} from "../../routes/clinicalImplants/deductImplantScrew.js";
import { CANONICAL_BIOMATERIAL_SEEDS } from "../../routes/clinicalImplants/implantBiomaterialSeeds.js";
import { CANONICAL_KOREAN_IMPLANT_SEEDS } from "../../routes/clinicalImplants/implantScrewSeedsKorean.js";
import { CANONICAL_PREMIUM_IMPLANT_SEEDS } from "../../routes/clinicalImplants/implantScrewSeedsPremium.js";
import { CANONICAL_IMPLANT_WAREHOUSE_SEEDS } from "../../routes/clinicalImplants/implantWarehouseSeeds.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const FIXTURE = "clinicalImplantsSeedCostHygiene";
const ORG_ID = fixtureUuid(FIXTURE, 1);
const STAFF_ID = fixtureUuid(FIXTURE, 10);
const PATIENT_ID = fixtureUuid(FIXTURE, 20);
const VISIT_ID = fixtureUuid(FIXTURE, 30);
const IMPLANT_ZERO_COST_ID = fixtureUuid(FIXTURE, 40);
const IMPLANT_BAD_LEGACY_ID = fixtureUuid(FIXTURE, 41);

describe("clinicalImplants cost hygiene & seed honesty", () => {
	let dbAvailable = true;

	before(async () => {
		try {
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx.execute(sql`SELECT 1`);
			});
		} catch (err) {
			if (isDatabaseUnavailable(err)) {
				dbAvailable = false;
				return;
			}
			throw err;
		}
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Тестовая клиника имплантологии",
					email: "implant_hygiene@test.local",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: STAFF_ID,
					organizationId: ORG_ID,
					email: "doc_implant_hygiene@test.local",
					fullName: "Др. Проверяев И. И.",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Проверка",
					birthDate: "1990-01-01",
				})
				.onConflictDoNothing();
			await tx
				.insert(visits)
				.values({
					id: VISIT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					status: "draft",
				})
				.onConflictDoNothing();
			await tx.insert(inventoryItems).values([
				{
					id: IMPLANT_ZERO_COST_ID,
					organizationId: ORG_ID,
					name: "Имплантат Пользовательский Ø4.0x10мм",
					category: "Имплантология",
					unit: "шт.",
					stockQuantity: "2.000",
					currentQty: "2.000",
					unitCostKopecks: 0n,
					pricePerUnitKopecks: 0n,
					pricePerUnit: null,
				},
				{
					id: IMPLANT_BAD_LEGACY_ID,
					organizationId: ORG_ID,
					name: "Имплантат Отрицательная Цена Ø4.0x10мм",
					category: "Имплантология",
					unit: "шт.",
					stockQuantity: "2.000",
					currentQty: "2.000",
					unitCostKopecks: 0n,
					pricePerUnitKopecks: 0n,
					pricePerUnit: "-50.00",
				},
			]);
		});
	});

	after(async () => {
		if (dbAvailable) {
			await purgeFixtureOrganizations([ORG_ID]);
		}
	});

	it("1. seeds contain zero hardcoded unitCostRub/pricePerUnit and zero non-zero fake kopecks", () => {
		const groups = [
			CANONICAL_BIOMATERIAL_SEEDS,
			CANONICAL_KOREAN_IMPLANT_SEEDS,
			CANONICAL_PREMIUM_IMPLANT_SEEDS,
			CANONICAL_IMPLANT_WAREHOUSE_SEEDS,
		];
		for (const group of groups) {
			assert.ok(group.length > 0);
			for (const seed of group) {
				assert.equal("unitCostRub" in seed, false);
				assert.equal("pricePerUnit" in seed, false);
				assert.equal(seed.unitCostKopecks, 0n);
				assert.equal(seed.pricePerUnitKopecks, 0n);
			}
		}
	});

	it("2. resolveInventoryItemUnitCostKopecks prefers exact kopecks and rejects corrupted/negative prices", () => {
		assert.equal(resolveInventoryItemUnitCostKopecks({ unitCostKopecks: 1450000n, pricePerUnitKopecks: 999n }), 1450000n);
		assert.equal(resolveInventoryItemUnitCostKopecks({ unitCostKopecks: 0n, pricePerUnitKopecks: 820000n }), 820000n);
		assert.equal(resolveInventoryItemUnitCostKopecks({ unitCostKopecks: 0n, pricePerUnitKopecks: 0n, pricePerUnit: "12500.50" }), 1250050n);
		assert.equal(resolveInventoryItemUnitCostKopecks({ unitCostKopecks: 0n, pricePerUnitKopecks: 0n, pricePerUnit: null }), 0n);
		assert.throws(
			() => resolveInventoryItemUnitCostKopecks({ unitCostKopecks: -1n }),
			(err: unknown) => err instanceof Error && err.message.includes("INVALID_INVENTORY_PRICE"),
		);
		assert.throws(
			() => resolveInventoryItemUnitCostKopecks({ unitCostKopecks: 12.5 }),
			(err: unknown) => err instanceof Error && err.message.includes("INVALID_INVENTORY_PRICE"),
		);
		assert.throws(
			() => resolveInventoryItemUnitCostKopecks({ unitCostKopecks: 0n, pricePerUnitKopecks: 0n, pricePerUnit: "invalid" }),
			(err: unknown) => err instanceof Error && err.message.includes("INVALID_INVENTORY_PRICE"),
		);
	});

	it("3. non-demo deductImplantScrew and deductConsumables reject missing stock instead of inventing cards", async () => {
		assert.ok(dbAvailable, "PostgreSQL 18 required");
		const prevNodeEnv = process.env.NODE_ENV;
		const prevDemo = process.env.DENTE_DEMO_MODE;
		const prevShowcase = process.env.DENTE_DEMO_SHOWCASE;
		const prevAllow = process.env.DENTE_ALLOW_DEMO_LOGIN;
		process.env.NODE_ENV = "production";
		delete process.env.DENTE_DEMO_MODE;
		delete process.env.DENTE_DEMO_SHOWCASE;
		delete process.env.DENTE_ALLOW_DEMO_LOGIN;
		try {
			await withFixtureTenant(ORG_ID, async (tx) => {
				await assert.rejects(
					() =>
						deductImplantScrew(tx, ORG_ID, STAFF_ID, {
							patientId: PATIENT_ID,
							visitId: VISIT_ID,
							toothNumberFdi: 46,
							implantBrand: "unknown_brand",
							implantDiameterMm: 4.0,
							implantLengthMm: 10.0,
							isGuidedSurgery: false,
							finalInsertionTorqueNcm: 35,
							corticalTapUsed: false,
							underdrillingUsed: false,
							torqueCurveSamples: [],
						}),
					(err: unknown) =>
						err instanceof Error &&
						err.message.includes("IMPLANT_NOT_IN_STOCK") &&
						(err as { statusCode?: number }).statusCode === 422,
				);

				await assert.rejects(
					() =>
						deductConsumables(tx, ORG_ID, STAFF_ID, {
							patientId: PATIENT_ID,
							visitId: VISIT_ID,
							toothNumberFdi: 46,
							implantBrand: "unknown_brand",
							implantDiameterMm: 4.0,
							implantLengthMm: 10.0,
							isGuidedSurgery: false,
							finalInsertionTorqueNcm: 35,
							corticalTapUsed: false,
							underdrillingUsed: false,
							torqueCurveSamples: [],
							boneGraftMaterial: "Несуществующий графт 999",
						}),
					(err: unknown) =>
						err instanceof Error &&
						err.message.includes("MATERIAL_NOT_IN_STOCK") &&
						(err as { statusCode?: number }).statusCode === 422,
				);
			});
		} finally {
			if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = prevNodeEnv;
			if (prevDemo === undefined) delete process.env.DENTE_DEMO_MODE;
			else process.env.DENTE_DEMO_MODE = prevDemo;
			if (prevShowcase === undefined) delete process.env.DENTE_DEMO_SHOWCASE;
			else process.env.DENTE_DEMO_SHOWCASE = prevShowcase;
			if (prevAllow === undefined) delete process.env.DENTE_ALLOW_DEMO_LOGIN;
			else process.env.DENTE_ALLOW_DEMO_LOGIN = prevAllow;
		}
	});

	it("4. demo fallback never fabricates Osstem/Straumann cost, and real item with corrupted legacy price throws 422", async () => {
		assert.ok(dbAvailable, "PostgreSQL 18 required");
		const prevNodeEnv = process.env.NODE_ENV;
		const prevDemo = process.env.DENTE_DEMO_MODE;
		const prevShowcase = process.env.DENTE_DEMO_SHOWCASE;
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEMO_MODE = "1";
		process.env.DENTE_DEMO_SHOWCASE = "1";
		try {
			await withFixtureTenant(ORG_ID, async (tx) => {
				// Negative case: even with DENTE_DEMO_SHOWCASE=1, a non-demo orgId MUST reject missing stock with 422
				await assert.rejects(
					() =>
						deductImplantScrew(tx, ORG_ID, STAFF_ID, {
							patientId: PATIENT_ID,
							visitId: VISIT_ID,
							toothNumberFdi: 46,
							implantBrand: "custom_unlisted",
							implantDiameterMm: 4.2,
							implantLengthMm: 11.0,
							isGuidedSurgery: false,
							finalInsertionTorqueNcm: 35,
							corticalTapUsed: false,
							underdrillingUsed: false,
							torqueCurveSamples: [],
						}),
					(err: unknown) =>
						err instanceof Error &&
						err.message.includes("IMPLANT_NOT_IN_STOCK") &&
						(err as { statusCode?: number }).statusCode === 422,
				);
				await assert.rejects(
					() =>
						deductConsumables(tx, ORG_ID, STAFF_ID, {
							patientId: PATIENT_ID,
							visitId: VISIT_ID,
							toothNumberFdi: 46,
							implantBrand: "custom_unlisted",
							implantDiameterMm: 4.2,
							implantLengthMm: 11.0,
							isGuidedSurgery: false,
							finalInsertionTorqueNcm: 35,
							corticalTapUsed: false,
							underdrillingUsed: false,
							torqueCurveSamples: [],
							boneGraftMaterial: "Не-демо графт при включенном showcase",
						}),
					(err: unknown) =>
						err instanceof Error &&
						err.message.includes("MATERIAL_NOT_IN_STOCK") &&
						(err as { statusCode?: number }).statusCode === 422,
				);

				const existingZero = await deductImplantScrew(tx, ORG_ID, STAFF_ID, {
					patientId: PATIENT_ID,
					visitId: VISIT_ID,
					toothNumberFdi: 37,
					implantBrand: "custom_unlisted",
					inventoryItemId: IMPLANT_ZERO_COST_ID,
					implantDiameterMm: 4.0,
					implantLengthMm: 10.0,
					isGuidedSurgery: false,
					finalInsertionTorqueNcm: 35,
					corticalTapUsed: false,
					underdrillingUsed: false,
					torqueCurveSamples: [],
				});
				assert.equal(existingZero.implantUnitCostKopecksBigInt, 0n);

				await assert.rejects(
					() =>
						deductImplantScrew(tx, ORG_ID, STAFF_ID, {
							patientId: PATIENT_ID,
							visitId: VISIT_ID,
							toothNumberFdi: 38,
							implantBrand: "custom_unlisted",
							inventoryItemId: IMPLANT_BAD_LEGACY_ID,
							implantDiameterMm: 4.0,
							implantLengthMm: 10.0,
							isGuidedSurgery: false,
							finalInsertionTorqueNcm: 35,
							corticalTapUsed: false,
							underdrillingUsed: false,
							torqueCurveSamples: [],
						}),
					(err: unknown) =>
						err instanceof Error &&
						err.message.includes("INVALID_INVENTORY_PRICE") &&
						(err as { statusCode?: number }).statusCode === 422,
				);
			});

			// Positive demo-org case: strictly inside DEMO_SHOWCASE_ORG_ID with showcase enabled
			const { DEMO_SHOWCASE_ORG_ID } = await import("@dental/shared");
			const demoStaffId = fixtureUuid(FIXTURE, 91);
			const demoPatientId = fixtureUuid(FIXTURE, 92);
			const demoVisitId = fixtureUuid(FIXTURE, 93);
			let createdDemoImplantId = "";
			let createdDemoGraftName = "";
			await withFixtureTenant(DEMO_SHOWCASE_ORG_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: DEMO_SHOWCASE_ORG_ID, name: "Demo Showcase Org" })
					.onConflictDoNothing();
				await tx
					.insert(users)
					.values({
						id: demoStaffId,
						organizationId: DEMO_SHOWCASE_ORG_ID,
						fullName: "Демо Хирург",
						role: "doctor",
						isActive: true,
					})
					.onConflictDoNothing();
				await tx
					.insert(patients)
					.values({
						id: demoPatientId,
						organizationId: DEMO_SHOWCASE_ORG_ID,
						fullName: "Демо Пациент",
						birthDate: "1990-01-01",
					})
					.onConflictDoNothing();
				await tx
					.insert(visits)
					.values({
						id: demoVisitId,
						organizationId: DEMO_SHOWCASE_ORG_ID,
						patientId: demoPatientId,
						status: "draft",
					})
					.onConflictDoNothing();
				const demoCreated = await deductImplantScrew(tx, DEMO_SHOWCASE_ORG_ID, demoStaffId, {
					patientId: demoPatientId,
					visitId: demoVisitId,
					toothNumberFdi: 36,
					implantBrand: "custom_unlisted",
					implantDiameterMm: 4.2,
					implantLengthMm: 11.0,
					isGuidedSurgery: false,
					finalInsertionTorqueNcm: 35,
					corticalTapUsed: false,
					underdrillingUsed: false,
					torqueCurveSamples: [],
				});
				createdDemoImplantId = demoCreated.invItem.id;
				assert.equal(demoCreated.implantUnitCostKopecksBigInt, 0n);
				assert.equal(demoCreated.invItem.pricePerUnit, null);
				assert.equal(demoCreated.invItem.unitCostKopecks, 0n);

				const [row] = await tx
					.select({
						unitCostKopecks: inventoryItems.unitCostKopecks,
						criticalThreshold: inventoryItems.criticalThreshold,
						minQty: inventoryItems.minQty,
					})
					.from(inventoryItems)
					.where(eq(inventoryItems.id, createdDemoImplantId))
					.limit(1);
				assert.equal(row?.unitCostKopecks, 0n);
				assert.equal(row?.criticalThreshold, null, "Demo auto-created implant must not invent criticalThreshold");
				assert.equal(Number(row?.minQty), 0, "Demo auto-created implant must keep minQty at 0");

				const demoConsumableRes = await deductConsumables(tx, DEMO_SHOWCASE_ORG_ID, demoStaffId, {
					patientId: demoPatientId,
					visitId: demoVisitId,
					toothNumberFdi: 36,
					implantBrand: "custom_unlisted",
					implantDiameterMm: 4.2,
					implantLengthMm: 11.0,
					isGuidedSurgery: false,
					finalInsertionTorqueNcm: 35,
					corticalTapUsed: false,
					underdrillingUsed: false,
					torqueCurveSamples: [],
					boneGraftMaterial: "Демо-графт для проверки null порога",
				});
				createdDemoGraftName = demoConsumableRes.deductedMaterials[0]?.name ?? "";
				assert.ok(createdDemoGraftName, "Demo consumable deduction must create and return material name");
				const [demoGraftRow] = await tx
					.select({
						criticalThreshold: inventoryItems.criticalThreshold,
						minQty: inventoryItems.minQty,
					})
					.from(inventoryItems)
					.where(
						sql`${inventoryItems.organizationId} = ${DEMO_SHOWCASE_ORG_ID}::uuid AND ${inventoryItems.name} = ${createdDemoGraftName}`,
					)
					.limit(1);
				assert.ok(demoGraftRow, "Demo consumable card must be auto-created");
				assert.equal(demoGraftRow.criticalThreshold, null, "Demo auto-created consumable must not invent criticalThreshold");
				assert.equal(Number(demoGraftRow.minQty), 0, "Demo auto-created consumable must keep minQty at 0");

				// Roll back synthetic demo rows so shared DEMO_SHOWCASE_ORG_ID stays clean
				await tx.delete(visits).where(eq(visits.id, demoVisitId));
				await tx.delete(patients).where(eq(patients.id, demoPatientId));
				await tx.delete(users).where(eq(users.id, demoStaffId));
				await tx.delete(inventoryItems).where(eq(inventoryItems.id, createdDemoImplantId));
				await tx
					.delete(inventoryItems)
					.where(
						sql`${inventoryItems.organizationId} = ${DEMO_SHOWCASE_ORG_ID}::uuid AND ${inventoryItems.name} = ${createdDemoGraftName}`,
					);
			});
		} finally {
			if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = prevNodeEnv;
			if (prevDemo === undefined) delete process.env.DENTE_DEMO_MODE;
			else process.env.DENTE_DEMO_MODE = prevDemo;
			if (prevShowcase === undefined) delete process.env.DENTE_DEMO_SHOWCASE;
			else process.env.DENTE_DEMO_SHOWCASE = prevShowcase;
		}
	});
});
