import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { organizations, users } from "../../db/schema.js";
import { registerScheduleRoutes } from "../../routes/schedule.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { invalidateStaffSessionCache } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const FIXTURE = "scheduleMutationGuardTest";
const ANY_APPOINTMENT = fixtureUuid(FIXTURE, 1);
const ORG_ID = fixtureUuid(FIXTURE, 99);
const DOCTOR_ID = fixtureUuid(FIXTURE, 77);
const DOCTOR_SESSION_ID = randomUUID();
const ASSISTANT_ID = fixtureUuid(FIXTURE, 88);
const ASSISTANT_SESSION_ID = randomUUID();

interface ScheduleMutationTarget {
	readonly method: "POST" | "PUT" | "PATCH" | "DELETE";
	readonly url: string;
}

const MUTATING_ROUTES: readonly ScheduleMutationTarget[] = [
	{ method: "POST", url: "/api/appointments" },
	{ method: "PATCH", url: `/api/appointments/${ANY_APPOINTMENT}` },
	{ method: "PATCH", url: `/api/appointments/${ANY_APPOINTMENT}/status` },
	{ method: "POST", url: `/api/appointments/${ANY_APPOINTMENT}/next-stage` },
	{ method: "POST", url: "/api/schedule/leases/acquire" },
	{ method: "POST", url: "/api/schedule/leases/heartbeat" },
	{ method: "POST", url: "/api/schedule/leases/release" },
	{ method: "POST", url: "/api/schedule/clipboard-items" },
	{ method: "DELETE", url: `/api/schedule/clipboard-items/${ANY_APPOINTMENT}` },
	{ method: "POST", url: `/api/schedule/clipboard-items/${ANY_APPOINTMENT}/paste` },
];

describe("периметр расписания защищён токеном клиники и RBAC на каждом изменяющем маршруте (6Г)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let clinicToken: string;
	let doctorToken: string;
	let assistantToken: string;
	const adminSecret = randomBytes(24).toString("base64url");
	const savedEnvironment = {
		secret: process.env.DENTE_SCHEDULE_ADMIN_SECRET,
		flag: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		mode: process.env.NODE_ENV,
		persistence: process.env.DENTE_STATE_PERSISTENCE,
	};

	before(async () => {
		process.env.DENTE_SCHEDULE_ADMIN_SECRET = adminSecret;
		delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
		process.env.NODE_ENV = "test";
		process.env.DENTE_STATE_PERSISTENCE = "database";

		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Клиника Тест Периметра Расписания" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Врач Тестовый",
						role: "doctor",
						isActive: true,
						currentSessionId: DOCTOR_SESSION_ID,
					},
					{
						id: ASSISTANT_ID,
						organizationId: ORG_ID,
						fullName: "Ассистент Тестовый",
						role: "assistant",
						isActive: true,
						currentSessionId: ASSISTANT_SESSION_ID,
					},
				])
				.onConflictDoNothing();
		});

		const secret = authTokenSecret();
		clinicToken = signToken({ role: "clinic", organizationId: ORG_ID }, secret);
		doctorToken = signToken(
			{ role: "doctor", organizationId: ORG_ID, userId: DOCTOR_ID, sessionId: DOCTOR_SESSION_ID },
			secret,
		);
		assistantToken = signToken(
			{ role: "assistant", organizationId: ORG_ID, userId: ASSISTANT_ID, sessionId: ASSISTANT_SESSION_ID },
			secret,
		);

		app = createTenantTestApp();
		await registerScheduleRoutes(app);
		await app.ready();
	});

	after(async () => {
		if (app) await app.close();
		invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
		invalidateStaffSessionCache(ASSISTANT_ID, ORG_ID);
		await purgeFixtureOrganizations([ORG_ID]);
		if (savedEnvironment.secret === undefined) delete process.env.DENTE_SCHEDULE_ADMIN_SECRET;
		else process.env.DENTE_SCHEDULE_ADMIN_SECRET = savedEnvironment.secret;
		if (savedEnvironment.flag === undefined) delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
		else process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = savedEnvironment.flag;
		if (savedEnvironment.mode === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = savedEnvironment.mode;
		if (savedEnvironment.persistence === undefined) delete process.env.DENTE_STATE_PERSISTENCE;
		else process.env.DENTE_STATE_PERSISTENCE = savedEnvironment.persistence;
	});

	test("анонимный запрос без токенов отбит 401 на каждом мутирующем маршруте", async () => {
		for (const route of MUTATING_ROUTES) {
			const res = await app.inject({
				method: route.method,
				url: route.url,
				payload: {},
			});
			assert.equal(
				res.statusCode,
				401,
				`${route.method} ${route.url} без токена вернул ${res.statusCode} вместо 401`,
			);
		}
	});

	test("POST /api/appointments требует staff-токен (401 для голого clinicToken), Idempotency-Key (400) и проверяет RBAC (403 для assistant)", async () => {
		const bareClinicRes = await app.inject({
			method: "POST",
			url: "/api/appointments",
			headers: { "x-dente-clinic-token": clinicToken },
			payload: {},
		});
		assert.equal(
			bareClinicRes.statusCode,
			401,
			`голый clinicToken на POST /api/appointments вернул ${bareClinicRes.statusCode} вместо 401`,
		);

		const assistantRes = await app.inject({
			method: "POST",
			url: "/api/appointments",
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": assistantToken,
				"idempotency-key": randomUUID(),
			},
			payload: {},
		});
		assert.equal(
			assistantRes.statusCode,
			403,
			`assistant без schedule.write на POST /api/appointments вернул ${assistantRes.statusCode} вместо 403`,
		);

		const noIdempotencyRes = await app.inject({
			method: "POST",
			url: "/api/appointments",
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": doctorToken,
			},
			payload: {},
		});
		assert.equal(
			noIdempotencyRes.statusCode,
			400,
			`POST /api/appointments без Idempotency-Key вернул ${noIdempotencyRes.statusCode} вместо 400`,
		);
		const noIdempotencyBody: unknown = JSON.parse(noIdempotencyRes.body);
		assert.equal(
			typeof noIdempotencyBody === "object" &&
				noIdempotencyBody !== null &&
				"error" in noIdempotencyBody
				? noIdempotencyBody.error
				: undefined,
			"IdempotencyKeyRequired",
		);

		const doctorWithKeyRes = await app.inject({
			method: "POST",
			url: "/api/appointments",
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": doctorToken,
				"idempotency-key": randomUUID(),
			},
			payload: {},
		});
		assert.notEqual(doctorWithKeyRes.statusCode, 401);
		assert.notEqual(doctorWithKeyRes.statusCode, 403);
		const doctorWithKeyBody: unknown = JSON.parse(doctorWithKeyRes.body);
		assert.notEqual(
			typeof doctorWithKeyBody === "object" &&
				doctorWithKeyBody !== null &&
				"error" in doctorWithKeyBody
				? doctorWithKeyBody.error
				: undefined,
			"IdempotencyKeyRequired",
		);
	});

	test("сотрудник с ролью assistant (без schedule.write) получает 403 на маршрутах с routeFactories", async () => {
		const leaseRes = await app.inject({
			method: "POST",
			url: "/api/schedule/leases/acquire",
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": assistantToken,
			},
			payload: {
				chairId: ANY_APPOINTMENT,
				startsAt: "2026-10-01T10:00:00.000Z",
				endsAt: "2026-10-01T10:30:00.000Z",
				holderSessionId: "sess-assist-1",
			},
		});
		assert.equal(leaseRes.statusCode, 403, `Expected 403 for assistant lease acquire, got ${leaseRes.statusCode}`);
	});

	test("врач с валидным staff-токеном не блокируется RBAC на /api/schedule/leases/acquire", async () => {
		const leaseRes = await app.inject({
			method: "POST",
			url: "/api/schedule/leases/acquire",
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": doctorToken,
			},
			payload: {},
		});
		assert.notEqual(leaseRes.statusCode, 401);
		assert.notEqual(leaseRes.statusCode, 403);
	});
});
