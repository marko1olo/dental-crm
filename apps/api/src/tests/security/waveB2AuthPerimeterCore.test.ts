import crypto from "node:crypto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq, sql } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import { inspectRouteFactorySource } from "../../../../../scripts/check-route-factories.mjs";
import { requireSuperadmin } from "../../accessGuard.js";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { db, runWithStrictUnscopedDbTrap, UnscopedTenantDbAccessError } from "../../db/client.js";
import { withSuperuserBypass } from "../../db/rls.js";
import {
	organizations,
	patientImplantInstallations,
	patients,
	users,
} from "../../db/schema.js";
import { requireExecutiveAccess } from "../../routes/analytics/executiveAccessGuard.js";
import { registerIsqRoute } from "../../routes/clinicalImplants/isqRoute.js";
import { registerDlpExportApprovalRoutes } from "../../routes/sec6/dlpExportApprovalRoutes.js";
import { registerPatientRevealPhoneRoutes } from "../../routes/sec6/patientRevealPhoneRoutes.js";
import { registerTelegramBotTokenRoutes } from "../../routes/telegram/telegramBotTokenRoutes.js";
import { registerFinancialArmorRoutes } from "../../routes/v3b6/financialArmorRoutes.js";
import { resetKeyRingCacheForTests } from "../../security/keyRing.js";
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
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const jsonObjectSchema = z.record(z.string(), z.unknown());
const errorPayloadSchema = z.object({ error: z.string() });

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
			const marketerRawData = jsonObjectSchema.parse(marketerRawRes.json());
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

	test("5. unifiedAuthPerimeter & PG18 RLS: 401 на отозванной сессии (сброс BoundedTtlMap), изоляция чужой организации и fail-closed db trap", async () => {
		const orgA = fixtureUuid("waveB2Core", 1);
		const orgB = fixtureUuid("waveB2Core", 2);
		const doctorA = fixtureUuid("waveB2Core", 3);
		const patientA = fixtureUuid("waveB2Core", 4);
		const patientB = fixtureUuid("waveB2Core", 5);
		const sessionId1 = crypto.randomUUID();
		const sessionId2 = crypto.randomUUID();

		await withSuperuserBypass((tx) => tx.execute(sql`SELECT 1`));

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
			const prevNodeEnv = process.env.NODE_ENV;
			const prevAllowHeaderOrg = process.env.DENTE_DEV_ALLOW_HEADER_ORG;
			try {
				process.env.NODE_ENV = "production";
				process.env.DENTE_DEV_ALLOW_HEADER_ORG = "1";
				const spoofRes = await app.inject({
					method: "GET",
					url: "/api/test/b2-patients",
					headers: { "x-organization-id": orgB },
				});
				assert.equal(spoofRes.statusCode, 401);
				assert.equal(errorPayloadSchema.parse(spoofRes.json()).error, "AuthRequired");
			} finally {
				if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
				else process.env.NODE_ENV = prevNodeEnv;
				if (prevAllowHeaderOrg === undefined) delete process.env.DENTE_DEV_ALLOW_HEADER_ORG;
				else process.env.DENTE_DEV_ALLOW_HEADER_ORG = prevAllowHeaderOrg;
				resetAuthSecretCacheForTests();
			}
		} finally {
			await app.close();
			invalidateStaffSessionCache();
			await purgeFixtureOrganizations([orgA, orgB]);
		}
	});

	test("6. P0 H-172/H-174 regression (NODE_ENV=production): x-dente-admin-secret / x-admin-secret cannot bypass omitted/false authOptions, session revocation, RBAC, P&L, 152-FZ stripping, or superadminGuard", async () => {
		const orgId = fixtureUuid("waveB2P0Bypass", 1);
		const doctorId = fixtureUuid("waveB2P0Bypass", 2);
		const ownerId = fixtureUuid("waveB2P0Bypass", 3);
		const patientId = fixtureUuid("waveB2P0Bypass", 4);
		const installationId = fixtureUuid("waveB2P0Bypass", 5);
		const activeSessionId = crypto.randomUUID();

		await withSuperuserBypass((tx) => tx.execute(sql`SELECT 1`));

		await purgeFixtureOrganizations([orgId]);
		invalidateStaffSessionCache();

		await withFixtureTenant(orgId, async (tx) => {
			await tx.insert(organizations).values({
				id: orgId,
				name: "H-174 P0 Auth Regression Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values([
				{
					id: doctorId,
					organizationId: orgId,
					fullName: "Врач Хирург П0",
					role: "doctor",
					isActive: true,
					currentSessionId: activeSessionId,
				},
				{
					id: ownerId,
					organizationId: orgId,
					fullName: "Владелец П0",
					role: "owner",
					isActive: true,
					currentSessionId: activeSessionId,
				},
			]);
			await tx.insert(patients).values({
				id: patientId,
				organizationId: orgId,
				fullName: "Пациент П0 Регресс",
				phone: "+79995550011",
			});
			await tx.insert(patientImplantInstallations).values({
				id: installationId,
				organizationId: orgId,
				patientId,
				surgeonDoctorId: doctorId,
				toothNumberFdi: 46,
				implantBrand: "osstem",
				implantDiameterMm: "4.00",
				implantLengthMm: "10.00",
				boneDensityClass: "D2",
				finalInsertionTorqueNcm: "40.00",
			});
		});

		const clinicToken = signToken({ organizationId: orgId }, TEST_AUTH_SECRET, 3600);
		const doctorToken = signToken(
			{
				organizationId: orgId,
				userId: doctorId,
				role: "doctor",
				sessionId: activeSessionId,
				canSignMedicalRecords: true,
				isMedicalWorker: true,
			},
			TEST_AUTH_SECRET,
			3600,
		);
		// Legacy/revoked staff token WITHOUT sessionId while users.currentSessionId is non-null
		const revokedNoSidOwnerToken = signToken(
			{
				organizationId: orgId,
				userId: ownerId,
				role: "owner",
			},
			TEST_AUTH_SECRET,
			3600,
		);

		const app = Fastify({ logger: false });
		registerMedicalSecrecyPayloadStripping(app);
		registerIsqRoute(app);
		await registerPatientRevealPhoneRoutes(app);
		await registerDlpExportApprovalRoutes(app);
		await registerFinancialArmorRoutes(app);
		app.get("/api/test/p0-superadmin", async (request, reply) => {
			if (!(await requireSuperadmin(request, reply, "p0 probe"))) {
				return reply;
			}
			return { ok: true };
		});
		app.get("/api/test/p0-exec", async (request, reply) => {
			const execOrg = await requireExecutiveAccess(request, reply);
			if (!execOrg) return reply;
			return { ok: true, organizationId: execOrg };
		});
		app.get("/api/test/p0-warden", async () => ({
			fullName: "Тест 152-ФЗ",
			diagnosis: "K04.0 Пульпит зуба 46",
			mkb10: "K04.0",
			odontogram: { tooth46: { state: "pulpitis" } },
			emr_records: [{ complaint: "Острая боль" }],
		}));
		await app.ready();

		try {
			process.env.NODE_ENV = "production";
			process.env.CLINIC_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
			process.env.DENTE_CLINICAL_ADMIN_SECRET = TEST_CLINICAL_ADMIN_SECRET;
			delete process.env.DENTE_SUPERADMIN_SECRET;
			delete process.env.DENTE_DEV_ALLOW_HEADER_ORG;
			resetAuthSecretCacheForTests();
			resetKeyRingCacheForTests();

			// 6.1 Omitted authOptions (isqRoute) rejects both x-dente-admin-secret and x-admin-secret without staffToken -> 401
			for (const secretHeaderName of ["x-dente-admin-secret", "x-admin-secret"] as const) {
				const isqBypass = await app.inject({
					method: "POST",
					url: `/api/clinical/implants/${installationId}/isq`,
					headers: {
						[CLINIC_TOKEN_HEADER]: clinicToken,
						[secretHeaderName]: TEST_CLINICAL_ADMIN_SECRET,
						"idempotency-key": generateUuidV7(),
					},
					payload: { daysPostOp: 14, isqMesiodistal: 72, isqBuccolingual: 74 },
				});
				assert.equal(
					isqBypass.statusCode,
					401,
					`isqRoute must reject ${secretHeaderName} without staffToken in production`,
				);
			}

			// 6.2 Explicit allowAdminSecretBypass: false routes reject admin secret headers with 401 (never DEMO_OWNER_ID / staff_token)
			const strictRoutes = [
				{
					method: "POST" as const,
					url: `/api/patients/${patientId}/reveal-phone`,
					payload: { reason: "callback" },
				},
				{
					method: "POST" as const,
					url: "/api/security/dlp/export-approvals/challenge",
					payload: { exportScope: "patients_csv" },
				},
				{
					method: "POST" as const,
					url: "/api/accounting/adjustment-notes",
					payload: {},
				},
			];
			for (const route of strictRoutes) {
				for (const secretHeaderName of ["x-dente-admin-secret", "x-admin-secret"] as const) {
					const res = await app.inject({
						method: route.method,
						url: route.url,
						headers: {
							[CLINIC_TOKEN_HEADER]: clinicToken,
							[secretHeaderName]: TEST_CLINICAL_ADMIN_SECRET,
							"idempotency-key": generateUuidV7(),
						},
						payload: route.payload,
					});
					assert.equal(
						res.statusCode,
						401,
						`${route.method} ${route.url} must reject ${secretHeaderName} with 401 in production`,
					);
				}
			}

			// 6.3 Revoked/stale staffToken WITHOUT sessionId + valid x-dente-admin-secret MUST fail with 401 invalid_session
			for (const secretHeaderName of ["x-dente-admin-secret", "x-admin-secret"] as const) {
				invalidateStaffSessionCache(ownerId, orgId);
				const revokedRes = await app.inject({
					method: "POST",
					url: `/api/clinical/implants/${installationId}/isq`,
					headers: {
						[CLINIC_TOKEN_HEADER]: clinicToken,
						[STAFF_TOKEN_HEADER]: revokedNoSidOwnerToken,
						[secretHeaderName]: TEST_CLINICAL_ADMIN_SECRET,
						"idempotency-key": generateUuidV7(),
					},
					payload: { daysPostOp: 14, isqMesiodistal: 72, isqBuccolingual: 74 },
				});
				assert.equal(revokedRes.statusCode, 401);
				assert.equal(revokedRes.json().error, "invalid_session");
			}

			// 6.4 Non-clinical staff roles + valid x-dente-admin-secret MUST NOT elevate role or disable 152-FZ stripping
			for (const role of ["marketer", "receptionist", "admin", "curator", "manager"] as const) {
				const roleStaffToken = signToken(
					{ organizationId: orgId, userId: `user-p0-${role}`, role },
					TEST_AUTH_SECRET,
					3600,
				);
				const roleHeaders = {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: roleStaffToken,
					"x-dente-admin-secret": TEST_CLINICAL_ADMIN_SECRET,
				};

				const isqDenied = await app.inject({
					method: "POST",
					url: `/api/clinical/implants/${installationId}/isq`,
					headers: { ...roleHeaders, "idempotency-key": generateUuidV7() },
					payload: { daysPostOp: 14, isqMesiodistal: 72, isqBuccolingual: 74 },
				});
				assert.equal(isqDenied.statusCode, 403, `Role ${role} must not escalate via x-dente-admin-secret`);

				const wardenRes = await app.inject({
					method: "GET",
					url: "/api/test/p0-warden",
					headers: roleHeaders,
				});
				assert.equal(wardenRes.statusCode, 200);
				const wardenBody = jsonObjectSchema.parse(wardenRes.json());
				assert.equal("diagnosis" in wardenBody, false, `Role ${role} must have diagnosis stripped`);
				assert.equal("mkb10" in wardenBody, false, `Role ${role} must have mkb10 stripped`);
				assert.equal("odontogram" in wardenBody, false, `Role ${role} must have odontogram stripped`);
				assert.equal("emr_records" in wardenBody, false, `Role ${role} must have emr_records stripped`);

				if (role !== "marketer" && role !== "manager") {
					const execDenied = await app.inject({
						method: "GET",
						url: "/api/test/p0-exec",
						headers: roleHeaders,
					});
					assert.equal(execDenied.statusCode, 403, `Role ${role} must not bypass P&L guard via admin secret`);
				}
			}

			// Role-less clinicToken + valid x-dente-admin-secret in production MUST still be stripped and denied P&L
			const clinicOnlyWarden = await app.inject({
				method: "GET",
				url: "/api/test/p0-warden",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					"x-dente-admin-secret": TEST_CLINICAL_ADMIN_SECRET,
				},
			});
			assert.equal(clinicOnlyWarden.statusCode, 200);
			const clinicOnlyBody = jsonObjectSchema.parse(clinicOnlyWarden.json());
			assert.equal("diagnosis" in clinicOnlyBody, false);
			assert.equal("emr_records" in clinicOnlyBody, false);

			const clinicOnlyExec = await app.inject({
				method: "GET",
				url: "/api/test/p0-exec",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					"x-dente-admin-secret": TEST_CLINICAL_ADMIN_SECRET,
				},
			});
			assert.equal(clinicOnlyExec.statusCode, 401);

			// 6.5 superadminGuard without DENTE_SUPERADMIN_SECRET MUST reject valid DENTE_CLINICAL_ADMIN_SECRET
			for (const headerName of ["x-dente-admin-secret", "x-dente-superadmin-secret"] as const) {
				const saDenied = await app.inject({
					method: "GET",
					url: "/api/test/p0-superadmin",
					headers: { [headerName]: TEST_CLINICAL_ADMIN_SECRET },
				});
				assert.ok(
					saDenied.statusCode === 401 || saDenied.statusCode === 403,
					`superadminGuard must reject clinical secret via ${headerName}, got ${saDenied.statusCode}`,
				);
			}

			// 6.6 Positive control: valid clinicToken + active doctor staffToken -> 201 Created on isqRoute
			const validIsq = await app.inject({
				method: "POST",
				url: `/api/clinical/implants/${installationId}/isq`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: doctorToken,
					"idempotency-key": generateUuidV7(),
				},
				payload: { daysPostOp: 14, isqMesiodistal: 72, isqBuccolingual: 74 },
			});
			assert.equal(validIsq.statusCode, 201, `Valid doctor token must succeed on isqRoute: ${validIsq.body}`);
		} finally {
			await app.close();
			resetKeyRingCacheForTests();
			invalidateStaffSessionCache();
			await purgeFixtureOrganizations([orgId]);
		}
	});

	test("7. P1 cross-tenant token pair (clinicToken A + staffToken B) returns 403 CrossTenantTokenMismatch on GET /api/telegram/bot/status and tenant query", async () => {
		const orgA = fixtureUuid("waveB2CrossTok", 1);
		const orgB = fixtureUuid("waveB2CrossTok", 2);
		const ownerB = fixtureUuid("waveB2CrossTok", 3);
		const ownerBSession = crypto.randomUUID();

		await withSuperuserBypass((tx) => tx.execute(sql`SELECT 1`));

		await purgeFixtureOrganizations([orgA, orgB]);
		invalidateStaffSessionCache();

		await withFixtureTenant(orgA, async (tx) => {
			await tx.insert(organizations).values({ id: orgA, name: "CrossTok Clinic A" });
		});
		await withFixtureTenant(orgB, async (tx) => {
			await tx.insert(organizations).values({ id: orgB, name: "CrossTok Clinic B" });
			await tx.insert(users).values({
				id: ownerB,
				organizationId: orgB,
				fullName: "Владелец Б",
				role: "owner",
				isActive: true,
				currentSessionId: ownerBSession,
			});
		});

		const clinicTokenA = signToken({ organizationId: orgA }, TEST_AUTH_SECRET, 3600);
		const staffTokenB = signToken(
			{ organizationId: orgB, userId: ownerB, role: "owner", sessionId: ownerBSession },
			TEST_AUTH_SECRET,
			3600,
		);
		const expiredStaffTokenB = signToken(
			{ organizationId: orgB, userId: ownerB, role: "owner", sessionId: ownerBSession },
			TEST_AUTH_SECRET,
			-60,
		);

		const app = Fastify({ logger: false });
		registerTelegramBotTokenRoutes(app);
		defineTenantQuery(app, {
			path: "/api/test/cross-token-check",
			permission: "patients.read",
			authOptions: { allowClinicTokenWithoutStaff: true },
			handler: async ({ organizationId }) => ({ organizationId }),
		});
		await app.ready();

		try {
			// Negative: valid clinicToken(A) + valid staffToken(B) MUST fail closed with 403 (never downgrade to clinic_token for A)
			const tgMismatch = await app.inject({
				method: "GET",
				url: "/api/telegram/bot/status",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: staffTokenB,
				},
			});
			assert.equal(tgMismatch.statusCode, 403, `Expected 403, got ${tgMismatch.statusCode}: ${tgMismatch.body}`);
			assert.equal(tgMismatch.json().error, "CrossTenantTokenMismatch");

			const queryMismatch = await app.inject({
				method: "GET",
				url: "/api/test/cross-token-check",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: staffTokenB,
				},
			});
			assert.equal(queryMismatch.statusCode, 403);
			assert.equal(queryMismatch.json().error, "CrossTenantTokenMismatch");

			// Positive control: clinicToken(A) alone still returns 200 on allowClinicTokenWithoutStaff routes
			const tgClinicOnly = await app.inject({
				method: "GET",
				url: "/api/telegram/bot/status",
				headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA },
			});
			assert.equal(tgClinicOnly.statusCode, 200, `Clinic-only token must succeed: ${tgClinicOnly.body}`);

			// Positive control: clinicToken(A) + honestly expired staffToken(B) still degrades to clinic_token(A)
			const tgExpiredStaff = await app.inject({
				method: "GET",
				url: "/api/telegram/bot/status",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: expiredStaffTokenB,
				},
			});
			assert.equal(tgExpiredStaff.statusCode, 200, `Expired staffToken must not trigger cross-tenant mismatch: ${tgExpiredStaff.body}`);
		} finally {
			await app.close();
			invalidateStaffSessionCache();
			await purgeFixtureOrganizations([orgA, orgB]);
		}
	});
});
