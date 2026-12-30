/**
 * auth08wBRecoveryBip39MultiDeviceAndOffboard6G.test.ts — Сквозные 6Г-тесты волны 08W-B на живом PG18.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	appointments,
	authRecoveryTokens,
	organizations,
	patients,
	staffSessions,
	users,
} from "../db/schema.js";
import { registerAuthRoutes } from "../routes/auth.js";
import { clearAllStaffPinRateLimitsForTesting } from "../routes/auth/loginModules/loginRateLimiter.js";
import {
	clearRecoveryRateLimitsForTesting,
	signLocalPhysicalResetChallenge,
} from "../routes/auth/recoveryRoutes.js";
import { registerSettingsRoutes } from "../routes/settings/index.js";
import { registerStaffDomainRoutes } from "../routes/staff/index.js";
import { authTokenSecret } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { hashCredential, signToken } from "../utils/cryptoHelper.js";
import { withTxLocalRlsTesterRole } from "./support/rlsTesterRole.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const RUN_NONCE = crypto.randomUUID();
const ORG_A_ID = fixtureUuid(`auth08wb-org-a-${RUN_NONCE}`, 1);
const ORG_B_ID = fixtureUuid(`auth08wb-org-b-${RUN_NONCE}`, 1);
const OWNER_A_ID = fixtureUuid(`auth08wb-owner-a-${RUN_NONCE}`, 1);
const ADMIN_A_ID = fixtureUuid(`auth08wb-admin-a-${RUN_NONCE}`, 1);
const DOCTOR_A_ID = fixtureUuid(`auth08wb-doc-a-${RUN_NONCE}`, 1);
const DOCTOR_A_OFFBOARD_ID = fixtureUuid(`auth08wb-off-a-${RUN_NONCE}`, 1);
const OWNER_B_ID = fixtureUuid(`auth08wb-owner-b-${RUN_NONCE}`, 1);
const DOCTOR_B_ID = fixtureUuid(`auth08wb-doc-b-${RUN_NONCE}`, 1);
const PATIENT_A_ID = fixtureUuid(`auth08wb-pat-a-${RUN_NONCE}`, 1);
const APPT_A_ID = fixtureUuid(`auth08wb-appt-a-${RUN_NONCE}`, 1);

const OWNER_A_EMAIL = `owner.a.08wb.${RUN_NONCE.slice(0, 8)}@dente-test.local`;
const ADMIN_A_EMAIL = `admin.a.08wb.${RUN_NONCE.slice(0, 8)}@dente-test.local`;
const DOCTOR_A_EMAIL = `doc.a.08wb.${RUN_NONCE.slice(0, 8)}@dente-test.local`;
const DOCTOR_A_OFFBOARD_EMAIL = `off.a.08wb.${RUN_NONCE.slice(0, 8)}@dente-test.local`;
const OWNER_B_EMAIL = `owner.b.08wb.${RUN_NONCE.slice(0, 8)}@dente-test.local`;

const INITIAL_PASS = "ClinicPass2026!";
const HW_AGENT_TOKEN = `test-hw-agent-${RUN_NONCE}`;

describe("08W-B Recovery, BIP-39, Loopback UAC, Multi-Device Sessions & Offboarding (Live PG18 6G)", () => {
	let app: FastifyInstance;
	let clinicAToken = "";
	let clinicBToken = "";
	let ownerAToken = "";
	let adminAToken = "";
	let ownerBToken = "";
	const savedEnv: Record<string, string | undefined> = {};

	before(async () => {
		for (const key of [
			"NODE_ENV",
			"DENTE_DEV_ALLOW_HEADER_ORG",
			"DENTE_CLINICAL_ALLOW_UNGUARDED_READS",
			"DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS",
			"DENTE_HW_AGENT_TOKEN",
			"TRUST_PROXY",
		]) {
			savedEnv[key] = process.env[key];
		}
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_HW_AGENT_TOKEN = HW_AGENT_TOKEN;
		delete process.env.TRUST_PROXY;

		clearAllStaffPinRateLimitsForTesting();
		clearRecoveryRateLimitsForTesting();
		invalidateStaffSessionCache();
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);

		const passHash = await hashCredential(INITIAL_PASS);
		const pinHash = await hashCredential("4321");

		await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_A_ID,
					name: "Клиника Альфа 08W-B",
					loginId: `clinic-08wb-a-${RUN_NONCE.slice(0, 8)}`,
					email: `clinic.a.08wb.${RUN_NONCE.slice(0, 8)}@dente-test.local`,
					passwordHash: passHash,
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();

			await tx.insert(users).values([
				{
					id: OWNER_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Владелец Альфа",
					role: "owner",
					email: OWNER_A_EMAIL,
					passwordHash: passHash,
					pinCodeHash: pinHash,
					isActive: true,
				},
				{
					id: ADMIN_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Админ Альфа",
					role: "admin",
					email: ADMIN_A_EMAIL,
					passwordHash: passHash,
					pinCodeHash: pinHash,
					isActive: true,
				},
				{
					id: DOCTOR_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Врач Альфа",
					role: "doctor",
					email: DOCTOR_A_EMAIL,
					passwordHash: passHash,
					pinCodeHash: pinHash,
					isActive: true,
				},
				{
					id: DOCTOR_A_OFFBOARD_ID,
					organizationId: ORG_A_ID,
					fullName: "Увольняемый Врач Альфа",
					role: "doctor",
					email: DOCTOR_A_OFFBOARD_EMAIL,
					passwordHash: passHash,
					pinCodeHash: pinHash,
					isActive: true,
				},
			]);

			await tx.insert(patients).values({
				id: PATIENT_A_ID,
				organizationId: ORG_A_ID,
				fullName: "Пациент Переноса Записи",
				phone: "+79990001122",
			});

			const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
			const tomorrowEnd = new Date(tomorrow.getTime() + 45 * 60 * 1000);
			await tx.insert(appointments).values({
				id: APPT_A_ID,
				organizationId: ORG_A_ID,
				patientId: PATIENT_A_ID,
				doctorUserId: DOCTOR_A_OFFBOARD_ID,
				startsAt: tomorrow,
				endsAt: tomorrowEnd,
				status: "planned",
			});
		});

		await withTenantWriteCtx(ORG_B_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_B_ID,
					name: "Клиника Бета 08W-B",
					loginId: `clinic-08wb-b-${RUN_NONCE.slice(0, 8)}`,
					email: `clinic.b.08wb.${RUN_NONCE.slice(0, 8)}@dente-test.local`,
					passwordHash: passHash,
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();

			await tx.insert(users).values([
				{
					id: OWNER_B_ID,
					organizationId: ORG_B_ID,
					fullName: "Владелец Бета",
					role: "owner",
					email: OWNER_B_EMAIL,
					passwordHash: passHash,
					pinCodeHash: pinHash,
					isActive: true,
				},
				{
					id: DOCTOR_B_ID,
					organizationId: ORG_B_ID,
					fullName: "Врач Бета",
					role: "doctor",
					email: `doc.b.08wb.${RUN_NONCE.slice(0, 8)}@dente-test.local`,
					passwordHash: passHash,
					pinCodeHash: pinHash,
					isActive: true,
				},
			]);
		});

		clinicAToken = signToken({ organizationId: ORG_A_ID, type: "clinic" }, authTokenSecret());
		clinicBToken = signToken({ organizationId: ORG_B_ID, type: "clinic" }, authTokenSecret());
		const ownerASess = await issueStaffSession({
			organizationId: ORG_A_ID,
			user: { id: OWNER_A_ID, fullName: "Владелец Альфа", role: "owner" },
		});
		ownerAToken = ownerASess.staffToken;
		const adminASess = await issueStaffSession({
			organizationId: ORG_A_ID,
			user: { id: ADMIN_A_ID, fullName: "Админ Альфа", role: "admin" },
		});
		adminAToken = adminASess.staffToken;
		const ownerBSess = await issueStaffSession({
			organizationId: ORG_B_ID,
			user: { id: OWNER_B_ID, fullName: "Владелец Бета", role: "owner" },
		});
		ownerBToken = ownerBSess.staffToken;

		app = await createTenantTestApp();
		registerAuthRoutes(app);
		await registerSettingsRoutes(app);
		registerStaffDomainRoutes(app);
		await app.ready();
	});

	beforeEach(() => {
		clearRecoveryRateLimitsForTesting();
		clearAllStaffPinRateLimitsForTesting();
		invalidateStaffSessionCache();
	});

	after(async () => {
		invalidateStaffSessionCache();
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
		for (const [key, val] of Object.entries(savedEnv)) {
			if (val === undefined) delete process.env[key];
			else process.env[key] = val;
		}
	});

	test("1. auth_recovery_tokens RLS isolation, BOLA 404, single-use race (1x200 / 1x409)", async () => {
		// BOLA: Org A admin cannot issue recovery link for Org B doctor
		const bolaRes = await app.inject({
			method: "POST",
			url: `/api/auth/staff/${DOCTOR_B_ID}/recovery-link`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicAToken,
				[STAFF_TOKEN_HEADER]: adminAToken,
			},
		});
		assert.equal(bolaRes.statusCode, 404);

		// Admin A issues recovery link for Doctor A
		const issueRes = await app.inject({
			method: "POST",
			url: `/api/auth/staff/${DOCTOR_A_ID}/recovery-link`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicAToken,
				[STAFF_TOKEN_HEADER]: adminAToken,
			},
		});
		assert.equal(issueRes.statusCode, 200);
		const issued = issueRes.json<{ ok: boolean; recoveryToken: string; expiresInMinutes: number }>();
		assert.equal(issued.ok, true);
		assert.equal(issued.expiresInMinutes, 15);

		// Verify FORCE RLS isolates auth_recovery_tokens under tx-local NOSUPERUSER NOBYPASSRLS role
		const rowsWithoutTenant = await withTxLocalRlsTesterRole(
			{ tenantId: "", selectTables: ["auth_recovery_tokens"] },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				return tx
					.select({ id: authRecoveryTokens.id })
					.from(authRecoveryTokens)
					.where(eq(authRecoveryTokens.userId, DOCTOR_A_ID));
			},
		);
		assert.equal(rowsWithoutTenant.length, 0, "Empty tenant context must see 0 recovery tokens under FORCE RLS");

		const rowsInOrgB = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B_ID, selectTables: ["auth_recovery_tokens"] },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				return tx
					.select({ id: authRecoveryTokens.id })
					.from(authRecoveryTokens)
					.where(eq(authRecoveryTokens.userId, DOCTOR_A_ID));
			},
		);
		assert.equal(rowsInOrgB.length, 0, "Org B must not see Org A recovery tokens under FORCE RLS");

		const rowsInOrgA = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A_ID, selectTables: ["auth_recovery_tokens"] },
			async (tx) =>
				tx
					.select({ id: authRecoveryTokens.id })
					.from(authRecoveryTokens)
					.where(eq(authRecoveryTokens.userId, DOCTOR_A_ID)),
		);
		assert.ok(rowsInOrgA.length >= 1, "Org A must see its own recovery token");

		// Race: concurrent confirm with same single-use token -> strictly 1x200 / 1x409
		const [r1, r2] = await Promise.all([
			app.inject({
				method: "POST",
				url: "/api/auth/recovery/confirm",
				payload: { token: issued.recoveryToken, newPassword: "NewDocPassword1!" },
			}),
			app.inject({
				method: "POST",
				url: "/api/auth/recovery/confirm",
				payload: { token: issued.recoveryToken, newPassword: "NewDocPassword2!" },
			}),
		]);
		const statuses = [r1.statusCode, r2.statusCode].sort((a, b) => a - b);
		assert.deepEqual(statuses, [200, 409], `Expected [200, 409], got ${statuses.join(",")}`);
	});

	test("2. recovery/request always returns neutral 200 and enforces 429 rate-limit", async () => {
		const unknownRes = await app.inject({
			method: "POST",
			url: "/api/auth/recovery/request",
			remoteAddress: "10.1.1.10",
			payload: { identifier: "nobody.here@dente-test.local" },
		});
		const existingRes = await app.inject({
			method: "POST",
			url: "/api/auth/recovery/request",
			remoteAddress: "10.1.1.11",
			payload: { identifier: DOCTOR_A_EMAIL },
		});
		assert.equal(unknownRes.statusCode, 200);
		assert.equal(existingRes.statusCode, 200);
		assert.deepEqual(unknownRes.json(), existingRes.json());

		// 3 allowed/hour per identifier; 4th must return 429 + Retry-After
		await app.inject({
			method: "POST",
			url: "/api/auth/recovery/request",
			remoteAddress: "10.1.1.12",
			payload: { identifier: DOCTOR_A_EMAIL },
		});
		await app.inject({
			method: "POST",
			url: "/api/auth/recovery/request",
			remoteAddress: "10.1.1.13",
			payload: { identifier: DOCTOR_A_EMAIL },
		});
		const limitedRes = await app.inject({
			method: "POST",
			url: "/api/auth/recovery/request",
			remoteAddress: "10.1.1.14",
			payload: { identifier: DOCTOR_A_EMAIL },
		});
		assert.equal(limitedRes.statusCode, 429);
		assert.ok(limitedRes.headers["retry-after"], "Must send Retry-After header");
	});

	test("3. BIP-39 12-word owner sheet: owner-only, neutral 401 oracle check, anti-DoS (ip+id) & race 1x200/1x409", async () => {
		// Non-owner forbidden
		const forbidRes = await app.inject({
			method: "POST",
			url: "/api/auth/owner/recovery-key/generate",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicAToken,
				[STAFF_TOKEN_HEADER]: adminAToken,
			},
		});
		assert.equal(forbidRes.statusCode, 403);

		// Neutral 401 oracle check: identical body for invalid format, unknown owner, and owner without key
		const badFmt = await app.inject({
			method: "POST",
			url: "/api/auth/owner/recovery-key/reset",
			remoteAddress: "10.2.0.1",
			payload: { identifier: OWNER_A_EMAIL, recoveryPhrase: "not a valid bip39 mnemonic phrase at all", newPassword: "NewOwnerPassword1!" },
		});
		const noOwner = await app.inject({
			method: "POST",
			url: "/api/auth/owner/recovery-key/reset",
			remoteAddress: "10.2.0.2",
			payload: { identifier: "missing.owner@dente-test.local", recoveryPhrase: "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about", newPassword: "NewOwnerPassword1!" },
		});
		const noKey = await app.inject({
			method: "POST",
			url: "/api/auth/owner/recovery-key/reset",
			remoteAddress: "10.2.0.3",
			payload: { identifier: OWNER_A_EMAIL, recoveryPhrase: "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about", newPassword: "NewOwnerPassword1!" },
		});
		assert.equal(badFmt.statusCode, 401);
		assert.equal(noOwner.statusCode, 401);
		assert.equal(noKey.statusCode, 401);
		assert.deepEqual(badFmt.json(), noOwner.json());
		assert.deepEqual(noOwner.json(), noKey.json());

		// Owner generates 12-word sheet
		const genRes = await app.inject({
			method: "POST",
			url: "/api/auth/owner/recovery-key/generate",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicAToken,
				[STAFF_TOKEN_HEADER]: ownerAToken,
			},
		});
		assert.equal(genRes.statusCode, 200);
		const gen = genRes.json<{ ok: boolean; words: string[]; mnemonic: string }>();
		assert.equal(gen.words.length, 12);

		// Anti-DoS: 5 bad attempts from attacker IP 10.9.9.1 lock ONLY that attacker IP (6th -> 429)
		for (let i = 0; i < 5; i += 1) {
			const bad = await app.inject({
				method: "POST",
				url: "/api/auth/owner/recovery-key/reset",
				remoteAddress: "10.9.9.1",
				payload: {
					identifier: OWNER_A_EMAIL,
					recoveryPhrase: "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
					newPassword: "AttackerPassword1!",
				},
			});
			assert.equal(bad.statusCode, 401);
		}
		const attackerBlocked = await app.inject({
			method: "POST",
			url: "/api/auth/owner/recovery-key/reset",
			remoteAddress: "10.9.9.1",
			payload: {
				identifier: OWNER_A_EMAIL,
				recoveryPhrase: "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
				newPassword: "AttackerPassword1!",
			},
		});
		assert.equal(attackerBlocked.statusCode, 429);
		assert.ok(attackerBlocked.headers["retry-after"]);

		// Real owner from another IP 10.8.8.2 is NOT blocked! Test Promise.all race -> 1x200 / 1x409
		const [race1, race2] = await Promise.all([
			app.inject({
				method: "POST",
				url: "/api/auth/owner/recovery-key/reset",
				remoteAddress: "10.8.8.2",
				payload: {
					identifier: OWNER_A_EMAIL,
					recoveryPhrase: gen.mnemonic,
					newPassword: "RecoveredOwner2026!",
				},
			}),
			app.inject({
				method: "POST",
				url: "/api/auth/owner/recovery-key/reset",
				remoteAddress: "10.8.8.3",
				payload: {
					identifier: OWNER_A_EMAIL,
					recoveryPhrase: gen.mnemonic,
					newPassword: "RecoveredOwner2027!",
				},
			}),
		]);
		const raceStatuses = [race1.statusCode, race2.statusCode].sort((a, b) => a - b);
		assert.deepEqual(raceStatuses, [200, 409], `Expected [200, 409] for BIP-39 race, got ${raceStatuses.join(",")}`);

		// Re-using the spent phrase fails with 401
		const reuseRes = await app.inject({
			method: "POST",
			url: "/api/auth/owner/recovery-key/reset",
			remoteAddress: "10.8.8.4",
			payload: {
				identifier: OWNER_A_EMAIL,
				recoveryPhrase: gen.mnemonic,
				newPassword: "ReusedOwnerPassword!",
			},
		});
		assert.equal(reuseRes.statusCode, 401);

		// Re-issue owner session for remaining tests
		const refreshedOwner = await issueStaffSession({
			organizationId: ORG_A_ID,
			user: { id: OWNER_A_ID, fullName: "Владелец Альфа", role: "owner" },
		});
		ownerAToken = refreshedOwner.staffToken;
	});

	test("4. local-physical-reset rejects non-loopback & ALL proxy headers, accepts strict loopback + HMAC once", async () => {
		const challenge = `challenge-${crypto.randomUUID()}`;
		const sig = signLocalPhysicalResetChallenge(HW_AGENT_TOKEN, OWNER_A_EMAIL, challenge);

		// Non-loopback IP rejected
		const extRes = await app.inject({
			method: "POST",
			url: "/api/auth/owner/local-physical-reset",
			remoteAddress: "203.0.113.10",
			payload: { identifier: OWNER_A_EMAIL, newPassword: "LocalReset2026!", hwAgentChallenge: challenge, hwAgentSignature: sig },
		});
		assert.equal(extRes.statusCode, 403);

		// ALL proxy headers rejected even when socket is loopback!
		for (const [headerName, headerValue] of [
			["x-forwarded-for", "127.0.0.1"],
			["x-real-ip", "203.0.113.10"],
			["forwarded", "for=203.0.113.10"],
			["cf-connecting-ip", "203.0.113.10"],
			["x-client-ip", "203.0.113.10"],
		] as const) {
			const proxyRes = await app.inject({
				method: "POST",
				url: "/api/auth/owner/local-physical-reset",
				remoteAddress: "127.0.0.1",
				headers: { [headerName]: headerValue },
				payload: { identifier: OWNER_A_EMAIL, newPassword: "LocalReset2026!", hwAgentChallenge: challenge, hwAgentSignature: sig },
			});
			assert.equal(proxyRes.statusCode, 403, `Header ${headerName} must be rejected`);
		}

		// Bad HMAC signature rejected
		const badSigRes = await app.inject({
			method: "POST",
			url: "/api/auth/owner/local-physical-reset",
			remoteAddress: "127.0.0.1",
			payload: { identifier: OWNER_A_EMAIL, newPassword: "LocalReset2026!", hwAgentChallenge: challenge, hwAgentSignature: "0".repeat(64) },
		});
		assert.equal(badSigRes.statusCode, 403);

		// Valid loopback + valid HMAC succeeds once, replay returns 409
		const okRes = await app.inject({
			method: "POST",
			url: "/api/auth/owner/local-physical-reset",
			remoteAddress: "127.0.0.1",
			payload: { identifier: OWNER_A_EMAIL, newPassword: "LocalReset2026!", hwAgentChallenge: challenge, hwAgentSignature: sig },
		});
		assert.equal(okRes.statusCode, 200);

		const replayRes = await app.inject({
			method: "POST",
			url: "/api/auth/owner/local-physical-reset",
			remoteAddress: "127.0.0.1",
			payload: { identifier: OWNER_A_EMAIL, newPassword: "LocalReset2027!", hwAgentChallenge: challenge, hwAgentSignature: sig },
		});
		assert.equal(replayRes.statusCode, 409);

		// Refresh owner token after password reset
		const refreshedOwner = await issueStaffSession({
			organizationId: ORG_A_ID,
			user: { id: OWNER_A_ID, fullName: "Владелец Альфа", role: "owner" },
		});
		ownerAToken = refreshedOwner.staffToken;
	});

	test("5. must_change_password full cycle (admin temp password -> login true -> update-password false)", async () => {
		const tempPass = "TempPass2026!";
		const setRes = await app.inject({
			method: "POST",
			url: `/api/settings/staff/${DOCTOR_A_ID}/credentials`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicAToken,
				[STAFF_TOKEN_HEADER]: adminAToken,
			},
			payload: { password: tempPass, requirePasswordChange: true },
		});
		assert.equal(setRes.statusCode, 200);

		const loginRes = await app.inject({
			method: "POST",
			url: "/api/auth/login",
			payload: { email: DOCTOR_A_EMAIL, password: tempPass },
		});
		assert.equal(loginRes.statusCode, 200);
		const loginBody = loginRes.json<{ staffToken: string; mustChangePassword?: boolean; user: { mustChangePassword?: boolean } }>();
		assert.equal(loginBody.mustChangePassword, true);
		assert.equal(loginBody.user.mustChangePassword, true);

		const updateRes = await app.inject({
			method: "POST",
			url: "/api/auth/user/update-password",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicAToken,
				[STAFF_TOKEN_HEADER]: loginBody.staffToken,
			},
			payload: { oldPassword: tempPass, newPassword: "PersonalDocPassword2026!" },
		});
		assert.equal(updateRes.statusCode, 200);

		const reLoginRes = await app.inject({
			method: "POST",
			url: "/api/auth/login",
			payload: { email: DOCTOR_A_EMAIL, password: "PersonalDocPassword2026!" },
		});
		assert.equal(reLoginRes.statusCode, 200);
		const reLoginBody = reLoginRes.json<{ mustChangePassword?: boolean }>();
		assert.equal(reLoginBody.mustChangePassword, false);
	});

	test("6. Multi-device staff_sessions LRU eviction (maxConcurrentDevices: 2) & owner revoke-all-sessions", async () => {
		const patchPolicy = await app.inject({
			method: "PATCH",
			url: "/api/settings/security-policy",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicAToken,
				[STAFF_TOKEN_HEADER]: ownerAToken,
			},
			payload: { autoLockMinutes: 5, sessionTtlHours: 168, maxConcurrentDevices: 2 },
		});
		assert.equal(patchPolicy.statusCode, 200);
		assert.equal(patchPolicy.json<{ policy: { maxConcurrentDevices: number } }>().policy.maxConcurrentDevices, 2);

		const s1 = await issueStaffSession({
			organizationId: ORG_A_ID,
			user: { id: DOCTOR_A_ID, fullName: "Врач Альфа", role: "doctor" },
		});
		// Backdate s1 so it is strictly the oldest session (LRU)
		await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			await tx
				.update(staffSessions)
				.set({ lastSeenAt: new Date(Date.now() - 60 * 60 * 1000) })
				.where(and(eq(staffSessions.organizationId, ORG_A_ID), eq(staffSessions.sessionKey, s1.sessionId)));
		});

		const s2 = await issueStaffSession({
			organizationId: ORG_A_ID,
			user: { id: DOCTOR_A_ID, fullName: "Врач Альфа", role: "doctor" },
		});
		const s3 = await issueStaffSession({
			organizationId: ORG_A_ID,
			user: { id: DOCTOR_A_ID, fullName: "Врач Альфа", role: "doctor" },
		});

		const [check1, check2, check3] = await Promise.all([
			app.inject({ method: "GET", url: "/api/auth/user/me", headers: { [CLINIC_TOKEN_HEADER]: clinicAToken, [STAFF_TOKEN_HEADER]: s1.staffToken } }),
			app.inject({ method: "GET", url: "/api/auth/user/me", headers: { [CLINIC_TOKEN_HEADER]: clinicAToken, [STAFF_TOKEN_HEADER]: s2.staffToken } }),
			app.inject({ method: "GET", url: "/api/auth/user/me", headers: { [CLINIC_TOKEN_HEADER]: clinicAToken, [STAFF_TOKEN_HEADER]: s3.staffToken } }),
		]);
		assert.equal(check1.statusCode, 401, "Oldest session s1 must be LRU-evicted");
		assert.equal(check2.statusCode, 200, "Device s2 must remain active concurrently");
		assert.equal(check3.statusCode, 200, "Device s3 must remain active concurrently");

		// Non-owner cannot revoke all clinic sessions
		const nonOwnerRevoke = await app.inject({
			method: "POST",
			url: "/api/settings/security-policy/revoke-all-sessions",
			headers: { [CLINIC_TOKEN_HEADER]: clinicAToken, [STAFF_TOKEN_HEADER]: adminAToken },
			payload: { keepCurrent: true },
		});
		assert.equal(nonOwnerRevoke.statusCode, 403);

		// Owner revokes all other clinic sessions while keeping own session alive
		const ownerRevoke = await app.inject({
			method: "POST",
			url: "/api/settings/security-policy/revoke-all-sessions",
			headers: { [CLINIC_TOKEN_HEADER]: clinicAToken, [STAFF_TOKEN_HEADER]: ownerAToken },
			payload: { keepCurrent: true },
		});
		assert.equal(ownerRevoke.statusCode, 200);
		assert.ok(ownerRevoke.json<{ revokedCount: number }>().revokedCount >= 2);

		const ownerStillAlive = await app.inject({
			method: "GET",
			url: "/api/auth/user/me",
			headers: { [CLINIC_TOKEN_HEADER]: clinicAToken, [STAFF_TOKEN_HEADER]: ownerAToken },
		});
		assert.equal(ownerStillAlive.statusCode, 200);

		const docRevoked = await app.inject({
			method: "GET",
			url: "/api/auth/user/me",
			headers: { [CLINIC_TOKEN_HEADER]: clinicAToken, [STAFF_TOKEN_HEADER]: s3.staffToken },
		});
		assert.equal(docRevoked.statusCode, 401);

		// Org B owner token must remain untouched by Org A revoke-all
		const ownerBAlive = await app.inject({
			method: "GET",
			url: "/api/auth/user/me",
			headers: { [CLINIC_TOKEN_HEADER]: clinicBToken, [STAFF_TOKEN_HEADER]: ownerBToken },
		});
		assert.equal(ownerBAlive.statusCode, 200, `Org B owner session was affected by Org A revoke-all: ${ownerBAlive.body}`);
	});

	test("7. Non-blocking offboarding returns futureAppointmentsCount without blocking deactivation", async () => {
		const res = await app.inject({
			method: "PUT",
			url: `/api/staff/${DOCTOR_A_OFFBOARD_ID}/profile`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicAToken,
				[STAFF_TOKEN_HEADER]: ownerAToken,
			},
			payload: { active: false },
		});
		assert.equal(res.statusCode, 200, "Deactivation must never be blocked");
		const body = res.json<{
			futureAppointmentsCount?: number;
			offboardingSummary?: { futureAppointmentsCount?: number };
		}>();
		assert.equal(body.futureAppointmentsCount, 1);
		assert.equal(body.offboardingSummary?.futureAppointmentsCount, 1);
	});

	test("8. Unauth & cross-tenant x-organization-id spoof rejection + FORCE RLS isolation across users, staff_sessions, patients & appointments", async () => {
		const spoofHeaders = {
			"x-organization-id": ORG_A_ID,
			organizationid: ORG_A_ID,
		};

		const unauthMe = await app.inject({
			method: "GET",
			url: "/api/auth/user/me",
			headers: spoofHeaders,
		});
		assert.equal(unauthMe.statusCode, 401, unauthMe.body);

		const unauthRecovery = await app.inject({
			method: "POST",
			url: `/api/auth/staff/${DOCTOR_A_ID}/recovery-link`,
			headers: spoofHeaders,
		});
		assert.equal(unauthRecovery.statusCode, 401, unauthRecovery.body);

		const unauthOffboard = await app.inject({
			method: "PUT",
			url: `/api/staff/${DOCTOR_A_ID}/profile`,
			headers: spoofHeaders,
			payload: { active: false },
		});
		assert.equal(unauthOffboard.statusCode, 401, unauthOffboard.body);

		const orgBHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicBToken,
			[STAFF_TOKEN_HEADER]: ownerBToken,
			...spoofHeaders,
		};

		const spoofRecovery = await app.inject({
			method: "POST",
			url: `/api/auth/staff/${DOCTOR_A_ID}/recovery-link`,
			headers: orgBHeaders,
		});
		assert.equal(spoofRecovery.statusCode, 404, spoofRecovery.body);

		const spoofOffboard = await app.inject({
			method: "PUT",
			url: `/api/staff/${DOCTOR_A_ID}/profile`,
			headers: orgBHeaders,
			payload: { active: false },
		});
		assert.equal(spoofOffboard.statusCode, 404, spoofOffboard.body);

		const spoofSessions = await app.inject({
			method: "GET",
			url: "/api/auth/sessions",
			headers: orgBHeaders,
		});
		assert.equal(spoofSessions.statusCode, 200, spoofSessions.body);
		assert.equal(spoofSessions.body.includes(ORG_A_ID), false);
		assert.equal(spoofSessions.body.includes(OWNER_A_ID), false);
		assert.equal(spoofSessions.body.includes(DOCTOR_A_ID), false);

		const rlsTables = ["users", "staff_sessions", "patients", "appointments"] as const;
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B_ID, selectTables: rlsTables },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				assert.equal((await tx.select({ id: users.id }).from(users).where(eq(users.organizationId, ORG_A_ID))).length, 0);
				assert.equal((await tx.select({ id: staffSessions.id }).from(staffSessions).where(eq(staffSessions.organizationId, ORG_A_ID))).length, 0);
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_A_ID))).length, 0);
				assert.equal((await tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.organizationId, ORG_A_ID))).length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A_ID, selectTables: rlsTables },
			async (tx) => {
				assert.ok((await tx.select({ id: users.id }).from(users).where(eq(users.organizationId, ORG_A_ID))).length >= 4);
				assert.ok((await tx.select({ id: staffSessions.id }).from(staffSessions).where(eq(staffSessions.organizationId, ORG_A_ID))).length >= 1);
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_A_ID))).length, 1);
				assert.equal((await tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.organizationId, ORG_A_ID))).length, 1);
			},
		);
	});
});
