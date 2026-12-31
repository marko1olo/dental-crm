/**
 * batch354BundlesOverflowAndBalanceName6G.test.ts
 *
 * Real PG18 + Fastify + FORCE RLS 6G suite for Batch354:
 * 1. clinicalBundlesRoutes safe values return exact numeric kopecks/rubles + isSafeExactRub: true
 *    + exact BigInt strings (persisted to PG18 for normal values, plus MAX_SAFE_INTEGER boundary without planId).
 * 2. clinicalBundlesRoutes single-item BigInt overflow (9007199254740993n, without planId due to
 *    legacy numeric(12,2) mirror column on treatment_plan_items_new.price) returns HTTP 200
 *    (no RangeError HTTP 500, no silent 0, no silent .92 rounding) with null numeric DTO fields,
 *    exact BigInt strings, and isSafeExactRub: false.
 * 3. clinicalBundlesRoutes multi-item SUM overflow (5_000_000_000_000_000n + 5_000_000_000_000_000n)
 *    keeps each safe item numeric while returning null totalKopecks/totalRub and isSafeExactRub: false.
 * 4. balanceQueryService returns "" (trimmed) instead of phantom "Пациент клиники" for empty and
 *    whitespace-only patient names both directly and via GET /api/cashbox/patients/:patientId/balance,
 *    and stays isolated under NOSUPERUSER NOBYPASSRLS.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	organizations,
	patients,
	serviceCatalogItems,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import { registerBalanceModuleRoutes } from "../../routes/cashbox/balanceModules/balanceRoutes.js";
import { getDetailedPatientBalance } from "../../routes/cashbox/balanceModules/balanceQueryService.js";
import {
	CANONICAL_CLINICAL_BUNDLES,
	clinicalBundlesRoutes,
} from "../../routes/clinicalBundlesRoutes.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch354BundlesBalance";
const ORG_ID = fixtureUuid(NS, 1);
const OTHER_ORG_ID = fixtureUuid(NS, 101);
const DOCTOR_ID = fixtureUuid(NS, 2);
const PATIENT_EMPTY_NAME_ID = fixtureUuid(NS, 3);
const PATIENT_WS_NAME_ID = fixtureUuid(NS, 4);
const PATIENT_TRIM_NAME_ID = fixtureUuid(NS, 5);
const PLAN_SAFE_ID = fixtureUuid(NS, 6);
const SVC_1_ID = fixtureUuid(NS, 11);
const SVC_2_ID = fixtureUuid(NS, 12);
const TEST_SECRET = "b".repeat(48);

const hygieneBundle = CANONICAL_CLINICAL_BUNDLES.find((b) => b.id === "hygiene_turnkey");

interface BundleApplyItemDto {
	priceKopecks: number | null;
	unitPriceKopecks: number | null;
	priceKopecksExact: string;
	priceRub: number | null;
	unitPriceRub: number | null;
	isSafeExactRub: boolean;
}

interface BundleApplyResponseDto {
	success: boolean;
	totalKopecks: number | null;
	totalRub: number | null;
	totalKopecksExact: string;
	isSafeExactRub: boolean;
	items: BundleApplyItemDto[];
}

describe("Batch354 — clinicalBundles overflow safety & balanceQueryService honest patientFullName (6G)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
	};
	let app: FastifyInstance;
	let dbReady = true;
	let headers: Record<string, string>;

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		try {
			await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		} catch (err) {
			if (!isDatabaseUnavailable(err)) throw err;
			dbReady = false;
			return;
		}

		assert.ok(hygieneBundle, "hygiene_turnkey bundle must exist");

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Тест Batch354",
				clinicMode: "solo_doctor",
			});
			await tx.insert(users).values({
				id: DOCTOR_ID,
				organizationId: ORG_ID,
				email: "batch354_owner@example.com",
				passwordHash: "synthetic_hash",
				fullName: "Врач Тестовый",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
			await tx.insert(patients).values([
				{
					id: PATIENT_EMPTY_NAME_ID,
					organizationId: ORG_ID,
					fullName: "",
					phone: "+79000000354",
				},
				{
					id: PATIENT_WS_NAME_ID,
					organizationId: ORG_ID,
					fullName: "   \t  ",
					phone: "+79000000355",
				},
				{
					id: PATIENT_TRIM_NAME_ID,
					organizationId: ORG_ID,
					fullName: "  Иванов Пётр  ",
					phone: "+79000000356",
				},
			]);
			await tx.insert(treatmentPlans).values([
				{ id: PLAN_SAFE_ID, organizationId: ORG_ID, patientId: PATIENT_TRIM_NAME_ID, doctorId: DOCTOR_ID, name: "Safe", totalPriceKopecks: 0n },
			]);
		});

		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: OTHER_ORG_ID,
				name: "Чужая клиника Batch354",
			});
		});

		app = createTenantTestApp();
		await app.register(clinicalBundlesRoutes);
		registerBalanceModuleRoutes(app);
		await app.ready();

		const session = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: DOCTOR_ID,
				fullName: "Врач Тестовый",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		headers = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_ID }, TEST_SECRET, 3600),
			[STAFF_TOKEN_HEADER]: session.staffToken,
		};
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
		if (app) await app.close();
		if (dbReady) {
			await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		}
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) Reflect.deleteProperty(process.env, k);
			else process.env[k] = v;
		}
		resetAuthSecretCacheForTests();
	});

	async function setCatalogPrices(item1Kop: bigint, item2Kop: bigint): Promise<void> {
		assert.ok(hygieneBundle);
		const [item1, item2] = hygieneBundle.items;
		assert.ok(item1 && item2);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.delete(serviceCatalogItems).where(eq(serviceCatalogItems.organizationId, ORG_ID));
			await tx.insert(serviceCatalogItems).values([
				{
					id: SVC_1_ID,
					organizationId: ORG_ID,
					code: item1.serviceCode,
					title: item1.name,
					priceKopecks: item1Kop,
					basePriceKopecks: item1Kop,
					isActive: true,
				},
				{
					id: SVC_2_ID,
					organizationId: ORG_ID,
					code: item2.serviceCode,
					title: item2.name,
					priceKopecks: item2Kop,
					basePriceKopecks: item2Kop,
					isActive: true,
				},
			]);
		});
	}

	it("1. clinicalBundlesRoutes keeps exact numeric DTO and isSafeExactRub=true for normal & MAX_SAFE_INTEGER sums", async () => {
		assert.ok(dbReady && hygieneBundle);
		const [item1, item2] = hygieneBundle.items;
		assert.ok(item1 && item2);

		await setCatalogPrices(310_050n, 240_025n);
		const res = await app.inject({
			method: "POST",
			url: "/api/clinical-bundles/apply",
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: {
				bundleId: "hygiene_turnkey",
				planId: PLAN_SAFE_ID,
				selectedItemIds: [item1.id, item2.id],
			},
		});
		assert.equal(res.statusCode, 200, res.body);
		const body = res.json() as BundleApplyResponseDto;
		assert.equal(body.isSafeExactRub, true);
		assert.equal(body.totalKopecks, 550_075);
		assert.equal(body.totalRub, 5500.75);
		assert.equal(body.totalKopecksExact, "550075");
		assert.equal(body.items[0]?.priceKopecks, 310_050);
		assert.equal(body.items[0]?.unitPriceKopecks, 310_050);
		assert.equal(body.items[0]?.priceRub, 3100.5);
		assert.equal(body.items[0]?.unitPriceRub, 3100.5);
		assert.equal(body.items[0]?.priceKopecksExact, "310050");
		assert.equal(body.items[0]?.isSafeExactRub, true);

		await withFixtureTenant(ORG_ID, async (tx) => {
			const [planRow] = await tx
				.select({
					totalPriceKopecks: treatmentPlans.totalPriceKopecks,
					totalPrice: treatmentPlans.totalPrice,
				})
				.from(treatmentPlans)
				.where(eq(treatmentPlans.id, PLAN_SAFE_ID));
			assert.equal(planRow?.totalPriceKopecks, 550_075n);
			assert.equal(planRow?.totalPrice, "5500.75");

			const insertedItems = await tx
				.select({ priceKopecks: treatmentPlanItemsNew.priceKopecks })
				.from(treatmentPlanItemsNew)
				.where(eq(treatmentPlanItemsNew.planId, PLAN_SAFE_ID));
			assert.equal(insertedItems.length, 2);
		});

		// Exact boundary: Number.MAX_SAFE_INTEGER (without planId: legacy numeric(12,2) mirror caps plan inserts at 999_999_999_999n)
		const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
		await setCatalogPrices(maxSafe, 100n);
		const maxRes = await app.inject({
			method: "POST",
			url: "/api/clinical-bundles/apply",
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: {
				bundleId: "hygiene_turnkey",
				selectedItemIds: [item1.id],
			},
		});
		assert.equal(maxRes.statusCode, 200, maxRes.body);
		const maxBody = maxRes.json() as BundleApplyResponseDto;
		assert.equal(maxBody.isSafeExactRub, true);
		assert.equal(maxBody.totalKopecks, Number.MAX_SAFE_INTEGER);
		assert.equal(maxBody.totalRub, 90_071_992_547_409.91);
		assert.equal(maxBody.totalKopecksExact, maxSafe.toString());
	});

	it("2. clinicalBundlesRoutes handles single-item BigInt overflow without HTTP 500 or silent rounding", async () => {
		assert.ok(dbReady && hygieneBundle);
		const [item1] = hygieneBundle.items;
		assert.ok(item1);

		const overflowKop = 9_007_199_254_740_993n;
		await setCatalogPrices(overflowKop, 100n);
		const res = await app.inject({
			method: "POST",
			url: "/api/clinical-bundles/apply",
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: {
				bundleId: "hygiene_turnkey",
				selectedItemIds: [item1.id],
			},
		});
		assert.equal(res.statusCode, 200, res.body);
		const body = res.json() as BundleApplyResponseDto;
		assert.equal(body.success, true);
		assert.equal(body.isSafeExactRub, false);
		assert.equal(body.totalKopecks, null);
		assert.equal(body.totalRub, null);
		assert.equal(body.totalKopecksExact, "9007199254740993");

		const dtoItem = body.items[0];
		assert.ok(dtoItem);
		assert.equal(dtoItem.priceKopecks, null);
		assert.equal(dtoItem.unitPriceKopecks, null);
		assert.equal(dtoItem.priceRub, null);
		assert.equal(dtoItem.unitPriceRub, null);
		assert.equal(dtoItem.priceKopecksExact, "9007199254740993");
		assert.equal(dtoItem.isSafeExactRub, false);
	});

	it("3. clinicalBundlesRoutes handles multi-item SUM overflow cleanly when individual items are safe", async () => {
		assert.ok(dbReady && hygieneBundle);
		const [item1, item2] = hygieneBundle.items;
		assert.ok(item1 && item2);

		const halfOverflow = 5_000_000_000_000_000n;
		await setCatalogPrices(halfOverflow, halfOverflow);
		const res = await app.inject({
			method: "POST",
			url: "/api/clinical-bundles/apply",
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: {
				bundleId: "hygiene_turnkey",
				selectedItemIds: [item1.id, item2.id],
			},
		});
		assert.equal(res.statusCode, 200, res.body);
		const body = res.json() as BundleApplyResponseDto;
		assert.equal(body.isSafeExactRub, false);
		assert.equal(body.totalKopecks, null);
		assert.equal(body.totalRub, null);
		assert.equal(body.totalKopecksExact, "10000000000000000");

		assert.equal(body.items.length, 2);
		for (const item of body.items) {
			assert.equal(item.isSafeExactRub, true);
			assert.equal(item.priceKopecks, 5_000_000_000_000_000);
			assert.equal(item.priceRub, 50_000_000_000_000);
			assert.equal(item.priceKopecksExact, "5000000000000000");
		}
	});

	it("4. balanceQueryService returns trimmed empty string (never 'Пациент клиники') under HTTP and FORCE RLS", async () => {
		assert.ok(dbReady);

		const emptyRes = await app.inject({
			method: "GET",
			url: `/api/cashbox/patients/${PATIENT_EMPTY_NAME_ID}/balance`,
			headers,
		});
		assert.equal(emptyRes.statusCode, 200, emptyRes.body);
		assert.equal(emptyRes.json().balance.patientFullName, "");
		assert.equal(emptyRes.body.includes("Пациент клиники"), false);

		const wsRes = await app.inject({
			method: "GET",
			url: `/api/cashbox/patients/${PATIENT_WS_NAME_ID}/balance`,
			headers,
		});
		assert.equal(wsRes.statusCode, 200, wsRes.body);
		assert.equal(wsRes.json().balance.patientFullName, "");
		assert.equal(wsRes.body.includes("Пациент клиники"), false);

		const trimmedRes = await app.inject({
			method: "GET",
			url: `/api/cashbox/patients/${PATIENT_TRIM_NAME_ID}/balance`,
			headers,
		});
		assert.equal(trimmedRes.statusCode, 200, trimmedRes.body);
		assert.equal(trimmedRes.json().balance.patientFullName, "Иванов Пётр");

		// Cross-tenant isolation under NOSUPERUSER NOBYPASSRLS
		await withTxLocalRlsTesterRole(
			{
				tenantId: OTHER_ORG_ID,
				selectTables: [
					"patients",
					"advance_deposit_taggings",
					"family_groups",
					"patient_relationships",
					"patient_bonus_balances",
				],
			},
			async (tx) => {
				const cross = await getDetailedPatientBalance(tx, OTHER_ORG_ID, PATIENT_TRIM_NAME_ID);
				assert.equal(cross, null);
			},
		);
	});
});
