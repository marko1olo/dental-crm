import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import { formatKopecksToRub } from "@dental/shared";
import { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import type { TenantDb } from "../../db/rls.js";
import {
	labItems,
	labOrders,
	organizations,
	patients,
	serviceCatalogItems,
	users,
} from "../../db/schema.js";
import {
	calculateLabOrderCostAndMarkup,
	calculateLabOrderCostAndMarkupAsync,
	fetchLabPriceFromDb,
} from "../../routes/lab/ordersCrudModules/labOrderCostCalculator.js";
import { formatReferralListItem } from "../../routes/loyaltyModules/loyaltyReferralRoutes.js";
import { DEFAULT_CLINIC_TIME_ZONE } from "../../services/reports/managerReports/timezone.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

interface CapturedSelectQuery {
	table: unknown;
	orderByArgs: readonly unknown[];
	limitCount: number | null;
}

function captureOrderByQueries(realTx: TenantDb): {
	tx: TenantDb;
	captured: CapturedSelectQuery[];
} {
	const captured: CapturedSelectQuery[] = [];
	const wrapQuery = <T extends object>(obj: T, entry: CapturedSelectQuery): T =>
		new Proxy(obj, {
			get(target, prop, receiver) {
				const value = Reflect.get(target, prop, receiver);
				if (typeof value !== "function") return value;
				if (prop === "from") {
					return (...args: unknown[]) => {
						entry.table = args[0] ?? null;
						const next = value.apply(target, args);
						return next && typeof next === "object" ? wrapQuery(next, entry) : next;
					};
				}
				if (prop === "orderBy") {
					return (...args: unknown[]) => {
						entry.orderByArgs = args;
						const next = value.apply(target, args);
						return next && typeof next === "object" ? wrapQuery(next, entry) : next;
					};
				}
				if (prop === "limit") {
					return (...args: unknown[]) => {
						entry.limitCount = typeof args[0] === "number" ? args[0] : null;
						captured.push(entry);
						return value.apply(target, args);
					};
				}
				if (prop === "where") {
					return (...args: unknown[]) => {
						const next = value.apply(target, args);
						return next && typeof next === "object" ? wrapQuery(next, entry) : next;
					};
				}
				return value.bind(target);
			},
		});

	const tx = new Proxy(realTx, {
		get(target, prop, receiver) {
			if (prop === "select") {
				return (...args: Parameters<typeof target.select>) => {
					const entry: CapturedSelectQuery = {
						table: null,
						orderByArgs: [],
						limitCount: null,
					};
					return wrapQuery(target.select(...args), entry);
				};
			}
			return Reflect.get(target, prop, receiver);
		},
	});

	return { tx, captured };
}

function compileOrderByClause(expr: unknown): string {
	if (!(expr instanceof SQL)) return "";
	const dialect = new PgDialect();
	return dialect.sqlToQuery(expr).sql;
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
			const orgId = fixtureUuid("h157LabCostCatalog", 1);
			await purgeFixtureOrganizations([orgId]);
			try {
				await withFixtureTenant(orgId, async (realTx) => {
					await realTx.insert(organizations).values({ id: orgId, name: "H157 Catalog Order Org" });
					await realTx.insert(serviceCatalogItems).values([
						{
							organizationId: orgId,
							code: "CR-00",
							title: "Коронка без цены",
							category: "prosthetics",
							basePriceKopecks: 0n,
							priceKopecks: 0n,
							labCostKopecks: 0n,
							materialsCostKopecks: 0n,
							isActive: true,
						},
						{
							organizationId: orgId,
							code: "CR-01",
							title: "Коронка ZrO2",
							category: "prosthetics",
							basePriceKopecks: 2_600_000n,
							priceKopecks: 2_600_000n,
							labCostKopecks: 820_000n,
							materialsCostKopecks: 100_000n,
							isActive: true,
						},
					]);

					const { tx, captured } = captureOrderByQueries(realTx);
					const result = await fetchLabPriceFromDb(tx, orgId, "crown_zirconia");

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
			} finally {
				await purgeFixtureOrganizations([orgId]);
			}
		});

		it("orders historical lab_items by created_at DESC and id DESC to pick the newest price", async () => {
			const orgId = fixtureUuid("h157LabCostHistory", 1);
			const patientId = fixtureUuid("h157LabCostHistory", 2);
			const doctorId = fixtureUuid("h157LabCostHistory", 3);
			const orderId = fixtureUuid("h157LabCostHistory", 4);
			await purgeFixtureOrganizations([orgId]);
			try {
				await withFixtureTenant(orgId, async (realTx) => {
					await realTx.insert(organizations).values({ id: orgId, name: "H157 Lab History Org" });
					await realTx.insert(users).values({
						id: doctorId,
						organizationId: orgId,
						fullName: "Врач ЗТЛ",
						role: "doctor",
					});
					await realTx.insert(patients).values({
						id: patientId,
						organizationId: orgId,
						fullName: "Пациент ЗТЛ",
					});
					await realTx.insert(labOrders).values({
						id: orderId,
						organizationId: orgId,
						patientId,
						doctorId,
						toothFdi: "11",
						material: "crown_zirconia",
						colorVita: "A2",
						status: "draft",
						priceKopecks: 910_000n,
						secureToken: `h157-lab-${randomUUID()}`,
					});
					await realTx.insert(labItems).values([
						{
							organizationId: orgId,
							labOrderId: orderId,
							toothFdi: 11,
							restorationType: "crown_monolithic",
							material: "crown_zirconia",
							shadeSystem: "VITA_CLASSICAL",
							shadeFinal: "A2",
							priceKopecks: 500_000n,
							createdAt: new Date("2026-01-10T10:00:00.000Z"),
						},
						{
							organizationId: orgId,
							labOrderId: orderId,
							toothFdi: 12,
							restorationType: "crown_monolithic",
							material: "crown_zirconia",
							shadeSystem: "VITA_CLASSICAL",
							shadeFinal: "A2",
							priceKopecks: 910_000n,
							createdAt: new Date("2026-06-15T10:00:00.000Z"),
						},
					]);

					const { tx, captured } = captureOrderByQueries(realTx);
					const result = await fetchLabPriceFromDb(tx, orgId, "crown_zirconia");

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
			} finally {
				await purgeFixtureOrganizations([orgId]);
			}
		});

		it("marks reference preset fallback explicitly as fallback_reference and isEstimated=true", async () => {
			const orgId = fixtureUuid("h157LabCostEmpty", 1);
			await purgeFixtureOrganizations([orgId]);
			try {
				await withFixtureTenant(orgId, async (realTx) => {
					await realTx.insert(organizations).values({ id: orgId, name: "H157 Empty Org" });
					const { tx } = captureOrderByQueries(realTx);
					const dbResult = await fetchLabPriceFromDb(tx, orgId, "crown_zirconia");
					assert.equal(dbResult.costRub, 7500);
					assert.equal(dbResult.priceRub, 24000);
					assert.equal(dbResult.costSource, "fallback_reference");
					assert.equal(dbResult.isEstimated, true);
				});
			} finally {
				await purgeFixtureOrganizations([orgId]);
			}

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
			const orgId = fixtureUuid("h157LabCostUnknown", 1);
			await purgeFixtureOrganizations([orgId]);
			try {
				await withFixtureTenant(orgId, async (realTx) => {
					await realTx.insert(organizations).values({ id: orgId, name: "H157 Unknown Org" });
					const { tx } = captureOrderByQueries(realTx);
					const asyncResult = await calculateLabOrderCostAndMarkupAsync(tx, orgId, {
						materialOrConstruction: "custom_experimental_alloy_xyz",
						priceRub: 15_000,
						unitsCount: 1,
					});

					assert.equal(asyncResult.estimatedCostRub, 0);
					assert.equal(asyncResult.costSource, "unknown");
					assert.equal(asyncResult.isEstimated, true);
				});
			} finally {
				await purgeFixtureOrganizations([orgId]);
			}
		});
	});

	describe("3. API default clinic timezone SSOT follows Europe/Moscow", () => {
		it("aligns DEFAULT_CLINIC_TIME_ZONE with @dental/shared/time/clinicTime (Europe/Moscow)", () => {
			assert.equal(DEFAULT_CLINIC_TIME_ZONE, "Europe/Moscow");
		});
	});
});
