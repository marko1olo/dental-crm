/**
 * pricelistBigIntRepriceAndImmutability6G.test.ts
 * 6Г PG18 integration & math verification for:
 *  1. Pure BigInt half-up price indexing (round_10..500, fixedKopecksChange, clip to 0, overflow/NaN/huge % refusal)
 *  2. 100% parity between computeRepricedAmount and computeBulkAdjustedKopecks
 *  3. Zero-write dryRun: true (xmin/ctid/prices/sync_change_log unchanged)
 *  4. Concurrent bulkAdjustPricelistInDb + batchRepriceServicesInDb (no 40P01), BOLA isolation,
 *     empty serviceIds: [] safety, and invoice / treatment_plan / treatment_items immutability
 *  5. CSV export formula injection neutralization (=, +, -, @, \t, \r) with Cyrillic & numeric preservation
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import {
	generateUuidV7,
	kopecksToRubles,
	rublesToKopecks,
	type ServiceCatalogItem,
} from "@dental/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	batchRepriceServicesInDb,
	bulkAdjustPricelistInDb,
	computeBulkAdjustedKopecks,
	computeRepricedAmount,
} from "../db/pricelistQuery.js";
import { withTenantWriteCtx } from "../db/rls.js";
import * as schema from "../db/schema.js";
import {
	formatPricelistCsvRow,
	registerPricelistRoutes,
} from "../routes/pricelist.js";
import { authTokenSecret } from "../security/authSecret.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "./support/tenantTestApp.js";

const NS = "pricelistBigIntRepriceAndImmutability6G";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const ADMIN_A = fixtureUuid(NS, 3);
const ADMIN_B = fixtureUuid(NS, 4);
const PATIENT_A = fixtureUuid(NS, 5);
const PLAN_A = fixtureUuid(NS, 6);
const INVOICE_A = fixtureUuid(NS, 7);
const INVOICE_ITEM_A = fixtureUuid(NS, 8);
const TREATMENT_ITEM_A = fixtureUuid(NS, 9);
const SRV_A1 = fixtureUuid(NS, 10);
const SRV_A2 = fixtureUuid(NS, 11);
const SRV_B1 = fixtureUuid(NS, 12);

const CSV_SRV_EQ = fixtureUuid(NS, 20);
const CSV_SRV_PLUS = fixtureUuid(NS, 21);
const CSV_SRV_AT = fixtureUuid(NS, 22);
const CSV_SRV_TAB = fixtureUuid(NS, 23);
const CSV_SRV_MINUS = fixtureUuid(NS, 24);
const CSV_SRV_CR = fixtureUuid(NS, 25);
const CSV_SRV_CYRILLIC = fixtureUuid(NS, 26);

const ORG_CSV = fixtureUuid(NS, 30);
const ADMIN_CSV = fixtureUuid(NS, 31);

let app: FastifyInstance;
let tokenA = "";
let tokenCsv = "";
let prevPersistence: string | undefined;

async function snapshotServiceRows(orgId: string, serviceIds: readonly string[]) {
	return withFixtureTenant(orgId, async (tx) => {
		const res = await tx.execute<{
			id: string;
			xmin: string;
			ctid: string;
			price_kopecks: string;
			base_price_kopecks: string;
		}>(sql`
			SELECT id::text AS id,
			       xmin::text AS xmin,
			       ctid::text AS ctid,
			       price_kopecks::text AS price_kopecks,
			       base_price_kopecks::text AS base_price_kopecks
			FROM service_catalog_items
			WHERE organization_id = ${orgId}::uuid
			  AND id IN (${sql.join(
					serviceIds.map((id) => sql`${id}::uuid`),
					sql`, `,
				)})
			ORDER BY id ASC
		`);
		return res.rows;
	});
}

async function countSyncChangeLog(orgId: string): Promise<number> {
	return withFixtureTenant(orgId, async (tx) => {
		const res = await tx.execute<{ cnt: number }>(sql`
			SELECT count(*)::int AS cnt
			FROM sync_change_log
			WHERE organization_id = ${orgId}::uuid
			  AND entity_kind = 'service_catalog_item'
		`);
		return res.rows[0]?.cnt ?? 0;
	});
}

describe("Pricelist BigInt Repricing, Immutability, Concurrency & CSV Security (6G)", () => {
	before(async () => {
		prevPersistence = process.env.DENTAL_STATE_PERSISTENCE;
		process.env.DENTAL_STATE_PERSISTENCE = "postgres";

		app = await createIdempotentTenantTestApp();
		await registerPricelistRoutes(app);
		await app.ready();

		const secret = authTokenSecret();
		tokenA = signToken(
			{
				organizationId: ORG_A,
				userId: ADMIN_A,
				role: "admin",
				fullName: "Администратор Тест А",
			},
			secret,
			3600,
		);
		tokenCsv = signToken(
			{
				organizationId: ORG_CSV,
				userId: ADMIN_CSV,
				role: "admin",
				fullName: "Администратор CSV",
			},
			secret,
			3600,
		);

		try {
			await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_CSV]);

			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.insert(schema.organizations).values({
					id: ORG_A,
					name: "Тест Прайс BigInt А",
				});
				await tx.insert(schema.users).values({
					id: ADMIN_A,
					organizationId: ORG_A,
					role: "admin",
					fullName: "Администратор Тест А",
					isActive: true,
				});
				await tx.insert(schema.serviceCatalogItems).values([
					{
						id: SRV_A1,
						organizationId: ORG_A,
						code: "A16.07.002",
						title: "Пломба световая",
						category: "therapy",
						specialty: "therapist",
						priceKopecks: 252_000n,
						basePriceKopecks: 252_000n,
						durationMinutes: 45,
						taxDeductible: true,
						isActive: true,
					},
					{
						id: SRV_A2,
						organizationId: ORG_A,
						code: "A16.07.004",
						title: "Коронка цирконий",
						category: "prosthetics",
						specialty: "orthopedist",
						priceKopecks: 1_005_000n,
						basePriceKopecks: 1_005_000n,
						durationMinutes: 60,
						taxDeductible: true,
						isActive: true,
					},
				]);
				await tx.insert(schema.patients).values({
					id: PATIENT_A,
					organizationId: ORG_A,
					fullName: "Иванов Пётр Сергеевич",
					phone: "+79990001122",
				});
				await tx.insert(schema.treatmentPlans).values({
					id: PLAN_A,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					name: "Согласованный план терапии",
					title: "Согласованный план терапии",
					status: "Approved",
					totalPrice: "2520.00",
					totalPriceKopecks: 252_000n,
					approvedAt: new Date(),
				});
				await tx.insert(schema.patientInvoices).values({
					id: INVOICE_A,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					treatmentPlanId: PLAN_A,
					totalPriceKopecks: 252_000n,
					status: "issued",
					issuedAt: new Date(),
				});
				await tx.insert(schema.invoiceItems).values({
					id: INVOICE_ITEM_A,
					organizationId: ORG_A,
					invoiceId: INVOICE_A,
					priceListItemId: SRV_A1,
					name: "Пломба световая",
					quantity: "1",
					unitPriceKopecks: 252_000n,
					totalPriceKopecks: 252_000n,
					serviceCode: "A16.07.002",
				});
				await tx.insert(schema.treatmentItems).values({
					id: TREATMENT_ITEM_A,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					treatmentPlanId: PLAN_A,
					invoiceId: INVOICE_A,
					serviceId: SRV_A1,
					title: "Пломба световая",
					quantity: "1",
					priceKopecks: 252_000n,
					unitPriceKopecks: 252_000n,
					discountKopecks: 0n,
					status: "approved",
				});
			});

			await withFixtureTenant(ORG_B, async (tx) => {
				await tx.insert(schema.organizations).values({
					id: ORG_B,
					name: "Тест Прайс BOLA Б",
				});
				await tx.insert(schema.users).values({
					id: ADMIN_B,
					organizationId: ORG_B,
					role: "admin",
					fullName: "Администратор Б",
					isActive: true,
				});
				await tx.insert(schema.serviceCatalogItems).values({
					id: SRV_B1,
					organizationId: ORG_B,
					code: "B01.065.001",
					title: "Чужая услуга Б",
					category: "consultation",
					specialty: "therapist",
					priceKopecks: 300_000n,
					basePriceKopecks: 300_000n,
					durationMinutes: 30,
					taxDeductible: true,
					isActive: true,
				});
			});

			await withFixtureTenant(ORG_CSV, async (tx) => {
				await tx.insert(schema.organizations).values({
					id: ORG_CSV,
					name: "Тест CSV Экспорт",
				});
				await tx.insert(schema.users).values({
					id: ADMIN_CSV,
					organizationId: ORG_CSV,
					role: "admin",
					fullName: "Администратор CSV",
					isActive: true,
				});
				await tx.insert(schema.serviceCatalogItems).values([
					{
						id: CSV_SRV_EQ,
						organizationId: ORG_CSV,
						code: "=A1+B1",
						title: "=CMD|' /C calc'!A0",
						category: "therapy",
						specialty: "therapist",
						priceKopecks: 100_000n,
						basePriceKopecks: 100_000n,
						durationMinutes: 30,
						taxDeductible: true,
						isActive: true,
					},
					{
						id: CSV_SRV_PLUS,
						organizationId: ORG_CSV,
						code: "P-1",
						title: "+1",
						category: "therapy",
						specialty: "therapist",
						priceKopecks: 120_000n,
						basePriceKopecks: 120_000n,
						durationMinutes: 30,
						taxDeductible: true,
						isActive: true,
					},
					{
						id: CSV_SRV_AT,
						organizationId: ORG_CSV,
						code: "AT-1",
						title: "@SUM(A1:A2)",
						category: "therapy",
						specialty: "therapist",
						priceKopecks: 130_000n,
						basePriceKopecks: 130_000n,
						durationMinutes: 30,
						taxDeductible: true,
						isActive: true,
					},
					{
						id: CSV_SRV_TAB,
						organizationId: ORG_CSV,
						code: "TAB-1",
						title: "\t=1",
						category: "therapy",
						specialty: "therapist",
						priceKopecks: 140_000n,
						basePriceKopecks: 140_000n,
						durationMinutes: 30,
						taxDeductible: true,
						isActive: true,
					},
					{
						id: CSV_SRV_MINUS,
						organizationId: ORG_CSV,
						code: "-CMD|calc",
						title: "-2+3",
						category: "therapy",
						specialty: "therapist",
						priceKopecks: 150_000n,
						basePriceKopecks: 150_000n,
						durationMinutes: 30,
						taxDeductible: true,
						isActive: true,
					},
					{
						id: CSV_SRV_CR,
						organizationId: ORG_CSV,
						code: "CR-1",
						title: "\r=2",
						category: "therapy",
						specialty: "therapist",
						priceKopecks: 160_000n,
						basePriceKopecks: 160_000n,
						durationMinutes: 30,
						taxDeductible: true,
						isActive: true,
					},
					{
						id: CSV_SRV_CYRILLIC,
						organizationId: ORG_CSV,
						code: "A16.07.002.001",
						title: "Лечение глубокого кариеса; светоотверждаемая пломба",
						category: "therapy",
						specialty: "therapist",
						priceKopecks: 150_055n,
						basePriceKopecks: 150_055n,
						durationMinutes: 45,
						taxDeductible: true,
						isActive: true,
					},
				]);
			});
		} catch (err) {
			if (isDatabaseUnavailable(err)) {
				throw new Error(`PG18 is required for 6G pricelist proof: ${String(err)}`);
			}
			throw err;
		}
	});

	after(async () => {
		if (prevPersistence !== undefined) {
			process.env.DENTAL_STATE_PERSISTENCE = prevPersistence;
		} else {
			delete process.env.DENTAL_STATE_PERSISTENCE;
		}
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_CSV]);
		await app.close();
	});

	test("1. BigInt half-up precision, round_10..500, fixedKopecksChange, clip to 0, overflow & NaN/huge % refusal", () => {
		// Half-up percentage boundaries
		assert.equal(computeBulkAdjustedKopecks(10_050, { percentChange: 1 }), 10_151); // 100.5 -> 101
		assert.equal(computeBulkAdjustedKopecks(10_001, { percentChange: 0.5 }), 10_051); // 50.005 -> 50
		assert.equal(computeBulkAdjustedKopecks(10_100, { percentChange: 0.5 }), 10_151); // 50.5 -> 51
		assert.equal(computeBulkAdjustedKopecks(10_055, { percentChange: -10 }), 9_049); // 1005.5 -> 1006

		// Half-up step rounding: round_10 (1000), round_50 (5000), round_100 (10000), round_500 (50000)
		assert.equal(computeBulkAdjustedKopecks(1_500, { roundMode: "round_10" }), 2_000);
		assert.equal(computeBulkAdjustedKopecks(1_499, { roundMode: "round_10" }), 1_000);
		assert.equal(computeBulkAdjustedKopecks(2_500, { roundMode: "round_50" }), 5_000);
		assert.equal(computeBulkAdjustedKopecks(2_499, { roundMode: "round_50" }), 0);
		assert.equal(computeBulkAdjustedKopecks(5_000, { roundMode: "round_100" }), 10_000);
		assert.equal(computeBulkAdjustedKopecks(4_999, { roundMode: "round_100" }), 0);
		assert.equal(computeBulkAdjustedKopecks(25_000, { roundMode: "round_500" }), 50_000);
		assert.equal(computeBulkAdjustedKopecks(24_999, { roundMode: "round_500" }), 0);

		// Fixed kopecks delta + rounding
		assert.equal(
			computeBulkAdjustedKopecks(154_325, { fixedKopecksChange: 1_575, roundMode: "round_10" }),
			156_000,
		);
		assert.equal(
			computeBulkAdjustedKopecks(10_000, { fixedKopecksChange: -15_000 }),
			0,
		);

		// Large price where float (kopecks * bp) / 10_000 overflows 2^53 (70e12 * 1000 > MAX_SAFE_INTEGER)
		assert.equal(
			computeBulkAdjustedKopecks(70_000_000_000_001, { percentChange: 10 }),
			77_000_000_000_001,
		);

		// Negative percentage clips cleanly at 0 before fixed delta
		assert.equal(computeBulkAdjustedKopecks(10_000, { percentChange: -100 }), 0);
		assert.equal(computeBulkAdjustedKopecks(10_000, { percentChange: -150 }), 0);
		assert.equal(
			computeBulkAdjustedKopecks(10_000, { percentChange: -150, fixedKopecksChange: 5_000 }),
			5_000,
		);

		// Refusals: NaN, Infinity, giant percent, overflow past Number.MAX_SAFE_INTEGER
		assert.throws(() => computeBulkAdjustedKopecks(10_000, { percentChange: Number.NaN }), RangeError);
		assert.throws(() => computeBulkAdjustedKopecks(10_000, { percentChange: Number.POSITIVE_INFINITY }), RangeError);
		assert.throws(() => computeBulkAdjustedKopecks(10_000, { percentChange: 1_001 }), RangeError);
		assert.throws(() => computeBulkAdjustedKopecks(10_000, { percentChange: -1_001 }), RangeError);
		assert.throws(() => computeBulkAdjustedKopecks(10_000, { percentChange: 1e12 }), RangeError);
		assert.throws(() => computeBulkAdjustedKopecks(10_000, { percentChange: -999_999 }), RangeError);
		assert.throws(() => computeBulkAdjustedKopecks(10_000, { fixedKopecksChange: Number.NaN }), RangeError);
		assert.throws(() => computeBulkAdjustedKopecks(Number.NaN, { percentChange: 10 }), RangeError);
		assert.throws(
			() => computeBulkAdjustedKopecks(Number.MAX_SAFE_INTEGER, { percentChange: 1 }),
			RangeError,
		);
		assert.throws(
			() => computeBulkAdjustedKopecks(Number.MAX_SAFE_INTEGER, { roundMode: "round_10" }),
			RangeError,
		);
		assert.throws(() => computeRepricedAmount(Number.NaN, 10), RangeError);
		assert.throws(() => computeRepricedAmount(100, 10, Number.POSITIVE_INFINITY), RangeError);
	});

	test("2. Exact parity: computeRepricedAmount matches computeBulkAdjustedKopecks on boundary matrix", () => {
		const pricesRub = [0, 0.01, 14.99, 15, 24.99, 25, 49.99, 50, 100.01, 100.5, 101, 1500.5, 2520, 3560, 99999.99];
		const percents: Array<number | undefined> = [undefined, -150, -100, -10, 0, 0.5, 1, 5, 10, 12.5];
		const fixedRubs: Array<number | undefined> = [undefined, -500, -0.5, 0, 0.5, 100.25];
		const roundModes: Array<"none" | "round_10" | "round_50" | "round_100"> = [
			"none",
			"round_10",
			"round_50",
			"round_100",
		];

		let checked = 0;
		for (const priceRub of pricesRub) {
			const baseKop = rublesToKopecks(priceRub);
			for (const pct of percents) {
				for (const fixRub of fixedRubs) {
					const fixKop = fixRub !== undefined ? rublesToKopecks(fixRub) : undefined;
					for (const roundMode of roundModes) {
						const rubResult = computeRepricedAmount(priceRub, pct, fixRub, roundMode);
						const kopResult = kopecksToRubles(
							computeBulkAdjustedKopecks(baseKop, {
								percentChange: pct,
								fixedKopecksChange: fixKop,
								roundMode,
							}),
						);
						assert.equal(
							rubResult,
							kopResult,
							`Mismatch for rub=${priceRub} pct=${String(pct)} fix=${String(fixRub)} mode=${roundMode}`,
						);
						checked += 1;
					}
				}
			}
		}
		assert.equal(checked, pricesRub.length * percents.length * fixedRubs.length * roundModes.length);
	});

	test("3. Zod validation blocks NaN/giant percents, sub-kopeck deltas, extra fields & >2000 serviceIds; removed batch-reprice returns 404", async () => {
		const authHeaders = {
			authorization: `Bearer ${tokenA}`,
			"content-type": "application/json",
		};

		const badBulkPayloads: Array<Record<string, unknown>> = [
			{ percentChange: -999_999, roundMode: "none" },
			{ percentChange: 1e12, roundMode: "none" },
			{ percentChange: 501, roundMode: "none" },
			{ percentChange: -91, roundMode: "none" },
			{ fixedKopecksChange: 10.5, roundMode: "none" },
			{ fixedKopecksChange: 100_000_001, roundMode: "none" },
			{ percentChange: 10, extraForbidden: true },
			{ serviceIds: [], percentChange: 10 },
			{
				percentChange: 10,
				serviceIds: Array.from({ length: 2001 }, () => generateUuidV7()),
			},
		];

		for (const payload of badBulkPayloads) {
			const res = await app.inject({
				method: "POST",
				url: "/api/pricelist/bulk-adjust",
				headers: { ...authHeaders, "idempotency-key": generateUuidV7() },
				payload,
			});
			assert.equal(res.statusCode, 400, `bulk-adjust must reject ${JSON.stringify(Object.keys(payload))}, got ${res.statusCode}: ${res.body}`);
			assert.equal(res.json().error, "PricelistValidationError");
		}

		const removedRes = await app.inject({
			method: "POST",
			url: "/api/pricelist/batch-reprice",
			headers: { ...authHeaders, "idempotency-key": generateUuidV7() },
			payload: { percentChange: 5 },
		});
		assert.equal(removedRes.statusCode, 404, `removed batch-reprice must return 404, got ${removedRes.statusCode}`);
	});

	test("4. PG18 dryRun: true produces exact preview with zero writes (xmin, ctid, prices, sync_change_log unchanged)", async () => {
		const beforeRows = await snapshotServiceRows(ORG_A, [SRV_A1, SRV_A2]);
		const beforeSyncCount = await countSyncChangeLog(ORG_A);
		assert.equal(beforeRows.length, 2);

		const res = await app.inject({
			method: "POST",
			url: "/api/pricelist/bulk-adjust",
			headers: {
				authorization: `Bearer ${tokenA}`,
				"content-type": "application/json",
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				percentChange: 10,
				roundMode: "round_50",
				serviceIds: [SRV_A1, SRV_A2],
				dryRun: true,
			},
		});
		assert.equal(res.statusCode, 200, res.body);
		const body = res.json() as {
			success: boolean;
			dryRun: boolean;
			updatedCount: number;
			previewCount: number;
			preview: Array<{ id: string; oldPriceKopecks: number; newPriceKopecks: number; deltaKopecks: number }>;
			items: unknown[];
		};
		assert.equal(body.success, true);
		assert.equal(body.dryRun, true);
		assert.equal(body.updatedCount, 0);
		assert.equal(body.previewCount, 2);
		assert.equal(body.items.length, 0);

		const p1 = body.preview.find((p) => p.id === SRV_A1);
		assert.ok(p1);
		assert.equal(p1.oldPriceKopecks, 252_000);
		assert.equal(p1.newPriceKopecks, 275_000); // 2520 + 10% = 2772 -> round_50 = 2750
		assert.equal(p1.deltaKopecks, 23_000);

		const p2 = body.preview.find((p) => p.id === SRV_A2);
		assert.ok(p2);
		assert.equal(p2.oldPriceKopecks, 1_005_000);
		assert.equal(p2.newPriceKopecks, 1_105_000); // 10050 + 10% = 11055 -> round_50 = 11050
		assert.equal(p2.deltaKopecks, 100_000);

		const afterRows = await snapshotServiceRows(ORG_A, [SRV_A1, SRV_A2]);
		const afterSyncCount = await countSyncChangeLog(ORG_A);
		assert.deepEqual(afterRows, beforeRows);
		assert.equal(afterSyncCount, beforeSyncCount);
	});

	test("5. PG18 concurrent bulkAdjust + batchReprice (no 40P01), BOLA isolation, empty serviceIds safety & invoice/plan immutability", async () => {
		// Canonical HTTP bulk-adjust rejects empty serviceIds: []; direct DB helper returns 0 updates safely
		const emptyHttpRes = await app.inject({
			method: "POST",
			url: "/api/pricelist/bulk-adjust",
			headers: {
				authorization: `Bearer ${tokenA}`,
				"content-type": "application/json",
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				percentChange: 50,
				serviceIds: [],
			},
		});
		assert.equal(emptyHttpRes.statusCode, 400, emptyHttpRes.body);
		assert.equal(emptyHttpRes.json().error, "PricelistValidationError");

		const emptyDbRes = await withTenantWriteCtx(ORG_A, (tx) =>
			bulkAdjustPricelistInDb(tx, ORG_A, {
				percentChange: 50,
				roundMode: "none",
				serviceIds: [],
				dryRun: false,
			}),
		);
		assert.equal(emptyDbRes.updatedCount, 0);

		const afterEmpty = await snapshotServiceRows(ORG_A, [SRV_A1, SRV_A2]);
		assert.equal(afterEmpty.find((r) => r.id === SRV_A1)?.price_kopecks, "252000");
		assert.equal(afterEmpty.find((r) => r.id === SRV_A2)?.price_kopecks, "1005000");

		// Two concurrent transactions touching the same services in opposite ID arrays + BOLA SRV_B1 attempt
		const [res1, res2] = await Promise.all([
			withTenantWriteCtx(ORG_A, (tx) =>
				bulkAdjustPricelistInDb(tx, ORG_A, {
					percentChange: 10,
					roundMode: "round_50",
					serviceIds: [SRV_A2, SRV_A1, SRV_B1],
					dryRun: false,
				}),
			),
			batchRepriceServicesInDb(ORG_A, {
				fixedRubChange: 100.5,
				roundMode: "round_10",
				serviceIds: [SRV_A1, SRV_A2, SRV_B1],
			}),
		]);

		assert.equal(res1.updatedCount, 2);
		assert.equal(res2.updatedCount, 2);

		// Verify Org A catalog equals one of the two exact valid serializable orderings (no lost update, no float drift)
		const finalRowsA = await snapshotServiceRows(ORG_A, [SRV_A1, SRV_A2]);
		const finalA1 = finalRowsA.find((r) => r.id === SRV_A1);
		const finalA2 = finalRowsA.find((r) => r.id === SRV_A2);
		assert.ok(finalA1 && finalA2);
		assert.equal(finalA1.price_kopecks, finalA1.base_price_kopecks);
		assert.equal(finalA2.price_kopecks, finalA2.base_price_kopecks);

		// Order 1: +10% round_50 then +100.50 round_10 -> A1: 275000->285050->285000; A2: 1105000->1115050->1115000
		// Order 2: +100.50 round_10 then +10% round_50 -> A1: 262050->262000->288200->290000; A2: 1015050->1015000->1116500->1115000
		assert.ok(
			(finalA1.price_kopecks === "285000" && finalA2.price_kopecks === "1115000") ||
				(finalA1.price_kopecks === "290000" && finalA2.price_kopecks === "1115000"),
			`Unexpected serialized catalog prices: A1=${finalA1.price_kopecks}, A2=${finalA2.price_kopecks}`,
		);

		// BOLA: Org B service must stay strictly untouched
		const finalRowsB = await snapshotServiceRows(ORG_B, [SRV_B1]);
		assert.equal(finalRowsB.length, 1);
		assert.equal(finalRowsB[0]?.price_kopecks, "300000");
		assert.equal(finalRowsB[0]?.base_price_kopecks, "300000");

		// Immutability: issued invoice, invoice_items, approved treatment_plan and treatment_items stay unchanged to the kopeck
		await withFixtureTenant(ORG_A, async (tx) => {
			const [invoice] = await tx
				.select()
				.from(schema.patientInvoices)
				.where(and(eq(schema.patientInvoices.organizationId, ORG_A), eq(schema.patientInvoices.id, INVOICE_A)));
			const [invoiceItem] = await tx
				.select()
				.from(schema.invoiceItems)
				.where(and(eq(schema.invoiceItems.organizationId, ORG_A), eq(schema.invoiceItems.id, INVOICE_ITEM_A)));
			const [plan] = await tx
				.select()
				.from(schema.treatmentPlans)
				.where(and(eq(schema.treatmentPlans.organizationId, ORG_A), eq(schema.treatmentPlans.id, PLAN_A)));
			const [tItem] = await tx
				.select()
				.from(schema.treatmentItems)
				.where(and(eq(schema.treatmentItems.organizationId, ORG_A), eq(schema.treatmentItems.id, TREATMENT_ITEM_A)));

			assert.equal(invoice?.totalPriceKopecks, 252_000n);
			assert.equal(invoiceItem?.unitPriceKopecks, 252_000n);
			assert.equal(invoiceItem?.totalPriceKopecks, 252_000n);
			assert.equal(plan?.totalPriceKopecks, 252_000n);
			assert.equal(tItem?.priceKopecks, 252_000n);
			assert.equal(tItem?.unitPriceKopecks, 252_000n);
		});

		// Cleanup any residual test items created in other suites? Verify exact rows count in Org A
		await withFixtureTenant(ORG_A, async (tx) => {
			const items = await tx
				.select({ id: schema.serviceCatalogItems.id })
				.from(schema.serviceCatalogItems)
				.where(inArray(schema.serviceCatalogItems.organizationId, [ORG_A]));
			assert.equal(items.length, 2);
		});
	});

	test("6. CSV export neutralizes formula injection (=, +, -, @, \\t, \\r) while keeping Cyrillic and numeric prices", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/pricelist/export?format=csv",
			headers: { authorization: `Bearer ${tokenCsv}` },
		});
		assert.equal(res.statusCode, 200, res.body);
		assert.ok(String(res.headers["content-type"]).includes("text/csv"));
		assert.ok(res.body.startsWith("\uFEFF"), "CSV must start with UTF-8 BOM");

		const body = res.body;
		assert.ok(body.includes("'=A1+B1;'=CMD|' /C calc'!A0;"), `Formula = not neutralized: ${body}`);
		assert.ok(body.includes("P-1;'+1;"), `Formula + not neutralized: ${body}`);
		assert.ok(body.includes("AT-1;'@SUM(A1:A2);"), `Formula @ not neutralized: ${body}`);
		assert.ok(body.includes("TAB-1;'\t=1;"), `Formula \\t= not neutralized: ${body}`);
		assert.ok(body.includes("'-CMD|calc;'-2+3;"), `Formula - not neutralized: ${body}`);
		assert.ok(body.includes('CR-1;"\'\r=2";'), `Formula \\r= not neutralized: ${body}`);
		assert.ok(
			body.includes('A16.07.002.001;"Лечение глубокого кариеса; светоотверждаемая пломба";Терапия;therapist;1500.55;45;'),
			`Cyrillic / quoted semicolon / numeric price corrupted: ${body}`,
		);

		// Direct unit check on code/title formula injection in formatPricelistCsvRow (no unsafe casts)
		const hostileItem: ServiceCatalogItem = {
			id: generateUuidV7(),
			organizationId: ORG_CSV,
			code: "@HOST-1",
			title: "=HYPERLINK(\"http://evil\",\"Тест\")",
			aliases: [],
			category: "therapy",
			specialty: "therapist",
			basePriceRub: 1999.9,
			priceKopecks: 199_990,
			durationMinutes: 20,
			taxDeductible: false,
			active: false,
		};
		const row = formatPricelistCsvRow(hostileItem);
		assert.ok(
			row.includes("'@HOST-1;\"'=HYPERLINK(\"\"http://evil\"\",\"\"Тест\"\")\";Терапия;therapist;1999.9;20;"),
			`Hostile row not neutralized: ${row}`,
		);
	});
});
