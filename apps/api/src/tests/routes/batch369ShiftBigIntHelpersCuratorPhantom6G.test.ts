/**
 * batch369ShiftBigIntHelpersCuratorPhantom6G.test.ts
 *
 * Real PG18 + Fastify + tx-local unprivileged FORCE RLS role 6G suite for Batch369:
 * 1. shiftLifecycleRoutes:
 *    - GET /api/cashbox/shifts uses requireSafeKopecksNumber on start/closing/income/expense BIGINTs
 *      (returns exact safe values incl. MAX_SAFE_INTEGER, throws RangeError on > 2^53).
 *    - GET /api/cashbox/shifts returns "" (never phantom "Кассир клиники") when cashier fullName is blank/missing.
 *    - POST /api/cashbox/shift/open resolves real DB staff name via resolveEffectiveCashierFullName
 *      (never phantom "Кассир клиники" when principal.fullName is empty, and "" when org staff has blank names).
 *    - Direct PG18 FORCE RLS isolation verified via withTxLocalRlsTesterRole.
 * 2. advanceHelpers.resolveSafeKopecks:
 *    - rejects unsafe bigint (> 2^53), NaN, Infinity, invalid rubVal ("abc", "12px") with RangeError
 *      instead of silent 0 coercion; preserves exact kopecks and valid rubVal strings ("1 500,50").
 * 3. installmentHelpers.resolveSafeKopecks:
 *    - rejects unsafe bigint (> 2^53), NaN, non-integer with RangeError; returns exact int / 0 on null.
 * 4. curatorQueueBuilder.buildCuratorQueueItem:
 *    - never emits phantom "Куратор клиники" when curatorId is set and all name sources are blank/missing (returns "").
 *    - preserves "Не назначен" when curatorId is null and real name when present.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	cashBoxes,
	cashBoxShifts,
	clinics,
	organizations,
	users,
} from "../../db/schema.js";
import { buildCuratorQueueItem, type RawCuratorPlanRecord } from "../../routes/analytics/curatorQueueBuilder.js";
import { resolveSafeKopecks as resolveAdvanceSafeKopecks } from "../../routes/cashbox/balanceModules/advanceHelpers.js";
import { registerShiftLifecycleRoutes } from "../../routes/cashbox/cashboxShiftModules/shiftLifecycleRoutes.js";
import { resolveSafeKopecks as resolveInstallmentSafeKopecks } from "../../routes/cashbox/installmentModules/installmentHelpers.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { LanKktDriverService } from "../../services/hardware/lanKktDriverService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch369-${randomUUID()}`;
const TEST_SECRET = "batch369-synthetic-secret-".padEnd(48, "q");
const OVER_POS = 9_007_199_254_740_993n;
const OVER_NEG = -9_007_199_254_740_993n;
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const PHANTOM_CASHIER = "Кассир клиники";
const PHANTOM_CURATOR = "Куратор клиники";
const REAL_OWNER_NAME = "Соколова Елена Михайловна";

const ORG_OK = fixtureUuid(NS, 1);
const CLINIC_OK = fixtureUuid(NS, 2);
const OWNER_OK = fixtureUuid(NS, 3);
const SESS_OK = fixtureUuid(NS, 4);
const BOX_OK = fixtureUuid(NS, 5);
const SHIFT_OK = fixtureUuid(NS, 6);

const ORG_BLANK = fixtureUuid(NS, 101);
const CLINIC_BLANK = fixtureUuid(NS, 102);
const OWNER_BLANK = fixtureUuid(NS, 103);
const SESS_BLANK = fixtureUuid(NS, 104);
const BOX_BLANK = fixtureUuid(NS, 105);
const SHIFT_BLANK = fixtureUuid(NS, 106);

const ORG_OVER = fixtureUuid(NS, 201);
const CLINIC_OVER = fixtureUuid(NS, 202);
const OWNER_OVER = fixtureUuid(NS, 203);
const SESS_OVER = fixtureUuid(NS, 204);
const BOX_OVER = fixtureUuid(NS, 205);
const SHIFT_OVER = fixtureUuid(NS, 206);

const ALL_ORGS = [ORG_OK, ORG_BLANK, ORG_OVER];

function makeHeadersWithoutFullName(
	organizationId: string,
	userId: string,
	sessionId: string,
): Record<string, string> {
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId, type: "clinic" }, TEST_SECRET, 3600),
		[STAFF_TOKEN_HEADER]: signToken(
			{ organizationId, userId, role: "owner", sessionId },
			TEST_SECRET,
			3600,
		),
	};
}

describe("Batch369 — shiftLifecycle BigInt/Cashier, advance/installment helpers, curator phantom (6G)", { concurrency: 1 }, () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
	};

	let app: FastifyInstance;
	let dbReady = true;
	let headersOk: Record<string, string> = {};
	let headersBlank: Record<string, string> = {};
	let headersOver: Record<string, string> = {};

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

		await withFixtureTenant(ORG_OK, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_OK, name: "Клиника Б369 Норма" });
			await tx.insert(clinics).values({
				id: CLINIC_OK,
				organizationId: ORG_OK,
				name: "Филиал Б369 Норма",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_OK,
				organizationId: ORG_OK,
				fullName: REAL_OWNER_NAME,
				role: "owner",
				isActive: true,
				currentSessionId: SESS_OK,
			});
			await tx.insert(cashBoxes).values({
				id: BOX_OK,
				organizationId: ORG_OK,
				name: "Основная касса",
				type: "main",
				isMain: true,
				balanceKopecks: 100_000n,
			});
			await tx.insert(cashBoxShifts).values({
				id: SHIFT_OK,
				organizationId: ORG_OK,
				cashBoxId: BOX_OK,
				shiftNumber: 1,
				status: "closed",
				openedAt: new Date("2026-12-20T09:00:00.000Z"),
				closedAt: new Date("2026-12-20T18:00:00.000Z"),
				openedByUserId: OWNER_OK,
				startBalanceKopecks: 100_000n,
				closingBalanceKopecks: 250_000n,
				incomeTotalKopecks: 150_000n,
				expenseTotalKopecks: 0n,
				zReportData: {
					incomeCashRub: 1000,
					incomeElectronicRub: 500,
					incomeSbpRub: 0,
					advanceOffsetRub: 0,
					fiscalDocNumber: "10042",
				},
			});
		});

		await withFixtureTenant(ORG_BLANK, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_BLANK, name: "Клиника Б369 Пустое Имя" });
			await tx.insert(clinics).values({
				id: CLINIC_BLANK,
				organizationId: ORG_BLANK,
				name: "Филиал Б369 Пустое Имя",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_BLANK,
				organizationId: ORG_BLANK,
				fullName: "   ",
				role: "owner",
				isActive: true,
				currentSessionId: SESS_BLANK,
			});
			await tx.insert(cashBoxes).values({
				id: BOX_BLANK,
				organizationId: ORG_BLANK,
				name: "Основная касса",
				type: "main",
				isMain: true,
				balanceKopecks: 0n,
			});
			await tx.insert(cashBoxShifts).values({
				id: SHIFT_BLANK,
				organizationId: ORG_BLANK,
				cashBoxId: BOX_BLANK,
				shiftNumber: 1,
				status: "closed",
				openedAt: new Date("2026-12-20T09:00:00.000Z"),
				closedAt: new Date("2026-12-20T18:00:00.000Z"),
				openedByUserId: OWNER_BLANK,
				startBalanceKopecks: MAX_SAFE,
				closingBalanceKopecks: MAX_SAFE,
				incomeTotalKopecks: 0n,
				expenseTotalKopecks: 0n,
			});
		});

		await withFixtureTenant(ORG_OVER, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_OVER, name: "Клиника Б369 Оверфлоу" });
			await tx.insert(clinics).values({
				id: CLINIC_OVER,
				organizationId: ORG_OVER,
				name: "Филиал Б369 Оверфлоу",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_OVER,
				organizationId: ORG_OVER,
				fullName: "Владелец Овер",
				role: "owner",
				isActive: true,
				currentSessionId: SESS_OVER,
			});
			await tx.insert(cashBoxes).values({
				id: BOX_OVER,
				organizationId: ORG_OVER,
				name: "Основная касса",
				type: "main",
				isMain: true,
				balanceKopecks: 0n,
			});
			await tx.insert(cashBoxShifts).values({
				id: SHIFT_OVER,
				organizationId: ORG_OVER,
				cashBoxId: BOX_OVER,
				shiftNumber: 1,
				status: "open",
				openedAt: new Date("2026-12-20T09:00:00.000Z"),
				openedByUserId: OWNER_OVER,
				startBalanceKopecks: OVER_POS,
				incomeTotalKopecks: 0n,
				expenseTotalKopecks: 0n,
			});
		});

		headersOk = makeHeadersWithoutFullName(ORG_OK, OWNER_OK, SESS_OK);
		headersBlank = makeHeadersWithoutFullName(ORG_BLANK, OWNER_BLANK, SESS_BLANK);
		headersOver = makeHeadersWithoutFullName(ORG_OVER, OWNER_OVER, SESS_OVER);

		app = createTenantTestApp();
		app.setErrorHandler((err, _req, reply) => {
			return reply.code(500).send({
				error: err instanceof Error ? err.name : "InternalError",
				message: err instanceof Error ? err.message : String(err),
			});
		});
		registerShiftLifecycleRoutes(app);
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

	it("1. GET /api/cashbox/shifts enforces requireSafeKopecksNumber & removes phantom cashier name", async () => {
		assert.ok(dbReady);

		const okRes = await app.inject({
			method: "GET",
			url: "/api/cashbox/shifts",
			headers: headersOk,
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		const okRow = okRes.json().data[0];
		assert.equal(okRow.cashierName, REAL_OWNER_NAME);
		assert.equal(okRow.startBalanceKopecks, 100_000);
		assert.equal(okRow.closingBalanceKopecks, 250_000);
		assert.equal(okRow.incomeTotalKopecks, 150_000);
		assert.equal(okRow.expenseTotalKopecks, 0);
		assert.equal(okRow.incomeCashRub, 1000);
		assert.equal(okRow.incomeElectronicRub, 500);
		assert.equal(okRow.ofdStatus, "delivered");

		const blankRes = await app.inject({
			method: "GET",
			url: "/api/cashbox/shifts",
			headers: headersBlank,
		});
		assert.equal(blankRes.statusCode, 200, blankRes.body);
		const blankRow = blankRes.json().data[0];
		assert.equal(blankRow.cashierName, "");
		assert.equal(blankRow.cashierName.includes(PHANTOM_CASHIER), false);
		assert.equal(blankRow.startBalanceKopecks, Number.MAX_SAFE_INTEGER);
		assert.equal(blankRow.ofdStatus, "pending");

		const overRes = await app.inject({
			method: "GET",
			url: "/api/cashbox/shifts",
			headers: headersOver,
		});
		assert.equal(overRes.statusCode, 500, overRes.body);
		assert.equal(overRes.json().error, "RangeError");
		assert.ok(String(overRes.json().message).includes(OVER_POS.toString()));
	});

	it("2. POST /api/cashbox/shift/open passes real DB staff name to KKT and '' for blank-staff org", async () => {
		assert.ok(dbReady);
		const seenNames: string[] = [];
		const origOpenShift = LanKktDriverService.openShift.bind(LanKktDriverService);
		LanKktDriverService.openShift = async (params) => {
			seenNames.push(params?.cashierName ?? "");
			return {
				success: true,
				status: "opened",
				shiftNumber: params?.shiftNumber ?? 1,
				issuedAt: new Date().toISOString(),
			};
		};
		try {
			const resOk = await app.inject({
				method: "POST",
				url: "/api/cashbox/shift/open",
				headers: {
					...headersOk,
					"idempotency-key": generateUuidV7(),
				},
				payload: {},
			});
			assert.equal(resOk.statusCode, 200, resOk.body);

			const resBlank = await app.inject({
				method: "POST",
				url: "/api/cashbox/shift/open",
				headers: {
					...headersBlank,
					"idempotency-key": generateUuidV7(),
				},
				payload: {},
			});
			assert.equal(resBlank.statusCode, 200, resBlank.body);
		} finally {
			LanKktDriverService.openShift = origOpenShift;
		}
		assert.deepEqual(seenNames, [REAL_OWNER_NAME, ""]);
		assert.equal(seenNames.includes(PHANTOM_CASHIER), false);
	});

	it("3. Direct PG18 FORCE RLS isolation via withTxLocalRlsTesterRole on cash_box_shifts", async () => {
		assert.ok(dbReady);
		const selectTables = ["cash_box_shifts", "users"] as const;

		const okCount = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_OK, selectTables },
			async (tx) => {
				const roleRow = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(roleRow.rows[0], { rolsuper: false, rolbypassrls: false });
				const rows = await tx
					.select({ id: cashBoxShifts.id })
					.from(cashBoxShifts)
					.where(eq(cashBoxShifts.organizationId, ORG_OK));
				return rows.length;
			},
		);
		assert.ok(okCount >= 1);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_BLANK, selectTables },
			async (tx) => {
				const foreignRows = await tx
					.select({ id: cashBoxShifts.id })
					.from(cashBoxShifts)
					.where(eq(cashBoxShifts.organizationId, ORG_OK));
				assert.equal(foreignRows.length, 0);
			},
		);
	});

	it("4. advanceHelpers.resolveSafeKopecks & installmentHelpers.resolveSafeKopecks reject overflows and garbage strings", () => {
		// advanceHelpers valid paths
		assert.equal(resolveAdvanceSafeKopecks(null, null), 0);
		assert.equal(resolveAdvanceSafeKopecks(undefined, ""), 0);
		assert.equal(resolveAdvanceSafeKopecks(undefined, "   "), 0);
		assert.equal(resolveAdvanceSafeKopecks(150_000n, null), 150_000);
		assert.equal(resolveAdvanceSafeKopecks(0n, "1 500,50"), 150_050);
		assert.equal(resolveAdvanceSafeKopecks(0, 250.25), 25_025);
		assert.equal(resolveAdvanceSafeKopecks(999, "100"), 999);
		assert.equal(resolveAdvanceSafeKopecks(MAX_SAFE, null), Number.MAX_SAFE_INTEGER);

		// advanceHelpers strict rejections (never silent 0)
		assert.throws(() => resolveAdvanceSafeKopecks(OVER_POS, null), RangeError);
		assert.throws(() => resolveAdvanceSafeKopecks(OVER_NEG, null), RangeError);
		assert.throws(() => resolveAdvanceSafeKopecks(1.5, null), RangeError);
		assert.throws(() => resolveAdvanceSafeKopecks(Number.NaN, null), RangeError);
		assert.throws(() => resolveAdvanceSafeKopecks(0, "abc"), RangeError);
		assert.throws(() => resolveAdvanceSafeKopecks(0, "12px"), RangeError);
		assert.throws(() => resolveAdvanceSafeKopecks(0, Number.NaN), RangeError);
		assert.throws(() => resolveAdvanceSafeKopecks(0, Number.POSITIVE_INFINITY), RangeError);
		assert.throws(() => resolveAdvanceSafeKopecks(0, "10.123"), RangeError);

		// installmentHelpers valid & invalid paths
		assert.equal(resolveInstallmentSafeKopecks(null), 0);
		assert.equal(resolveInstallmentSafeKopecks(undefined), 0);
		assert.equal(resolveInstallmentSafeKopecks(420_000n), 420_000);
		assert.equal(resolveInstallmentSafeKopecks(-150_000n), -150_000);
		assert.equal(resolveInstallmentSafeKopecks(MAX_SAFE), Number.MAX_SAFE_INTEGER);
		assert.throws(() => resolveInstallmentSafeKopecks(OVER_POS), RangeError);
		assert.throws(() => resolveInstallmentSafeKopecks(OVER_NEG), RangeError);
		assert.throws(() => resolveInstallmentSafeKopecks(12.34), RangeError);
		assert.throws(() => resolveInstallmentSafeKopecks(Number.NaN), RangeError);
	});

	it("5. curatorQueueBuilder never fabricates phantom 'Куратор клиники' when curatorId is set without name", () => {
		const basePlan: RawCuratorPlanRecord = {
			id: "plan-369-1",
			name: "Имплантация",
			status: "Draft",
			totalPriceKopecks: 100_000n,
			totalPrice: 1000,
			createdAt: new Date("2026-12-20T10:00:00.000Z"),
			patientId: "pat-369-1",
			doctorId: "doc-369-1",
			patientFullName: "Пациентов Андрей",
			patientPhone: "+79990001122",
			patientEmail: null,
			patientAdminProfile: {
				curatorId: "cur-missing-name",
				curatorFullName: "   ",
			},
		};

		const unnamedItem = buildCuratorQueueItem(
			basePlan,
			new Map(),
			new Map([["cur-missing-name", "   "]]),
			{ id: "cur-def", fullName: "   ", role: "curator" },
		);
		assert.equal(unnamedItem.curatorId, "cur-missing-name");
		assert.equal(unnamedItem.curatorFullName, "");
		assert.equal(unnamedItem.curatorFullName.includes(PHANTOM_CURATOR), false);

		const namedItem = buildCuratorQueueItem(
			{
				...basePlan,
				patientAdminProfile: { curatorId: "cur-real" },
			},
			new Map(),
			new Map([["cur-real", "Орлова Мария"]]),
			null,
		);
		assert.equal(namedItem.curatorFullName, "Орлова Мария");

		const unassignedItem = buildCuratorQueueItem(
			{ ...basePlan, patientAdminProfile: null },
			new Map(),
			new Map(),
			null,
		);
		assert.equal(unassignedItem.curatorId, null);
		assert.equal(unassignedItem.curatorFullName, "Не назначен");
	});
});
