import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatKopecksToRub } from "@dental/shared";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import { labItems, serviceCatalogItems } from "../../db/schema.js";
import {
	calculateLabOrderCostAndMarkup,
	calculateLabOrderCostAndMarkupAsync,
	fetchLabPriceFromDb,
} from "../../routes/lab/ordersCrudModules/labOrderCostCalculator.js";
import { formatReferralListItem } from "../../routes/loyaltyModules/loyaltyReferralRoutes.js";
import { DEFAULT_CLINIC_TIME_ZONE } from "../../services/reports/managerReports/timezone.js";

interface CapturedSelectQuery {
	table: unknown;
	orderByArgs: readonly unknown[];
	limitCount: number | null;
}

function createFakeTenantDb(
	plan: {
		serviceRows?: ReadonlyArray<Record<string, unknown>>;
		labItemRows?: ReadonlyArray<Record<string, unknown>>;
	},
): { tx: TenantDb; captured: CapturedSelectQuery[] } {
	const captured: CapturedSelectQuery[] = [];

	const txImpl = {
		select() {
			let currentTable: unknown = null;
			const entry: CapturedSelectQuery = {
				table: null,
				orderByArgs: [],
				limitCount: null,
			};
			const chain = {
				from(table: unknown) {
					currentTable = table;
					entry.table = table;
					return chain;
				},
				where(_cond: unknown) {
					return chain;
				},
				orderBy(...args: unknown[]) {
					entry.orderByArgs = args;
					return chain;
				},
				limit(count: number) {
					entry.limitCount = count;
					captured.push(entry);
					if (currentTable === serviceCatalogItems) {
						return Promise.resolve(plan.serviceRows ?? []);
					}
					if (currentTable === labItems) {
						return Promise.resolve(plan.labItemRows ?? []);
					}
					return Promise.resolve([]);
				},
			};
			return chain;
		},
	};

	return {
		// Minimal query-builder stub exercising real Drizzle expressions inside fetchLabPriceFromDb
		tx: txImpl as TenantDb,
		captured,
	};
}

function compileOrderByClause(expr: unknown): string {
	const dialect = new PgDialect();
	return dialect.sqlToQuery(expr as SQL).sql;
}

describe("H157 Backend Red Team Fixes (Real SUT Verification)", () => {
	describe("1. formatReferralListItem separates friend qualifying payment and reward bonus", () => {
		it("shows actual reward in note instead of friend purchase amount", () => {
			const row = {
				id: "ref-1",
				refereeFullName: "Сидоров Алексей",
				status: "rewarded",
				qualifyingAmountKopecks: 2_500_000n,
				createdAt: new Date("2026-12-01T10:00:00.000Z"),
			};

			const item = formatReferralListItem(row, 100_000);

			assert.equal(item.qualifyingAmountKopecks, 2_500_000);
			assert.equal(item.qualifyingAmountRub, 25_000);
			assert.equal(item.rewardKopecks, 100_000);
			assert.equal(item.rewardRub, 1_000);
			assert.equal(item.isRewardCredited, true);
			assert.equal(item.status, "completed");
			assert.equal(item.note, `Бонус за первый визит друга (${formatKopecksToRub(100_000)})`);
			assert.ok(!item.note.includes("25"));
		});

		it("keeps qualifyingAmountKopecks as null when payment has not occurred yet", () => {
			const pendingRow = {
				id: "ref-2",
				refereeFullName: null,
				status: "registered",
				qualifyingAmountKopecks: null,
				createdAt: new Date("2026-12-02T10:00:00.000Z"),
			};

			const item = formatReferralListItem(pendingRow, 100_000);

			assert.equal(item.qualifyingAmountKopecks, null);
			assert.equal(item.qualifyingAmountRub, null);
			assert.equal(item.rewardKopecks, 0);
			assert.equal(item.rewardRub, 0);
			assert.equal(item.isRewardCredited, false);
			assert.equal(item.status, "pending");
			assert.equal(item.invitedPatientName, "Приглашённый пациент");
			assert.equal(item.note, "Ожидает первой оплаты лечения");
		});

		it("does not substitute default reward when rewarded row has null qualifyingAmountKopecks", () => {
			const row = {
				id: "ref-3",
				refereeFullName: "Петрова Мария",
				status: "rewarded",
				qualifyingAmountKopecks: null,
				createdAt: new Date("2026-12-03T10:00:00.000Z"),
			};

			const item = formatReferralListItem(row, 50_000);

			assert.equal(item.qualifyingAmountKopecks, null);
			assert.equal(item.qualifyingAmountRub, null);
			assert.equal(item.rewardKopecks, 50_000);
			assert.equal(item.rewardRub, 500);
			assert.equal(item.note, `Бонус за первый визит друга (${formatKopecksToRub(50_000)})`);
		});
	});

	describe("2. labOrderCostCalculator deterministic ordering, newest lab item, and honest costSource", () => {
		it("orders serviceCatalogItems deterministically and skips zero-cost rows", async () => {
			const { tx, captured } = createFakeTenantDb({
				serviceRows: [
					{
						id: "svc-zero",
						title: "Коронка без цены",
						basePriceKopecks: 0n,
						labCostKopecks: 0n,
						materialsCostKopecks: 0n,
					},
					{
						id: "svc-valid",
						title: "Коронка ZrO2",
						basePriceKopecks: 2_600_000n,
						labCostKopecks: 820_000n,
						materialsCostKopecks: 100_000n,
					},
				],
			});

			const result = await fetchLabPriceFromDb(tx, "org-1", "crown_zirconia");

			assert.equal(result.costRub, 8200);
			assert.equal(result.priceRub, 26000);
			assert.equal(result.costSource, "service_catalog");
			assert.equal(result.isEstimated, false);

			assert.equal(captured.length, 1);
			const serviceQuery = captured[0];
			assert.ok(serviceQuery);
			assert.ok(serviceQuery.orderByArgs.length >= 4);
			const orderSql = serviceQuery.orderByArgs.map(compileOrderByClause).join(", ");
			assert.ok(orderSql.includes("lower("), `Expected exact-match ordering SQL, got: ${orderSql}`);
			assert.ok(orderSql.includes('"lab_cost_kopecks"'), `Expected lab cost priority SQL, got: ${orderSql}`);
		});

		it("orders historical lab_items by created_at DESC and id DESC to pick the newest price", async () => {
			const { tx, captured } = createFakeTenantDb({
				serviceRows: [],
				labItemRows: [
					{
						priceKopecks: 910_000n,
						material: "crown_zirconia",
					},
				],
			});

			const result = await fetchLabPriceFromDb(tx, "org-1", "crown_zirconia");

			assert.equal(result.costRub, 9100);
			assert.equal(result.priceRub, 9100);
			assert.equal(result.costSource, "historical_lab_item");
			assert.equal(result.isEstimated, true);

			assert.equal(captured.length, 2);
			const labQuery = captured[1];
			assert.ok(labQuery);
			assert.equal(labQuery.orderByArgs.length, 2);
			const orderSql = labQuery.orderByArgs.map(compileOrderByClause).join(", ");
			assert.ok(
				orderSql.includes('"created_at" desc'),
				`Expected DESC ordering on created_at, got: ${orderSql}`,
			);
			assert.ok(
				orderSql.includes('"id" desc'),
				`Expected DESC tie-breaker on id, got: ${orderSql}`,
			);
		});

		it("marks reference preset fallback explicitly as fallback_reference and isEstimated=true", async () => {
			const { tx } = createFakeTenantDb({ serviceRows: [], labItemRows: [] });

			const dbResult = await fetchLabPriceFromDb(tx, "org-1", "crown_zirconia");
			assert.equal(dbResult.costRub, 7500);
			assert.equal(dbResult.priceRub, 24000);
			assert.equal(dbResult.costSource, "fallback_reference");
			assert.equal(dbResult.isEstimated, true);

			const calcFallback = calculateLabOrderCostAndMarkup({
				materialOrConstruction: "crown_zirconia",
				unitsCount: 1,
			});
			assert.equal(calcFallback.costSource, "fallback_reference");
			assert.equal(calcFallback.isEstimated, true);

			const calcExplicit = calculateLabOrderCostAndMarkup({
				materialOrConstruction: "crown_zirconia",
				customCostPerUnitKopecks: 700_000,
				priceKopecks: 2_400_000,
				unitsCount: 1,
			});
			assert.equal(calcExplicit.costSource, "explicit_cost");
			assert.equal(calcExplicit.isEstimated, false);
		});

		it("returns unknown and isEstimated=true for unpriced material without fake explicit_cost", async () => {
			const { tx } = createFakeTenantDb({ serviceRows: [], labItemRows: [] });

			const asyncResult = await calculateLabOrderCostAndMarkupAsync(tx, "org-1", {
				materialOrConstruction: "custom_experimental_alloy_xyz",
				priceRub: 15_000,
				unitsCount: 1,
			});

			assert.equal(asyncResult.estimatedCostRub, 0);
			assert.equal(asyncResult.costSource, "unknown");
			assert.equal(asyncResult.isEstimated, true);
		});
	});

	describe("3. API default clinic timezone SSOT follows Europe/Moscow", () => {
		it("aligns DEFAULT_CLINIC_TIME_ZONE with @dental/shared/time/clinicTime (Europe/Moscow)", () => {
			assert.equal(DEFAULT_CLINIC_TIME_ZONE, "Europe/Moscow");
		});
	});
});
