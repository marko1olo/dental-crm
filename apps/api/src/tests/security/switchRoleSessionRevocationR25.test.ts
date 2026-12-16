/**
 * apps/api/src/tests/security/switchRoleSessionRevocationR25.test.ts
 *
 * R25 SESSIONS №3 (P0): switch-role не должен воскрешать отозванную сессию.
 *
 * ДО фикса: handleStaffSwitchRole проверял только подпись токена
 * (легаси verifyToken + TOKEN_SECRET), не сверяясь со `staff_sessions` /
 * `users.currentSessionId`. Отозванный (logout, revoke-all при понижении
 * роли/деактивации) но всё ещё подписанный токен проходил switch-role
 * и выпускал свежую 8-часовую сессию — «воскрешение».
 *
 * ПОСЛЕ фикса: switch-role требует живую сессию звонящего
 * (verifyActiveStaffSession) — отозванный токен получает 401 InvalidSession.
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { pool } from "../../db/client.js";
import { withSuperuserBypass, withTenantWriteCtx } from "../../db/rls.js";
import { clinics, organizations, staffSessions, users } from "../../db/schema.js";
import { registerAuthRoutes } from "../../routes/auth.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { signTokenWithKeyRing } from "../../security/keyRing.js";
import { hashCredential } from "../../utils/cryptoHelper.js";
import { fixtureUuid, purgeFixtureOrganizations } from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const ORG = fixtureUuid("r25switch", 1);
const BRANCH = fixtureUuid("r25switch", 2);
const OWNER = fixtureUuid("r25switch", 3);
const DOCTOR = fixtureUuid("r25switch", 4);

let dbAvailable = false;

async function checkDb(): Promise<boolean> {
	try {
		await pool.query("SELECT 1");
		return true;
	} catch {
		return false;
	}
}

describe("R25: switch-role не воскрешает отозванную сессию", () => {
	let app: FastifyInstance;

	before(async () => {
		dbAvailable = await checkDb();
		if (!dbAvailable) return;

		process.env.NODE_ENV = "development";
		process.env.AUTH_TOKEN_SECRET =
			"r25-switch-role-test-secret-must-be-long-enough-for-prod-0001";
		invalidateStaffSessionCache();

		const passHash = await hashCredential("R25StrongPassword!2026");
		const pinHash = await hashCredential("2580");

		await withSuperuserBypass(async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG, name: "R25 Клиника", clinicMode: "small_clinic" })
				.onConflictDoNothing();

			await tx
				.insert(clinics)
				.values({ id: BRANCH, organizationId: ORG, name: "Филиал R25" })
				.onConflictDoNothing();

			for (const u of [
				{ id: OWNER, fullName: "Владелец R25", role: "owner", email: "owner-r25@dente.test" },
				{ id: DOCTOR, fullName: "Врач R25", role: "doctor", email: "doctor-r25@dente.test" },
			]) {
				await tx
					.insert(users)
					.values({
						id: u.id,
						organizationId: ORG,
						fullName: u.fullName,
						role: u.role,
						email: u.email,
						passwordHash: passHash,
						pinCodeHash: pinHash,
						isActive: true,
					})
					.onConflictDoUpdate({
						target: users.id,
						set: { role: u.role, passwordHash: passHash, pinCodeHash: pinHash, isActive: true },
					});
			}
		});

		app = createTenantTestApp();
		await registerAuthRoutes(app);
		await app.ready();
	});

	after(async () => {
		if (app) await app.close();
		if (dbAvailable) {
			await purgeFixtureOrganizations([ORG]);
		}
	});

	function clinicToken(): string {
		return signTokenWithKeyRing(
			{ organizationId: ORG, clinicName: "R25 Клиника" },
			3600,
		).token;
	}

	async function unlockOwner(): Promise<string> {
		const res = await app.inject({
			method: "POST",
			url: "/api/auth/staff/unlock",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken() },
			payload: { userId: OWNER, pinCode: "2580" },
		});
		assert.equal(res.statusCode, 200, res.body);
		const body = res.json() as { staffToken: string };
		assert.ok(body.staffToken);
		return body.staffToken;
	}

	test("AFTER: активная сессия владельца проходит switch-role (сам себе, роль совпадает)", async (t) => {
		if (!dbAvailable) return t.skip("PostgreSQL unavailable");

		const staffToken = await unlockOwner();

		const switchRes = await app.inject({
			method: "POST",
			url: "/api/auth/staff/switch-role",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken(),
				[STAFF_TOKEN_HEADER]: staffToken,
			},
			payload: { targetRole: "owner" },
		});
		assert.equal(switchRes.statusCode, 200, switchRes.body);
		const body = switchRes.json() as { ok: boolean; staffToken: string };
		assert.equal(body.ok, true);
		assert.ok(body.staffToken);
	});

	test("AFTER: отозванная сессия (logout) получает 401 на switch-role — воскрешения нет", async (t) => {
		if (!dbAvailable) return t.skip("PostgreSQL unavailable");

		const staffToken = await unlockOwner();

		const logoutRes = await app.inject({
			method: "POST",
			url: "/api/auth/logout",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken(),
				[STAFF_TOKEN_HEADER]: staffToken,
			},
		});
		assert.equal(logoutRes.statusCode, 200, logoutRes.body);

		const switchRes = await app.inject({
			method: "POST",
			url: "/api/auth/staff/switch-role",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken(),
				[STAFF_TOKEN_HEADER]: staffToken,
			},
			payload: { targetRole: "owner" },
		});
		assert.equal(switchRes.statusCode, 401, switchRes.body);
		assert.equal(switchRes.json().error, "InvalidSession");

		// В БД не появилась новая активная сессия владельца
		const rows = await withTenantWriteCtx(ORG, (tx) =>
			tx
				.select()
				.from(staffSessions)
				.where(eq(staffSessions.userId, OWNER)),
		);
		const activeRows = rows.filter((r) => r.revokedAt === null);
		assert.equal(
			activeRows.length,
			0,
			`Отзыв должен блокировать выпуск новых сессий, найдено активных: ${activeRows.length}`,
		);
	});

	test("AFTER: revoke-all при понижении роли блокирует switch-role по старому токену (401)", async (t) => {
		if (!dbAvailable) return t.skip("PostgreSQL unavailable");

		const staffToken = await unlockOwner();

		// Понижение роли через профиль делает revokeAllStaffSessionsForUser("role_changed")
		// и ставит маркер `revoked-<uuid>` в users.currentSessionId (staffMutationRoutes).
		const { revokeAllStaffSessionsForUser } = await import(
			"../../security/staffSessionService.js"
		);
		await revokeAllStaffSessionsForUser({
			organizationId: ORG,
			userId: OWNER,
			reason: "role_changed",
		});

		const switchRes = await app.inject({
			method: "POST",
			url: "/api/auth/staff/switch-role",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken(),
				[STAFF_TOKEN_HEADER]: staffToken,
			},
			payload: { targetRole: "owner" },
		});
		assert.equal(switchRes.statusCode, 401, switchRes.body);
		assert.equal(switchRes.json().error, "InvalidSession");
	});
});
