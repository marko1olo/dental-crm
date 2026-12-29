import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { eq } from "drizzle-orm";
import { organizations, serviceCatalogItems } from "../../db/schema.js";
import {
	type CatalogCodeQueryExecutor,
	loadCatalogCodesByPriceId,
	serializeTreatmentPlan,
} from "../../routes/odontogram/planHelpers.js";
import type { TreatmentPlanItemRow, TreatmentPlanRow } from "../../routes/odontogram/types.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

describe("planHelpers.serializeTreatmentPlan kopecks contract", () => {
	const now = new Date("2026-12-21T22:30:00.000Z");
	const makePlan = (): TreatmentPlanRow => ({
		id: "01940000-0000-7000-8000-000000000001",
		organizationId: "01940000-0000-7000-8000-000000000002",
		patientId: "01940000-0000-7000-8000-000000000003",
		doctorId: null,
		name: "План терапии",
		title: "План терапии",
		diagnosisIcd10: "K02.1",
		diagnosisTitle: "Кариес дентина",
		status: "Draft",
		totalPrice: "1000.00",
		totalPriceKopecks: 100_000n,
		patientSignature: null,
		planGroupId: null,
		groupName: null,
		isAlternative: false,
		alternativeTier: null,
		alternativeStatus: "proposed",
		declinedReason: null,
		activePriceFreezeTokenId: null,
		priceFreezePolicy: "standard_30_days",
		priceFrozenUntil: null,
		discountMode: "plan_fixed",
		planDiscountPercent: 0,
		planDiscountKopecks: 12_345n,
		isSynced: false,
		version: 1,
		isInstallment: false,
		installmentMonths: null,
		downPaymentKopecks: null,
		monthlyPaymentKopecks: null,
		curatorId: null,
		curatorName: null,
		curatorFunnelStage: null,
		curatorNextContactDate: null,
		curatorNotes: null,
		approvedAt: null,
		createdAt: now,
		updatedAt: now,
	});

	const makeItem = (id: string, priceId: string): TreatmentPlanItemRow => ({
		id,
		organizationId: "01940000-0000-7000-8000-000000000002",
		planId: "01940000-0000-7000-8000-000000000001",
		stageId: null,
		toothNumber: 16,
		priceId,
		name: "Восстановление зуба пломбой",
		quantity: 1,
		price: "6500.00",
		discount: "0.00",
		priceKopecks: 650_000n,
		discountKopecks: 0n,
		phase: 1,
		isBundle: false,
		commissionAmount: "0.00",
		commissionKopecks: 0n,
		doctorId: null,
		createdAt: now,
	});

	test("exposes exact planDiscountKopecks and derives planDiscountRub via kopecksToRubles", () => {
		const serialized = serializeTreatmentPlan(makePlan(), []);
		assert.equal(serialized.planDiscountKopecks, 12_345);
		assert.equal(serialized.planDiscountRub, 123.45);
	});

	test("maps UUID priceId to real catalog serviceCode/code804n in a single batched query and omits missing services without fabrication", async () => {
		const uuidMatched = "01945000-0000-7000-8000-000000000111";
		const uuidMissing = "01945000-0000-7000-8000-000000000999";
		const codeMatched = "srv-caries-1";
		let queryCount = 0;

		const fakeExec: CatalogCodeQueryExecutor = {
			select: () => ({
				from: () => ({
					where: async () => {
						queryCount += 1;
						return [
							{
								id: uuidMatched,
								code: "A16.07.002.010",
								order804nCode: "A16.07.002.010",
								isActive: true,
							},
							{
								id: "01945000-0000-7000-8000-000000000222",
								code: "SRV-CARIES-1",
								order804nCode: "OLD-CODE",
								isActive: false,
							},
							{
								id: "01945000-0000-7000-8000-000000000333",
								code: "SRV-CARIES-1",
								order804nCode: "A16.07.002",
								isActive: true,
							},
						];
					},
				}),
			}),
		};

		const emptyMap = await loadCatalogCodesByPriceId(
			fakeExec,
			"01940000-0000-7000-8000-000000000002",
			[],
		);
		assert.equal(emptyMap.size, 0);
		assert.equal(queryCount, 0);

		const items: TreatmentPlanItemRow[] = [
			makeItem("01945000-0000-7000-8000-000000001001", `${uuidMatched}::Пломба`),
			makeItem("01945000-0000-7000-8000-000000001002", codeMatched),
			makeItem("01945000-0000-7000-8000-000000001003", uuidMissing),
		];
		const catalogMap = await loadCatalogCodesByPriceId(
			fakeExec,
			"01940000-0000-7000-8000-000000000002",
			items,
		);
		assert.equal(queryCount, 1, "Must execute exactly 1 batched catalog query (no N+1)");

		const serialized = serializeTreatmentPlan(
			makePlan(),
			items,
			undefined,
			undefined,
			undefined,
			undefined,
			catalogMap,
		);
		assert.equal(serialized.items[0]?.priceId, uuidMatched);
		assert.equal(serialized.items[0]?.serviceCode, "A16.07.002.010");
		assert.equal(serialized.items[0]?.code804n, "A16.07.002.010");

		assert.equal(serialized.items[1]?.serviceCode, "SRV-CARIES-1");
		assert.equal(serialized.items[1]?.code804n, "A16.07.002", "Active catalog row must win over inactive duplicate code");

		assert.equal(serialized.items[2]?.priceId, uuidMissing);
		assert.equal(serialized.items[2]?.serviceCode, undefined, "Missing catalog service must not fabricate serviceCode");
		assert.equal(serialized.items[2]?.code804n, undefined, "Missing catalog service must not fabricate code804n");
	});

	test("resolves order804nCode case-insensitively with deterministic rank priority over inactive and secondary collisions", async () => {
		const orgId = "01940000-0000-7000-8000-000000000002";
		const rows = [
			{
				id: "01945000-0000-7000-8000-000000000401",
				code: "HYG-OLD-ORDER",
				order804nCode: " a16.07.020 ",
				isActive: false,
			},
			{
				id: "01945000-0000-7000-8000-000000000402",
				code: "A16.07.020",
				order804nCode: "OLD-PRIMARY",
				isActive: false,
			},
			{
				id: "01945000-0000-7000-8000-000000000403",
				code: "HYG-ACTIVE-ALIAS",
				order804nCode: " a16.07.020 ",
				isActive: true,
			},
			{
				id: "01945000-0000-7000-8000-000000000404",
				code: "A16.07.020",
				order804nCode: "A16.07.020",
				isActive: true,
			},
			{
				id: "01945000-0000-7000-8000-000000000405",
				code: "HYG-ORDER-ONLY",
				order804nCode: "  a16.07.051  ",
				isActive: true,
			},
			{
				id: "01945000-0000-7000-8000-000000000406",
				code: "BLANK-ORDER",
				order804nCode: "   ",
				isActive: true,
			},
		];

		for (const orderedRows of [rows, [...rows].reverse()]) {
			const exec: CatalogCodeQueryExecutor = {
				select: () => ({
					from: () => ({
						where: async () => orderedRows,
					}),
				}),
			};
			const map = await loadCatalogCodesByPriceId(exec, orgId, [
				{ priceId: " a16.07.020 " },
				{ priceId: "a16.07.051" },
				{ priceId: "   " },
			]);
			assert.equal(map.get("A16.07.020")?.serviceCode, "A16.07.020", "Active primary code must outrank active order804nCode alias");
			assert.equal(map.get("A16.07.020")?.code804n, "A16.07.020");
			assert.equal(map.get("A16.07.051")?.serviceCode, "HYG-ORDER-ONLY");
			assert.equal(map.get("A16.07.051")?.code804n, "a16.07.051");
			assert.equal(map.has(""), false, "Blank order804nCode must never pollute map keys");
		}
	});

	test("PG18 FORCE RLS: loadCatalogCodesByPriceId resolves trimmed order804nCode strictly within current organization", async () => {
		const orgA = fixtureUuid("planHelpersOrder804nOrgA", 1);
		const orgB = fixtureUuid("planHelpersOrder804nOrgB", 1);
		const svcA = fixtureUuid("planHelpersOrder804nOrgA", 10);
		const svcAInactive = fixtureUuid("planHelpersOrder804nOrgA", 11);
		const svcB = fixtureUuid("planHelpersOrder804nOrgB", 10);

		const cleanup = async () => {
			for (const orgId of [orgA, orgB]) {
				await withFixtureTenant(orgId, async (tx) => {
					await tx.delete(serviceCatalogItems).where(eq(serviceCatalogItems.organizationId, orgId));
				});
			}
			await purgeFixtureOrganizations([orgA, orgB]);
		};

		await cleanup();
		try {
			await withFixtureTenant(orgA, async (tx) => {
				await tx.insert(organizations).values({ id: orgA, name: "PlanHelpers Org A" }).onConflictDoNothing();
				await tx.insert(serviceCatalogItems).values([
					{
						id: svcAInactive,
						organizationId: orgA,
						code: "CLINIC-A-OLD",
						order804nCode: " a16.07.020 ",
						title: "Старая чистка A",
						category: "hygiene",
						basePriceKopecks: 150_000n,
						priceKopecks: 150_000n,
						isActive: false,
					},
					{
						id: svcA,
						organizationId: orgA,
						code: "CLINIC-A-HYG",
						order804nCode: " a16.07.020 ",
						title: "Чистка A",
						category: "hygiene",
						basePriceKopecks: 250_000n,
						priceKopecks: 250_000n,
						isActive: true,
					},
				]);
			});
			await withFixtureTenant(orgB, async (tx) => {
				await tx.insert(organizations).values({ id: orgB, name: "PlanHelpers Org B" }).onConflictDoNothing();
				await tx.insert(serviceCatalogItems).values({
					id: svcB,
					organizationId: orgB,
					code: "A16.07.020",
					order804nCode: "A16.07.020",
					title: "Чистка чужой клиники B",
					category: "hygiene",
					basePriceKopecks: 999_000n,
					priceKopecks: 999_000n,
					isActive: true,
				});
			});

			const mapA = await withFixtureTenant(orgA, (tx) =>
				loadCatalogCodesByPriceId(tx, orgA, [{ priceId: " a16.07.020 " }]),
			);
			assert.equal(mapA.get("A16.07.020")?.serviceCode, "CLINIC-A-HYG", "Active row inside ORG_A must resolve via trimmed lowercase order804nCode without leaking ORG_B");
			assert.equal(mapA.get("A16.07.020")?.code804n, "a16.07.020");
			assert.equal(mapA.has(svcB.toLowerCase()), false, "Cross-tenant catalog row must never leak under FORCE RLS");
		} finally {
			await cleanup();
		}
	});
});
