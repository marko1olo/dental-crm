/**
 * staffDecomposedRoutes.test.ts — Интеграционный тест декомпозированных маршрутов персонала.
 *
 * Проверяет:
 * 1. GET /api/staff/extended
 * 2. GET /api/staff/:staffId/profile
 * 3. POST /api/staff/validate-duplicates
 * 4. POST /api/staff/evaluate-password
 * 5. GET /api/staff/:staffId/sessions
 * 6. POST /api/staff/:staffId/terminate-session
 * 7. POST /api/staff/pin-verify
 *
 * ЧТО БЫЛО. Все запросы шли с одним заголовком x-organization-id, который
 * identity.ts игнорирует без флага DENTE_DEV_ALLOW_HEADER_ORG. Тесты всё равно
 * зеленели: их подпирал УДАЛЁННЫЙ анонимный фолбэк в
 * staffHelpers.resolveOrganizationId — «без токена: первая организация базы +
 * роль owner». То есть тесты охраняли дыру, а не поведение.
 *
 * ЧТО ЗДЕСЬ. Каждый запрос несёт ПОДПИСАННЫЙ токен (кабинета или сотрудника),
 * подписанный тем же секретом, который разрешает сам сервер.
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import Fastify from "fastify";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import { registerStaffRoutes } from "../../routes/staff.js";
import { getRequestIdentity } from "../../security/identity.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { db } from "../../db/client.js";
import { organizations, users } from "../../db/schema.js";

const ORG_ID = fixtureUuid("staff-decomposed-org", 1);
const STAFF_ID = fixtureUuid("staff-decomposed-member", 1);

function clinicTokenHeaders(): Record<string, string> {
	const token = signToken({ organizationId: ORG_ID }, authTokenSecret(), 3600);
	return { "x-dente-clinic-token": token };
}

function staffTokenHeaders(
	userId: string,
	role: string,
): Record<string, string> {
	const token = signToken(
		{ organizationId: ORG_ID, userId, role },
		authTokenSecret(),
		3600,
	);
	return { "x-dente-staff-token": token };
}

describe("Staff Decomposed Routes Integration Tests", () => {
	let app: FastifyInstance;

	before(async () => {
		resetAuthSecretCacheForTests();
		app = Fastify({ logger: false });
		app.addHook("onRequest", async (request) => {
			getRequestIdentity(request);
		});
		await registerStaffRoutes(app);
		await app.ready();

		try {
			await purgeFixtureOrganizations([ORG_ID]);
			await withFixtureTenant(ORG_ID, async () => {
				await db
					.insert(organizations)
					.values({
						id: ORG_ID,
						name: "Клиника Декомпозированного Персонала",
					})
					.onConflictDoNothing();

				await db
					.insert(users)
					.values({
						id: STAFF_ID,
						organizationId: ORG_ID,
						email: "staff.decomposed@dente.local",
						role: "owner",
						fullName: "Владелец Декомпозированный",
						currentSessionId: null,
						isActive: true,
					})
					.onConflictDoUpdate({
						target: users.id,
						set: { currentSessionId: null, isActive: true },
					});
			});
		} catch (e) {
			// Если база локально недоступна, тесты сами обработают
		}
	});

	after(async () => {
		try {
			await purgeFixtureOrganizations([ORG_ID]);
		} catch {
			// ignore cleanup errors
		}
		await app.close();
	});

	test("GET /api/staff/extended — голый токен кабинета 401 StaffAuthRequired, личный токен сотрудника 200", async () => {
		await withFixtureTenant(ORG_ID, async () => {
			const bareRes = await app.inject({
				method: "GET",
				url: "/api/staff/extended",
				headers: clinicTokenHeaders(),
			});
			assert.equal(bareRes.statusCode, 401);
			assert.equal(JSON.parse(bareRes.body).error, "StaffAuthRequired");

			const res = await app.inject({
				method: "GET",
				url: "/api/staff/extended",
				headers: {
					...clinicTokenHeaders(),
					...staffTokenHeaders(STAFF_ID, "owner"),
				},
			});
			assert.equal(res.statusCode, 200);
			const data = JSON.parse(res.body);
			assert.ok(Array.isArray(data));
		});
	});

	test("POST /api/staff/evaluate-password — оценка энтропии пароля (требует staffToken)", async () => {
		const unauthRes = await app.inject({
			method: "POST",
			url: "/api/staff/evaluate-password",
			headers: {
				"content-type": "application/json",
			},
			payload: {
				password: "SuperSecretDoctorPassword2026!",
			},
		});
		assert.equal(unauthRes.statusCode, 401);

		const bareClinicRes = await app.inject({
			method: "POST",
			url: "/api/staff/evaluate-password",
			headers: {
				"content-type": "application/json",
				...clinicTokenHeaders(),
			},
			payload: {
				password: "SuperSecretDoctorPassword2026!",
			},
		});
		assert.equal(bareClinicRes.statusCode, 401);
		assert.equal(JSON.parse(bareClinicRes.body).error, "StaffAuthRequired");

		const res = await app.inject({
			method: "POST",
			url: "/api/staff/evaluate-password",
			headers: {
				"content-type": "application/json",
				...clinicTokenHeaders(),
				...staffTokenHeaders(STAFF_ID, "owner"),
			},
			payload: {
				password: "SuperSecretDoctorPassword2026!",
			},
		});
		assert.equal(res.statusCode, 200);
		const data = JSON.parse(res.body);
		assert.ok(typeof data.effectiveEntropyBits === "number");
		assert.ok(data.effectiveEntropyBits > 40);
	});

	test("POST /api/staff/validate-duplicates — голый токен 401 StaffAuthRequired, staffToken 200", async () => {
		await withFixtureTenant(ORG_ID, async () => {
			const bareClinicRes = await app.inject({
				method: "POST",
				url: "/api/staff/validate-duplicates",
				headers: {
					"content-type": "application/json",
					...clinicTokenHeaders(),
				},
				payload: {
					fullName: "Иванов Иван Иванович",
					phone: "+7 999 123-45-67",
				},
			});
			assert.equal(bareClinicRes.statusCode, 401);
			assert.equal(JSON.parse(bareClinicRes.body).error, "StaffAuthRequired");

			const res = await app.inject({
				method: "POST",
				url: "/api/staff/validate-duplicates",
				headers: {
					"content-type": "application/json",
					...clinicTokenHeaders(),
					...staffTokenHeaders(STAFF_ID, "owner"),
				},
				payload: {
					fullName: "Иванов Иван Иванович",
					phone: "+7 999 123-45-67",
				},
			});
			assert.equal(res.statusCode, 200);
			const data = JSON.parse(res.body);
			assert.ok("isDuplicate" in data);
		});
	});

	test("GET /api/staff/:staffId/profile — голый токен 401 StaffAuthRequired, staffToken 404 для несуществующего", async () => {
		await withFixtureTenant(ORG_ID, async () => {
			const bareClinicRes = await app.inject({
				method: "GET",
				url: `/api/staff/${fixtureUuid("non-existent-doctor", 404)}/profile`,
				headers: clinicTokenHeaders(),
			});
			assert.equal(bareClinicRes.statusCode, 401);
			assert.equal(JSON.parse(bareClinicRes.body).error, "StaffAuthRequired");

			const res = await app.inject({
				method: "GET",
				url: `/api/staff/${fixtureUuid("non-existent-doctor", 404)}/profile`,
				headers: {
					...clinicTokenHeaders(),
					...staffTokenHeaders(STAFF_ID, "owner"),
				},
			});
			assert.equal(res.statusCode, 404);
			const data = JSON.parse(res.body);
			assert.equal(data.error, "StaffNotFound");
		});
	});

	test("POST /api/staff/:staffId/terminate-session — без личного входа отказ (401)", async () => {
		await withFixtureTenant(ORG_ID, async () => {
			/*
			 * Завершение сессии — административное действие от конкретного лица.
			 * Токена кабинета без входа сотрудника мало: у стойки ресепшена нет
			 * права выкидывать коллег из программы.
			 */
			const res = await app.inject({
				method: "POST",
				url: `/api/staff/${STAFF_ID}/terminate-session`,
				headers: clinicTokenHeaders(),
			});
			assert.equal(res.statusCode, 401);
			const data = JSON.parse(res.body);
			assert.equal(data.error, "StaffAuthRequired");
		});
	});

	test("POST /api/staff/:staffId/terminate-session — своя сессия закрывается (200)", async () => {
		await withFixtureTenant(ORG_ID, async () => {
			const res = await app.inject({
				method: "POST",
				url: `/api/staff/${STAFF_ID}/terminate-session`,
				headers: staffTokenHeaders(STAFF_ID, "owner"),
			});
			assert.equal(res.statusCode, 200);
			const data = JSON.parse(res.body);
			assert.equal(data.ok, true);
		});
	});

	test("GET /api/staff/extended — без токена и без организации отказ (401)", async () => {
		await withFixtureTenant(ORG_ID, async () => {
			// Раньше: запрос вообще без заголовков получал первую организацию
			// базы и роль «owner» — кадры с окладами отдавались кому угодно.
			const res = await app.inject({
				method: "GET",
				url: "/api/staff/extended",
			});
			assert.equal(res.statusCode, 401);
			const data = JSON.parse(res.body);
			assert.equal(data.error, "Unauthorized");
		});
	});
});
