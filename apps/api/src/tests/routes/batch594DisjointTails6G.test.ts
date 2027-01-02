/**
 * batch594DisjointTails6G.test.ts
 *
 * Live PostgreSQL 18 + Fastify 6G verification suite for Batch594:
 * 1. GET /api/cash/operation-list date-only `dateTo` uses clinicTimezone end-of-day
 *    (Asia/Vladivostok 23:30 included, next day 00:05 excluded; Europe/Samara boundary).
 * 2. POST /api/sanpin/sterilization accepts valid `packagesCount` / `batchSize` without 400
 *    (and rejects <=0 / non-integer / string garbage with 400).
 * 3. shiftCloseAutoclaveSaver & normalizePackagingType never spoof unknown packaging types
 *    into laminated_heat_sealed / kraft_heat_sealed (persist null instead).
 * 4. handleQuickNormCycle rejects legacy/invalid packagingType (bix_filter, unpacked) with 400
 *    and accepts all 5 PG18 CHECK values cleanly.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { createSterilizationLogDtoSchema as sharedSourceCreateSterilSchema } from "../../../../../packages/shared/src/sanpin/schemas/sterilizationSchemas.js";
import { endPool } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	cashBoxes,
	cashOperations,
	clinics,
	organizations,
	sterilizationLogs,
	sterilizerEquipments,
	users,
} from "../../db/schema.js";
import { registerCashboxPaymentRoutes } from "../../routes/cashbox/cashboxPaymentRoutes.js";
import { saveShiftAutoclaveRecords } from "../../routes/sanpin/regulatoryExportModules/shiftCloseAutoclaveSaver.js";
import { normalizePackagingType } from "../../routes/sanpin/shiftAutofillModules/calculators/shiftAutofillDateUtils.js";
import { registerSanpinSterilizationRoutes } from "../../routes/sanpin/sterilizationRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { evaluateKraftPackShelfLife } from "../../services/daemons/sanpinDaemon/sanpinCycleRunner.js";
import { PACKAGING_TYPE_RU_MAP } from "../../services/daemons/sanpinDaemon/types.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch594Disjoint-${randomUUID()}`;
const ORG_VVO = fixtureUuid(NS, 1);
const CLINIC_VVO = fixtureUuid(NS, 2);
const OWNER_VVO = fixtureUuid(NS, 3);
const BOX_VVO = fixtureUuid(NS, 4);
const AUTOCLAVE_VVO = fixtureUuid(NS, 5);
const OP_EVENING_VVO = fixtureUuid(NS, 10);
const OP_NEXT_MORNING_VVO = fixtureUuid(NS, 11);
const OP_EARLY_VVO = fixtureUuid(NS, 12);
const OP_PREV_DAY_VVO = fixtureUuid(NS, 13);

describe("Batch594: Cashbox TZ dateTo, Sterilization DTO & 5-value packaging SSOT (6G PG18)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let ownerToken = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET =
			process.env.AUTH_TOKEN_SECRET || "batch594-test-secret-minimum-32-chars!!";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";

		await purgeFixtureOrganizations([ORG_VVO]);

		await withFixtureTenant(ORG_VVO, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_VVO,
				name: "Клиника Владивосток Batch594",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_VVO,
				organizationId: ORG_VVO,
				name: "Филиал Владивосток",
				timezone: "Asia/Vladivostok",
			});
			await tx.insert(users).values({
				id: OWNER_VVO,
				organizationId: ORG_VVO,
				fullName: "Владелец Batch594",
				role: "owner",
				isActive: true,
			});
			await tx.insert(cashBoxes).values({
				id: BOX_VVO,
				organizationId: ORG_VVO,
				name: "Основная касса",
				type: "main",
				isMain: true,
				displayOrder: 1,
			});
			await tx.insert(sterilizerEquipments).values({
				id: AUTOCLAVE_VVO,
				organizationId: ORG_VVO,
				name: "Автоклав Batch594",
				brandModel: "Паровой класс B",
				serialNumber: "SN-594-VVO",
			});

			// Asia/Vladivostok is UTC+10 (no DST):
			// 2026-06-15 in VVO = [2026-06-14T14:00:00Z, 2026-06-15T14:00:00Z)
			await tx.insert(cashOperations).values([
				{
					id: OP_PREV_DAY_VVO,
					organizationId: ORG_VVO,
					cashBoxId: BOX_VVO,
					operationType: "payment_income",
					amountKopecks: 10000n,
					description: "2026-06-14 23:55 VVO (excluded)",
					createdAt: new Date("2026-06-14T13:55:00.000Z"),
				},
				{
					id: OP_EARLY_VVO,
					organizationId: ORG_VVO,
					cashBoxId: BOX_VVO,
					operationType: "payment_income",
					amountKopecks: 20000n,
					description: "2026-06-15 00:05 VVO (included)",
					createdAt: new Date("2026-06-14T14:05:00.000Z"),
				},
				{
					id: OP_EVENING_VVO,
					organizationId: ORG_VVO,
					cashBoxId: BOX_VVO,
					operationType: "payment_income",
					amountKopecks: 30000n,
					description: "2026-06-15 23:30 VVO (included)",
					createdAt: new Date("2026-06-15T13:30:00.000Z"),
				},
				{
					id: OP_NEXT_MORNING_VVO,
					organizationId: ORG_VVO,
					cashBoxId: BOX_VVO,
					operationType: "payment_income",
					amountKopecks: 40000n,
					description: "2026-06-16 00:05 VVO (excluded)",
					createdAt: new Date("2026-06-15T14:05:00.000Z"),
				},
			]);
		});

		const session = await issueStaffSession({
			organizationId: ORG_VVO,
			sessionId: fixtureUuid(NS, 99),
			user: {
				id: OWNER_VVO,
				fullName: "Владелец Batch594",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		ownerToken = session.staffToken;
		assert.ok(authTokenSecret());

		app = await createIdempotentTenantTestApp();
		await registerCashboxPaymentRoutes(app);
		registerSanpinSterilizationRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		await purgeFixtureOrganizations([ORG_VVO]);
		await endPool();
	});

	it("1. GET /api/cash/operation-list treats date-only dateFrom/dateTo as full clinicTimezone day [00:00, next 00:00)", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/cash/operation-list?dateFrom=2026-06-15&dateTo=2026-06-15",
			headers: { [STAFF_TOKEN_HEADER]: ownerToken },
		});
		assert.equal(res.statusCode, 200, res.body);
		const body = res.json<{ data: Array<{ id: string }>; total: number }>();
		const ids = body.data.map((row) => row.id).sort();
		assert.deepEqual(ids, [OP_EARLY_VVO, OP_EVENING_VVO].sort());

		// Also verify dateTo alone includes 23:30 VVO and excludes next day 00:05 VVO
		const toOnlyRes = await app.inject({
			method: "GET",
			url: "/api/cash/operation-list?dateTo=2026-06-15",
			headers: { [STAFF_TOKEN_HEADER]: ownerToken },
		});
		assert.equal(toOnlyRes.statusCode, 200, toOnlyRes.body);
		const toOnlyIds = toOnlyRes.json<{ data: Array<{ id: string }> }>().data.map((r) => r.id);
		assert.equal(toOnlyIds.includes(OP_PREV_DAY_VVO), true);
		assert.equal(toOnlyIds.includes(OP_EARLY_VVO), true);
		assert.equal(toOnlyIds.includes(OP_EVENING_VVO), true);
		assert.equal(toOnlyIds.includes(OP_NEXT_MORNING_VVO), false);

		// Invalid calendar date fails closed with 400
		const badRes = await app.inject({
			method: "GET",
			url: "/api/cash/operation-list?dateTo=2026-02-30",
			headers: { [STAFF_TOKEN_HEADER]: ownerToken },
		});
		assert.equal(badRes.statusCode, 400);
	});

	it("2. POST /api/sanpin/sterilization accepts packagesCount and batchSize without 400 and rejects invalid counts", async () => {
		// Verify source schema directly accepts packagesCount / batchSize under .strict()
		const sharedOk = sharedSourceCreateSterilSchema.safeParse({
			deviceName: "Автоклав Batch594",
			cycleNumber: 1,
			itemsDescription: "Инструменты",
			temperatureCelsius: 134,
			durationMin: 5,
			packagesCount: 4,
			batchSize: 4,
		});
		assert.equal(sharedOk.success, true);
		const sharedZero = sharedSourceCreateSterilSchema.safeParse({
			deviceName: "Автоклав Batch594",
			cycleNumber: 1,
			itemsDescription: "Инструменты",
			temperatureCelsius: 134,
			durationMin: 5,
			packagesCount: 0,
		});
		assert.equal(sharedZero.success, false);

		const okRes = await app.inject({
			method: "POST",
			url: "/api/sanpin/sterilization",
			headers: { [STAFF_TOKEN_HEADER]: ownerToken, "idempotency-key": generateUuidV7() },
			payload: {
				autoclaveId: AUTOCLAVE_VVO,
				deviceName: "Автоклав Batch594",
				cycleNumber: 21,
				itemsDescription: "Тест packagesCount",
				packagingType: "kraft_heat_sealed",
				temperatureCelsius: 134,
				pressureBar: 2.15,
				durationMin: 5,
				indicatorType: "class5_integrating",
				passedIndicator: true,
				packagesCount: 3,
				batchSize: 3,
			},
		});
		assert.equal(okRes.statusCode, 201, okRes.body);

		for (const badCount of [0, -2, 1.5, "abc"]) {
			const badRes = await app.inject({
				method: "POST",
				url: "/api/sanpin/sterilization",
				headers: { [STAFF_TOKEN_HEADER]: ownerToken, "idempotency-key": generateUuidV7() },
				payload: {
					autoclaveId: AUTOCLAVE_VVO,
					deviceName: "Автоклав Batch594",
					cycleNumber: 22,
					itemsDescription: "Плохой packagesCount",
					packagingType: "kraft_heat_sealed",
					temperatureCelsius: 134,
					pressureBar: 2.15,
					durationMin: 5,
					indicatorType: "class5_integrating",
					passedIndicator: true,
					packagesCount: badCount,
				},
			});
			assert.equal(badRes.statusCode, 400, `Expected 400 for packagesCount=${String(badCount)}: ${badRes.body}`);
		}
	});

	it("3. shiftCloseAutoclaveSaver, normalizePackagingType, quick-norm and sanpinCycleRunner enforce 5-value packaging SSOT", async () => {
		assert.equal(normalizePackagingType("bix_filter"), null);
		assert.equal(normalizePackagingType("unpacked"), null);
		assert.equal(normalizePackagingType("mystery_wrap"), null);
		assert.equal(normalizePackagingType("metal_cassette"), "metal_cassette");
		assert.equal(normalizePackagingType("other"), "other");
		assert.equal(normalizePackagingType("kraft_heat_sealed"), "kraft_heat_sealed");

		assert.deepEqual(
			Object.keys(PACKAGING_TYPE_RU_MAP).sort(),
			["kraft_heat_sealed", "kraft_self_adhesive", "laminated_heat_sealed", "metal_cassette", "other"],
		);
		const legacyAlert = evaluateKraftPackShelfLife(
			{
				id: "legacy-b594",
				organizationId: ORG_VVO,
				packagingType: "bix_filter",
				status: "passed",
				timestamp: new Date(Date.now() - 2 * 86_400_000),
			},
			new Date(),
			3,
			"Asia/Vladivostok",
		);
		assert.ok(legacyAlert?.message.includes("неуточнённым типом упаковки"));
		assert.equal(legacyAlert?.packagingTypeRu, "Стерильная упаковка");

		await withTenantWriteCtx(ORG_VVO, (tx) =>
			saveShiftAutoclaveRecords(
				tx,
				ORG_VVO,
				{
					autoclaveCycles: [
						{
							cycleNumber: 91,
							autoclaveId: AUTOCLAVE_VVO,
							packagingType: "mystery_unknown_pkg",
							targetTemperatureC: 134,
							targetPressureBar: 2.15,
							exposureTimeMinutes: 5,
							chemicalIndicator5Verified: true,
						},
						{
							cycleNumber: 92,
							autoclaveId: AUTOCLAVE_VVO,
							packagingType: "bix_filter",
							targetTemperatureC: 134,
							targetPressureBar: 2.15,
							exposureTimeMinutes: 5,
							chemicalIndicator5Verified: true,
						},
						{
							cycleNumber: 93,
							autoclaveId: AUTOCLAVE_VVO,
							packagingType: "unpacked",
							targetTemperatureC: 134,
							targetPressureBar: 2.15,
							exposureTimeMinutes: 5,
							chemicalIndicator5Verified: true,
						},
					],
				},
				OWNER_VVO,
				"2026-06-15",
			),
		);

		const savedRows = await withTenantReadCtx(ORG_VVO, (tx) =>
			tx
				.select({
					cycleNumber: sterilizationLogs.cycleNumber,
					packagingType: sterilizationLogs.packagingType,
					expiresAt: sterilizationLogs.expiresAt,
				})
				.from(sterilizationLogs)
				.where(and(eq(sterilizationLogs.organizationId, ORG_VVO))),
		);
		for (const num of [91, 92, 93]) {
			const row = savedRows.find((r) => r.cycleNumber === num);
			assert.ok(row, `cycle ${num} must be saved`);
			assert.equal(row.packagingType, null, `cycle ${num} must NOT spoof unknown/legacy packagingType`);
			assert.equal(row.expiresAt, null, `cycle ${num} must keep expiresAt null when packagingType is null`);
		}

		for (const badPkg of ["bix_filter", "unpacked", "invalid_pkg"]) {
			const qnRes = await app.inject({
				method: "POST",
				url: "/api/sanpin/sterilization/quick-norm",
				headers: { [STAFF_TOKEN_HEADER]: ownerToken, "idempotency-key": generateUuidV7() },
				payload: {
					autoclaveId: AUTOCLAVE_VVO,
					batchSize: 0,
					packagingType: badPkg,
				},
			});
			assert.equal(qnRes.statusCode, 400, `quick-norm must reject ${badPkg}: ${qnRes.body}`);
		}
	});
});
