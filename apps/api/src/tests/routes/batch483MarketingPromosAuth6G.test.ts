/**
 * Batch483 — API 6G Regression Suite (Real PG18, zero SUT mocks):
 * 1. marketingPromoHandlers: GET/POST/PATCH /api/marketing/promos* reject bare clinicToken with 401 StaffAuthRequired,
 *    enforce RBAC (doctor/assistant -> 403), allow authorized owner/marketer with staffToken.
 * 2. shiftAutofillDefaults & shiftAutofillSterilAndPsoBatch: zero phantom surgical descriptions or 09:30/14:30 cycles;
 *    honors explicit clinic templates in clinic timezone (Europe/Moscow, Europe/Samara, Asia/Vladivostok).
 * 3. executeShiftAutofillTransaction: keeps itemsDescription null and deviceName empty when omitted.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx } from "../../db/rls.js";
import { organizations, sterilizationLogs, users } from "../../db/schema.js";
import { registerMarketingPromosRoutes } from "../../routes/marketingModules/promos/marketingPromoHandlers.js";
import { getShiftSterilizationRecords } from "../../routes/sanpin/shiftAutofillModules/calculators/shiftAutofillDefaults.js";
import { generateDailySterilAndPsoRows } from "../../routes/sanpin/shiftAutofillModules/calculators/shiftAutofillSterilAndPsoBatch.js";
import { executeShiftAutofillTransaction } from "../../routes/sanpin/shiftAutofillModules/handlers/executeShiftAutofillTransaction.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch483-marketing-sanpin-${randomUUID()}`;
const ORG_ID = fixtureUuid(NS, 1);
const OWNER_ID = fixtureUuid(NS, 2);
const DOCTOR_ID = fixtureUuid(NS, 3);
const ASSISTANT_ID = fixtureUuid(NS, 4);
const MARKETER_ID = fixtureUuid(NS, 5);
const TEST_SECRET = "batch483-synthetic-auth-secret-fixture-0123456789";

describe("Batch483 API: Marketing Promos Staff Auth & Honest SanPiN Shift Defaults", { concurrency: 1 }, () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
	};
	let app: FastifyInstance;
	let clinicToken = "";
	let ownerToken = "";
	let doctorToken = "";
	let assistantToken = "";
	let marketerToken = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Batch483 Test Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values([
				{ id: OWNER_ID, organizationId: ORG_ID, fullName: "Owner B483", role: "owner", isActive: true },
				{ id: DOCTOR_ID, organizationId: ORG_ID, fullName: "Doctor B483", role: "doctor", isActive: true },
				{ id: ASSISTANT_ID, organizationId: ORG_ID, fullName: "Assistant B483", role: "assistant", isActive: true },
				{ id: MARKETER_ID, organizationId: ORG_ID, fullName: "Marketer B483", role: "marketer", isActive: true },
			]);
		});

		clinicToken = signToken({ organizationId: ORG_ID, type: "clinic" }, authTokenSecret(), 3600);
		ownerToken = (await issueStaffSession({ organizationId: ORG_ID, user: { id: OWNER_ID, fullName: "Owner B483", role: "owner" } })).staffToken;
		doctorToken = (await issueStaffSession({ organizationId: ORG_ID, user: { id: DOCTOR_ID, fullName: "Doctor B483", role: "doctor" } })).staffToken;
		assistantToken = (await issueStaffSession({ organizationId: ORG_ID, user: { id: ASSISTANT_ID, fullName: "Assistant B483", role: "assistant" } })).staffToken;
		marketerToken = (await issueStaffSession({ organizationId: ORG_ID, user: { id: MARKETER_ID, fullName: "Marketer B483", role: "marketer" } })).staffToken;

		app = await createIdempotentTenantTestApp();
		await registerMarketingPromosRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_ID, ORG_ID);
		invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
		invalidateStaffSessionCache(ASSISTANT_ID, ORG_ID);
		invalidateStaffSessionCache(MARKETER_ID, ORG_ID);
		await app?.close();
		await purgeFixtureOrganizations([ORG_ID]);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) Reflect.deleteProperty(process.env, k);
			else process.env[k] = v;
		}
		resetAuthSecretCacheForTests();
	});

	const samplePromo = {
		id: "promo_b483_test",
		title: "Профгигиена весна",
		discountText: "10%",
		promoCode: "B483TEST",
		templates: { sms: "Ждём на осмотр", whatsapp: "Ждём на осмотр", telegram: "Ждём на осмотр" },
	};

	test("1. GET, POST, PATCH /api/marketing/promos reject bare clinicToken with 401 StaffAuthRequired", async () => {
		const bareClinicHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			authorization: `Bearer ${clinicToken}`,
			"idempotency-key": randomUUID(),
		};

		const getRes = await app.inject({ method: "GET", url: "/api/marketing/promos", headers: bareClinicHeaders });
		assert.equal(getRes.statusCode, 401, `GET bare clinicToken must return 401, got ${getRes.statusCode}: ${getRes.body}`);
		assert.equal(getRes.json().error, "StaffAuthRequired");

		const postRes = await app.inject({
			method: "POST",
			url: "/api/marketing/promos",
			headers: { ...bareClinicHeaders, "idempotency-key": randomUUID() },
			payload: samplePromo,
		});
		assert.equal(postRes.statusCode, 401, `POST bare clinicToken must return 401, got ${postRes.statusCode}: ${postRes.body}`);
		assert.equal(postRes.json().error, "StaffAuthRequired");

		const patchRes = await app.inject({
			method: "PATCH",
			url: "/api/marketing/promos/promo_b483_test/status",
			headers: { ...bareClinicHeaders, "idempotency-key": randomUUID() },
			payload: { status: "archived" },
		});
		assert.equal(patchRes.statusCode, 401, `PATCH bare clinicToken must return 401, got ${patchRes.statusCode}: ${patchRes.body}`);
		assert.equal(patchRes.json().error, "StaffAuthRequired");
	});

	test("2. RBAC: assistant/non-solo doctor blocked with 403; marketer & owner succeed with staffToken", async () => {
		const staffHeaders = (tok: string) => ({
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: tok,
			authorization: `Bearer ${tok}`,
		});

		const assistantGet = await app.inject({
			method: "GET",
			url: "/api/marketing/promos",
			headers: staffHeaders(assistantToken),
		});
		assert.equal(assistantGet.statusCode, 403, assistantGet.body);

		const doctorPost = await app.inject({
			method: "POST",
			url: "/api/marketing/promos",
			headers: { ...staffHeaders(doctorToken), "idempotency-key": randomUUID() },
			payload: samplePromo,
		});
		assert.equal(doctorPost.statusCode, 403, doctorPost.body);

		const marketerPost = await app.inject({
			method: "POST",
			url: "/api/marketing/promos",
			headers: { ...staffHeaders(marketerToken), "idempotency-key": randomUUID() },
			payload: samplePromo,
		});
		assert.equal(marketerPost.statusCode, 201, marketerPost.body);

		const ownerGet = await app.inject({
			method: "GET",
			url: "/api/marketing/promos",
			headers: staffHeaders(ownerToken),
		});
		assert.equal(ownerGet.statusCode, 200, ownerGet.body);
		assert.equal(ownerGet.json().promos.length, 1);

		const marketerPatch = await app.inject({
			method: "PATCH",
			url: `/api/marketing/promos/${samplePromo.id}/status`,
			headers: { ...staffHeaders(marketerToken), "idempotency-key": randomUUID() },
			payload: { status: "paused" },
		});
		assert.equal(marketerPatch.statusCode, 200, marketerPatch.body);
		assert.equal(marketerPatch.json().promo.status, "paused");
	});

	test("3. shiftAutofillDefaults and generateDailySterilAndPsoRows emit zero phantom surgery descriptions or 09:30/14:30 cycles", () => {
		const defaults = getShiftSterilizationRecords();
		const defaultsJson = JSON.stringify(defaults);
		for (const banned of ["Хирургические", "щипцы", "Стоматологический инструментарий смены", "Паровой автоклав класса B"]) {
			assert.equal(defaultsJson.includes(banned), false, `Default record leaked "${banned}"`);
		}
		assert.equal(defaults.length, 2);
		for (const item of defaults) {
			assert.equal("itemsDescription" in item ? item.itemsDescription : undefined, "");
			assert.equal("sterilizerBrandModel" in item ? item.sterilizerBrandModel : undefined, "");
		}

		const blankBatch = generateDailySterilAndPsoRows("2026-12-15", ORG_ID, OWNER_ID, "Asia/Vladivostok");
		assert.equal(blankBatch.sterilRows.length, 1, "Without clinic templates, only 1 blank draft row must be generated");
		const blankRow = blankBatch.sterilRows[0]!;
		assert.equal(blankRow.status, "draft");
		assert.equal(blankRow.passedIndicator, false);
		assert.equal(blankRow.deviceName, "");
		assert.equal(blankRow.autoclaveId, null);
		assert.equal(blankRow.itemsDescription, null);
		assert.equal(blankRow.temperatureCelsius, null);
		assert.equal(blankRow.pressureBar, null);
		assert.equal(blankRow.durationMin, null);
		assert.equal(blankRow.indicatorType, null);
		assert.equal(blankRow.cycleMode, null);
		assert.equal(blankRow.timestamp.toISOString(), "2026-12-14T14:00:00.000Z"); // 00:00 Asia/Vladivostok (+10)

		const templatedBatch = generateDailySterilAndPsoRows("2026-12-15", ORG_ID, OWNER_ID, "Europe/Samara", [
			{ deviceName: "Автоклав 1", autoclaveId: "ac-1", itemsDescription: "Терапевтические лотки", hour: 10, minute: 15 },
		]);
		assert.equal(templatedBatch.sterilRows.length, 1);
		assert.equal(templatedBatch.sterilRows[0]?.itemsDescription, "Терапевтические лотки");
		assert.equal(templatedBatch.sterilRows[0]?.deviceName, "Автоклав 1");
		assert.equal(templatedBatch.sterilRows[0]?.timestamp.toISOString(), "2026-12-15T06:15:00.000Z"); // 10:15 Europe/Samara (+4)
	});

	test("4. executeShiftAutofillTransaction persists null itemsDescription and empty deviceName when omitted", async () => {
		await withFixtureTenant(ORG_ID, async (tx) => {
			await executeShiftAutofillTransaction(tx, {
				organizationId: ORG_ID,
				body: {
					date: "2026-12-20",
				},
				operatorId: OWNER_ID,
				todayStr: "2026-12-20",
			});
			await executeShiftAutofillTransaction(tx, {
				organizationId: ORG_ID,
				body: {
					batchDays: [{ date: "2026-12-21", isWorkingDay: true, autoclaveCyclesCount: 1 }],
				},
				operatorId: OWNER_ID,
				todayStr: "2026-12-21",
			});
		});

		await withTenantReadCtx(ORG_ID, async (tx) => {
			const rows = await tx.select().from(sterilizationLogs).where(eq(sterilizationLogs.organizationId, ORG_ID));
			const singleRows = rows.filter((r) => r.barcode?.includes("-20261220-"));
			const batchRows = rows.filter((r) => r.barcode?.includes("-20261221-"));
			assert.equal(singleRows.length, 2);
			assert.equal(batchRows.length, 1);
			for (const row of [...singleRows, ...batchRows]) {
				assert.equal(row.status, "draft");
				assert.equal(row.passedIndicator, false);
				assert.equal(row.deviceName, "");
				assert.equal(row.itemsDescription, null);
				assert.equal(row.temperatureCelsius, null);
				assert.equal(row.pressureBar, null);
				assert.equal(row.durationMin, null);
			}
		});
	});
});
