import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
	type CatalogCodeQueryExecutor,
	loadCatalogCodesByPriceId,
	serializeTreatmentPlan,
} from "../../routes/odontogram/planHelpers.js";
import type { TreatmentPlanItemRow, TreatmentPlanRow } from "../../routes/odontogram/types.js";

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
});
