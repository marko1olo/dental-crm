/**
 * batch382PnlExpensesIsoTzAndValidation6G.test.ts
 *
 * Real PG18 + Fastify + tx-local unprivileged FORCE RLS role 6G suite for Batch382:
 * 1. `expenseDateInClinicTzSql` + `GET /api/reports/pnl` + `GET /api/expenses`:
 *    - Pure calendar `YYYY-MM-DD` stays untouched in all 3 RU timezones.
 *    - Full ISO `timestamptz` with `Z` / `±HH:MM` converts in clinic IANA TZ across midnight:
 *      `"2026-12-30T20:30:00.000Z"` -> `2026-12-30` in `Europe/Moscow` (+03:00),
 *      `2026-12-31` in `Europe/Samara` (+04:00) and `Asia/Vladivostok` (+10:00).
 *    - `"2026-12-30T14:30:00.000Z"` -> `2026-12-30` in `Europe/Moscow` & `Europe/Samara`,
 *      `2026-12-31` in `Asia/Vladivostok` (+10:00).
 *    - Legacy malformed metadata `expenseDate` (`"2026-13-45"`, `"2026-02-30"`) never crashes
 *      PG18 with 22008/22007 — `pg_input_is_valid` guards the cast and falls back to `created_at` in clinic TZ.
 * 2. Strict calendar validation (`400`, never `500`):
 *    - `POST /api/expenses` rejects `"2026-13-45"`, `"2026-02-30"`, `"2025-02-29"` with 400
 *      and accepts leap day `"2024-02-29"`.
 *    - `GET /api/expenses` rejects invalid `startDate` / `endDate` (`"2026-13-45"`, `"2026-02-30"`) with 400.
 *    - `GET /api/reports/pnl` rejects impossible calendar `from` / `to` (`"2026-13-45"`, `"2026-02-30"`) with 400
 *      instead of silently falling back to `defaultPeriod`.
 * 3. Direct PG18 FORCE RLS isolation verified via `withTxLocalRlsTesterRole` (`NOSUPERUSER NOBYPASSRLS`).
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7, rublesToKopecks } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	cashBoxes,
	cashOperations,
	clinics,
	organizations,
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
import { expenseDateInClinicTzSql } from "../../services/reports/managerReports/timezone.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch382-${randomUUID()}`;
const TEST_SECRET = "batch382-synthetic-secret-".padEnd(48, "x");

// 2026-12-30T20:30:00Z = 2026-12-30 23:30 MSK (+03) | 2026-12-31 00:30 Samara (+04) | 2026-12-31 06:30 Vladivostok (+10)
const ISO_MSK_30_SAMARA_31 = "2026-12-30T20:30:00.000Z";
// 2026-12-30T14:30:00Z = 2026-12-30 17:30 MSK (+03) | 2026-12-30 18:30 Samara (+04) | 2026-12-31 00:30 Vladivostok (+10)
const ISO_SAMARA_30_VLAD_31 = "2026-12-30T14:30:00.000Z";
const CREATED_FALLBACK_MSK_30 = new Date("2026-12-30T10:00:00.000Z");

const ORG_MSK = fixtureUuid(NS, 1);
const CLINIC_MSK = fixtureUuid(NS, 2);
const OWNER_MSK = fixtureUuid(NS, 3);
const SESS_MSK = fixtureUuid(NS, 4);
const BOX_MSK = fixtureUuid(NS, 5);

const ORG_SAMARA = fixtureUuid(NS, 101);
const CLINIC_SAMARA = fixtureUuid(NS, 102);
const OWNER_SAMARA = fixtureUuid(NS, 103);
const SESS_SAMARA = fixtureUuid(NS, 104);
const BOX_SAMARA = fixtureUuid(NS, 105);

const ORG_VLAD = fixtureUuid(NS, 201);
const CLINIC_VLAD = fixtureUuid(NS, 202);
const OWNER_VLAD = fixtureUuid(NS, 203);
const SESS_VLAD = fixtureUuid(NS, 204);
const BOX_VLAD = fixtureUuid(NS, 205);

const ALL_ORGS = [ORG_MSK, ORG_SAMARA, ORG_VLAD];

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

async function seedClinicOrg(params: {
	orgId: string;
	clinicId: string;
	ownerId: string;
	sessionId: string;
	boxId: string;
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
				organizationId: params.orgId,
				cashBoxId: params.boxId,
				operationType: "expense",
				amountKopecks: 100_000n, // 1 000 RUB — ISO_MSK_30_SAMARA_31
				balanceBeforeKopecks: 50_000_000n,
				balanceAfterKopecks: 49_900_000n,
				reasonCode: 10,
				reasonText: "Расход граница МСК/Самара",
				createdAt: CREATED_FALLBACK_MSK_30,
				metadata: {
					category: "utilities",
					expenseDate: ISO_MSK_30_SAMARA_31,
				},
			},
			{
				organizationId: params.orgId,
				cashBoxId: params.boxId,
				operationType: "expense",
				amountKopecks: 200_000n, // 2 000 RUB — ISO_SAMARA_30_VLAD_31
				balanceBeforeKopecks: 49_900_000n,
				balanceAfterKopecks: 49_700_000n,
				reasonCode: 10,
				reasonText: "Расход граница Самара/Владивосток",
				createdAt: CREATED_FALLBACK_MSK_30,
				metadata: {
					category: "utilities",
					expenseDate: ISO_SAMARA_30_VLAD_31,
				},
			},
			{
				organizationId: params.orgId,
				cashBoxId: params.boxId,
				operationType: "expense",
				amountKopecks: 30_000n, // 300 RUB — pure YYYY-MM-DD 2026-12-31
				balanceBeforeKopecks: 49_700_000n,
				balanceAfterKopecks: 49_670_000n,
				reasonCode: 10,
				reasonText: "Чистая календарная дата 31 декабря",
				createdAt: CREATED_FALLBACK_MSK_30,
				metadata: {
					category: "utilities",
					expenseDate: "2026-12-31",
				},
			},
			{
				organizationId: params.orgId,
				cashBoxId: params.boxId,
				operationType: "expense",
				amountKopecks: 40_000n, // 400 RUB — legacy corrupt metadata date -> fallback createdAt (2026-12-30)
				balanceBeforeKopecks: 49_670_000n,
				balanceAfterKopecks: 49_630_000n,
				reasonCode: 10,
				reasonText: "Старый расход с битой датой 2026-13-45",
				createdAt: CREATED_FALLBACK_MSK_30,
				metadata: {
					category: "utilities",
					expenseDate: "2026-13-45",
				},
			},
			{
				organizationId: params.orgId,
				cashBoxId: params.boxId,
				operationType: "expense",
				amountKopecks: 50_000n, // 500 RUB — legacy non-existent date -> fallback createdAt (2026-12-30)
				balanceBeforeKopecks: 49_630_000n,
				balanceAfterKopecks: 49_580_000n,
				reasonCode: 10,
				reasonText: "Старый расход с битой датой 2026-02-30",
				createdAt: CREATED_FALLBACK_MSK_30,
				metadata: {
					category: "utilities",
					expenseDate: "2026-02-30",
				},
			},
		]);
	});
}

describe("Batch382 — P&L & Expenses ISO expenseDate 3-TZ + Strict 400 Validation (6G)", { concurrency: 1 }, () => {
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

		await seedClinicOrg({
			orgId: ORG_MSK,
			clinicId: CLINIC_MSK,
			ownerId: OWNER_MSK,
			sessionId: SESS_MSK,
			boxId: BOX_MSK,
			timezone: "Europe/Moscow",
			label: "Б382 МСК",
		});
		await seedClinicOrg({
			orgId: ORG_SAMARA,
			clinicId: CLINIC_SAMARA,
			ownerId: OWNER_SAMARA,
			sessionId: SESS_SAMARA,
			boxId: BOX_SAMARA,
			timezone: "Europe/Samara",
			label: "Б382 Самара",
		});
		await seedClinicOrg({
			orgId: ORG_VLAD,
			clinicId: CLINIC_VLAD,
			ownerId: OWNER_VLAD,
			sessionId: SESS_VLAD,
			boxId: BOX_VLAD,
			timezone: "Asia/Vladivostok",
			label: "Б382 Владивосток",
		});

		hMsk = makeHeaders(ORG_MSK, OWNER_MSK, SESS_MSK);
		hSamara = makeHeaders(ORG_SAMARA, OWNER_SAMARA, SESS_SAMARA);
		hVlad = makeHeaders(ORG_VLAD, OWNER_VLAD, SESS_VLAD);

		app = createTenantTestApp();
		await app.register(registerFinancialPnlRoutes);
		await app.register(registerExpensesRoutes);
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

	it("1. GET /api/reports/pnl resolves ISO expenseDate in 3 RU timezones & survives legacy corrupt dates", async () => {
		assert.ok(dbReady);

		// Day 2026-12-31 operating expenses (in kopecks):
		// - Europe/Moscow:     only pure 2026-12-31 (300 RUB = 30 000 kop)
		// - Europe/Samara:     pure 300 + ISO_MSK_30_SAMARA_31 1 000 = 1 300 RUB (130 000 kop)
		// - Asia/Vladivostok:  pure 300 + ISO_MSK_30_SAMARA_31 1 000 + ISO_SAMARA_30_VLAD_31 2 000 = 3 300 RUB (330 000 kop)
		const expected31: Array<readonly [string, Record<string, string>, number]> = [
			["Europe/Moscow", hMsk, rublesToKopecks(300)],
			["Europe/Samara", hSamara, rublesToKopecks(1300)],
			["Asia/Vladivostok", hVlad, rublesToKopecks(3300)],
		];

		for (const [tz, headers, expectedKop] of expected31) {
			const res = await app.inject({
				method: "GET",
				url: "/api/reports/pnl?from=2026-12-31&to=2026-12-31",
				headers,
			});
			assert.equal(res.statusCode, 200, `${tz}: ${res.body}`);
			assert.equal(
				res.json().data.operatingExpensesKopecks,
				expectedKop,
				`${tz} operatingExpensesKopecks on 2026-12-31`,
			);
			assert.equal(
				res.json().data.timeseries?.[0]?.expensesKopecks,
				expectedKop,
				`${tz} timeseries expensesKopecks on 2026-12-31`,
			);
		}

		// Day 2026-12-30 includes corrupted legacy metadata (400 + 500 = 900 RUB via createdAt fallback):
		// - Europe/Moscow:     900 + 1 000 + 2 000 = 3 900 RUB (390 000 kop)
		// - Europe/Samara:     900 + 2 000 = 2 900 RUB (290 000 kop)
		// - Asia/Vladivostok:  900 RUB (90 000 kop)
		const expected30: Array<readonly [string, Record<string, string>, number]> = [
			["Europe/Moscow", hMsk, rublesToKopecks(3900)],
			["Europe/Samara", hSamara, rublesToKopecks(2900)],
			["Asia/Vladivostok", hVlad, rublesToKopecks(900)],
		];

		for (const [tz, headers, expectedKop] of expected30) {
			const res = await app.inject({
				method: "GET",
				url: "/api/reports/pnl?from=2026-12-30&to=2026-12-30",
				headers,
			});
			assert.equal(res.statusCode, 200, `${tz}: ${res.body}`);
			assert.equal(
				res.json().data.operatingExpensesKopecks,
				expectedKop,
				`${tz} operatingExpensesKopecks on 2026-12-30`,
			);
			assert.equal(
				res.json().data.timeseries?.[0]?.expensesKopecks,
				expectedKop,
				`${tz} timeseries expensesKopecks on 2026-12-30`,
			);
		}
	});

	it("2. GET /api/expenses resolves ISO expenseDate in 3 RU timezones & returns normalized YYYY-MM-DD", async () => {
		assert.ok(dbReady);

		const cases: Array<readonly [string, Record<string, string>, number[]]> = [
			["Europe/Moscow", hMsk, [30_000]],
			["Europe/Samara", hSamara, [30_000, 100_000]],
			["Asia/Vladivostok", hVlad, [30_000, 100_000, 200_000]],
		];

		for (const [tz, headers, expectedAmounts] of cases) {
			const res = await app.inject({
				method: "GET",
				url: "/api/expenses?startDate=2026-12-31&endDate=2026-12-31",
				headers,
			});
			assert.equal(res.statusCode, 200, `${tz}: ${res.body}`);
			const rows: Array<{ amountKopecks: number; expenseDate: string }> = res.json().data;
			const actualAmounts = rows.map((r) => r.amountKopecks).sort((a, b) => a - b);
			assert.deepEqual(actualAmounts, expectedAmounts, `${tz} GET /api/expenses on 2026-12-31`);
			for (const row of rows) {
				assert.equal(row.expenseDate, "2026-12-31", `${tz} returned normalized date`);
			}
		}

		// Corrupt legacy dates fall back cleanly to createdAt date (2026-12-30) in GET /api/expenses too
		const resMsk30 = await app.inject({
			method: "GET",
			url: "/api/expenses?startDate=2026-12-30&endDate=2026-12-30",
			headers: hMsk,
		});
		assert.equal(resMsk30.statusCode, 200, resMsk30.body);
		const amounts30 = (resMsk30.json().data as Array<{ amountKopecks: number }>)
			.map((r) => r.amountKopecks)
			.sort((a, b) => a - b);
		assert.deepEqual(amounts30, [40_000, 50_000, 100_000, 200_000]);
	});

	it("3. Rejects invalid calendar dates (2026-13-45, 2026-13-01, 2026-02-30, 2025-02-29, '') with 400 across POST/GET /api/expenses & GET /api/reports/pnl", async () => {
		assert.ok(dbReady);
		const badDates = ["2026-13-45", "2026-13-01", "2026-02-30", "2025-02-29", ""];

		for (const bad of badDates) {
			const postRes = await app.inject({
				method: "POST",
				url: "/api/expenses",
				headers: { ...hMsk, "idempotency-key": generateUuidV7() },
				payload: {
					category: "utilities",
					amountKopecks: 15_000,
					expenseDate: bad,
					paymentMethod: "cashless_invoice",
				},
			});
			assert.equal(postRes.statusCode, 400, `POST /api/expenses ${bad}: ${postRes.body}`);
			assert.equal(postRes.json().error, "ValidationError");

			const getStartRes = await app.inject({
				method: "GET",
				url: `/api/expenses?startDate=${bad}`,
				headers: hMsk,
			});
			assert.equal(getStartRes.statusCode, 400, `GET /api/expenses startDate=${bad}`);

			const getEndRes = await app.inject({
				method: "GET",
				url: `/api/expenses?endDate=${bad}`,
				headers: hMsk,
			});
			assert.equal(getEndRes.statusCode, 400, `GET /api/expenses endDate=${bad}`);

			const pnlFromRes = await app.inject({
				method: "GET",
				url: `/api/reports/pnl?from=${bad}&to=2026-12-31`,
				headers: hMsk,
			});
			assert.equal(pnlFromRes.statusCode, 400, `GET /api/reports/pnl from=${bad}`);

			const pnlToRes = await app.inject({
				method: "GET",
				url: `/api/reports/pnl?from=2026-12-01&to=${bad}`,
				headers: hMsk,
			});
			assert.equal(pnlToRes.statusCode, 400, `GET /api/reports/pnl to=${bad}`);
		}

		// Valid leap day 2024-02-29 is accepted
		const leapRes = await app.inject({
			method: "POST",
			url: "/api/expenses",
			headers: { ...hMsk, "idempotency-key": generateUuidV7() },
			payload: {
				category: "utilities",
				amountKopecks: 12_500,
				expenseDate: "2024-02-29",
				paymentMethod: "cashless_invoice",
			},
		});
		assert.equal(leapRes.statusCode, 201, leapRes.body);
		assert.equal(leapRes.json().data.expenseDate, "2024-02-29");
	});

	it("4. Direct PG18 FORCE RLS isolation via withTxLocalRlsTesterRole + expenseDateInClinicTzSql", async () => {
		assert.ok(dbReady);
		const selectTables = ["cash_operations"] as const;

		const vlad31Count = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_VLAD, selectTables },
			async (tx) => {
				const roleRow = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(roleRow.rows[0], { rolsuper: false, rolbypassrls: false });
				const dateExpr = expenseDateInClinicTzSql(
					cashOperations.metadata,
					cashOperations.createdAt,
					"Asia/Vladivostok",
				);
				const rows = await tx
					.select({ id: cashOperations.id })
					.from(cashOperations)
					.where(
						and(
							eq(cashOperations.operationType, "expense"),
							sql`${dateExpr} = '2026-12-31'::date`,
						),
					);
				return rows.length;
			},
		);
		assert.equal(vlad31Count, 3);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_MSK, selectTables },
			async (tx) => {
				const foreignRows = await tx
					.select({ id: cashOperations.id })
					.from(cashOperations)
					.where(eq(cashOperations.organizationId, ORG_VLAD));
				assert.equal(foreignRows.length, 0);
			},
		);
	});
});
