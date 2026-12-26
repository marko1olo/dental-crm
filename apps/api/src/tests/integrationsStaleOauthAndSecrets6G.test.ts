/**
 * integrationsStaleOauthAndSecrets6G.test.ts — 6G интеграционные тесты Волны 08X (Zone #16):
 * - протухший OAuth/API токен (expires_at <= now и живой 401/403/invalid_grant от провайдера)
 *   отдаёт честный `needsReauth: true` / `expired` / `reauth_required` (НЕ тихий зелёный статус);
 * - временный сбой сети / таймаут (AbortSignal.timeout) отделён от протухшего токена (`network_error`, `retryable: true`);
 * - 0 утечек сырых `access_token`, `refresh_token`, `apiToken`, `webhookSecret` в JSON-ответах;
 * - BOLA чужого тенанта / чужого врача -> 403/404.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withSuperuserBypass } from "../db/rls.js";
import {
	clinics,
	organizations,
	publicRouteIndex,
	users,
	yandexCalendarSyncs,
} from "../db/schema.js";
import { registerAggregatorsRouteEndpoints } from "../routes/integrations/aggregators/aggregatorsRoutes.js";
import { registerCalendarSyncRoutes } from "../routes/integrations/calendarSyncRoutes.js";
import {
	evaluateStoredIntegrationHealth,
	isProviderAuthFailure,
	isTokenExpiredAt,
	maskIntegrationSecret,
	parseTokenExpiryIso,
} from "../routes/integrations/integrationAuthHealth.js";
import { registerYandexCalendarRoutes } from "../routes/yandexCalendar.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "./support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "./support/tenantTestApp.js";

const FIXTURE = "08x-z16-stale-oauth";
const ORG_A_ID = fixtureUuid(FIXTURE, 1);
const CLINIC_A_ID = fixtureUuid(FIXTURE, 2);
const OWNER_A_ID = fixtureUuid(FIXTURE, 3);
const DOCTOR_A_ID = fixtureUuid(FIXTURE, 4);
const ORG_B_ID = fixtureUuid(FIXTURE, 5);
const CLINIC_B_ID = fixtureUuid(FIXTURE, 6);
const OWNER_B_ID = fixtureUuid(FIXTURE, 7);

const SECRET_CALDAV_TOKEN = "super-secret-caldav-oauth-token-987654";
const SECRET_AGGR_API_TOKEN = "super-secret-aggregator-api-key-554433";
const SECRET_AGGR_WEBHOOK = "super-secret-webhook-hmac-key-112233";
const SECRET_YANDEX_REFRESH = "super-secret-yandex-refresh-token-778899";

describe("08X Zone #16: Протухшие OAuth/API токены интеграций, таймауты, маскировка секретов и BOLA", () => {
	let app: FastifyInstance;
	let mockProviderServer: http.Server;
	let mockProviderBaseUrl = "";
	let ownerAToken = "";
	let doctorAToken = "";
	let ownerBToken = "";
	let mockProviderMode: "ok" | "401" | "invalid_grant" | "timeout" = "ok";

	before(async () => {
		mockProviderServer = http.createServer((req, res) => {
			if (mockProviderMode === "timeout") {
				// Намеренно задерживаем ответ дольше таймаута транспорта
				const timer = setTimeout(() => {
					if (!res.writableEnded) {
						res.writeHead(200);
						res.end("late");
					}
				}, 2500);
				timer.unref?.();
				return;
			}
			if (mockProviderMode === "401") {
				res.writeHead(401, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ error: "unauthorized", message: "Token expired" }));
				return;
			}
			if (mockProviderMode === "invalid_grant") {
				res.writeHead(400, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ error: "invalid_grant", error_description: "Refresh token revoked" }));
				return;
			}
			if (req.method === "PROPFIND") {
				res.writeHead(207, { "Content-Type": "application/xml" });
				res.end(
					'<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:cs="http://calendarserver.org/ns/"><d:response><d:propstat><d:prop><d:displayname>Work</d:displayname><d:sync-token>tok-1</d:sync-token><cs:getctag>ctag-1</cs:getctag></d:prop></d:propstat></d:response></d:multistatus>',
				);
				return;
			}
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ ok: true }));
		});

		await new Promise<void>((resolve) => {
			mockProviderServer.listen(0, "127.0.0.1", () => {
				const addr = mockProviderServer.address();
				if (addr && typeof addr === "object") {
					mockProviderBaseUrl = `http://127.0.0.1:${addr.port}`;
				}
				resolve();
			});
		});

		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
		await withSuperuserBypass(async (tx) => {
			await tx
				.delete(publicRouteIndex)
				.where(eq(publicRouteIndex.organizationId, ORG_A_ID));
			await tx
				.delete(publicRouteIndex)
				.where(eq(publicRouteIndex.organizationId, ORG_B_ID));

			await tx.insert(organizations).values([
				{
					id: ORG_A_ID,
					name: "Клиника Интеграции А",
					clinicMode: "network_clinic",
				},
				{
					id: ORG_B_ID,
					name: "Клиника Интеграции Б",
					clinicMode: "network_clinic",
				},
			]);

			await tx.insert(clinics).values([
				{
					id: CLINIC_A_ID,
					organizationId: ORG_A_ID,
					name: "Филиал А",
					timezone: "Asia/Yekaterinburg",
				},
				{
					id: CLINIC_B_ID,
					organizationId: ORG_B_ID,
					name: "Филиал Б",
					timezone: "Europe/Moscow",
				},
			]);

			await tx.insert(users).values([
				{
					id: OWNER_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Владелец А",
					email: "owner-a-z16@test.local",
					role: "owner",
					isActive: true,
				},
				{
					id: DOCTOR_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Врач А",
					email: "doctor-a-z16@test.local",
					role: "doctor",
					isActive: true,
					yandexCalendarId: "ya-cal-doctor-a",
					yandexCalendarToken: {
						oauthToken: "ya-access-secret-value-1111",
						refreshToken: SECRET_YANDEX_REFRESH,
						expires_at: "2024-01-01T00:00:00.000Z",
						tokenVersion: 1,
					},
				},
				{
					id: OWNER_B_ID,
					organizationId: ORG_B_ID,
					fullName: "Владелец Б",
					email: "owner-b-z16@test.local",
					role: "owner",
					isActive: true,
				},
			]);

			// Намеренно кладём stale-строку "synced" в БД, чтобы проверить, что сервер НЕ врёт про "synced" при протухшем токене!
			await tx.insert(yandexCalendarSyncs).values({
				organizationId: ORG_A_ID,
				doctorId: DOCTOR_A_ID,
				yandexCalendarId: "ya-cal-doctor-a",
				syncStatus: "synced",
				lastSyncAt: new Date("2026-12-20T09:00:00.000Z"),
			});

			const ownerASess = await issueStaffSession({
				organizationId: ORG_A_ID,
				sessionId: randomUUID(),
				user: { id: OWNER_A_ID, fullName: "Владелец А", role: "owner" },
				tx,
			});
			ownerAToken = ownerASess.staffToken;

			const doctorASess = await issueStaffSession({
				organizationId: ORG_A_ID,
				sessionId: randomUUID(),
				user: { id: DOCTOR_A_ID, fullName: "Врач А", role: "doctor" },
				tx,
			});
			doctorAToken = doctorASess.staffToken;

			const ownerBSess = await issueStaffSession({
				organizationId: ORG_B_ID,
				sessionId: randomUUID(),
				user: { id: OWNER_B_ID, fullName: "Владелец Б", role: "owner" },
				tx,
			});
			ownerBToken = ownerBSess.staffToken;
		});

		app = await createIdempotentTenantTestApp();
		await registerCalendarSyncRoutes(app, {
			transport: {
				allowTestLoopback: true,
				timeoutMs: 600,
			},
		});
		await registerAggregatorsRouteEndpoints(app, {
			transport: {
				allowTestLoopback: true,
				timeoutMs: 600,
			},
		});
		await registerYandexCalendarRoutes(app);
		await app.ready();
	});

	after(async () => {
		if (app) await app.close();
		if (mockProviderServer) {
			await new Promise<void>((resolve) => mockProviderServer.close(() => resolve()));
		}
		await withSuperuserBypass(async (tx) => {
			await tx
				.delete(publicRouteIndex)
				.where(eq(publicRouteIndex.organizationId, ORG_A_ID));
			await tx
				.delete(publicRouteIndex)
				.where(eq(publicRouteIndex.organizationId, ORG_B_ID));
		});
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
	});

	test("1. Pure integrationAuthHealth: проверяет expiry по серверному времени, 401/403/invalid_grant и маскирует секреты", () => {
		assert.equal(isTokenExpiredAt("2025-01-01T00:00:00.000Z", Date.parse("2026-01-01T00:00:00.000Z")), true);
		assert.equal(isTokenExpiredAt("2027-01-01T00:00:00.000Z", Date.parse("2026-01-01T00:00:00.000Z")), false);
		assert.equal(parseTokenExpiryIso({ expires_at: "2026-05-01T10:00:00Z" }), "2026-05-01T10:00:00.000Z");

		assert.equal(isProviderAuthFailure(401, ""), true);
		assert.equal(isProviderAuthFailure(403, ""), true);
		assert.equal(isProviderAuthFailure(400, '{"error":"invalid_grant"}'), true);
		assert.equal(isProviderAuthFailure(503, "Service Unavailable"), false);

		assert.equal(maskIntegrationSecret("super-secret-value-1234"), "••••1234");
		assert.equal(maskIntegrationSecret("short"), "••••");
		assert.equal(maskIntegrationSecret(""), null);

		const evaluated = evaluateStoredIntegrationHealth({
			isConfigured: true,
			hasCredential: true,
			tokenExpiresAt: "2025-01-01T00:00:00.000Z",
			lastAuthStatus: "connected",
			integrationName: "Яндекс Календарь",
			clinicTimezone: "Asia/Yekaterinburg",
			nowMs: Date.parse("2026-01-01T00:00:00.000Z"),
		});
		assert.equal(evaluated.connectionStatus, "expired");
		assert.equal(evaluated.needsReauth, true);
		assert.equal(evaluated.isExpired, true);
		assert.equal(evaluated.retryable, false);
		assert.equal(evaluated.statusMessageRu.includes("invalid_grant"), false);
		assert.equal(evaluated.statusMessageRu.includes("OAuth"), false);
	});

	test("2. Yandex Calendar: истёкший токен в БД -> GET возвращает expired/needsReauth (НЕ synced), POST /sync -> 401, 0 утечек refresh_token", async () => {
		const listRes = await app.inject({
			method: "GET",
			url: "/api/integrations/yandex-calendar-syncs",
			headers: { authorization: `Bearer ${ownerAToken}` },
		});
		assert.equal(listRes.statusCode, 200);
		assert.equal(listRes.body.includes(SECRET_YANDEX_REFRESH), false, "refresh_token не должен утечь в JSON");
		assert.equal(listRes.body.includes("ya-access-secret-value-1111"), false, "access_token не должен утечь в JSON");

		const rows = listRes.json() as Array<Record<string, unknown>>;
		assert.equal(rows.length, 1);
		assert.equal(rows[0]?.syncStatus, "expired");
		assert.equal(rows[0]?.connectionStatus, "expired");
		assert.equal(rows[0]?.needsReauth, true);

		const syncRes = await app.inject({
			method: "POST",
			url: "/api/integrations/yandex-calendar/sync",
			headers: {
				authorization: `Bearer ${doctorAToken}`,
				"idempotency-key": randomUUID(),
			},
			payload: {},
		});
		assert.equal(syncRes.statusCode, 401);
		const syncBody = syncRes.json();
		assert.equal(syncBody.needsReauth, true);
		assert.equal(syncBody.status, "expired");
		assert.equal(String(syncBody.message).includes("invalid_grant"), false);

		// GET /auth without YANDEX_CALENDAR_CLIENT_ID must return 501 (never fake client_id=dente_crm)
		const prevClientId = process.env.YANDEX_CALENDAR_CLIENT_ID;
		delete process.env.YANDEX_CALENDAR_CLIENT_ID;
		try {
			const authRes = await app.inject({
				method: "GET",
				url: "/api/integrations/yandex-calendar/auth",
				headers: { authorization: `Bearer ${doctorAToken}` },
			});
			assert.equal(authRes.statusCode, 501);
			assert.equal(authRes.body.includes("dente_crm"), false);
			assert.equal(authRes.json().icsFeedAvailable, true);
		} finally {
			if (prevClientId !== undefined) process.env.YANDEX_CALENDAR_CLIENT_ID = prevClientId;
		}
	});

	test("2b. Yandex Calendar POST /sync with valid token shape returns honest 501 not_configured + .ics URL (never fake synced)", async () => {
		const saveValidRes = await app.inject({
			method: "POST",
			url: "/api/integrations/yandex-calendar/settings",
			headers: {
				authorization: `Bearer ${doctorAToken}`,
				"idempotency-key": randomUUID(),
			},
			payload: {
				yandexCalendarId: "ya-cal-doctor-a",
				yandexCalendarToken: {
					oauthToken: "ya-valid-shape-token-2222",
					expires_at: "2030-01-01T00:00:00.000Z",
				},
			},
		});
		assert.equal(saveValidRes.statusCode, 200);

		const syncRes = await app.inject({
			method: "POST",
			url: "/api/integrations/yandex-calendar/sync",
			headers: {
				authorization: `Bearer ${doctorAToken}`,
				"idempotency-key": randomUUID(),
			},
			payload: {},
		});
		assert.equal(syncRes.statusCode, 501);
		const body = syncRes.json();
		assert.equal(body.status, "not_configured");
		assert.equal(body.connected, false);
		assert.match(String(body.icsFeedUrl), /^\/api\/schedule\/ical\/doctor\/.+\.ics$/);
	});

	test("3. CalDAV calendar-sync: истёкший tokenExpiresAt, живой 401, сетевой timeout и маскировка секрета", async () => {
		// 3A. Сохраняем конфиг с истёкшим сроком токена
		const saveExpiredRes = await app.inject({
			method: "POST",
			url: "/api/integrations/calendar-sync/config",
			headers: {
				authorization: `Bearer ${ownerAToken}`,
				"idempotency-key": randomUUID(),
			},
			payload: {
				doctorUserId: DOCTOR_A_ID,
				provider: "google_caldav",
				calendarUrl: `${mockProviderBaseUrl}/caldav/doctor-a/`,
				username: "doctor-a@test.local",
				passwordOrToken: SECRET_CALDAV_TOKEN,
				tokenExpiresAt: "2024-06-01T00:00:00.000Z",
				syncEnabled: true,
			},
		});
		assert.equal(saveExpiredRes.statusCode, 200, `Expected 200, got ${saveExpiredRes.statusCode}: ${saveExpiredRes.body}`);
		assert.equal(saveExpiredRes.body.includes(SECRET_CALDAV_TOKEN), false, "Сырой токен не должен возвращаться");

		const getExpiredRes = await app.inject({
			method: "GET",
			url: `/api/integrations/calendar-sync/config?doctorUserId=${DOCTOR_A_ID}`,
			headers: { authorization: `Bearer ${ownerAToken}` },
		});
		assert.equal(getExpiredRes.statusCode, 200);
		assert.equal(getExpiredRes.body.includes(SECRET_CALDAV_TOKEN), false);
		const getExpiredBody = getExpiredRes.json();
		assert.equal(getExpiredBody.hasCredential, true);
		assert.equal(getExpiredBody.credentialMasked, "••••7654");
		assert.equal(getExpiredBody.connectionStatus, "expired");
		assert.equal(getExpiredBody.needsReauth, true);

		const probeExpiredRes = await app.inject({
			method: "POST",
			url: "/api/integrations/calendar-sync/probe",
			headers: {
				authorization: `Bearer ${ownerAToken}`,
				"idempotency-key": randomUUID(),
			},
			payload: { doctorUserId: DOCTOR_A_ID },
		});
		assert.equal(probeExpiredRes.statusCode, 200);
		assert.equal(probeExpiredRes.json().ok, false);
		assert.equal(probeExpiredRes.json().status, "expired");
		assert.equal(probeExpiredRes.json().needsReauth, true);
		assert.equal(probeExpiredRes.json().retryable, false);

		// 3B. Обновляем токен на неистёкший, но провайдер отвечает 401 -> reauth_required
		const saveFreshRes = await app.inject({
			method: "POST",
			url: "/api/integrations/calendar-sync/config",
			headers: {
				authorization: `Bearer ${ownerAToken}`,
				"idempotency-key": randomUUID(),
			},
			payload: {
				doctorUserId: DOCTOR_A_ID,
				provider: "google_caldav",
				calendarUrl: `${mockProviderBaseUrl}/caldav/doctor-a/`,
				username: "doctor-a@test.local",
				passwordOrToken: SECRET_CALDAV_TOKEN,
				tokenExpiresAt: "2030-01-01T00:00:00.000Z",
				syncEnabled: true,
			},
		});
		assert.equal(saveFreshRes.statusCode, 200);

		mockProviderMode = "401";
		const probe401Res = await app.inject({
			method: "POST",
			url: "/api/integrations/calendar-sync/probe",
			headers: {
				authorization: `Bearer ${ownerAToken}`,
				"idempotency-key": randomUUID(),
			},
			payload: { doctorUserId: DOCTOR_A_ID },
		});
		assert.equal(probe401Res.statusCode, 200);
		assert.equal(probe401Res.json().ok, false);
		assert.equal(probe401Res.json().status, "reauth_required");
		assert.equal(probe401Res.json().needsReauth, true);
		assert.equal(probe401Res.json().retryable, false);

		// 3C. Таймаут внешнего сервера -> network_error (retryable: true, needsReauth: false)
		mockProviderMode = "timeout";
		const probeTimeoutRes = await app.inject({
			method: "POST",
			url: "/api/integrations/calendar-sync/probe",
			headers: {
				authorization: `Bearer ${ownerAToken}`,
				"idempotency-key": randomUUID(),
			},
			payload: { doctorUserId: DOCTOR_A_ID },
		});
		assert.equal(probeTimeoutRes.statusCode, 200);
		assert.equal(probeTimeoutRes.json().ok, false);
		assert.equal(probeTimeoutRes.json().status, "network_error");
		assert.equal(probeTimeoutRes.json().needsReauth, false);
		assert.equal(probeTimeoutRes.json().retryable, true);
		mockProviderMode = "ok";
	});

	test("4. Aggregators: reject client allowTestLoopback (400 .strict()), истёкший токен, invalid_grant 400/401, таймаут и нулевая утечка apiToken/webhookSecret", async () => {
		const rejectedLoopbackRes = await app.inject({
			method: "PUT",
			url: "/api/integrations/aggregators/settings",
			headers: {
				authorization: `Bearer ${ownerAToken}`,
				"idempotency-key": randomUUID(),
			},
			payload: {
				channel: "sberhealth",
				isEnabled: true,
				clinicExternalId: "sber-z16-rejected",
				healthProbeUrl: `${mockProviderBaseUrl}/agg/sber/health`,
				apiToken: SECRET_AGGR_API_TOKEN,
				webhookSecret: SECRET_AGGR_WEBHOOK,
				tokenExpiresAt: "2030-01-01T00:00:00.000Z",
				allowTestLoopback: true,
			},
		});
		assert.equal(rejectedLoopbackRes.statusCode, 400, rejectedLoopbackRes.body);

		const beforeSaveList = await app.inject({
			method: "GET",
			url: "/api/integrations/aggregators/settings",
			headers: { authorization: `Bearer ${ownerAToken}` },
		});
		assert.equal(beforeSaveList.statusCode, 200);
		const sberBeforeSave = (beforeSaveList.json().channels as Array<Record<string, unknown>>).find(
			(c) => c.channel === "sberhealth",
		);
		assert.equal(sberBeforeSave?.hasApiToken, false);
		assert.equal(sberBeforeSave?.clinicExternalId, "");

		const saveRes = await app.inject({
			method: "PUT",
			url: "/api/integrations/aggregators/settings",
			headers: {
				authorization: `Bearer ${ownerAToken}`,
				"idempotency-key": randomUUID(),
			},
			payload: {
				channel: "sberhealth",
				isEnabled: true,
				clinicExternalId: "sber-z16-clinic-a",
				healthProbeUrl: `${mockProviderBaseUrl}/agg/sber/health`,
				apiToken: SECRET_AGGR_API_TOKEN,
				webhookSecret: SECRET_AGGR_WEBHOOK,
				tokenExpiresAt: "2030-01-01T00:00:00.000Z",
			},
		});
		assert.equal(saveRes.statusCode, 200, saveRes.body);
		assert.equal(saveRes.body.includes(SECRET_AGGR_API_TOKEN), false);
		assert.equal(saveRes.body.includes(SECRET_AGGR_WEBHOOK), false);

		// Клиентский allowTestLoopback в health-probe также обязан отклоняться схемой .strict() (400)
		const rejectedProbeRes = await app.inject({
			method: "POST",
			url: "/api/integrations/aggregators/sberhealth/health-probe",
			headers: {
				authorization: `Bearer ${ownerAToken}`,
				"idempotency-key": randomUUID(),
			},
			payload: { allowTestLoopback: true },
		});
		assert.equal(rejectedProbeRes.statusCode, 400, rejectedProbeRes.body);

		// Живой invalid_grant от площадки -> reauth_required + сохраняется в настройках
		mockProviderMode = "invalid_grant";
		const probeInvalidGrant = await app.inject({
			method: "POST",
			url: "/api/integrations/aggregators/sberhealth/health-probe",
			headers: {
				authorization: `Bearer ${ownerAToken}`,
				"idempotency-key": randomUUID(),
			},
			payload: {},
		});
		assert.equal(probeInvalidGrant.statusCode, 200);
		const probeBody = probeInvalidGrant.json();
		assert.equal(probeBody.ok, false);
		assert.equal(probeBody.connectionStatus, "reauth_required");
		assert.equal(probeBody.needsReauth, true);
		assert.equal(probeBody.retryable, false);
		assert.equal(String(probeBody.humanMessageRu).includes("invalid_grant"), false);

		// GET /settings честно показывает reauth_required и только маскированные хвосты секретов
		const listRes = await app.inject({
			method: "GET",
			url: "/api/integrations/aggregators/settings",
			headers: { authorization: `Bearer ${ownerAToken}` },
		});
		assert.equal(listRes.statusCode, 200);
		assert.equal(listRes.body.includes(SECRET_AGGR_API_TOKEN), false);
		assert.equal(listRes.body.includes(SECRET_AGGR_WEBHOOK), false);
		const channels = listRes.json().channels as Array<Record<string, unknown>>;
		const sber = channels.find((c) => c.channel === "sberhealth");
		assert.ok(sber);
		assert.equal(sber.connectionStatus, "reauth_required");
		assert.equal(sber.needsReauth, true);
		assert.equal(sber.apiTokenMasked, "••••4433");
		assert.equal(sber.webhookSecretMasked, "••••2233");

		// Таймаут агрегатора -> network_error (retryable: true, needsReauth: false)
		mockProviderMode = "timeout";
		const probeTimeout = await app.inject({
			method: "POST",
			url: "/api/integrations/aggregators/sberhealth/health-probe",
			headers: {
				authorization: `Bearer ${ownerAToken}`,
				"idempotency-key": randomUUID(),
			},
			payload: {},
		});
		assert.equal(probeTimeout.statusCode, 200);
		assert.equal(probeTimeout.json().ok, false);
		assert.equal(probeTimeout.json().connectionStatus, "network_error");
		assert.equal(probeTimeout.json().needsReauth, false);
		assert.equal(probeTimeout.json().retryable, true);
		mockProviderMode = "ok";
	});

	test("5. BOLA / Кросс-тенантная изоляция: чужой врач -> 403, чужая клиника Б не видит токены и конфиги клиники А", async () => {
		// Врач А не может читать календарь Владельца А -> 403
		const doctorCrossUserRes = await app.inject({
			method: "GET",
			url: `/api/integrations/calendar-sync/config?doctorUserId=${OWNER_A_ID}`,
			headers: { authorization: `Bearer ${doctorAToken}` },
		});
		assert.equal(doctorCrossUserRes.statusCode, 403);

		// Клиника Б (другой tenant) запрашивает конфиг врача из клиники А -> 0 данных и 0 секретов клиники А
		const crossTenantCalRes = await app.inject({
			method: "GET",
			url: `/api/integrations/calendar-sync/config?doctorUserId=${DOCTOR_A_ID}`,
			headers: { authorization: `Bearer ${ownerBToken}` },
		});
		assert.equal(crossTenantCalRes.statusCode, 200);
		assert.equal(crossTenantCalRes.json().hasCredential, false);
		assert.equal(crossTenantCalRes.json().config.calendarUrl, "");
		assert.equal(crossTenantCalRes.body.includes(SECRET_CALDAV_TOKEN), false);

		// Клиника Б не видит настройки агрегаторов и синки Яндекса клиники А
		const crossTenantYandex = await app.inject({
			method: "GET",
			url: "/api/integrations/yandex-calendar-syncs",
			headers: { authorization: `Bearer ${ownerBToken}` },
		});
		assert.equal(crossTenantYandex.statusCode, 200);
		assert.deepEqual(crossTenantYandex.json(), []);

		const crossTenantAggr = await app.inject({
			method: "GET",
			url: "/api/integrations/aggregators/settings",
			headers: { authorization: `Bearer ${ownerBToken}` },
		});
		assert.equal(crossTenantAggr.statusCode, 200);
		const bSber = (crossTenantAggr.json().channels as Array<Record<string, unknown>>).find(
			(c) => c.channel === "sberhealth",
		);
		assert.equal(bSber?.hasApiToken, false);
		assert.equal(bSber?.clinicExternalId, "");
	});
});
