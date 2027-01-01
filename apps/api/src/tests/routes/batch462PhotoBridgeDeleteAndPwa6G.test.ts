import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { organizations, patients, sterilizationLogs, users } from "../../db/schema.js";
import { TOKEN_SECRET } from "../../routes/auth.js";
import { registerPhotoBridgeSessionRoutes } from "../../routes/photoBridgeModules/photoBridgeSessionRoutes.js";
import { sessionsMap } from "../../routes/photoBridgeModules/photoBridgeSessionStore.js";
import { registerSanpinShiftAutofillRoutes } from "../../routes/sanpin/shiftAutofillRoutes.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch462PhotoBridgeDeleteAndSanpin6G";
const ORG_ID = fixtureUuid(NS, 1);
const OTHER_ORG_ID = fixtureUuid(NS, 2);
const OWNER_ID = fixtureUuid(NS, 10);
const MARKETER_ID = fixtureUuid(NS, 11);
const OTHER_DOCTOR_ID = fixtureUuid(NS, 12);
const PATIENT_ID = fixtureUuid(NS, 20);

describe("Batch462 — PhotoBridge DELETE staff auth/RBAC & SanPiN autofill-shift .strict() contract (PG18)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let ownerToken = "";
	let marketerToken = "";
	let otherClinicToken = "";
	let otherDoctorToken = "";
	let ownerSessionId = "";

	before(async () => {
		invalidateStaffSessionCache();
		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		ownerSessionId = crypto.randomUUID();
		const marketerSessionId = crypto.randomUUID();
		const otherDoctorSessionId = crypto.randomUUID();

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Batch462 Clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: OWNER_ID,
						organizationId: ORG_ID,
						passwordHash: "hash",
						fullName: "Врач Владелец",
						role: "owner",
						currentSessionId: ownerSessionId,
						isActive: true,
					},
					{
						id: MARKETER_ID,
						organizationId: ORG_ID,
						passwordHash: "hash",
						fullName: "Маркетолог Тест",
						role: "marketer",
						currentSessionId: marketerSessionId,
						isActive: true,
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Иванов Тест",
					phone: "+79001112233",
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: OTHER_ORG_ID, name: "Batch462 Alien Clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OTHER_DOCTOR_ID,
					organizationId: OTHER_ORG_ID,
					passwordHash: "hash",
					fullName: "Чужой Врач",
					role: "doctor",
					currentSessionId: otherDoctorSessionId,
					isActive: true,
				})
				.onConflictDoNothing();
		});

		const secret = TOKEN_SECRET();
		clinicToken = signToken({ organizationId: ORG_ID }, secret, 3600);
		ownerToken = signToken(
			{ organizationId: ORG_ID, userId: OWNER_ID, role: "owner", sessionId: ownerSessionId },
			secret,
			3600,
		);
		marketerToken = signToken(
			{ organizationId: ORG_ID, userId: MARKETER_ID, role: "marketer", sessionId: marketerSessionId },
			secret,
			3600,
		);
		otherClinicToken = signToken({ organizationId: OTHER_ORG_ID }, secret, 3600);
		otherDoctorToken = signToken(
			{
				organizationId: OTHER_ORG_ID,
				userId: OTHER_DOCTOR_ID,
				role: "doctor",
				sessionId: otherDoctorSessionId,
			},
			secret,
			3600,
		);

		app = await createIdempotentTenantTestApp();
		registerPhotoBridgeSessionRoutes(app);
		registerSanpinShiftAutofillRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache();
		await app?.close();
		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
	});

	it("1. DELETE /api/photo-bridge/session/:token enforces requireStaffToken, RBAC, tenant isolation, and session revocation", async () => {
		const createRes = await app.inject({
			method: "POST",
			url: "/api/photo-bridge/session",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: { patientId: PATIENT_ID },
		});
		assert.equal(createRes.statusCode, 201, createRes.body);
		const created = JSON.parse(createRes.body) as { token: string };
		const sessionToken = created.token;

		const unauthRes = await app.inject({
			method: "DELETE",
			url: `/api/photo-bridge/session/${sessionToken}`,
		});
		assert.equal(unauthRes.statusCode, 401);

		const bareClinicRes = await app.inject({
			method: "DELETE",
			url: `/api/photo-bridge/session/${sessionToken}`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
		});
		assert.equal(bareClinicRes.statusCode, 401);
		assert.equal(bareClinicRes.body.includes("StaffAuthRequired"), true);

		const marketerRes = await app.inject({
			method: "DELETE",
			url: `/api/photo-bridge/session/${sessionToken}`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: marketerToken,
				"idempotency-key": generateUuidV7(),
			},
		});
		assert.equal(marketerRes.statusCode, 403, marketerRes.body);

		const crossTenantRes = await app.inject({
			method: "DELETE",
			url: `/api/photo-bridge/session/${sessionToken}`,
			headers: {
				[CLINIC_TOKEN_HEADER]: otherClinicToken,
				[STAFF_TOKEN_HEADER]: otherDoctorToken,
				"idempotency-key": generateUuidV7(),
			},
		});
		assert.equal(crossTenantRes.statusCode, 403, crossTenantRes.body);

		// Cold-cache cross-tenant DELETE (simulates server restart): RLS deletes 0 alien rows, never throws 500 PUBLIC_ROUTE_INDEX_NESTED_TX
		sessionsMap.delete(sessionToken);
		const coldCrossTenantRes = await app.inject({
			method: "DELETE",
			url: `/api/photo-bridge/session/${sessionToken}`,
			headers: {
				[CLINIC_TOKEN_HEADER]: otherClinicToken,
				[STAFF_TOKEN_HEADER]: otherDoctorToken,
				"idempotency-key": generateUuidV7(),
			},
		});
		assert.equal(coldCrossTenantRes.statusCode, 200, coldCrossTenantRes.body);
		assert.equal((JSON.parse(coldCrossTenantRes.body) as { deleted: boolean }).deleted, false);

		// Alien cold-cache DELETE must leave owner's session intact and readable
		const stillAliveRes = await app.inject({
			method: "GET",
			url: `/api/photo-bridge/session/${sessionToken}`,
		});
		assert.equal(stillAliveRes.statusCode, 200, stillAliveRes.body);

		// Owner deletes cleanly on cold cache (also cleans public_route_index via post-commit hook)
		sessionsMap.delete(sessionToken);
		const ownerDelRes = await app.inject({
			method: "DELETE",
			url: `/api/photo-bridge/session/${sessionToken}`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerToken,
				"idempotency-key": generateUuidV7(),
			},
		});
		assert.equal(ownerDelRes.statusCode, 200, ownerDelRes.body);
		const delJson = JSON.parse(ownerDelRes.body) as { success: boolean; deleted: boolean };
		assert.equal(delJson.success, true);
		assert.equal(delJson.deleted, true);

		// Second DELETE is idempotent
		const secondDelRes = await app.inject({
			method: "DELETE",
			url: `/api/photo-bridge/session/${sessionToken}`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerToken,
				"idempotency-key": generateUuidV7(),
			},
		});
		assert.equal(secondDelRes.statusCode, 200);
		assert.equal((JSON.parse(secondDelRes.body) as { deleted: boolean }).deleted, false);

		// Subsequent poll returns 410
		const pollRes = await app.inject({
			method: "GET",
			url: `/api/photo-bridge/poll/${sessionToken}`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
		});
		assert.equal(pollRes.statusCode, 410);

		// Revoked staff session rejected with 401
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.update(users)
				.set({ currentSessionId: crypto.randomUUID() })
				.where(eq(users.id, OWNER_ID));
		});
		invalidateStaffSessionCache(OWNER_ID, ORG_ID);

		const revokedRes = await app.inject({
			method: "DELETE",
			url: `/api/photo-bridge/session/${sessionToken}`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerToken,
				"idempotency-key": generateUuidV7(),
			},
		});
		assert.equal(revokedRes.statusCode, 401);
	});

	it("2. POST /api/registers/autofill-shift rejects extra keys (periodLabel/nurseFullName) and accepts { batchDays }", async () => {
		const freshSession = crypto.randomUUID();
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.update(users)
				.set({ currentSessionId: freshSession })
				.where(eq(users.id, OWNER_ID));
		});
		invalidateStaffSessionCache(OWNER_ID, ORG_ID);
		const freshOwnerToken = signToken(
			{ organizationId: ORG_ID, userId: OWNER_ID, role: "owner", sessionId: freshSession },
			TOKEN_SECRET(),
			3600,
		);

		const batchDay = {
			id: "AUTOCLAVE-BATCH-2027-02-01",
			date: "2027-02-01",
			isWorkingDay: true,
			autoclaveCyclesCount: 1,
			autoclaveRegimeTitle: "134 °C / 5 мин / 2,15 бар",
			autoclaveTemperature: 134,
			autoclavePressure: 2.15,
			autoclaveDuration: 5,
			points5Passed: true,
			chemicalIndicator5Verified: true,
			nurseFullName: "Петрова Анна Сергеевна",
		};

		const rejectedRes = await app.inject({
			method: "POST",
			url: "/api/registers/autofill-shift",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: freshOwnerToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				batchDays: [batchDay],
				periodLabel: "Февраль 2027",
				nurseFullName: "Петрова Анна Сергеевна",
			},
		});
		assert.equal(rejectedRes.statusCode, 400, rejectedRes.body);

		const okRes = await app.inject({
			method: "POST",
			url: "/api/registers/autofill-shift",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: freshOwnerToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				batchDays: [batchDay],
			},
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		const okJson = JSON.parse(okRes.body) as { insertedDates: string[]; skippedDates: string[] };
		assert.deepEqual(okJson.insertedDates, ["2027-02-01"]);

		// Verify DB stored honest passed status only for confirmed row
		const saved = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({ status: sterilizationLogs.status })
				.from(sterilizationLogs)
				.where(eq(sterilizationLogs.organizationId, ORG_ID)),
		);
		assert.equal(saved.length, 1);
		assert.equal(saved[0]?.status, "passed");

		// Duplicate date is honestly returned in skippedDates (not re-inserted)
		const dupRes = await app.inject({
			method: "POST",
			url: "/api/registers/autofill-shift",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: freshOwnerToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				batchDays: [batchDay],
			},
		});
		assert.equal(dupRes.statusCode, 200, dupRes.body);
		const dupJson = JSON.parse(dupRes.body) as { insertedDates: string[]; skippedDates: string[] };
		assert.deepEqual(dupJson.insertedDates, []);
		assert.deepEqual(dupJson.skippedDates, ["2027-02-01"]);
	});
});
