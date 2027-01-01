import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { organizations, users } from "../../db/schema.js";
import { registerMarketingRoutes } from "../../routes/marketing.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { invalidateStaffSessionCache } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "mktRomiChannelsPersist";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const OWNER_USER_ID = fixtureUuid(NAMESPACE, 2);
const OWNER_SESSION_ID = randomUUID();

const clinicToken = signToken(
	{ organizationId: ORG_ID, role: "clinic" },
	authTokenSecret(),
	3600,
);
const staffToken = signToken(
	{
		organizationId: ORG_ID,
		userId: OWNER_USER_ID,
		role: "owner",
		sessionId: OWNER_SESSION_ID,
	},
	authTokenSecret(),
	3600,
);
const ORG_HEADERS = {
	"x-dente-clinic-token": clinicToken,
	"x-dente-staff-token": staffToken,
};

describe("Marketing ROMI Channels Persistence in PostgreSQL 18", () => {
	let app: FastifyInstance;

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника ROMI Тест",
				createdAt: new Date(),
				updatedAt: new Date(),
			});
			await tx.insert(users).values({
				id: OWNER_USER_ID,
				organizationId: ORG_ID,
				fullName: "Владелец ROMI Тест",
				role: "owner",
				currentSessionId: OWNER_SESSION_ID,
				isActive: true,
			});
		});

		app = createTenantTestApp();
		await registerMarketingRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_USER_ID, ORG_ID);
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("1. GET /api/marketing/romi-channels returns [] on empty real clinic (no rigid RF defaults or Instagram)", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/marketing/romi-channels",
			headers: ORG_HEADERS,
		});

		assert.equal(res.statusCode, 200);
		const body = res.json();
		assert.equal(body.success, true);
		assert.equal(body.organizationId, ORG_ID);
		assert.ok(Array.isArray(body.channels));
		assert.equal(body.channels.length, 0, "Real empty clinic must not receive 10 hardcoded RF channels");
	});

	test("2. POST /api/marketing/romi-channels saves custom channels & expenses to PostgreSQL 18", async () => {
		const channels = [
			{
				id: "ch_custom_gis2",
				channelKey: "gis2",
				nameRu: "2GIS",
				categoryRu: "Гео-сервисы",
				spentKopecks: 3500000,
				leadsCount: 0,
				primaryPatientsCount: 0,
				repeatVisitsCount: 0,
				revenueKopecks: 0,
				totalLtvRevenueKopecks: 0,
			},
		];

		const postRes = await app.inject({
			method: "POST",
			url: "/api/marketing/romi-channels",
			headers: {
				...ORG_HEADERS,
				"content-type": "application/json",
			},
			payload: { channels },
		});

		assert.equal(postRes.statusCode, 200);
		const postBody = postRes.json();
		assert.equal(postBody.success, true);
		assert.equal(postBody.channels[0].spentKopecks, 3500000);

		// Verify re-reading from DB preserves the spend
		const verifyRes = await app.inject({
			method: "GET",
			url: "/api/marketing/romi-channels",
			headers: ORG_HEADERS,
		});
		const verifyBody = verifyRes.json();
		assert.equal(verifyBody.channels.length, 1);
		assert.equal(verifyBody.channels[0].spentKopecks, 3500000, "Must be persisted in PostgreSQL 18");
	});

	test("3. POST /api/marketing/romi-channels/reset rejects missing confirmReset with 409 and clears with confirmReset: true", async () => {
		const unconfirmedRes = await app.inject({
			method: "POST",
			url: "/api/marketing/romi-channels/reset",
			headers: ORG_HEADERS,
			payload: {},
		});
		assert.equal(unconfirmedRes.statusCode, 409);
		assert.equal(unconfirmedRes.json().error, "ResetConfirmationRequired");

		const resetRes = await app.inject({
			method: "POST",
			url: "/api/marketing/romi-channels/reset",
			headers: ORG_HEADERS,
			payload: { confirmReset: true },
		});

		assert.equal(resetRes.statusCode, 200);
		const resetBody = resetRes.json();
		assert.equal(resetBody.success, true);
		assert.deepEqual(resetBody.channels, []);
	});

	test("4. GET /api/marketing/romi-channels & POST /api/marketing/campaigns persists campaigns with exact integer kopecks", async () => {
		const getRes = await app.inject({
			method: "GET",
			url: "/api/marketing/romi-channels",
			headers: ORG_HEADERS,
		});
		assert.equal(getRes.statusCode, 200);
		const getBody = getRes.json();
		assert.equal(getBody.success, true);
		assert.ok(Array.isArray(getBody.channels));

		// Update spentKopecks & revenueKopecks via /api/marketing/campaigns
		const payload = [
			{
				id: "ch_dente_2gis",
				channelKey: "gis2",
				nameRu: "2GIS",
				categoryRu: "Гео-сервисы",
				spentKopecks: 5000000, // 50 000 ₽
				leadsCount: 12,
				primaryPatientsCount: 8,
				repeatVisitsCount: 4,
				revenueKopecks: 24000000, // 240 000 ₽
				totalLtvRevenueKopecks: 30000000,
			},
		];

		const postRes = await app.inject({
			method: "POST",
			url: "/api/marketing/campaigns",
			headers: {
				...ORG_HEADERS,
				"content-type": "application/json",
			},
			payload: { campaigns: payload },
		});

		assert.equal(postRes.statusCode, 200);
		const postBody = postRes.json();
		assert.equal(postBody.success, true);
		const target = postBody.campaigns.find((c: any) => c.channelKey === "gis2");
		assert.ok(target);
		assert.equal(target.spentKopecks, 5000000);
		assert.equal(target.revenueKopecks, 24000000);
	});

	test("5. doctor in one_chair clinic (2 doctors on morning/evening shifts) gets 403 on ROMI channels, while solo_doctor gets 200", async () => {
		const oneChairOrgId = fixtureUuid(NAMESPACE, 50);
		const oneChairDocId = fixtureUuid(NAMESPACE, 51);
		const oneChairSessionId = randomUUID();
		const soloOrgId = fixtureUuid(NAMESPACE, 60);
		const soloDocId = fixtureUuid(NAMESPACE, 61);
		const soloSessionId = randomUUID();
		await purgeFixtureOrganizations([oneChairOrgId, soloOrgId]);
		try {
			await withFixtureTenant(oneChairOrgId, async (tx) => {
				await tx.insert(organizations).values({
					id: oneChairOrgId,
					name: "Один кабинет 2 врача",
					clinicMode: "one_chair",
				});
				await tx.insert(users).values({
					id: oneChairDocId,
					organizationId: oneChairOrgId,
					fullName: "Наёмный Врач Утро",
					role: "doctor",
					currentSessionId: oneChairSessionId,
					isActive: true,
				});
			});
			await withFixtureTenant(soloOrgId, async (tx) => {
				await tx.insert(organizations).values({
					id: soloOrgId,
					name: "Соло Кабинет",
					clinicMode: "solo_doctor",
				});
				await tx.insert(users).values({
					id: soloDocId,
					organizationId: soloOrgId,
					fullName: "Соло Врач",
					role: "doctor",
					currentSessionId: soloSessionId,
					isActive: true,
				});
			});

			const oneChairRes = await app.inject({
				method: "GET",
				url: "/api/marketing/romi-channels",
				headers: {
					"x-dente-clinic-token": signToken({ organizationId: oneChairOrgId, role: "clinic" }, authTokenSecret(), 3600),
					"x-dente-staff-token": signToken({ organizationId: oneChairOrgId, userId: oneChairDocId, role: "doctor", sessionId: oneChairSessionId }, authTokenSecret(), 3600),
				},
			});
			assert.equal(oneChairRes.statusCode, 403, `one_chair hired doctor must get 403, got ${oneChairRes.statusCode}: ${oneChairRes.body}`);

			const soloRes = await app.inject({
				method: "GET",
				url: "/api/marketing/romi-channels",
				headers: {
					"x-dente-clinic-token": signToken({ organizationId: soloOrgId, role: "clinic" }, authTokenSecret(), 3600),
					"x-dente-staff-token": signToken({ organizationId: soloOrgId, userId: soloDocId, role: "doctor", sessionId: soloSessionId }, authTokenSecret(), 3600),
				},
			});
			assert.equal(soloRes.statusCode, 200, `solo_doctor must get 200, got ${soloRes.statusCode}: ${soloRes.body}`);
		} finally {
			invalidateStaffSessionCache(oneChairDocId, oneChairOrgId);
			invalidateStaffSessionCache(soloDocId, soloOrgId);
			await purgeFixtureOrganizations([oneChairOrgId, soloOrgId]);
		}
	});
});
