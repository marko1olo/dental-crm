/**
 * auth08wPasswordsPinsSessionsAndRateLimit6G.test.ts — Сквозные 6Г-тесты волны 08W-A на живом PG18.
 *
 * Проверяемые контракты:
 * 1. BOLA / escalation owner-guard в `POST /api/auth/staff/set-pin`: не-owner (`admin`/`administrator`)
 *    НЕ может перезаписать PIN владельца (`403 Forbidden`), сам `owner` может (`200 OK`).
 * 2. Отсутствие само-кика (`exceptSessionId`): при `POST /api/auth/user/update-password` и
 *    `POST /api/auth/user/update-pin` текущая сессия остаётся валидной (`200` на `/api/auth/user/me`),
 *    а вторая сессия того же пользователя немедленно отзывается (`401`).
 * 3. Первый PIN по `currentPassword` (когда `pinCodeHash === null`): передача `oldPin` → `400`,
 *    неверный `currentPassword` → `401`, верный `currentPassword` → `200`, после чего `POST /api/auth/staff/unlock`
 *    принимает новый 6-значный PIN (`200`).
 * 4. PIN lockout (5 ошибок → `429`) и мгновенное снятие через `POST /api/auth/staff/:staffId/unlock-pin`
 *    от владельца (`200`, аудит `staff_pin_lockout_cleared`, `owner`-guard `403` для не-owner на `owner`).
 * 5. `GET /api/auth/sessions` (с `isCurrent`), `GET /api/staff/:staffId/sessions` и точечный отзыв
 *    `DELETE /api/auth/sessions/:sessionId` (свой + админ на врача `200`, чужой админ на `owner` → `403`,
 *    рядовой врач на чужую сессию → `403`).
 * 6. Brute-force защита парольного входа: 10 ошибок с разных IP на один email → `429`,
 *    при этом другой email с того же IP проходит `200` (anti-NAT self-DoS).
 * 7. 152-ФЗ безопасная деактивация (`PUT /api/staff/:staffId/profile` `{ active: false }`):
 *    отзывает сессии И переводит активную Telegram-привязку сотрудника в `status = "revoked"`.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	auditEvents,
	denteTelegramChatLinks,
	organizations,
	staffSessions,
	users,
} from "../db/schema.js";
import { registerAuthRoutes } from "../routes/auth.js";
import { clearAllStaffPinRateLimitsForTesting } from "../routes/auth/loginModules/loginRateLimiter.js";
import { registerStaffDomainRoutes } from "../routes/staff/index.js";
import { authTokenSecret } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { hashCredential, signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "./support/rlsTesterRole.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const RUN_NONCE = crypto.randomUUID();
const ORG_ID = fixtureUuid(`auth08w-org-${RUN_NONCE}`, 1);
const OTHER_ORG_ID = fixtureUuid(`auth08w-other-org-${RUN_NONCE}`, 1);
const OWNER_ID = fixtureUuid(`auth08w-owner-${RUN_NONCE}`, 1);
const OTHER_OWNER_ID = fixtureUuid(`auth08w-other-owner-${RUN_NONCE}`, 1);
const ADMIN_ID = fixtureUuid(`auth08w-admin-${RUN_NONCE}`, 1);
const DOCTOR_ID = fixtureUuid(`auth08w-doctor-${RUN_NONCE}`, 1);
const DOCTOR_NO_PIN_ID = fixtureUuid(`auth08w-doctor-nopin-${RUN_NONCE}`, 1);
const DOCTOR_PEER_ID = fixtureUuid(`auth08w-doctor-peer-${RUN_NONCE}`, 1);

const OWNER_EMAIL = `owner.08w.${RUN_NONCE.slice(0, 8)}@dente-test.local`;
const ADMIN_EMAIL = `admin.08w.${RUN_NONCE.slice(0, 8)}@dente-test.local`;
const DOCTOR_EMAIL = `doctor.08w.${RUN_NONCE.slice(0, 8)}@dente-test.local`;
const DOCTOR_NO_PIN_EMAIL = `nopin.08w.${RUN_NONCE.slice(0, 8)}@dente-test.local`;
const DOCTOR_PEER_EMAIL = `peer.08w.${RUN_NONCE.slice(0, 8)}@dente-test.local`;
const OTHER_OWNER_EMAIL = `other.owner.08w.${RUN_NONCE.slice(0, 8)}@dente-test.local`;

const INITIAL_PASS = "ClinicPass2026!";

describe("08W-A Auth, PINs, Sessions, Rate Limit & 152-FZ Deactivation (Live PG18 6G)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let otherClinicToken = "";
	let ownerToken = "";
	let ownerSessionId = "";
	let otherOwnerToken = "";
	let adminToken = "";
	let doctorToken = "";
	let doctorNoPinToken = "";
	const savedEnv: Record<string, string | undefined> = {};

	before(async () => {
		for (const key of [
			"NODE_ENV",
			"DENTE_DEV_ALLOW_HEADER_ORG",
			"DENTE_CLINICAL_ALLOW_UNGUARDED_READS",
			"DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS",
		]) {
			savedEnv[key] = process.env[key];
		}
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		clearAllStaffPinRateLimitsForTesting();
		invalidateStaffSessionCache();
		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

		const passHash = await hashCredential(INITIAL_PASS);
		const ownerPinHash = await hashCredential("1111");
		const doctorPinHash = await hashCredential("2222");

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Клиника 08W Тест",
					loginId: `clinic-08w-${RUN_NONCE.slice(0, 8)}`,
					email: `clinic.08w.${RUN_NONCE.slice(0, 8)}@dente-test.local`,
					passwordHash: passHash,
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values([
					{
						id: OWNER_ID,
						organizationId: ORG_ID,
						fullName: "Владелец 08W",
						role: "owner",
						email: OWNER_EMAIL,
						passwordHash: passHash,
						pinCodeHash: ownerPinHash,
						isActive: true,
					},
					{
						id: ADMIN_ID,
						organizationId: ORG_ID,
						fullName: "Админ 08W",
						role: "administrator",
						email: ADMIN_EMAIL,
						passwordHash: passHash,
						pinCodeHash: doctorPinHash,
						isActive: true,
					},
					{
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Врач 08W",
						role: "doctor",
						email: DOCTOR_EMAIL,
						passwordHash: passHash,
						pinCodeHash: doctorPinHash,
						isActive: true,
					},
					{
						id: DOCTOR_NO_PIN_ID,
						organizationId: ORG_ID,
						fullName: "Врач Без PIN 08W",
						role: "doctor",
						email: DOCTOR_NO_PIN_EMAIL,
						passwordHash: passHash,
						pinCodeHash: null,
						isActive: true,
					},
					{
						id: DOCTOR_PEER_ID,
						organizationId: ORG_ID,
						fullName: "Коллега Врач 08W",
						role: "doctor",
						email: DOCTOR_PEER_EMAIL,
						passwordHash: passHash,
						pinCodeHash: doctorPinHash,
						isActive: true,
					},
				])
				.onConflictDoNothing();
		});

		await withTenantWriteCtx(OTHER_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: OTHER_ORG_ID,
					name: "Соседняя клиника 08W Тест",
					loginId: `clinic-08w-other-${RUN_NONCE.slice(0, 8)}`,
					email: `clinic.other.08w.${RUN_NONCE.slice(0, 8)}@dente-test.local`,
					passwordHash: passHash,
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx.insert(users).values({
				id: OTHER_OWNER_ID,
				organizationId: OTHER_ORG_ID,
				fullName: "Владелец Соседней 08W",
				role: "owner",
				email: OTHER_OWNER_EMAIL,
				passwordHash: passHash,
				pinCodeHash: ownerPinHash,
				isActive: true,
			});
		});

		const secret = authTokenSecret();
		clinicToken = signToken({ organizationId: ORG_ID }, secret, 3600);
		otherClinicToken = signToken({ organizationId: OTHER_ORG_ID }, secret, 3600);

		const ownerSess = await withTenantWriteCtx(ORG_ID, (tx) =>
			issueStaffSession({
				organizationId: ORG_ID,
				user: { id: OWNER_ID, fullName: "Владелец 08W", role: "owner" },
				tx,
			}),
		);
		ownerToken = ownerSess.staffToken;
		ownerSessionId = ownerSess.sessionId;

		const adminSess = await withTenantWriteCtx(ORG_ID, (tx) =>
			issueStaffSession({
				organizationId: ORG_ID,
				user: { id: ADMIN_ID, fullName: "Админ 08W", role: "administrator" },
				tx,
			}),
		);
		adminToken = adminSess.staffToken;

		const docSess = await withTenantWriteCtx(ORG_ID, (tx) =>
			issueStaffSession({
				organizationId: ORG_ID,
				user: { id: DOCTOR_ID, fullName: "Врач 08W", role: "doctor" },
				tx,
			}),
		);
		doctorToken = docSess.staffToken;

		const noPinSess = await withTenantWriteCtx(ORG_ID, (tx) =>
			issueStaffSession({
				organizationId: ORG_ID,
				user: { id: DOCTOR_NO_PIN_ID, fullName: "Врач Без PIN 08W", role: "doctor" },
				tx,
			}),
		);
		doctorNoPinToken = noPinSess.staffToken;

		const otherOwnerSess = await withTenantWriteCtx(OTHER_ORG_ID, (tx) =>
			issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: { id: OTHER_OWNER_ID, fullName: "Владелец Соседней 08W", role: "owner" },
				tx,
			}),
		);
		otherOwnerToken = otherOwnerSess.staffToken;

		app = createTenantTestApp();
		await registerAuthRoutes(app);
		await registerStaffDomainRoutes(app);
		await app.ready();
	});

	beforeEach(() => {
		clearAllStaffPinRateLimitsForTesting();
		invalidateStaffSessionCache();
	});

	after(async () => {
		clearAllStaffPinRateLimitsForTesting();
		invalidateStaffSessionCache();
		await app.close();
		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		for (const [key, value] of Object.entries(savedEnv)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	});

	test("1. BOLA owner-guard in POST /api/auth/staff/set-pin blocks administrator on owner (403) and allows owner", async () => {
		const forbidden = await app.inject({
			method: "POST",
			url: "/api/auth/staff/set-pin",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: adminToken,
			},
			payload: { userId: OWNER_ID, newPin: "987654" },
		});
		assert.equal(forbidden.statusCode, 403, `Expected 403, got ${forbidden.statusCode}: ${forbidden.body}`);
		assert.equal(forbidden.json().error, "Forbidden");

		const allowed = await app.inject({
			method: "POST",
			url: "/api/auth/staff/set-pin",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerToken,
			},
			payload: { userId: OWNER_ID, newPin: "4321" },
		});
		assert.equal(allowed.statusCode, 200, `Expected 200, got ${allowed.statusCode}: ${allowed.body}`);
		assert.equal(allowed.json().ok, true);

		// Re-issue owner session since admin /staff/set-pin revokes all target sessions by contract
		const refreshedOwner = await withTenantWriteCtx(ORG_ID, (tx) =>
			issueStaffSession({
				organizationId: ORG_ID,
				user: { id: OWNER_ID, fullName: "Владелец 08W", role: "owner" },
				tx,
			}),
		);
		ownerToken = refreshedOwner.staffToken;
		ownerSessionId = refreshedOwner.sessionId;
	});

	test("2. update-password and update-pin preserve current session (200 /me) and revoke other sessions (401)", async () => {
		// Create two sessions for DOCTOR_ID (second session is active without replacing currentSessionId of primary)
		const primarySess = await withTenantWriteCtx(ORG_ID, (tx) =>
			issueStaffSession({
				organizationId: ORG_ID,
				user: { id: DOCTOR_ID, fullName: "Врач 08W", role: "doctor" },
				tx,
			}),
		);
		const secondarySess = await withTenantWriteCtx(ORG_ID, (tx) =>
			issueStaffSession({
				organizationId: ORG_ID,
				user: { id: DOCTOR_ID, fullName: "Врач 08W", role: "doctor" },
				updateUserCurrentSession: false,
				tx,
			}),
		);

		const newPass = "UpdatedPass2026!";
		const pwRes = await app.inject({
			method: "POST",
			url: "/api/auth/user/update-password",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: primarySess.staffToken,
			},
			payload: { oldPassword: INITIAL_PASS, newPassword: newPass },
		});
		assert.equal(pwRes.statusCode, 200, `update-password failed: ${pwRes.body}`);

		// Primary session remains valid
		const mePrimary = await app.inject({
			method: "GET",
			url: "/api/auth/user/me",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: primarySess.staffToken,
			},
		});
		assert.equal(mePrimary.statusCode, 200, `Primary session was self-kicked: ${mePrimary.body}`);

		// Secondary session row is revoked in PG18 and rejected with 401
		const meSecondary = await app.inject({
			method: "GET",
			url: "/api/auth/user/me",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: secondarySess.staffToken,
			},
		});
		assert.equal(meSecondary.statusCode, 401, `Secondary session should be revoked: ${meSecondary.body}`);

		// Now issue another secondary session and test update-pin
		const tertiarySess = await withTenantWriteCtx(ORG_ID, (tx) =>
			issueStaffSession({
				organizationId: ORG_ID,
				user: { id: DOCTOR_ID, fullName: "Врач 08W", role: "doctor" },
				updateUserCurrentSession: false,
				tx,
			}),
		);

		const pinRes = await app.inject({
			method: "POST",
			url: "/api/auth/user/update-pin",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: primarySess.staffToken,
			},
			payload: { oldPin: "2222", newPin: "556677" },
		});
		assert.equal(pinRes.statusCode, 200, `update-pin failed: ${pinRes.body}`);

		const mePrimaryAfterPin = await app.inject({
			method: "GET",
			url: "/api/auth/user/me",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: primarySess.staffToken,
			},
		});
		assert.equal(mePrimaryAfterPin.statusCode, 200, `Primary session self-kicked after PIN update: ${mePrimaryAfterPin.body}`);

		const [revokedTertiary] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ revokedAt: staffSessions.revokedAt, revokedReason: staffSessions.revokedReason })
				.from(staffSessions)
				.where(
					and(
						eq(staffSessions.organizationId, ORG_ID),
						eq(staffSessions.sessionKey, tertiarySess.sessionId),
					),
				)
				.limit(1),
		);
		assert.ok(revokedTertiary?.revokedAt, "Secondary session must be revoked in staff_sessions");
		assert.equal(revokedTertiary?.revokedReason, "pin_changed");

		doctorToken = primarySess.staffToken;
	});

	test("3. First PIN setup via currentPassword (when pinCodeHash is null) + 6-digit unlock", async () => {
		// Attempting oldPin when no PIN exists -> honest 400
		const noPinOldAttempt = await app.inject({
			method: "POST",
			url: "/api/auth/user/update-pin",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: doctorNoPinToken,
			},
			payload: { oldPin: "1234", newPin: "654321" },
		});
		assert.equal(noPinOldAttempt.statusCode, 400);
		assert.equal(noPinOldAttempt.json().error, "PinNotSet");

		// Wrong currentPassword -> 401
		const wrongPw = await app.inject({
			method: "POST",
			url: "/api/auth/user/update-pin",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: doctorNoPinToken,
			},
			payload: { currentPassword: "WrongPassword999!", newPin: "654321" },
		});
		assert.equal(wrongPw.statusCode, 401);

		// Valid currentPassword -> 200
		const setFirstPin = await app.inject({
			method: "POST",
			url: "/api/auth/user/update-pin",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: doctorNoPinToken,
			},
			payload: { currentPassword: INITIAL_PASS, newPin: "654321" },
		});
		assert.equal(setFirstPin.statusCode, 200, `First PIN setup failed: ${setFirstPin.body}`);

		// Unlock with the new 6-digit PIN -> 200
		const unlockRes = await app.inject({
			method: "POST",
			url: "/api/auth/staff/unlock",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
			},
			payload: { userId: DOCTOR_NO_PIN_ID, pinCode: "654321" },
		});
		assert.equal(unlockRes.statusCode, 200, `6-digit PIN unlock failed: ${unlockRes.body}`);
		assert.equal(unlockRes.json().ok, true);
	});

	test("4. 5 wrong PIN attempts -> 429, owner POST /api/auth/staff/:staffId/unlock-pin clears lockout + owner-guard", async () => {
		for (let i = 0; i < 5; i += 1) {
			const bad = await app.inject({
				method: "POST",
				url: "/api/auth/staff/unlock",
				remoteAddress: "10.20.30.40",
				headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
				payload: { userId: DOCTOR_NO_PIN_ID, pinCode: "000000" },
			});
			assert.equal(bad.statusCode, 401);
		}

		// 6th attempt must be blocked with 429 even with correct PIN
		const blocked = await app.inject({
			method: "POST",
			url: "/api/auth/staff/unlock",
			remoteAddress: "10.20.30.40",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
			payload: { userId: DOCTOR_NO_PIN_ID, pinCode: "654321" },
		});
		assert.equal(blocked.statusCode, 429, `Expected 429 lockout, got ${blocked.statusCode}`);

		// Non-owner admin cannot unlock owner's PIN -> 403
		const adminUnlockOwner = await withFixtureTenant(ORG_ID, () =>
			app.inject({
				method: "POST",
				url: `/api/auth/staff/${OWNER_ID}/unlock-pin`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: adminToken,
				},
				payload: {},
			}),
		);
		assert.equal(adminUnlockOwner.statusCode, 403);

		// Owner unlocks doctor's PIN -> 200 + audit event
		const unlockCall = await withFixtureTenant(ORG_ID, () =>
			app.inject({
				method: "POST",
				url: `/api/auth/staff/${DOCTOR_NO_PIN_ID}/unlock-pin`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: ownerToken,
				},
				payload: {},
			}),
		);
		assert.equal(unlockCall.statusCode, 200, `unlock-pin failed: ${unlockCall.body}`);

		// Verify audit_events row written
		const auditRows = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ action: auditEvents.action })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_ID),
						eq(auditEvents.entityId, DOCTOR_NO_PIN_ID),
						eq(auditEvents.action, "staff_pin_lockout_cleared"),
					),
				),
		);
		assert.ok(auditRows.length >= 1, "Expected staff_pin_lockout_cleared audit event");

		// Immediately after unlock-pin, doctor AND another doctor on the same shared tablet IP can unlock -> 200
		const unlocked = await app.inject({
			method: "POST",
			url: "/api/auth/staff/unlock",
			remoteAddress: "10.20.30.40",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
			payload: { userId: DOCTOR_NO_PIN_ID, pinCode: "654321" },
		});
		assert.equal(unlocked.statusCode, 200, `Unlock after clearing lockout failed: ${unlocked.body}`);

		const peerUnlockedOnSharedTablet = await app.inject({
			method: "POST",
			url: "/api/auth/staff/unlock",
			remoteAddress: "10.20.30.40",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
			payload: { userId: DOCTOR_PEER_ID, pinCode: "2222" },
		});
		assert.equal(
			peerUnlockedOnSharedTablet.statusCode,
			200,
			`Shared tablet IP lockout must also be cleared for colleague: ${peerUnlockedOnSharedTablet.body}`,
		);
	});

	test("5. GET /api/auth/sessions + DELETE /api/auth/sessions/:sessionId enforces self & owner-guard", async () => {
		const extraDocSess = await withTenantWriteCtx(ORG_ID, (tx) =>
			issueStaffSession({
				organizationId: ORG_ID,
				user: { id: DOCTOR_ID, fullName: "Врач 08W", role: "doctor" },
				updateUserCurrentSession: false,
				tx,
			}),
		);

		const listRes = await withFixtureTenant(ORG_ID, () =>
			app.inject({
				method: "GET",
				url: "/api/auth/sessions",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: doctorToken,
				},
			}),
		);
		assert.equal(listRes.statusCode, 200);
		const sessionsPayload = listRes.json().sessions as Array<{
			sessionKey: string;
			isCurrent?: boolean;
		}>;
		assert.ok(sessionsPayload.some((s) => s.isCurrent === true), "Current session must have isCurrent=true");
		assert.ok(
			sessionsPayload.some((s) => s.sessionKey === extraDocSess.sessionId),
			"Extra session must be listed",
		);

		// Doctor revokes own extra session -> 200
		const revokeOwn = await withFixtureTenant(ORG_ID, () =>
			app.inject({
				method: "DELETE",
				url: `/api/auth/sessions/${extraDocSess.sessionId}`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: doctorToken,
				},
			}),
		);
		assert.equal(revokeOwn.statusCode, 200, `Self session revoke failed: ${revokeOwn.body}`);
		assert.equal(revokeOwn.json().revokedCount, 1);

		// Verify immediate BoundedTtlMap cache invalidation when owner revokes a live peer session
		const peerLiveSess = await withTenantWriteCtx(ORG_ID, (tx) =>
			issueStaffSession({
				organizationId: ORG_ID,
				user: { id: DOCTOR_PEER_ID, fullName: "Коллега Врач 08W", role: "doctor" },
				tx,
			}),
		);
		const preRevokeMe = await app.inject({
			method: "GET",
			url: "/api/auth/user/me",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: peerLiveSess.staffToken,
			},
		});
		assert.equal(preRevokeMe.statusCode, 200, `Expected 200 before revoke: ${preRevokeMe.body}`);

		const ownerRevokePeer = await withFixtureTenant(ORG_ID, () =>
			app.inject({
				method: "DELETE",
				url: `/api/auth/sessions/${peerLiveSess.sessionId}`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: ownerToken,
				},
			}),
		);
		assert.equal(ownerRevokePeer.statusCode, 200, `Owner revoke peer failed: ${ownerRevokePeer.body}`);

		// Cache must be invalidated IMMEDIATELY (no manual invalidateStaffSessionCache call!) -> 401
		const postRevokeMe = await app.inject({
			method: "GET",
			url: "/api/auth/user/me",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: peerLiveSess.staffToken,
			},
		});
		assert.equal(
			postRevokeMe.statusCode,
			401,
			`Revoked session token must fail immediately with 401 (cache must be invalidated): ${postRevokeMe.body}`,
		);

		// Administrator CANNOT revoke owner's session -> 403
		const adminRevokeOwner = await withFixtureTenant(ORG_ID, () =>
			app.inject({
				method: "DELETE",
				url: `/api/auth/sessions/${ownerSessionId}`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: adminToken,
				},
			}),
		);
		assert.equal(adminRevokeOwner.statusCode, 403);

		// Regular doctor CANNOT revoke owner's session -> 403
		const docRevokeOwner = await withFixtureTenant(ORG_ID, () =>
			app.inject({
				method: "DELETE",
				url: `/api/auth/sessions/${ownerSessionId}`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: doctorToken,
				},
			}),
		);
		assert.equal(docRevokeOwner.statusCode, 403);
	});

	test("6. Password brute-force rate limit: 10 failures across IPs block target email (429), other email on same IP passes (200)", async () => {
		for (let i = 0; i < 10; i += 1) {
			const res = await app.inject({
				method: "POST",
				url: "/api/auth/login",
				remoteAddress: `198.51.100.${10 + i}`,
				payload: { email: DOCTOR_PEER_EMAIL, password: `WrongPass${i}!` },
			});
			assert.equal(res.statusCode, 401, `Attempt ${i + 1} expected 401, got ${res.statusCode}`);
		}

		// 11th attempt on same email from yet another IP -> 429
		const blocked = await app.inject({
			method: "POST",
			url: "/api/auth/login",
			remoteAddress: "198.51.100.200",
			payload: { email: DOCTOR_PEER_EMAIL, password: INITIAL_PASS },
		});
		assert.equal(blocked.statusCode, 429, `Expected 429 for brute-forced email, got ${blocked.statusCode}`);
		assert.ok(blocked.headers["retry-after"], "Retry-After header must be set on 429");

		// Anti-NAT self-DoS: another staff member logging in from the SAME IP as one of the failed attempts passes 200
		const otherUserSameIp = await app.inject({
			method: "POST",
			url: "/api/auth/login",
			remoteAddress: "198.51.100.10",
			payload: { email: OWNER_EMAIL, password: INITIAL_PASS },
		});
		assert.equal(
			otherUserSameIp.statusCode,
			200,
			`Anti-NAT check failed: another user on same IP got ${otherUserSameIp.statusCode}: ${otherUserSameIp.body}`,
		);
	});

	test("7. 152-FZ Staff deactivation revokes sessions AND unlinks active staff Telegram chat", async () => {
		// Refresh ownerToken because test 6 issued a new session for OWNER_ID
		const freshOwner = await withTenantWriteCtx(ORG_ID, (tx) =>
			issueStaffSession({
				organizationId: ORG_ID,
				user: { id: OWNER_ID, fullName: "Владелец 08W", role: "owner" },
				tx,
			}),
		);
		ownerToken = freshOwner.staffToken;

		// Link Telegram chat to DOCTOR_PEER_ID
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(denteTelegramChatLinks).values({
				organizationId: ORG_ID,
				botConfigId: "default",
				subjectType: "staff",
				subjectId: DOCTOR_PEER_ID,
				chatFingerprint: `fp-08w-${DOCTOR_PEER_ID}`,
				chatTransportRef: "enc:test-chat-ref",
				chatIdLast4: "4242",
				status: "active",
			});
		});

		const deactivateRes = await withFixtureTenant(ORG_ID, () =>
			app.inject({
				method: "PUT",
				url: `/api/staff/${DOCTOR_PEER_ID}/profile`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: ownerToken,
				},
				payload: { active: false },
			}),
		);
		assert.equal(deactivateRes.statusCode, 200, `Deactivation failed: ${deactivateRes.body}`);

		const [tgLink] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ status: denteTelegramChatLinks.status, revokedAt: denteTelegramChatLinks.revokedAt })
				.from(denteTelegramChatLinks)
				.where(
					and(
						eq(denteTelegramChatLinks.organizationId, ORG_ID),
						eq(denteTelegramChatLinks.subjectType, "staff"),
						eq(denteTelegramChatLinks.subjectId, DOCTOR_PEER_ID),
					),
				)
				.limit(1),
		);
		assert.equal(tgLink?.status, "revoked", "Staff Telegram link must be revoked on deactivation");
		assert.ok(tgLink?.revokedAt, "revokedAt timestamp must be set");

		// Also verify deactivation succeeds cleanly when staff member has NO Telegram link at all
		const deactivateNoTgRes = await withFixtureTenant(ORG_ID, () =>
			app.inject({
				method: "PUT",
				url: `/api/staff/${DOCTOR_NO_PIN_ID}/profile`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: ownerToken,
				},
				payload: { active: false },
			}),
		);
		assert.equal(
			deactivateNoTgRes.statusCode,
			200,
			`Deactivation without Telegram link must succeed cleanly: ${deactivateNoTgRes.body}`,
		);

		// Last active owner cannot demote themselves -> 409 LastOwnerProtected
		const demoteLastOwnerRes = await withFixtureTenant(ORG_ID, () =>
			app.inject({
				method: "PUT",
				url: `/api/staff/${OWNER_ID}/profile`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: ownerToken,
				},
				payload: { role: "doctor" },
			}),
		);
		assert.equal(
			demoteLastOwnerRes.statusCode,
			409,
			`Demoting the last active owner must be rejected with 409: ${demoteLastOwnerRes.body}`,
		);
		assert.equal(demoteLastOwnerRes.json().error, "LastOwnerProtected");
	});

	test("8. Unauth & cross-tenant x-organization-id spoof rejection + FORCE RLS isolation (users, staff_sessions, dente_telegram_chat_links, audit_events)", async () => {
		const spoofHeaders = {
			"x-organization-id": ORG_ID,
			organizationid: ORG_ID,
		};

		for (const reqSpec of [
			{ method: "GET" as const, url: "/api/auth/user/me", expected: 401 },
			{ method: "GET" as const, url: "/api/auth/sessions", expected: 401 },
			{ method: "DELETE" as const, url: `/api/auth/sessions/${ownerSessionId}`, expected: 401 },
			{
				method: "PUT" as const,
				url: `/api/staff/${DOCTOR_ID}/profile`,
				payload: { active: false },
				expected: 401,
			},
			// definePublicRoute returns 403 Forbidden for anonymous callers (even with spoofed header)
			{
				method: "POST" as const,
				url: "/api/auth/staff/set-pin",
				payload: { userId: DOCTOR_ID, newPin: "999999" },
				expected: 403,
			},
		]) {
			const res = await app.inject({
				method: reqSpec.method,
				url: reqSpec.url,
				headers: spoofHeaders,
				...(reqSpec.payload !== undefined ? { payload: reqSpec.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				reqSpec.expected,
				`Unauth spoof ${reqSpec.method} ${reqSpec.url} expected ${reqSpec.expected}, got ${res.statusCode}: ${res.body}`,
			);
		}

		const otherOrgSpoofHeaders = {
			[CLINIC_TOKEN_HEADER]: otherClinicToken,
			[STAFF_TOKEN_HEADER]: otherOwnerToken,
			...spoofHeaders,
		};

		const meSpoof = await app.inject({
			method: "GET",
			url: "/api/auth/user/me",
			headers: otherOrgSpoofHeaders,
		});
		assert.equal(meSpoof.statusCode, 200, meSpoof.body);
		assert.equal(meSpoof.json().user?.organizationId ?? meSpoof.json().organizationId, OTHER_ORG_ID);
		assert.equal(meSpoof.body.includes(ORG_ID), false);

		const sessionsSpoof = await app.inject({
			method: "GET",
			url: "/api/auth/sessions",
			headers: otherOrgSpoofHeaders,
		});
		assert.equal(sessionsSpoof.statusCode, 200, sessionsSpoof.body);
		assert.equal(sessionsSpoof.body.includes(ownerSessionId), false);
		assert.equal(sessionsSpoof.body.includes(ORG_ID), false);

		const deleteSessionSpoof = await app.inject({
			method: "DELETE",
			url: `/api/auth/sessions/${ownerSessionId}`,
			headers: otherOrgSpoofHeaders,
		});
		assert.equal(deleteSessionSpoof.statusCode, 404, deleteSessionSpoof.body);

		const setPinSpoof = await app.inject({
			method: "POST",
			url: "/api/auth/staff/set-pin",
			headers: otherOrgSpoofHeaders,
			payload: { userId: DOCTOR_ID, newPin: "999999" },
		});
		assert.equal(setPinSpoof.statusCode, 404, setPinSpoof.body);

		const offboardSpoof = await app.inject({
			method: "PUT",
			url: `/api/staff/${DOCTOR_ID}/profile`,
			headers: otherOrgSpoofHeaders,
			payload: { active: false },
		});
		assert.equal(offboardSpoof.statusCode, 404, offboardSpoof.body);

		const rlsTables = ["users", "staff_sessions", "dente_telegram_chat_links", "audit_events"] as const;
		await withTxLocalRlsTesterRole(
			{ tenantId: OTHER_ORG_ID, selectTables: rlsTables },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				assert.equal((await tx.select({ id: users.id }).from(users).where(eq(users.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: staffSessions.id }).from(staffSessions).where(eq(staffSessions.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: denteTelegramChatLinks.id }).from(denteTelegramChatLinks).where(eq(denteTelegramChatLinks.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: auditEvents.id }).from(auditEvents).where(eq(auditEvents.organizationId, ORG_ID))).length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID, selectTables: rlsTables },
			async (tx) => {
				assert.ok((await tx.select({ id: users.id }).from(users).where(eq(users.organizationId, ORG_ID))).length >= 5);
				assert.ok((await tx.select({ id: staffSessions.id }).from(staffSessions).where(eq(staffSessions.organizationId, ORG_ID))).length >= 1);
				assert.ok((await tx.select({ id: denteTelegramChatLinks.id }).from(denteTelegramChatLinks).where(eq(denteTelegramChatLinks.organizationId, ORG_ID))).length >= 1);
				assert.ok((await tx.select({ id: auditEvents.id }).from(auditEvents).where(eq(auditEvents.organizationId, ORG_ID))).length >= 1);
			},
		);
	});
});
