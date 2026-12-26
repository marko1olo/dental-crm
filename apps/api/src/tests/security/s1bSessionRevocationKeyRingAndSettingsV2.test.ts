/**
 * apps/api/src/tests/security/s1bSessionRevocationKeyRingAndSettingsV2.test.ts
 *
 * Интеграционное доказательство (Часть 6Г, живой PG18 + Fastify inject):
 *  1) KeyRing ротация и отзыв ключей подписи + AEAD-конверты v1:<kid>:... + аудио-ключ без фолбэка
 *  2) staff_sessions с FORCE RLS + POST /api/auth/logout + wsBroker.disconnectUser + 401 на повтор токена
 *  3) Автоматический отзыв сессий при смене пароля / роли / деактивации
 *  4) SettingsV2 4-уровневый каскад (user > workstation > branch > org > default) + 1-клик rollback
 *  5) Шифрованный сейф clinic_encrypted_secrets + ротация ключей + acquiring webhook vault lookup
 *  6) RBAC: изоляция admin от system.secrets.write vs system_admin и owner
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { pool } from "../../db/client.js";
import { withSuperuserBypass, withTenantWriteCtx } from "../../db/rls.js";
import {
	cashOperations,
	chairs,
	clinicEncryptedSecrets,
	clinics,
	clinicSettingsV2,
	organizations,
	patients,
	payments,
	sberbankTransactions,
	settingsAuditLog,
	staffSessions,
	users,
	workstationProfiles,
} from "../../db/schema.js";
import { registerAuthRoutes } from "../../routes/auth.js";
import { registerSberbankRoutes } from "../../routes/sberbankRoutes/index.js";
import { registerSettingsRoutes } from "../../routes/settings.js";
import { registerSettingsV2Routes } from "../../routes/settingsV2/index.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import {
	decryptSecretWithKeyRing,
	encryptSecretWithKeyRing,
	KeyRingConfigurationError,
	KeyRingCryptoError,
	resetKeyRingCacheForTests,
	signTokenWithKeyRing,
	verifyTokenWithKeyRing,
} from "../../security/keyRing.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { deriveTenantAudioKey } from "../../speech/audioStorage/audioEncryption.js";
import { hashCredential } from "../../utils/cryptoHelper.js";
import { fixtureUuid } from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const ORG_A = fixtureUuid("s1bHardening", 1);
const ORG_B = fixtureUuid("s1bHardening", 2);
const BRANCH_A = fixtureUuid("s1bHardening", 3);
const CHAIR_A = fixtureUuid("s1bHardening", 4);
const OWNER_A = fixtureUuid("s1bHardening", 5);
const SYSADMIN_A = fixtureUuid("s1bHardening", 6);
const LEGACY_ADMIN_A = fixtureUuid("s1bHardening", 7);
const DOCTOR_A = fixtureUuid("s1bHardening", 8);
const PATIENT_A = fixtureUuid("s1bHardening", 9);

const INITIAL_SIGNING_SECRET =
	"s1b-initial-signing-secret-must-be-long-enough-for-prod-12345";
const ROTATED_SIGNING_SECRET =
	"s1b-rotated-signing-secret-must-be-long-enough-for-prod-67890";
const INITIAL_ENC_KEY =
	"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const ROTATED_ENC_KEY =
	"fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

let dbAvailable = false;

async function checkDb(): Promise<boolean> {
	try {
		await pool.query("SELECT 1");
		return true;
	} catch {
		return false;
	}
}

async function seedFixtureOrg(): Promise<void> {
	const passHash = await hashCredential("S1bStrongPassword!2026");
	const pinHash = await hashCredential("4829");
	await withSuperuserBypass(async (tx) => {
		await tx
			.insert(organizations)
			.values([
				{ id: ORG_A, name: "S1-B Клиника А", clinicMode: "small_clinic" },
				{ id: ORG_B, name: "S1-B Клиника Б", clinicMode: "small_clinic" },
			])
			.onConflictDoNothing();

		await tx
			.insert(clinics)
			.values({
				id: BRANCH_A,
				organizationId: ORG_A,
				name: "Филиал Центральный",
			})
			.onConflictDoNothing();

		await tx
			.insert(chairs)
			.values({
				id: CHAIR_A,
				organizationId: ORG_A,
				clinicId: BRANCH_A,
				name: "Кабинет 1",
				isActive: true,
			})
			.onConflictDoNothing();

		await tx
			.insert(patients)
			.values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Тестовый Пациент S1-B",
			})
			.onConflictDoNothing();

		for (const u of [
			{
				id: OWNER_A,
				fullName: "Владелец А",
				role: "owner",
				email: "owner-s1b@dente.test",
			},
			{
				id: SYSADMIN_A,
				fullName: "ИТ-инженер А",
				role: "system_admin",
				email: "sysadmin-s1b@dente.test",
			},
			{
				id: LEGACY_ADMIN_A,
				fullName: "Админ Легаси А",
				role: "admin",
				email: "admin-s1b@dente.test",
			},
			{
				id: DOCTOR_A,
				fullName: "Врач А",
				role: "doctor",
				email: "doctor-s1b@dente.test",
			},
		]) {
			await tx
				.insert(users)
				.values({
					id: u.id,
					organizationId: ORG_A,
					fullName: u.fullName,
					role: u.role,
					email: u.email,
					passwordHash: passHash,
					pinCodeHash: pinHash,
					isActive: true,
					canSignMedicalRecords: u.role === "owner" || u.role === "doctor",
				})
				.onConflictDoUpdate({
					target: users.id,
					set: {
						role: u.role,
						passwordHash: passHash,
						pinCodeHash: pinHash,
						isActive: true,
					},
				});
		}
	});
}

describe("S1-B Security Hardening, KeyRing, staff_sessions & SettingsV2", () => {
	const originalEnv = { ...process.env };
	let app: FastifyInstance;

	before(async () => {
		dbAvailable = await checkDb();
		assert.equal(dbAvailable, true, "PostgreSQL 18 must be available for s1b security test");
		process.env.NODE_ENV = "development";
		process.env.AUTH_TOKEN_SECRET = INITIAL_SIGNING_SECRET;
		process.env.CLINIC_ENCRYPTION_KEY = INITIAL_ENC_KEY;
		delete process.env.DENTE_AUTH_SIGNING_KEYS_JSON;
		delete process.env.AUTH_TOKEN_SECRETS;
		delete process.env.DENTE_ENCRYPTION_KEYS_JSON;
		delete process.env.DENTE_REVOKED_KEY_IDS;
		resetAuthSecretCacheForTests();
		resetKeyRingCacheForTests();
		invalidateStaffSessionCache();

		if (dbAvailable) {
			await seedFixtureOrg();
		}

		app = createTenantTestApp();
		await registerAuthRoutes(app);
		await registerSettingsRoutes(app);
		await registerSettingsV2Routes(app);
		await registerSberbankRoutes(app);
		await app.ready();
	});

	beforeEach(() => {
		process.env = { ...originalEnv };
		process.env.NODE_ENV = "development";
		process.env.AUTH_TOKEN_SECRET = INITIAL_SIGNING_SECRET;
		process.env.CLINIC_ENCRYPTION_KEY = INITIAL_ENC_KEY;
		delete process.env.DENTE_AUTH_SIGNING_KEYS_JSON;
		delete process.env.AUTH_TOKEN_SECRETS;
		delete process.env.DENTE_ENCRYPTION_KEYS_JSON;
		delete process.env.DENTE_REVOKED_KEY_IDS;
		resetAuthSecretCacheForTests();
		resetKeyRingCacheForTests();
		invalidateStaffSessionCache();
	});

	after(async () => {
		if (app) await app.close();
		if (dbAvailable) {
			await withSuperuserBypass(async (tx) => {
				await tx
					.delete(clinicEncryptedSecrets)
					.where(eq(clinicEncryptedSecrets.organizationId, ORG_A));
				await tx
					.delete(clinicSettingsV2)
					.where(eq(clinicSettingsV2.organizationId, ORG_A));
				await tx
					.delete(settingsAuditLog)
					.where(eq(settingsAuditLog.organizationId, ORG_A));
				await tx
					.delete(workstationProfiles)
					.where(eq(workstationProfiles.organizationId, ORG_A));
				await tx
					.delete(staffSessions)
					.where(eq(staffSessions.organizationId, ORG_A));
				await tx.execute(
					sql`SELECT set_config('app.allow_fixture_cash_ops_purge', 'on', true)`,
				);
				try {
					await tx
						.delete(cashOperations)
						.where(eq(cashOperations.organizationId, ORG_A));
				} finally {
					await tx.execute(
						sql`SELECT set_config('app.allow_fixture_cash_ops_purge', 'off', true)`,
					);
				}
				await tx
					.delete(sberbankTransactions)
					.where(eq(sberbankTransactions.organizationId, ORG_A));
				await tx
					.delete(payments)
					.where(eq(payments.organizationId, ORG_A));
				await tx
					.delete(patients)
					.where(eq(patients.organizationId, ORG_A));
			});
		}
		process.env = { ...originalEnv };
		resetAuthSecretCacheForTests();
		resetKeyRingCacheForTests();
	});

	test("1. KeyRing supports multi-key rotation, rejects revoked kid, and blocks weak keys in prod", () => {
		const signedOld = signTokenWithKeyRing(
			{ organizationId: ORG_A, userId: DOCTOR_A, role: "doctor" },
			3600,
		);
		assert.equal(signedOld.keyId, "primary");

		// Rotate: k2 becomes active while primary remains retired in rotation window
		process.env.DENTE_AUTH_SIGNING_KEYS_JSON = JSON.stringify([
			{ kid: "k2", secret: ROTATED_SIGNING_SECRET, active: true },
			{ kid: "primary", secret: INITIAL_SIGNING_SECRET, status: "retired" },
		]);
		resetKeyRingCacheForTests();

		const signedNew = signTokenWithKeyRing(
			{ organizationId: ORG_A, userId: DOCTOR_A, role: "doctor" },
			3600,
		);
		assert.equal(signedNew.keyId, "k2");
		assert.ok(
			verifyTokenWithKeyRing(signedOld.token),
			"Retired signing key must verify during rotation window",
		);
		assert.ok(
			verifyTokenWithKeyRing(signedNew.token),
			"Active rotated key must verify",
		);

		// Revoke primary kid -> old token rejected immediately while k2 continues working
		process.env.DENTE_REVOKED_KEY_IDS = "primary";
		resetKeyRingCacheForTests();
		assert.equal(
			verifyTokenWithKeyRing(signedOld.token),
			null,
			"Revoked kid token must be rejected",
		);
		assert.ok(verifyTokenWithKeyRing(signedNew.token));

		// Production rejects banned weak secret and missing audio master key
		process.env.NODE_ENV = "production";
		process.env.DENTE_AUTH_SIGNING_KEYS_JSON = JSON.stringify([
			{ kid: "bad", secret: "dente_jwt_secret_demo", active: true },
		]);
		resetKeyRingCacheForTests();
		assert.throws(
			() => signTokenWithKeyRing({ sub: "x" }),
			KeyRingConfigurationError,
		);

		delete process.env.CLINIC_ENCRYPTION_KEY;
		resetKeyRingCacheForTests();
		assert.throws(
			() => deriveTenantAudioKey(ORG_A),
			KeyRingConfigurationError,
		);
	});

	test("2. KeyRing AEAD binds AAD to tenant+scope+key and refuses cross-tenant decryption", () => {
		const aadA = `${ORG_A}:org:${ORG_A}:ai.gemini.api_key`;
		const aadB = `${ORG_B}:org:${ORG_B}:ai.gemini.api_key`;

		const enc = encryptSecretWithKeyRing("AIzaSy-Secret-Value-9a4f", aadA);
		assert.ok(enc.payload.startsWith("v1:clinic-v1:"));
		assert.equal(enc.maskedHint, "••••9a4f");

		assert.equal(
			decryptSecretWithKeyRing(enc.payload, aadA),
			"AIzaSy-Secret-Value-9a4f",
		);
		assert.throws(
			() => decryptSecretWithKeyRing(enc.payload, aadB),
			KeyRingCryptoError,
		);
	});

	test("3. staff_sessions + POST /api/auth/logout + wsBroker.disconnectUser block token replay (401)", async () => {

		const clinicToken = signTokenWithKeyRing(
			{ organizationId: ORG_A, clinicName: "S1-B Клиника А" },
			3600,
		).token;

		const unlockRes = await app.inject({
			method: "POST",
			url: "/api/auth/staff/unlock",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
			payload: { userId: DOCTOR_A, pinCode: "4829" },
		});
		assert.equal(unlockRes.statusCode, 200, unlockRes.body);
		const staffToken = (unlockRes.json() as { staffToken: string }).staffToken;
		assert.ok(staffToken);

		// Verify staff_sessions row created under FORCE RLS
		const sessionsRes = await app.inject({
			method: "GET",
			url: "/api/auth/sessions",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
			},
		});
		assert.equal(sessionsRes.statusCode, 200, sessionsRes.body);
		const sessionsBody = sessionsRes.json() as {
			sessions: Array<{ revokedAt: string | null }>;
		};
		assert.ok(
			sessionsBody.sessions.some((s) => s.revokedAt === null),
			"Active session must be recorded in staff_sessions",
		);

		// Register mock WS connection for DOCTOR_A
		let closedCode: number | undefined;
		let closedReason: string | undefined;
		const mockSocket = {
			readyState: 1,
			terminate: () => {
				closedCode = 4401;
			},
			close: (code?: number, reason?: string) => {
				closedCode = code;
				closedReason = reason;
			},
			send: () => undefined,
		};
		wsBroker.addClient(mockSocket, ORG_A, {
			userId: DOCTOR_A,
			roleOrClinical: "doctor",
		});

		// Logout revokes session + disconnects WS
		const logoutRes = await app.inject({
			method: "POST",
			url: "/api/auth/logout",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
			},
		});
		assert.equal(logoutRes.statusCode, 200, logoutRes.body);
		const logoutJson = logoutRes.json() as {
			ok: boolean;
			revoked: boolean;
			wsDisconnected: number;
		};
		assert.equal(logoutJson.ok, true);
		assert.equal(logoutJson.revoked, true);
		assert.equal(logoutJson.wsDisconnected, 1);
		assert.equal(closedCode, 4401);
		assert.equal(closedReason, "logout");

		// Replaying the logged-out staffToken MUST fail with 401 invalid_session even though currentSessionId became null
		const replayMeRes = await app.inject({
			method: "GET",
			url: "/api/auth/user/me",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
			},
		});
		assert.equal(replayMeRes.statusCode, 401, replayMeRes.body);
		assert.equal(replayMeRes.json().error, "invalid_session");

		const replayProtectedRes = await app.inject({
			method: "GET",
			url: "/api/auth/sessions",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
			},
		});
		assert.equal(replayProtectedRes.statusCode, 401, replayProtectedRes.body);
		assert.equal(replayProtectedRes.json().error, "invalid_session");

		// Check DB row has revoked_at + revoked_reason
		const dbRows = await withTenantWriteCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(staffSessions)
				.where(
					and(
						eq(staffSessions.organizationId, ORG_A),
						eq(staffSessions.userId, DOCTOR_A),
					),
				),
		);
		assert.ok(dbRows.some((r) => r.revokedAt !== null && r.revokedReason === "logout"));
	});

	test("4. Role change & password change immediately revoke active staff sessions", async () => {

		const clinicToken = signTokenWithKeyRing(
			{ organizationId: ORG_A, clinicName: "S1-B Клиника А" },
			3600,
		).token;

		const unlockDoc = await app.inject({
			method: "POST",
			url: "/api/auth/staff/unlock",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
			payload: { userId: DOCTOR_A, pinCode: "4829" },
		});
		assert.equal(unlockDoc.statusCode, 200);
		const docToken = (unlockDoc.json() as { staffToken: string }).staffToken;

		const ownerStaffToken = signTokenWithKeyRing(
			{ organizationId: ORG_A, userId: OWNER_A, role: "owner" },
			3600,
		).token;

		// Owner updates DOCTOR_A role via settings route
		const roleChangeRes = await app.inject({
			method: "PUT",
			url: `/api/settings/staff/${DOCTOR_A}`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerStaffToken,
			},
			payload: { role: "senior_admin" },
		});
		assert.equal(roleChangeRes.statusCode, 200, roleChangeRes.body);

		// Old doctor token must now get 401 invalid_session
		const afterRoleChange = await app.inject({
			method: "GET",
			url: "/api/auth/user/me",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: docToken,
			},
		});
		assert.equal(afterRoleChange.statusCode, 401, afterRoleChange.body);
		assert.equal(afterRoleChange.json().error, "invalid_session");

		// Re-unlock as DOCTOR_A on two devices and change password from device 1:
		// 08W-B keeps current device (freshToken) alive while revoking all other sessions (otherDeviceToken).
		const unlockAgain = await app.inject({
			method: "POST",
			url: "/api/auth/staff/unlock",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
			payload: { userId: DOCTOR_A, pinCode: "4829" },
		});
		assert.equal(unlockAgain.statusCode, 200);
		const freshToken = (unlockAgain.json() as { staffToken: string }).staffToken;

		const unlockDevice2 = await app.inject({
			method: "POST",
			url: "/api/auth/staff/unlock",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
			payload: { userId: DOCTOR_A, pinCode: "4829" },
		});
		assert.equal(unlockDevice2.statusCode, 200);
		const otherDeviceToken = (unlockDevice2.json() as { staffToken: string }).staffToken;

		const pwRes = await app.inject({
			method: "POST",
			url: "/api/auth/user/update-password",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: freshToken,
			},
			payload: {
				oldPassword: "S1bStrongPassword!2026",
				newPassword: "S1bNewStrongPassword!2026",
			},
		});
		assert.equal(pwRes.statusCode, 200, pwRes.body);

		const currentDeviceAfterPw = await app.inject({
			method: "GET",
			url: "/api/auth/user/me",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: freshToken,
			},
		});
		assert.equal(currentDeviceAfterPw.statusCode, 200, currentDeviceAfterPw.body);

		const otherDeviceAfterPw = await app.inject({
			method: "GET",
			url: "/api/auth/user/me",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: otherDeviceToken,
			},
		});
		assert.equal(otherDeviceAfterPw.statusCode, 401, otherDeviceAfterPw.body);
		assert.equal(otherDeviceAfterPw.json().error, "invalid_session");
	});

	test("5. SettingsV2 4-scope cascade (user > workstation > branch > org > default) + 1-click rollback", async () => {

		const ownerHeaders = {
			[CLINIC_TOKEN_HEADER]: signTokenWithKeyRing({ organizationId: ORG_A }, 3600).token,
			[STAFF_TOKEN_HEADER]: signTokenWithKeyRing(
				{ organizationId: ORG_A, userId: OWNER_A, role: "owner" },
				3600,
			).token,
		};

		// Register workstation
		const wsRes = await app.inject({
			method: "POST",
			url: "/api/settings/v2/workstations/heartbeat",
			headers: ownerHeaders,
			payload: {
				deviceFingerprint: "s1b-test-workstation-01",
				displayName: "Кабинет 1 Моноблок",
				platform: "electron_win",
				clinicId: BRANCH_A,
				chairId: CHAIR_A,
				hardwareTier: "low",
			},
		});
		assert.equal(wsRes.statusCode, 200, wsRes.body);
		const workstationId = (wsRes.json() as { workstation: { id: string } })
			.workstation.id;

		// Write org, branch, workstation overrides on 3-tier key + org, user overrides on user key
		const key = "finance.fiscal.auto_print_receipt";
		const userKey = "clinical.autonomy.autofill_physiological_norm";
		const batch1 = await app.inject({
			method: "PUT",
			url: "/api/settings/v2/batch",
			headers: ownerHeaders,
			payload: {
				changeSource: "ui",
				items: [
					{ scopeType: "org", key, value: false },
					{ scopeType: "branch", scopeId: BRANCH_A, key, value: true },
					{ scopeType: "workstation", scopeId: workstationId, key, value: false },
					{ scopeType: "org", key: userKey, value: true },
					{ scopeType: "user", scopeId: OWNER_A, key: userKey, value: false },
				],
			},
		});
		assert.equal(batch1.statusCode, 200, batch1.body);
		const batch1Id = (batch1.json() as { batchId: string }).batchId;

		// Without workstation/branch -> org wins (false) and user wins (false)
		const rOrg = await app.inject({
			method: "GET",
			url: `/api/settings/v2/resolved?keys=${encodeURIComponent(`${key},${userKey}`)}`,
			headers: ownerHeaders,
		});
		assert.equal(rOrg.json().resolved[key].value, false);
		assert.equal(rOrg.json().resolved[key].effectiveScope, "org");
		assert.equal(rOrg.json().resolved[userKey].value, false);
		assert.equal(rOrg.json().resolved[userKey].effectiveScope, "user");

		// With branch -> branch wins (true)
		const rBranch = await app.inject({
			method: "GET",
			url: `/api/settings/v2/resolved?branchId=${BRANCH_A}&keys=${encodeURIComponent(key)}`,
			headers: ownerHeaders,
		});
		assert.equal(rBranch.json().resolved[key].value, true);
		assert.equal(rBranch.json().resolved[key].effectiveScope, "branch");

		// With workstation -> workstation wins (false)
		const rWs = await app.inject({
			method: "GET",
			url: `/api/settings/v2/resolved?branchId=${BRANCH_A}&workstationId=${workstationId}&keys=${encodeURIComponent(key)}`,
			headers: ownerHeaders,
		});
		assert.equal(rWs.json().resolved[key].value, false);
		assert.equal(rWs.json().resolved[key].effectiveScope, "workstation");

		// Rollback batch1 -> reverts cleanly back to registry default (true)
		const rbRes = await app.inject({
			method: "POST",
			url: `/api/settings/v2/audit/${batch1Id}/rollback`,
			headers: ownerHeaders,
			payload: { reason: "Тестовый откат" },
		});
		assert.equal(rbRes.statusCode, 200, rbRes.body);
		assert.equal(rbRes.json().revertedCount, 5);

		const rAfterRollback = await app.inject({
			method: "GET",
			url: `/api/settings/v2/resolved?branchId=${BRANCH_A}&workstationId=${workstationId}&keys=${encodeURIComponent(`${key},${userKey}`)}`,
			headers: ownerHeaders,
		});
		assert.equal(rAfterRollback.json().resolved[key].effectiveScope, "default");
		assert.equal(rAfterRollback.json().resolved[key].value, true);
		assert.equal(rAfterRollback.json().resolved[userKey].effectiveScope, "default");
		assert.equal(rAfterRollback.json().resolved[userKey].value, true);
	});

	test("6. ClinicSecretVaultService + acquiring webhook + RBAC system.secrets.write isolation", async () => {

		const clinicToken = signTokenWithKeyRing({ organizationId: ORG_A }, 3600).token;
		const legacyAdminHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: signTokenWithKeyRing(
				{ organizationId: ORG_A, userId: LEGACY_ADMIN_A, role: "admin" },
				3600,
			).token,
		};
		const sysAdminHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: signTokenWithKeyRing(
				{ organizationId: ORG_A, userId: SYSADMIN_A, role: "system_admin" },
				3600,
			).token,
		};

		// Legacy admin cannot rotate secrets (403)
		const forbiddenRotate = await app.inject({
			method: "POST",
			url: "/api/settings/v2/secrets/rotate",
			headers: legacyAdminHeaders,
			payload: {},
		});
		assert.equal(forbiddenRotate.statusCode, 403, forbiddenRotate.body);

		// system_admin stores encrypted acquiring webhook secret
		const orderId = `s1b-order-${crypto.randomUUID()}`;
		const webhookSecret = "vault-sber-webhook-secret-9988";
		const saveSecretRes = await app.inject({
			method: "PUT",
			url: "/api/settings/v2/secrets",
			headers: sysAdminHeaders,
			payload: {
				scopeType: "org",
				secretKey: "acquiring.sberbank.webhook_secret",
				providerGroup: "acquiring",
				plaintextValue: webhookSecret,
			},
		});
		assert.equal(saveSecretRes.statusCode, 200, saveSecretRes.body);
		assert.equal(saveSecretRes.json().secret.maskedHint, "••••9988");
		assert.equal(saveSecretRes.json().secret.encryptionKid, "clinic-v1");

		// Secret plaintext never appears in GET /api/settings/v2/secrets or audit log
		const listRes = await app.inject({
			method: "GET",
			url: "/api/settings/v2/secrets",
			headers: sysAdminHeaders,
		});
		assert.equal(listRes.statusCode, 200);
		assert.equal(listRes.body.includes(webhookSecret), false);

		const auditRes = await app.inject({
			method: "GET",
			url: "/api/settings/v2/audit",
			headers: sysAdminHeaders,
		});
		assert.equal(auditRes.statusCode, 200);
		assert.equal(auditRes.body.includes(webhookSecret), false);

		// Rotate encryption key to k2 and re-encrypt all org secrets via /secrets/rotate
		process.env.DENTE_ENCRYPTION_KEYS_JSON = JSON.stringify([
			{ kid: "k2", key: ROTATED_ENC_KEY, active: true },
			{ kid: "clinic-v1", key: INITIAL_ENC_KEY, status: "retired" },
		]);
		resetKeyRingCacheForTests();

		const rotateRes = await app.inject({
			method: "POST",
			url: "/api/settings/v2/secrets/rotate",
			headers: sysAdminHeaders,
			payload: {},
		});
		assert.equal(rotateRes.statusCode, 200, rotateRes.body);
		assert.ok(rotateRes.json().rotatedCount >= 1);

		// Verify acquiring webhook handler resolves the rotated encrypted secret from clinic_encrypted_secrets!
		await withSuperuserBypass(async (tx) => {
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_A,
				patientId: PATIENT_A,
				orderId,
				amountKopecks: 150_000n,
				status: "registered",
			});
		});

		const callbackParams = {
			orderNumber: orderId,
			mdOrder: orderId,
			operation: "deposited",
			status: "1",
		};
		const sorted = Object.keys(callbackParams)
			.sort()
			.map((k) => `${k};${callbackParams[k as keyof typeof callbackParams]};`)
			.join("");
		const validChecksum = crypto
			.createHmac("sha256", webhookSecret)
			.update(sorted)
			.digest("hex")
			.toUpperCase();

		const webhookRes = await app.inject({
			method: "POST",
			url: "/api/sberbank/webhook",
			payload: {
				...callbackParams,
				checksum: validChecksum,
			},
		});
		// Not 401 InvalidChecksum and not 503 WebhookSecretNotConfigured -> secret verified from encrypted vault!
		assert.notEqual(webhookRes.statusCode, 401, webhookRes.body);
		assert.notEqual(webhookRes.statusCode, 503, webhookRes.body);
	});
});
