/**
 * batch399NetworkPnlExpensesDeleteTz6G.test.ts
 *
 * Real PG18 + Fastify + tx-local unprivileged FORCE RLS role 6G suite for Batch399:
 * 1. `networkConsolidatedPnlService` (`extractExpenseDateIso` -> `resolveExpenseDateInClinicTz`):
 *    - `"2026-12-31T20:30:00.000Z"` maps to `2026-12-31` in `Europe/Moscow` (+03:00),
 *      `2027-01-01` in `Europe/Samara` (+04:00) and `Asia/Vladivostok` (+10:00).
 *    - Malformed `"2026-02-30"` falls back to `createdAt` in branch TZ without V8 rollover or PG crash.
 * 2. `DELETE /api/expenses/:id` (`resolveExpenseDateInClinicTz` + `assertAccountingPeriodOpen`):
 *    - Period `"2026-12"` closed, `"2027-01"` open.
 *    - ISO `"2026-12-31T20:30:00.000Z"` -> `409 AccountingPeriodClosed` in Moscow, `200` in Samara & Vladivostok.
 *    - Invalid `"2026-02-30"` with `createdAt = 2026-12-31T20:30:00.000Z` -> `409` in Moscow, `200` in Samara & Vladivostok.
 * 3. `resolveExpenseDateInClinicTz` rejects invalid ISO date rollover `"2026-02-30T20:30:00.000Z"`.
 * 4. `GET /api/reports/pnl` with empty period & negative-net-bucket revenue returns honest `null` margins/break-even.
 * 5. `withTxLocalRlsTesterRole` enforces `NOSUPERUSER NOBYPASSRLS` tenant isolation.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	accountingPeriods,
	cashBoxes,
	cashOperations,
	clinics,
	organizations,
	patients,
	payments,
	users,
} from "../../db/schema.js";
import { registerExpensesRoutes } from "../../routes/expenses.js";
import { registerFinancialPnlRoutes } from "../../routes/financialPnl.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { getNetworkConsolidatedPnlInTx } from "../../services/network/networkConsolidatedPnlService.js";
import {
	isValidExpenseCalendarDate,
	resolveExpenseDateInClinicTz,
} from "../../services/reports/managerReports/timezone.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch399-${randomUUID()}`;
const TEST_SECRET = "batch399-synthetic-secret-".padEnd(48, "z");

// 2026-12-31T20:30:00Z = 2026-12-31 23:30 MSK (+03) | 2027-01-01 00:30 Samara (+04) | 2027-01-01 06:30 Vladivostok (+10)
const ISO_NYE_SPLIT = "2026-12-31T20:30:00.000Z";
const CREATED_SAFE_JAN = new Date("2027-01-05T10:00:00.000Z");
const CREATED_NYE_SPLIT = new Date(ISO_NYE_SPLIT);

const ORG_MSK = fixtureUuid(NS, 1);
const CLINIC_MSK = fixtureUuid(NS, 2);
const OWNER_MSK = fixtureUuid(NS, 3);
const SESS_MSK = fixtureUuid(NS, 4);
const BOX_MSK = fixtureUuid(NS, 5);
const EXP_MSK_ISO = fixtureUuid(NS, 6);
const EXP_MSK_BAD = fixtureUuid(NS, 7);

const ORG_SAMARA = fixtureUuid(NS, 101);
const CLINIC_SAMARA = fixtureUuid(NS, 102);
const OWNER_SAMARA = fixtureUuid(NS, 103);
const SESS_SAMARA = fixtureUuid(NS, 104);
const BOX_SAMARA = fixtureUuid(NS, 105);
const EXP_SAMARA_ISO = fixtureUuid(NS, 106);
const EXP_SAMARA_BAD = fixtureUuid(NS, 107);

const ORG_VLAD = fixtureUuid(NS, 201);
const CLINIC_VLAD = fixtureUuid(NS, 202);
const OWNER_VLAD = fixtureUuid(NS, 203);
const SESS_VLAD = fixtureUuid(NS, 204);
const BOX_VLAD = fixtureUuid(NS, 205);
const EXP_VLAD_ISO = fixtureUuid(NS, 206);
const EXP_VLAD_BAD = fixtureUuid(NS, 207);

const ORG_NEG_PNL = fixtureUuid(NS, 301);
const CLINIC_NEG_PNL = fixtureUuid(NS, 302);
const OWNER_NEG_PNL = fixtureUuid(NS, 303);
const SESS_NEG_PNL = fixtureUuid(NS, 304);
const PAT_NEG_PNL = fixtureUuid(NS, 305);

const ALL_ORGS = [ORG_MSK, ORG_SAMARA, ORG_VLAD, ORG_NEG_PNL];

function makeHeaders(orgId: string, userId: string, sessionId: string): Record<string, string> {
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: orgId, type: "clinic" }, TEST_SECRET, 3600),
		[STAFF_TOKEN_HEADER]: signToken(
			{ organizationId: orgId, userId, role: "owner", sessionId },
			TEST_SECRET,
			3600,
		),
	};
}

async function seedTzOrg(params: {
	orgId: string;
	clinicId: string;
	ownerId: string;
	sessionId: string;
	boxId: string;
	expIsoId: string;
	expBadId: string;
	timezone: string;
	label: string;
}): Promise<void> {
	await withFixtureTenant(params.orgId, async (tx) => {
		await tx.insert(organizations).values({ id: params.orgId, name: params.label });
		await tx.insert(clinics).values({
			id: params.clinicId,
			organizationId: params.orgId,
			name: `Филиал ${params.label}`,
			timezone: params.timezone,
		});
		await tx.insert(users).values({
			id: params.ownerId,
			organizationId: params.orgId,
			fullName: `Руководитель ${params.label}`,
			role: "owner",
			isActive: true,
			currentSessionId: params.sessionId,
		});
		await tx.insert(accountingPeriods).values({
			organizationId: params.orgId,
			periodMonth: "2026-12",
			startDate: "2026-12-01",
			endDate: "2026-12-31",
			status: "closed",
			closedBy: params.ownerId,
			closedAt: new Date("2027-01-01T09:00:00.000Z"),
		});
		await tx.insert(cashBoxes).values({
			id: params.boxId,
			organizationId: params.orgId,
			name: "Расчётный счёт",
			type: "account",
			isMain: false,
			isCashless: true,
			balanceKopecks: 50_000_000n,
		});
		await tx.insert(cashOperations).values([
			{
				id: params.expIsoId,
				organizationId: params.orgId,
				clinicId: params.clinicId,
				cashBoxId: params.boxId,
				operationType: "expense",
				amountKopecks: 150_000n, // 1 500 RUB — ISO NYE boundary
				balanceBeforeKopecks: 50_000_000n,
				balanceAfterKopecks: 49_850_000n,
				reasonCode: 10,
				reasonText: "Расход новогодняя граница ISO",
				createdAt: CREATED_SAFE_JAN,
				metadata: {
					category: "utilities",
					expenseDate: ISO_NYE_SPLIT,
				},
			},
			{
				id: params.expBadId,
				organizationId: params.orgId,
				clinicId: params.clinicId,
				cashBoxId: params.boxId,
				operationType: "expense",
				amountKopecks: 250_000n, // 2 500 RUB — malformed 2026-02-30 -> fallback createdAt (NYE split)
				balanceBeforeKopecks: 49_850_000n,
				balanceAfterKopecks: 49_600_000n,
				reasonCode: 10,
				reasonText: "Расход с битой датой 2026-02-30",
				createdAt: CREATED_NYE_SPLIT,
				metadata: {
					category: "utilities",
					expenseDate: "2026-02-30",
				},
			},
		]);
	});
}

describe("Batch399 — Network P&L & Expenses DELETE TZ + P&L API Null Honesty (6G)", { concurrency: 1 }, () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
	};

	let app: FastifyInstance;
	let dbReady = true;
	let hMsk: Record<string, string> = {};
	let hSamara: Record<string, string> = {};
	let hVlad: Record<string, string> = {};
	let hNeg: Record<string, string> = {};

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		try {
			await purgeFixtureOrganizations(ALL_ORGS);
		} catch (err) {
			if (!isDatabaseUnavailable(err)) throw err;
			dbReady = false;
			return;
		}

		await seedTzOrg({
			orgId: ORG_MSK,
			clinicId: CLINIC_MSK,
			ownerId: OWNER_MSK,
			sessionId: SESS_MSK,
			boxId: BOX_MSK,
			expIsoId: EXP_MSK_ISO,
			expBadId: EXP_MSK_BAD,
			timezone: "Europe/Moscow",
			label: "Б399 МСК",
		});
		await seedTzOrg({
			orgId: ORG_SAMARA,
			clinicId: CLINIC_SAMARA,
			ownerId: OWNER_SAMARA,
			sessionId: SESS_SAMARA,
			boxId: BOX_SAMARA,
			expIsoId: EXP_SAMARA_ISO,
			expBadId: EXP_SAMARA_BAD,
			timezone: "Europe/Samara",
			label: "Б399 Самара",
		});
		await seedTzOrg({
			orgId: ORG_VLAD,
			clinicId: CLINIC_VLAD,
			ownerId: OWNER_VLAD,
			sessionId: SESS_VLAD,
			boxId: BOX_VLAD,
			expIsoId: EXP_VLAD_ISO,
			expBadId: EXP_VLAD_BAD,
			timezone: "Asia/Vladivostok",
			label: "Б399 Владивосток",
		});

		await withFixtureTenant(ORG_NEG_PNL, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_NEG_PNL, name: "Б399 НегПнл" });
			await tx.insert(clinics).values({
				id: CLINIC_NEG_PNL,
				organizationId: ORG_NEG_PNL,
				name: "Филиал Б399 НегПнл",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_NEG_PNL,
				organizationId: ORG_NEG_PNL,
				fullName: "Руководитель Б399",
				role: "owner",
				isActive: true,
				currentSessionId: SESS_NEG_PNL,
			});
			await tx.insert(patients).values({
				id: PAT_NEG_PNL,
				organizationId: ORG_NEG_PNL,
				fullName: "Пациент Б399",
			});
			await tx.insert(payments).values([
				{
					organizationId: ORG_NEG_PNL,
					patientId: PAT_NEG_PNL,
					amountKopecks: 100_000n,
					method: "card",
					status: "paid",
					paidAt: new Date("2026-12-15T10:00:00.000Z"),
					clientMutationId: `b399-pos-${NS}`,
				},
				{
					organizationId: ORG_NEG_PNL,
					patientId: PAT_NEG_PNL,
					amountKopecks: -150_000n,
					method: "cash",
					status: "refunded",
					paidAt: new Date("2026-12-15T11:00:00.000Z"),
					clientMutationId: `b399-ref-${NS}`,
				},
			]);
		});

		hMsk = makeHeaders(ORG_MSK, OWNER_MSK, SESS_MSK);
		hSamara = makeHeaders(ORG_SAMARA, OWNER_SAMARA, SESS_SAMARA);
		hVlad = makeHeaders(ORG_VLAD, OWNER_VLAD, SESS_VLAD);
		hNeg = makeHeaders(ORG_NEG_PNL, OWNER_NEG_PNL, SESS_NEG_PNL);

		app = createTenantTestApp();
		await app.register(registerExpensesRoutes);
		await app.register(registerFinancialPnlRoutes);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache();
		if (app) await app.close();
		if (dbReady) await purgeFixtureOrganizations(ALL_ORGS);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) Reflect.deleteProperty(process.env, k);
			else process.env[k] = v;
		}
		resetAuthSecretCacheForTests();
	});

	it("1. resolveExpenseDateInClinicTz & isValidExpenseCalendarDate reject Feb 30 rollover and handle NYE split", () => {
		assert.equal(isValidExpenseCalendarDate("2026-02-30"), false);
		assert.equal(isValidExpenseCalendarDate("2025-02-29"), false);
		assert.equal(isValidExpenseCalendarDate("2024-02-29"), true);

		assert.equal(resolveExpenseDateInClinicTz(ISO_NYE_SPLIT, CREATED_SAFE_JAN, "Europe/Moscow"), "2026-12-31");
		assert.equal(resolveExpenseDateInClinicTz(ISO_NYE_SPLIT, CREATED_SAFE_JAN, "Europe/Samara"), "2027-01-01");
		assert.equal(resolveExpenseDateInClinicTz(ISO_NYE_SPLIT, CREATED_SAFE_JAN, "Asia/Vladivostok"), "2027-01-01");

		assert.equal(resolveExpenseDateInClinicTz("2026-02-30", CREATED_NYE_SPLIT, "Europe/Moscow"), "2026-12-31");
		assert.equal(resolveExpenseDateInClinicTz("2026-02-30", CREATED_NYE_SPLIT, "Europe/Samara"), "2027-01-01");
		assert.equal(resolveExpenseDateInClinicTz("2026-02-30", CREATED_NYE_SPLIT, "Asia/Vladivostok"), "2027-01-01");

		// Must NOT silently roll 2026-02-30T20:30:00Z forward to 2026-03-02!
		assert.equal(
			resolveExpenseDateInClinicTz("2026-02-30T20:30:00.000Z", new Date("2027-01-02T10:00:00.000Z"), "Europe/Moscow"),
			"2027-01-02",
		);
	});

	it("2. networkConsolidatedPnlService resolves ISO NYE & invalid 2026-02-30 expenses in 3 RU timezones under FORCE RLS", async () => {
		assert.ok(dbReady);
		const selectTables = [
			"organizations",
			"clinics",
			"patients",
			"visits",
			"patient_invoices",
			"payments",
			"cash_operations",
			"warehouses",
			"inventory_transactions",
			"lab_orders",
			"inter_branch_clearing_entries",
			"chairs",
			"appointments",
			"clinic_settings_v2",
		] as const;

		const runPnl = (orgId: string, tz: string, from: string, to: string) =>
			withTxLocalRlsTesterRole({ tenantId: orgId, selectTables }, async (tx) => {
				const roleRow = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(roleRow.rows[0], { rolsuper: false, rolbypassrls: false });
				return getNetworkConsolidatedPnlInTx(tx, {
					organizationId: orgId,
					query: { from, to, hqTimezone: tz },
				});
			});

		// On 2026-12-31: Moscow has BOTH (150k + 250k = 400k), Samara & Vladivostok have 0
		const msk31 = await runPnl(ORG_MSK, "Europe/Moscow", "2026-12-31", "2026-12-31");
		const sam31 = await runPnl(ORG_SAMARA, "Europe/Samara", "2026-12-31", "2026-12-31");
		const vlad31 = await runPnl(ORG_VLAD, "Asia/Vladivostok", "2026-12-31", "2026-12-31");
		assert.equal(msk31.totals.operatingExpensesKopecks, 400_000);
		assert.equal(sam31.totals.operatingExpensesKopecks, 0);
		assert.equal(vlad31.totals.operatingExpensesKopecks, 0);

		// On 2027-01-01: Moscow has 0, Samara & Vladivostok have BOTH (400k)
		const msk01 = await runPnl(ORG_MSK, "Europe/Moscow", "2027-01-01", "2027-01-01");
		const sam01 = await runPnl(ORG_SAMARA, "Europe/Samara", "2027-01-01", "2027-01-01");
		const vlad01 = await runPnl(ORG_VLAD, "Asia/Vladivostok", "2027-01-01", "2027-01-01");
		assert.equal(msk01.totals.operatingExpensesKopecks, 0);
		assert.equal(sam01.totals.operatingExpensesKopecks, 400_000);
		assert.equal(vlad01.totals.operatingExpensesKopecks, 400_000);

		// Cross-tenant isolation check inside unprivileged RLS role
		await withTxLocalRlsTesterRole({ tenantId: ORG_MSK, selectTables: ["cash_operations"] }, async (tx) => {
			const leaked = await tx
				.select({ id: cashOperations.id })
				.from(cashOperations)
				.where(eq(cashOperations.organizationId, ORG_VLAD));
			assert.equal(leaked.length, 0);
		});
	});

	it("3. DELETE /api/expenses/:id enforces closed period 2026-12 using clinicTimezone for ISO NYE & invalid 2026-02-30", async () => {
		assert.ok(dbReady);

		// Moscow: both ISO NYE & bad 2026-02-30 resolve to 2026-12-31 (closed period 2026-12) -> 409
		for (const id of [EXP_MSK_ISO, EXP_MSK_BAD]) {
			const res = await app.inject({
				method: "DELETE",
				url: `/api/expenses/${id}`,
				headers: { ...hMsk, "idempotency-key": generateUuidV7() },
			});
			assert.equal(res.statusCode, 409, `Expected 409 in Moscow for ${id}: ${res.body}`);
		}

		// Samara & Vladivostok: both resolve to 2027-01-01 (open period 2027-01) -> 200
		for (const [label, headers, ids] of [
			["Samara", hSamara, [EXP_SAMARA_ISO, EXP_SAMARA_BAD]],
			["Vladivostok", hVlad, [EXP_VLAD_ISO, EXP_VLAD_BAD]],
		] as const) {
			for (const id of ids) {
				const res = await app.inject({
					method: "DELETE",
					url: `/api/expenses/${id}`,
					headers: { ...headers, "idempotency-key": generateUuidV7() },
				});
				assert.equal(res.statusCode, 200, `Expected 200 in ${label} for ${id}: ${res.body}`);
			}
		}
	});

	it("4. GET /api/reports/pnl returns null margins & break-even when revenue is empty or zeroed by refunds", async () => {
		assert.ok(dbReady);

		// Empty period in ORG_NEG_PNL (January 2027)
		const emptyRes = await app.inject({
			method: "GET",
			url: "/api/reports/pnl?from=2027-01-01&to=2027-01-31",
			headers: hNeg,
		});
		assert.equal(emptyRes.statusCode, 200, emptyRes.body);
		const emptyData = emptyRes.json().data;
		assert.equal(emptyData.grossRevenueRub, 0);
		assert.equal(emptyData.grossMarginPct, null);
		assert.equal(emptyData.ebitdaMarginPct, null);
		assert.equal(emptyData.netMarginPct, null);
		assert.equal(emptyData.breakEven.contributionMarginRatio, null);
		assert.equal(emptyData.breakEven.breakEvenRevenueRub, null);
		assert.equal(emptyData.breakEven.breakEvenVisitsCount, null);
		assert.equal(emptyData.breakEven.marginOfSafetyPct, null);
		assert.equal(emptyData.breakEven.isBreakEvenReached, false);
		assert.equal(emptyData.chairEconomics.costPerOccupiedChairHourRub, null);

		// Negative net revenue bucket (+1000 card, -1500 cash refund -> -500 net revenue)
		const negRes = await app.inject({
			method: "GET",
			url: "/api/reports/pnl?from=2026-12-01&to=2026-12-31",
			headers: hNeg,
		});
		assert.equal(negRes.statusCode, 200, negRes.body);
		const negData = negRes.json().data;
		assert.equal(negData.grossRevenueRub, -500);
		assert.equal(negData.grossMarginPct, null);
		assert.equal(negData.ebitdaMarginPct, null);
		assert.equal(negData.netMarginPct, null);
		assert.equal(negData.breakEven.contributionMarginRatio, null);
		assert.equal(negData.breakEven.breakEvenRevenueRub, null);
		assert.equal(negData.breakEven.breakEvenVisitsCount, null);
		assert.equal(negData.breakEven.marginOfSafetyPct, null);
		assert.equal(negData.breakEven.isBreakEvenReached, false);
	});
});
