import crypto from "node:crypto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { inspectRouteFactorySource } from "../../../../../scripts/check-route-factories.mjs";
import { requireSuperadmin } from "../../accessGuard.js";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { db, runWithStrictUnscopedDbTrap, UnscopedTenantDbAccessError } from "../../db/client.js";
import { withSuperuserBypass } from "../../db/rls.js";
import { organizations, patients, users } from "../../db/schema.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import { isDevelopmentSyntheticAdminSecret } from "../../security/bypass.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import {
	type ClinicalSanitizeOptions,
	evaluateClinicalAccess,
	registerMedicalSecrecyPayloadStripping,
	stripDiagnosisPayload,
} from "../../security/medicalSecrecyWarden.js";
import {
	getStaffSessionCacheStatsForTest,
	invalidateStaffSessionCache,
} from "../../security/unifiedAuthPerimeter.js";
import { registerCorsAndSecurity } from "../../serverModules/corsAndSecurity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const TEST_AUTH_SECRET = "waveB2-auth-perimeter-secret-".padEnd(48, "x");
const TEST_CLINICAL_ADMIN_SECRET = "waveB2-clinical-admin-secret-".padEnd(40, "a");
const TEST_SUPERADMIN_SECRET = "waveB2-superadmin-secret-".padEnd(40, "s");

function makeStaffHeaders(
	role: string,
	extraPayload: Record<string, unknown> = {},
): Record<string, string> {
	return {
		[CLINIC_TOKEN_HEADER]: signToken(
			{ organizationId: ORG_ID },
			TEST_AUTH_SECRET,
			3600,
		),
		[STAFF_TOKEN_HEADER]: signToken(
			{
				organizationId: ORG_ID,
				userId: `user-${role}`,
				role,
				...extraPayload,
			},
			TEST_AUTH_SECRET,
			3600,
		),
	};
}

/**
 * Compile-time контракт для `routeFactories.ts`: `defineTenantQuery` и `defineTenantMutation`
 * обязаны отклонять `permission: "public"` на уровне TypeScript.
 */
function _verifyCompileTimeTenantFactoryPublicBan(app: FastifyInstance): void {
	defineTenantQuery(app, {
		path: "/api/compile-check-query",
		// @ts-expect-error permission: "public" is forbidden in defineTenantQuery
		permission: "public",
		handler: async () => ({ ok: true }),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/compile-check-mutation",
		// @ts-expect-error permission: "public" is forbidden in defineTenantMutation
		permission: "public",
		handler: async () => ({ ok: true }),
	});
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/compile-check-stream",
		// @ts-expect-error permission: "public" is forbidden in defineStreamRoute
		permission: "public",
		handler: async () => ({ ok: true }),
	});
}
void _verifyCompileTimeTenantFactoryPublicBan;

describe("Wave B2 Phase 1 — Auth Perimeter, CORS, 152-FZ Warden & Route-Factory AST Guard", () => {
	const originalEnv = { ...process.env };

	beforeEach(() => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_SECRET;
		process.env.WEB_ORIGIN = "http://127.0.0.1:5173";
		delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
		delete process.env.DENTE_SUPERADMIN_SECRET;
		delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
		resetAuthSecretCacheForTests();
	});

	afterEach(() => {
		process.env = { ...originalEnv };
		resetAuthSecretCacheForTests();
		mock.restoreAll();
	});

	test("1. requireSuperadmin: owner получает строго 403 без DENTE_SUPERADMIN_SECRET (и 503 без секретов в prod), но superadmin и валидный секрет проходят", async () => {
		const app = Fastify({ logger: false });
		app.get("/api/test/superadmin-only", async (request, reply) => {
			if (!(await requireSuperadmin(request, reply, "waveB2 probe"))) {
				return reply;
			}
			return { ok: true };
		});
		await app.ready();

		try {
			// Сценарий А: задан только DENTE_CLINICAL_ADMIN_SECRET (исторически owner обходил это и получал 200!)
			process.env.DENTE_CLINICAL_ADMIN_SECRET = TEST_CLINICAL_ADMIN_SECRET;
			const ownerWithoutSecret = await app.inject({
				method: "GET",
				url: "/api/test/superadmin-only",
				headers: makeStaffHeaders("owner"),
			});
			assert.equal(ownerWithoutSecret.statusCode, 403);
			assert.equal(ownerWithoutSecret.json().error, "ClinicalAdminSecretRequired");

			// Сценарий Б: задан явный DENTE_SUPERADMIN_SECRET -> owner всё равно 403
			process.env.DENTE_SUPERADMIN_SECRET = TEST_SUPERADMIN_SECRET;
			const ownerWithExplicitEnv = await app.inject({
				method: "GET",
				url: "/api/test/superadmin-only",
				headers: makeStaffHeaders("owner"),
			});
			assert.equal(ownerWithExplicitEnv.statusCode, 403);

			// Сценарий В: неверный секрет -> 403, валидный x-dente-superadmin-secret -> 200
			const wrongSecret = await app.inject({
				method: "GET",
				url: "/api/test/superadmin-only",
				headers: { "x-dente-superadmin-secret": "wrong-secret" },
			});
			assert.equal(wrongSecret.statusCode, 403);

			const validSecret = await app.inject({
				method: "GET",
				url: "/api/test/superadmin-only",
				headers: { "x-dente-superadmin-secret": TEST_SUPERADMIN_SECRET },
			});
			assert.equal(validSecret.statusCode, 200);
			assert.deepEqual(validSecret.json(), { ok: true });

			// Сценарий Г: токен с ролью superadmin проходит
			const superadminTokenRes = await app.inject({
				method: "GET",
				url: "/api/test/superadmin-only",
				headers: makeStaffHeaders("superadmin"),
			});
			assert.equal(superadminTokenRes.statusCode, 200);

			// Сценарий Д: production без секретов -> fail-closed 503 даже для owner (никаких dev-байпасов)
			process.env.NODE_ENV = "production";
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "1";
			delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
			delete process.env.DENTE_SUPERADMIN_SECRET;
			const prodOwnerRes = await app.inject({
				method: "GET",
				url: "/api/test/superadmin-only",
				headers: makeStaffHeaders("owner"),
			});
			assert.equal(prodOwnerRes.statusCode, 503);
		} finally {
			await app.close();
		}
	});

	test("2. CORS preflight (OPTIONS) не включает x-dente-admin-secret в Access-Control-Allow-Headers", async () => {
		const app = Fastify({ logger: false });
		await registerCorsAndSecurity(app);
		app.post("/api/test/cors-probe", async () => ({ ok: true }));
		await app.ready();

		try {
			const preflightAdmin = await app.inject({
				method: "OPTIONS",
				url: "/api/test/cors-probe",
				headers: {
					origin: "http://127.0.0.1:5173",
					"access-control-request-method": "POST",
					"access-control-request-headers": "x-dente-admin-secret, content-type",
				},
			});
			assert.equal(preflightAdmin.statusCode, 204);
			const allowHeadersRaw = String(
				preflightAdmin.headers["access-control-allow-headers"] ?? "",
			).toLowerCase();
			assert.equal(
				allowHeadersRaw.includes("x-dente-admin-secret"),
				false,
				`Access-Control-Allow-Headers must not expose x-dente-admin-secret, got: ${allowHeadersRaw}`,
			);
			assert.equal(allowHeadersRaw.includes("content-type"), true);
			assert.equal(allowHeadersRaw.includes("authorization"), true);
			assert.equal(allowHeadersRaw.includes("x-dente-staff-token"), true);
		} finally {
			await app.close();
		}
	});

	test("3. medicalSecrecyWarden: WeakSet исключает двойной обход JSON, учитывает owner isMedicalWorker (false vs true) и изолирует dev-секреты", async () => {
		const stripSpy = mock.fn(
			<T>(payload: T, options?: ClinicalSanitizeOptions): T =>
				stripDiagnosisPayload(payload, options),
		);

		const app = Fastify({ logger: false });
		registerMedicalSecrecyPayloadStripping(app, {
			stripDiagnosisPayload: stripSpy,
		});

		const largeClinicalPatients = Array.from({ length: 60 }, (_, idx) => ({
			id: `pat-${idx}`,
			fullName: `Пациент №${idx}`,
			phone: "+79991112233",
			diagnosis: "K04.0 Пульпит зуба 36",
			mkb10: "K04.0",
			odontogram: { tooth36: { state: "pulpitis" } },
			clinicalNotes: "Острая ночная боль в зубе 36",
			emr_records: [{ id: `emr-${idx}`, complaint: "Боль от холодного" }],
		}));

		app.get("/api/test/warden-object", async () => ({
			items: largeClinicalPatients,
			total: largeClinicalPatients.length,
		}));

		app.get("/api/test/warden-raw-string", async (_req, reply) => {
			return reply
				.type("application/json; charset=utf-8")
				.send(
					JSON.stringify({
						id: "pat-raw",
						fullName: "Сырой Пациент",
						diagnosis: "K02.1 Кариес дентина",
						mkb10: "K02.1",
					}),
				);
		});

		await app.ready();

		try {
			// 3А: обычный JSON-объект для маркетолога -> stripDiagnosisPayload вызван РОВНО 1 раз
			stripSpy.mock.resetCalls();
			const marketerObjRes = await app.inject({
				method: "GET",
				url: "/api/test/warden-object",
				headers: makeStaffHeaders("marketer"),
			});
			assert.equal(marketerObjRes.statusCode, 200);
			assert.equal(
				stripSpy.mock.callCount(),
				1,
				"JSON-объект должен очищаться ровно 1 раз (в preSerialization без повторного JSON.parse в onSend)",
			);
			const marketerData = marketerObjRes.json() as {
				items: Array<Record<string, unknown>>;
				total: number;
			};
			assert.equal(marketerData.total, 60);
			assert.equal("diagnosis" in (marketerData.items[0] ?? {}), false);
			assert.equal("mkb10" in (marketerData.items[0] ?? {}), false);
			assert.equal("odontogram" in (marketerData.items[0] ?? {}), false);

			// 3Б: сырая JSON-строка минует preSerialization -> onSend страховка срабатывает ровно 1 раз
			stripSpy.mock.resetCalls();
			const marketerRawRes = await app.inject({
				method: "GET",
				url: "/api/test/warden-raw-string",
				headers: makeStaffHeaders("marketer"),
			});
			assert.equal(marketerRawRes.statusCode, 200);
			assert.equal(stripSpy.mock.callCount(), 1);
			const marketerRawData = marketerRawRes.json() as Record<string, unknown>;
			assert.equal("diagnosis" in marketerRawData, false);
			assert.equal("mkb10" in marketerRawData, false);
			assert.equal(marketerRawData.fullName, "Сырой Пациент");

			// 3В: владелец-немедик (isMedicalWorker: false) vs владелец-стоматолог (isMedicalWorker: true)
			assert.equal(
				evaluateClinicalAccess("owner", { isMedicalWorker: false })
					.hasClinicalAccess,
				false,
			);
			assert.equal(
				evaluateClinicalAccess("owner", { isMedicalWorker: true })
					.hasClinicalAccess,
				true,
			);

			stripSpy.mock.resetCalls();
			const nonMedicalOwnerRes = await app.inject({
				method: "GET",
				url: "/api/test/warden-object",
				headers: makeStaffHeaders("owner", { isMedicalWorker: false }),
			});
			assert.equal(nonMedicalOwnerRes.statusCode, 200);
			assert.equal(stripSpy.mock.callCount(), 1);
			const nonMedData = nonMedicalOwnerRes.json() as {
				items: Array<Record<string, unknown>>;
			};
			assert.equal("diagnosis" in (nonMedData.items[0] ?? {}), false);
			assert.equal("emr_records" in (nonMedData.items[0] ?? {}), false);

			stripSpy.mock.resetCalls();
			const medicalOwnerRes = await app.inject({
				method: "GET",
				url: "/api/test/warden-object",
				headers: makeStaffHeaders("owner", { isMedicalWorker: true }),
			});
			assert.equal(medicalOwnerRes.statusCode, 200);
			assert.equal(stripSpy.mock.callCount(), 0);
			const medData = medicalOwnerRes.json() as {
				items: Array<Record<string, unknown>>;
			};
			assert.equal(medData.items[0]?.diagnosis, "K04.0 Пульпит зуба 36");

			// 3Г: dev-секреты в bypass.ts не работают в production и при пустом NODE_ENV
			process.env.NODE_ENV = "test";
			assert.equal(isDevelopmentSyntheticAdminSecret("test_secret_or_allow"), true);
			process.env.NODE_ENV = "production";
			assert.equal(isDevelopmentSyntheticAdminSecret("test_secret_or_allow"), false);
			delete process.env.NODE_ENV;
			assert.equal(isDevelopmentSyntheticAdminSecret("dente-local-dev-secret"), false);
		} finally {
			await app.close();
		}
	});

	test("4. AST-инспектор check-route-factories ловит сырые app.get и permission: 'public', игнорируя комментарии, строки и публичные фабрики", () => {
		const sampleTs = `
			import { requireClinicalReadAccess } from "../accessGuard.js";
			import { withTenantCtx } from "../db/rls.js";
			import {
				definePublicRoute,
				defineStreamRoute,
				defineTenantMutation,
				defineTenantQuery,
				defineWebhookRoute,
			} from "../core/routeFactories.js";

			// Комментарии и строки не должны давать ложных срабатываний:
			// app.get("/api/commented", async () => ({ ok: true }));
			/* defineStreamRoute(app, { method: "GET", path: "/api/commented-stream", permission: "public", handler: async () => ({}) }); */
			const fakeText = "app.post('/api/fake-string', { config: { tenantTxSelfManaged: true } })";

			export function registerSample(app: any) {
				void Promise.all([Promise.resolve(1)]);
				app.get("/api/raw-legacy", { config: { tenantTxSelfManaged: true } }, async () => {
					return withTenantCtx("org-1", async () => fakeText);
				});
				app.route({ method: "POST", url: "/api/raw-route-obj", handler: async () => ({}) });

				defineStreamRoute(app, {
					method: "GET",
					path: "/api/stream-public-abuse",
					permission: "public",
					handler: async () => ({ ok: true }),
				});

				defineTenantQuery(app, {
					path: "/api/proper-query",
					permission: "patients.read",
					handler: async () => ({ ok: true }),
				});

				defineTenantMutation(app, {
					method: "POST",
					path: "/api/proper-mutation",
					permission: "patients.write",
					handler: async () => ({ ok: true }),
				});

				// Легитимные публичная и вебхук фабрики:
				definePublicRoute(app, {
					method: "GET",
					path: "/api/public/ping",
					handler: async () => ({ ok: true }),
				});
				defineWebhookRoute(app, {
					method: "POST",
					path: "/api/webhooks/tg",
					handler: async () => ({ ok: true }),
				});
			}
		`;

		const result = inspectRouteFactorySource(
			"apps/api/src/routes/sample.ts",
			sampleTs,
		);

		assert.equal(result.rawHttpRoutes.length, 2);
		assert.deepEqual(
			result.rawHttpRoutes.map((r) => `${r.method} ${r.path}`),
			["GET /api/raw-legacy", "POST /api/raw-route-obj"],
		);
		assert.equal(result.tenantTxSelfManaged.length, 1);
		assert.equal(result.publicInTenantFactories.length, 1);
		assert.equal(
			result.publicInTenantFactories[0]?.path,
			"/api/stream-public-abuse",
		);
		assert.equal(result.withTenantCtxCalls.length, 1);
		assert.equal(result.accessGuardImports.length, 1);
		assert.deepEqual(result.factoryCounts, {
			defineTenantQuery: 1,
			defineTenantMutation: 1,
			defineStreamRoute: 1,
			definePublicRoute: 1,
			defineWebhookRoute: 1,
		});
	});

	test("5. unifiedAuthPerimeter & PG18 RLS: 401 на отозванной сессии (сброс BoundedTtlMap), изоляция чужой организации и fail-closed db trap", async (context) => {
		const orgA = fixtureUuid("waveB2Core", 1);
		const orgB = fixtureUuid("waveB2Core", 2);
		const doctorA = fixtureUuid("waveB2Core", 3);
		const patientA = fixtureUuid("waveB2Core", 4);
		const patientB = fixtureUuid("waveB2Core", 5);
		const sessionId1 = crypto.randomUUID();
		const sessionId2 = crypto.randomUUID();

		try {
			await withSuperuserBypass((tx) => tx.execute(sql`SELECT 1`));
		} catch (err) {
			if (isDatabaseUnavailable(err)) {
				context.skip("PostgreSQL 18 недоступен");
				return;
			}
			throw err;
		}

		await purgeFixtureOrganizations([orgA, orgB]);
		invalidateStaffSessionCache();

		await withFixtureTenant(orgA, async (tx) => {
			await tx.insert(organizations).values({ id: orgA, name: "B2 Клиника А" });
			await tx.insert(users).values({
				id: doctorA,
				organizationId: orgA,
				fullName: "Врач А",
				role: "doctor",
				isActive: true,
				currentSessionId: sessionId1,
			});
			await tx.insert(patients).values({
				id: patientA,
				organizationId: orgA,
				fullName: "Пациент А",
			});
		});
		await withFixtureTenant(orgB, async (tx) => {
			await tx.insert(organizations).values({ id: orgB, name: "B2 Клиника Б" });
			await tx.insert(patients).values({
				id: patientB,
				organizationId: orgB,
				fullName: "Пациент Б",
			});
		});

		const app = Fastify({ logger: false });
		defineTenantQuery(app, {
			path: "/api/test/b2-patients",
			permission: "patients.read",
			handler: async ({ tx, organizationId }) => {
				const rows = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(eq(patients.organizationId, organizationId));
				const pgCtx = await tx.execute<{ tenant: string | null; ro: string | null }>(
					sql`SELECT current_setting('app.current_tenant', true) AS tenant, current_setting('transaction_read_only', true) AS ro`,
				);
				return {
					ids: rows.map((r) => r.id),
					tenant: pgCtx.rows[0]?.tenant ?? null,
					readOnly: pgCtx.rows[0]?.ro ?? null,
				};
			},
		});
		await app.ready();

		try {
			// 5А: fail-closed на голом db.* под Strict Trap вне TX
			await assert.rejects(
				() =>
					runWithStrictUnscopedDbTrap(async () => {
						await db.select({ id: patients.id }).from(patients).limit(1);
					}),
				(err: unknown) => err instanceof UnscopedTenantDbAccessError,
			);

			// 5Б: без токенов -> 401 AuthRequired
			const unauth = await app.inject({ method: "GET", url: "/api/test/b2-patients" });
			assert.equal(unauth.statusCode, 401);

			// 5В: активная сессия попадает в BoundedTtlMap кэш и видит только свою orgA (RLS изоляция от orgB, READ ONLY TX)
			const headersSession1 = {
				[CLINIC_TOKEN_HEADER]: signToken({ organizationId: orgA }, TEST_AUTH_SECRET, 3600),
				[STAFF_TOKEN_HEADER]: signToken(
					{ organizationId: orgA, userId: doctorA, role: "doctor", sessionId: sessionId1 },
					TEST_AUTH_SECRET,
					3600,
				),
			};
			const okRes = await app.inject({
				method: "GET",
				url: "/api/test/b2-patients",
				headers: headersSession1,
			});
			assert.equal(okRes.statusCode, 200);
			const okJson = okRes.json() as {
				ids: string[];
				tenant: string | null;
				readOnly: string | null;
			};
			assert.deepEqual(okJson.ids, [patientA]);
			assert.equal(okJson.ids.includes(patientB), false);
			assert.equal(okJson.tenant, orgA);
			assert.equal(okJson.readOnly, "on");
			assert.ok(getStaffSessionCacheStatsForTest().size >= 1);

			// 5Г: отзыв сессии в БД + мгновенная инвалидация BoundedTtlMap -> старый токен даёт 401 invalid_session
			await withFixtureTenant(orgA, async (tx) => {
				await tx
					.update(users)
					.set({ currentSessionId: sessionId2 })
					.where(eq(users.id, doctorA));
			});
			invalidateStaffSessionCache(doctorA, orgA);

			const revokedRes = await app.inject({
				method: "GET",
				url: "/api/test/b2-patients",
				headers: headersSession1,
			});
			assert.equal(revokedRes.statusCode, 401);
			assert.equal(revokedRes.json().error, "invalid_session");

			// 5Д: попытка подмены x-organization-id на чужую orgB в production без валидного токена -> 401
			process.env.NODE_ENV = "production";
			process.env.DENTE_DEV_ALLOW_HEADER_ORG = "1";
			const spoofRes = await app.inject({
				method: "GET",
				url: "/api/test/b2-patients",
				headers: { "x-organization-id": orgB },
			});
			assert.equal(spoofRes.statusCode, 401);
		} finally {
			await app.close();
			invalidateStaffSessionCache();
			await purgeFixtureOrganizations([orgA, orgB]);
		}
	});
});
