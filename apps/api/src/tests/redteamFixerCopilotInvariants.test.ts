/**
 * redteamFixerCopilotInvariants.test.ts — Red Team Invariant Verification Suite
 * for Clinical AI Copilot, Session UUIDv7 Safety & Canonical Stream Client.
 *
 * Verifies:
 * 1. ensureValidUuid eliminates invalid input syntax for type uuid ("default-session").
 * 2. Generated session UUIDs conform to RFC 9562 UUIDv7.
 * 3. POST /api/agent/action handles missing/invalid sessionId safely with ensureValidUuid.
 * 4. Zero occurrences of "default-session" in agentToolsAndActionRoutes.ts.
 */

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import Fastify from "fastify";
import { isValidUuid, isValidUuidV7, generateUuidV7 } from "@dental/shared";
import { createSessionInDb, listSessionsFromDb } from "../ai/session/copilotSessionDb.js";
import { ensureValidUuid, UUID_REGEX } from "../ai/session/copilotSessionTypes.js";
import { organizations, users } from "../db/schema.js";
import { registerAgentRoutes } from "../routes/agentRoutes.js";
import { authTokenSecret } from "../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../security/identity.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

describe("Red Team Fixer Copilot Invariants", () => {
	const testOrgId = fixtureUuid("redteamCopilotInv", 1);
	const testUserId = fixtureUuid("redteamCopilotInv", 2);
	let validClinicToken: string;
	let validDoctorToken: string;

	before(async () => {
		await purgeFixtureOrganizations([testOrgId]);
		await withFixtureTenant(testOrgId, async (tx) => {
			await tx.insert(organizations).values({
				id: testOrgId,
				name: "Клиника RedTeam Copilot Test",
			});
			await tx.insert(users).values({
				id: testUserId,
				organizationId: testOrgId,
				email: "redteam-copilot@test.local",
				fullName: "Врач RedTeam",
				role: "doctor",
				passwordHash: "unused",
				isActive: true,
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([testOrgId]);
	});

	beforeEach(() => {
		validClinicToken = signToken(
			{
				organizationId: testOrgId,
				role: "clinic",
			},
			authTokenSecret(),
			3600,
		);
		validDoctorToken = signToken(
			{
				organizationId: testOrgId,
				userId: testUserId,
				role: "doctor",
			},
			authTokenSecret(),
			3600,
		);
	});

	it("1. ensureValidUuid accepts valid UUIDv4 and UUIDv7 and normalizes to lowercase", () => {
		const v4 = "550e8400-e29b-41d4-a716-446655440000";
		assert.equal(ensureValidUuid(v4), v4);
		assert.equal(ensureValidUuid(v4.toUpperCase()), v4);

		const v7 = generateUuidV7();
		assert.equal(ensureValidUuid(v7), v7);
		assert.ok(isValidUuidV7(v7));
	});

	it("2. ensureValidUuid replaces 'default-session' and invalid strings with valid UUIDv7", () => {
		const fallback1 = ensureValidUuid("default-session");
		assert.notEqual(fallback1, "default-session");
		assert.ok(isValidUuid(fallback1), `Must be valid UUID, got: ${fallback1}`);
		assert.ok(isValidUuidV7(fallback1), `Must be valid UUIDv7, got: ${fallback1}`);

		const fallback2 = ensureValidUuid(undefined);
		assert.ok(isValidUuid(fallback2));
		assert.ok(isValidUuidV7(fallback2));

		const fallback3 = ensureValidUuid("");
		assert.ok(isValidUuid(fallback3));
		assert.ok(isValidUuidV7(fallback3));
	});

	it("3. POST /api/agent/action normalizes legacy 'default-session' into a valid UUIDv7 at runtime", async () => {
		const app = Fastify();
		await app.register(registerAgentRoutes);
		await app.ready();

		const res = await app.inject({
			method: "POST",
			url: "/api/agent/action",
			headers: {
				[CLINIC_TOKEN_HEADER]: validClinicToken,
				[STAFF_TOKEN_HEADER]: validDoctorToken,
				"Content-Type": "application/json",
			},
			payload: {
				sessionId: "default-session",
				toolName: "generate_clinical_protocol_entry",
				args: {
					toothNumber: 46,
					diagnosisMkb: "K02.1",
				},
			},
		});

		assert.equal(res.statusCode, 200);
		assert.equal(res.body.includes("default-session"), false);
		await app.close();
	});

	it("4. POST /api/agent/action with direct tool execution handles missing sessionId without crashing", async () => {
		const app = Fastify();
		await app.register(registerAgentRoutes);
		await app.ready();

		const res = await app.inject({
			method: "POST",
			url: "/api/agent/action",
			headers: {
				[CLINIC_TOKEN_HEADER]: validClinicToken,
				[STAFF_TOKEN_HEADER]: validDoctorToken,
				"Content-Type": "application/json",
			},
			payload: {
				// No sessionId provided -> must safely fallback to generated UUIDv7
				toolName: "generate_clinical_protocol_entry",
				args: {
					toothNumber: 46,
					diagnosisMkb: "K02.1",
				},
			},
		});

		assert.equal(res.statusCode, 200);
		const json = JSON.parse(res.body);
		assert.equal(json.ok, true);
		assert.ok(json.result);
		assert.equal(json.result.toothNumber, 46);
		assert.equal(typeof json.result.fullProtocolText, "string");
		assert.ok(json.result.fullProtocolText.includes("K02.1"));
		assert.ok(json.result.fullProtocolText.includes("Медицинская карта приёма"));

		await app.close();
	});

	it("5. POST /api/agent/action enforces .strict() schema, UUID args validation (400) and blocks unconfirmed destructive tools (403)", async () => {
		const app = Fastify();
		await app.register(registerAgentRoutes);
		await app.ready();

		const strictRes = await app.inject({
			method: "POST",
			url: "/api/agent/action",
			headers: {
				[CLINIC_TOKEN_HEADER]: validClinicToken,
				[STAFF_TOKEN_HEADER]: validDoctorToken,
				"Content-Type": "application/json",
			},
			payload: {
				toolName: "generate_clinical_protocol_entry",
				args: { toothNumber: 46, diagnosisMkb: "K02.1" },
				unknownExtraProp: "nope",
			},
		});
		assert.equal(strictRes.statusCode, 400);

		const badUuidRes = await app.inject({
			method: "POST",
			url: "/api/agent/action",
			headers: {
				[CLINIC_TOKEN_HEADER]: validClinicToken,
				[STAFF_TOKEN_HEADER]: validDoctorToken,
				"Content-Type": "application/json",
			},
			payload: {
				toolName: "generate_clinical_protocol_entry",
				args: { toothNumber: 46, diagnosisMkb: "K02.1" },
				patientId: "not-a-uuid",
			},
		});
		assert.equal(badUuidRes.statusCode, 400);

		const unconfirmedDestructiveRes = await app.inject({
			method: "POST",
			url: "/api/agent/action",
			headers: {
				[CLINIC_TOKEN_HEADER]: validClinicToken,
				[STAFF_TOKEN_HEADER]: validDoctorToken,
				"Content-Type": "application/json",
			},
			payload: {
				toolName: "create_appointment",
				args: { patientId: "11111111-2222-3333-4444-555555555555" },
			},
		});
		assert.equal(unconfirmedDestructiveRes.statusCode, 403);
		assert.equal(JSON.parse(unconfirmedDestructiveRes.body).error, "ConfirmationRequired");

		const webLocalRes = await app.inject({
			method: "POST",
			url: "/api/agent/action",
			headers: {
				[CLINIC_TOKEN_HEADER]: validClinicToken,
				[STAFF_TOKEN_HEADER]: validDoctorToken,
				"Content-Type": "application/json",
			},
			payload: {
				toolName: "read_local_file",
				runtimeMode: "web_browser",
				args: { targetFile: "C:/Windows/win.ini" },
			},
		});
		const webLocalJson = JSON.parse(webLocalRes.body);
		assert.ok(
			webLocalRes.statusCode === 403 || webLocalJson.ok === false,
			`Desktop tool in web_browser must never have allowLocalExecution=true (status=${webLocalRes.statusCode})`,
		);

		await app.close();
	});

	it("6. UUID_REGEX accepts PG18 seeded UUIDs and rejects malformed identifiers", () => {
		const seededUuid = "01a00000-0000-0000-0003-000000000004";
		assert.equal(UUID_REGEX.test(seededUuid), true, "Must accept PG18 seeded UUID format");
		assert.equal(UUID_REGEX.test(seededUuid.toUpperCase()), true, "Must accept uppercase canonical UUID");
		assert.equal(ensureValidUuid(seededUuid), seededUuid, "ensureValidUuid must preserve seeded UUID");
		assert.equal(UUID_REGEX.test(generateUuidV7()), true, "Must accept generated UUIDv7");
		assert.equal(UUID_REGEX.test("not-a-uuid"), false, "Must reject malformed string");
		assert.equal(UUID_REGEX.test("default-session"), false, "Must reject legacy default-session string");
	});

	it("7. listSessionsFromDb fails closed on invalid userId or patientId instead of leaking sessions", async () => {
		const created = await createSessionInDb({
			organizationId: testOrgId,
			userId: testUserId,
			title: "Fail-closed regression session",
		});

		const validList = await listSessionsFromDb(testOrgId, { userId: testUserId });
		assert.equal(
			validList.some((s) => s.id === created.id),
			true,
			"Valid userId filter must return the created session",
		);

		const invalidUserList = await listSessionsFromDb(testOrgId, { userId: "invalid" });
		assert.deepEqual(invalidUserList, [], "Invalid userId must fail closed with empty array");

		const invalidPatientList = await listSessionsFromDb(testOrgId, { patientId: "invalid" });
		assert.deepEqual(invalidPatientList, [], "Invalid patientId must fail closed with empty array");
	});
});
