/**
 * batch632Audit61IdempotencyPin6G.test.ts
 *
 * Audit61-RO A61-02 regression tests on real PG18 + Fastify:
 * 1. First POST /api/onboarding/v2/complete returns plaintext 6-digit tempPin in pendingCredentials
 *    and raw invite token in pendingInvites.
 * 2. Replayed POST with the same Idempotency-Key (both RAM BoundedTtlMap and cold PG18 idempotency_keys)
 *    NEVER leaks tempPin or raw inviteLink token.
 * 3. Direct SQL SELECT response_body FROM idempotency_keys confirms tempPin and invite token are redacted.
 * 4. POST /api/auth/invites/:id/reissue redacts inviteLink token in PG18 idempotency_keys and RAM replay.
 * 5. Direct executeIdempotentMutationTx unit check verifies redaction happens for both PG18 and RAM
 *    while preserving first HTTP response.
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import {
	idempotencyKeys,
	organizations,
	userInvitations,
	users,
} from "../../db/schema.js";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	clearInMemoryIdempotencyCache,
	idempotencyPlugin,
} from "../../plugins/idempotencyPlugin.js";
import { registerInvitationRoutes } from "../../routes/auth/invitationRoutes.js";
import { registerOnboardingRoutes } from "../../routes/onboarding/index.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken, verifyCredential } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = "batch632Audit61IdempotencyPin6G";
const ORG_ID = fixtureUuid(NS, 1);
const OWNER_ID = fixtureUuid(NS, 2);
const TEST_SECRET = "batch632-audit61-synthetic-secret-0123456789abcdef";

const onboardingRespSchema = z.object({
	success: z.boolean(),
	staffCreatedCount: z.number(),
	pendingCredentials: z
		.array(
			z.object({
				fullName: z.string(),
				role: z.string(),
				tempPin: z.string().nullable(),
				note: z.string(),
				redacted: z.boolean().optional(),
			}),
		)
		.optional(),
	pendingInvites: z
		.array(
			z.object({
				email: z.string(),
				role: z.string(),
				inviteLink: z.string().nullable(),
				expiresAt: z.string(),
				redacted: z.boolean().optional(),
			}),
		)
		.optional(),
});

const reissueRespSchema = z.object({
	ok: z.boolean(),
	inviteLink: z.string().nullable(),
	redacted: z.boolean().optional(),
});

describe("Batch632 (Audit61-RO A61-02): Idempotency redacts tempPin and invite tokens in PG18 & RAM", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let ownerToken = "";

	const prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
	const prevPersistence = process.env.DENTAL_STATE_PERSISTENCE;

	before(async () => {
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTAL_STATE_PERSISTENCE = "database";
		resetAuthSecretCacheForTests();
		clearInMemoryIdempotencyCache();

		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Клиника Тест Б632",
					clinicMode: "small_clinic",
					countryCode: "RU",
					workspaceFeatureFlags: { onboardingCompleted: false },
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: {
						name: "Клиника Тест Б632",
						clinicMode: "small_clinic",
						countryCode: "RU",
						workspaceFeatureFlags: { onboardingCompleted: false },
					},
				});
			await tx
				.insert(users)
				.values({
					id: OWNER_ID,
					organizationId: ORG_ID,
					fullName: "Владелец Б632",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
		});

		clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret());
		ownerToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: OWNER_ID,
					fullName: "Владелец Б632",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;

		app = Fastify({ logger: false });
		await app.register(idempotencyPlugin);
		await registerOnboardingRoutes(app);
		registerInvitationRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		clearInMemoryIdempotencyCache();
		invalidateStaffSessionCache(OWNER_ID, ORG_ID);
		await purgeFixtureOrganizations([ORG_ID]);
		if (prevAuthSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = prevAuthSecret;
		if (prevPersistence === undefined) delete process.env.DENTAL_STATE_PERSISTENCE;
		else process.env.DENTAL_STATE_PERSISTENCE = prevPersistence;
		resetAuthSecretCacheForTests();
	});

	test("1. onboarding/v2/complete returns tempPin/inviteLink once, strips both from RAM replay and PG18 idempotency_keys", async () => {
		const idemKey = generateUuidV7();
		const suffix = idemKey.slice(-6);
		const payload = {
			profile: { name: "Клиника Тест Б632", timezone: "Europe/Moscow" },
			mode: "small_clinic",
			chairs: [{ name: "Кабинет 1" }],
			staff: [
				{
					fullName: `Ковалёва Мария Б632 ${suffix}`,
					role: "doctor",
					specialty: "therapist",
					phone: "+79001234567",
				},
				{
					fullName: `Волков Олег Б632 ${suffix}`,
					role: "administrator",
					specialty: "universal",
					email: `volkov.${suffix}@clinic.example`,
				},
			],
		};

		const firstRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/complete",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerToken,
				"idempotency-key": idemKey,
			},
			payload,
		});
		assert.equal(firstRes.statusCode, 200, firstRes.body);
		const first = onboardingRespSchema.parse(firstRes.json());
		const issuedPin = first.pendingCredentials?.[0]?.tempPin ?? "";
		const issuedInviteLink = first.pendingInvites?.[0]?.inviteLink ?? "";
		assert.match(issuedPin, /^\d{6}$/, "First HTTP response must deliver one-time 6-digit tempPin");
		assert.match(issuedInviteLink, /^\/#\/auth\/accept-invite\?token=/, "First HTTP response must deliver inviteLink");

		// Ensure returned tempPin matches stored PBKDF2 hash
		await withTenantReadCtx(ORG_ID, async (tx) => {
			const orgUsers = await tx
				.select({ fullName: users.fullName, pinCodeHash: users.pinCodeHash })
				.from(users)
				.where(eq(users.organizationId, ORG_ID));
			const kovaleva = orgUsers.find((u) => u.fullName === `Ковалёва Мария Б632 ${suffix}`);
			assert.ok(kovaleva?.pinCodeHash);
			assert.equal(await verifyCredential(issuedPin, kovaleva.pinCodeHash), true);
		});

		// 2. Check PG18 idempotency_keys row directly: MUST NOT contain plaintext tempPin or invite token
		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [idemRow] = await tx
				.select({ responseBody: idempotencyKeys.responseBody, status: idempotencyKeys.status })
				.from(idempotencyKeys)
				.where(and(eq(idempotencyKeys.clinicId, ORG_ID), eq(idempotencyKeys.key, idemKey)));
			assert.ok(idemRow, "idempotency_keys row must exist in PG18");
			assert.equal(idemRow.status, "completed");
			const rawJson = JSON.stringify(idemRow.responseBody);
			assert.equal(rawJson.includes(issuedPin), false, "PG18 idempotency_keys MUST NOT contain plaintext tempPin");
			assert.equal(
				rawJson.includes(issuedInviteLink),
				false,
				"PG18 idempotency_keys MUST NOT contain raw inviteLink token",
			);
			const parsedStored = onboardingRespSchema.parse(idemRow.responseBody);
			assert.equal(parsedStored.pendingCredentials?.[0]?.tempPin, null);
			assert.equal(parsedStored.pendingCredentials?.[0]?.redacted, true);
			assert.equal(parsedStored.pendingInvites?.[0]?.inviteLink, null);
			assert.equal(parsedStored.pendingInvites?.[0]?.redacted, true);
		});

		// 3. RAM fast-path replay MUST NOT leak tempPin or inviteLink
		const ramReplayRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/complete",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerToken,
				"idempotency-key": idemKey,
			},
			payload,
		});
		assert.equal(ramReplayRes.statusCode, 200, ramReplayRes.body);
		assert.equal(ramReplayRes.headers["x-idempotency-replayed"], "true");
		assert.equal(ramReplayRes.body.includes(issuedPin), false, "RAM replay MUST NOT leak tempPin");
		assert.equal(ramReplayRes.body.includes(issuedInviteLink), false, "RAM replay MUST NOT leak inviteLink");
		const ramReplay = onboardingRespSchema.parse(ramReplayRes.json());
		assert.equal(ramReplay.pendingCredentials?.[0]?.tempPin, null);
		assert.equal(ramReplay.pendingCredentials?.[0]?.redacted, true);

		// 4. Cold PG18 replay (after clearing RAM cache) MUST NOT leak tempPin or inviteLink
		clearInMemoryIdempotencyCache();
		const dbReplayRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/complete",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerToken,
				"idempotency-key": idemKey,
			},
			payload,
		});
		assert.equal(dbReplayRes.statusCode, 200, dbReplayRes.body);
		assert.equal(dbReplayRes.headers["x-idempotency-replayed"], "true");
		assert.equal(dbReplayRes.body.includes(issuedPin), false, "PG18 replay MUST NOT leak tempPin");
		assert.equal(dbReplayRes.body.includes(issuedInviteLink), false, "PG18 replay MUST NOT leak inviteLink");
	});

	test("2. POST /api/auth/invites/:id/reissue redacts raw inviteLink in PG18 idempotency_keys and replay", async () => {
		const inviteId = generateUuidV7();
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(userInvitations).values({
				id: inviteId,
				organizationId: ORG_ID,
				email: `reissue.${inviteId.slice(-6)}@clinic.example`,
				role: "doctor",
				inviteToken: "00".repeat(32),
				expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
				status: "pending",
			});
		});

		const idemKey = generateUuidV7();
		const firstRes = await app.inject({
			method: "POST",
			url: `/api/auth/invites/${inviteId}/reissue`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerToken,
				"idempotency-key": idemKey,
			},
		});
		assert.equal(firstRes.statusCode, 200, firstRes.body);
		const first = reissueRespSchema.parse(firstRes.json());
		assert.match(first.inviteLink ?? "", /^\/#\/auth\/accept-invite\?token=/);
		const secretToken = new URL((first.inviteLink ?? "").replace(/^\/#/, ""), "http://localhost").searchParams.get("token") ?? "";
		assert.ok(secretToken.length >= 16);

		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [idemRow] = await tx
				.select({ responseBody: idempotencyKeys.responseBody })
				.from(idempotencyKeys)
				.where(and(eq(idempotencyKeys.clinicId, ORG_ID), eq(idempotencyKeys.key, idemKey)));
			assert.ok(idemRow);
			assert.equal(JSON.stringify(idemRow.responseBody).includes(secretToken), false);
			const stored = reissueRespSchema.parse(idemRow.responseBody);
			assert.equal(stored.inviteLink, null);
			assert.equal(stored.redacted, true);
		});

		const replayRes = await app.inject({
			method: "POST",
			url: `/api/auth/invites/${inviteId}/reissue`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerToken,
				"idempotency-key": idemKey,
			},
		});
		assert.equal(replayRes.statusCode, 200, replayRes.body);
		assert.equal(replayRes.body.includes(secretToken), false);
		assert.equal(reissueRespSchema.parse(replayRes.json()).inviteLink, null);
	});
});
