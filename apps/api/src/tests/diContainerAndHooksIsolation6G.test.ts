import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { SbpNotConfiguredError } from "@dental/shared";
import { z } from "zod";
import {
	attachApiContainerToFastify,
	createApiContainer,
	createDenteApiContainer,
	type DenteApiContainer,
	getApiContainerForFastify,
	type SystemClock,
} from "../di/index.js";
import { defaultCrptTransport } from "../services/daemons/mdlpOutboxDaemon.js";
import {
	createDirectStorageSignature,
	getDirectStorageSecret,
} from "../services/labScanDirectUpload.js";
import { assertSafeOutboundWebhookUrl, WebhookSsrfError } from "../services/openPlatform/ssrfGuard.js";
import { createDenteApiApp, executeGracefulShutdown } from "../server.js";
import { registerFiscalReceiptRoutes } from "../routes/fiscal/receiptRoutes/index.js";
import {
	generateLabGuestPortalToken,
	getLabPortalSecret,
	validateLabGuestPortalToken,
} from "../routes/lab/portalModules/labPortalTokenSecurity.js";
import { registerOmnichannelBotRoutes } from "../routes/omnichannelBots/index.js";
import { telephonyRoutes } from "../routes/telephony/index.js";
import {
	extractPortalPatientFromRawToken,
	PORTAL_TOKEN_KIND,
	portalRoutes,
} from "../routes/portal/index.js";
import { resolveSberReturnUrl } from "../routes/sberbankRoutes/sberbankUtils.js";
import { generateSbpDynamicQrAsyncService } from "../routes/sbp/sbpQrService.js";
import { locateSbpWebhookContext } from "../routes/sbp/sbpWebhookContext.js";
import { requireSettingsAccess } from "../routes/settings/settingsHelpers/settingsGuards.js";
import { registerTelegramRoutes } from "../routes/telegram/index.js";
import { authTokenSecret } from "../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../security/identity.js";
import { deletePublicRouteIndex, upsertPublicRouteIndex } from "../security/publicRouteIndex.js";
import { signToken } from "../utils/cryptoHelper.js";
import { db } from "../db/client.js";
import { organizations, users } from "../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const ORG_A = fixtureUuid("diContainerAndHooksIsolation6G", 1);
const ORG_B = fixtureUuid("diContainerAndHooksIsolation6G", 2);
const USER_A = fixtureUuid("diContainerAndHooksIsolation6G", 3);
const PATIENT_A = fixtureUuid("diContainerAndHooksIsolation6G", 4);

function createFakeClock(fixedIso: string): SystemClock {
	const fixedMs = Date.parse(fixedIso);
	return {
		now: () => new Date(fixedMs),
		nowMs: () => fixedMs,
	};
}

function makeClinicToken(organizationId: string): string {
	return signToken({ organizationId }, authTokenSecret(), 3600);
}

function makeStaffToken(organizationId: string, userId: string, role = "doctor"): string {
	return signToken(
		{ organizationId, userId, role, fullName: "Тест Врач" },
		authTokenSecret(),
		3600,
	);
}

describe("DI Container (H-69 / W68) & Fastify Plugin Hook Isolation 6G", () => {
	const appsToClose: FastifyInstance[] = [];

	after(async () => {
		await Promise.allSettled(appsToClose.map((app) => app.close()));
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	async function seedOwnerSessionUser(orgId: string, userId: string): Promise<void> {
		await purgeFixtureOrganizations([orgId]);
		await withFixtureTenant(orgId, async () => {
			await db
				.insert(organizations)
				.values({
					id: orgId,
					name: "DI Container Test Clinic",
				})
				.onConflictDoNothing();
			await db
				.insert(users)
				.values({
					id: userId,
					organizationId: orgId,
					fullName: "Владелец Тест DI",
					role: "owner",
					isActive: true,
				})
				.onConflictDoNothing();
		});
	}

	it("1. createApiContainer(overrides) isolates allowSyntheticDemoIds, clock, kktPrinter, aiGateway, dadataAddressClient without NODE_ENV hacks", async () => {
		const fixedClock = createFakeClock("2026-12-16T10:00:00.000Z");
		const pingCalls: Array<{ host: string; port: number; timeoutMs?: number | undefined }> = [];
		const aiCalls: Array<{ system?: string | undefined; prompt: string }> = [];
		const dadataCalls: string[] = [];

		const strictContainer = createApiContainer({
			allowSyntheticDemoIds: false,
			clock: fixedClock,
			kktPrinter: {
				checkDeviceStatus: async () => ({
					online: true,
					paperOk: true,
					coverClosed: true,
					fnPresent: true,
					fnFiscalized: true,
					modelName: "ATOL-DI-TEST",
					fnSerial: "999900000001",
					kktSerialNumber: "001000000001",
					lastCheckAt: fixedClock.now().toISOString(),
					latencyMs: 7,
				}),
				pingSocket: async (host, port, timeoutMs) => {
					pingCalls.push({ host, port, timeoutMs });
					return { reachable: true, latencyMs: 5 };
				},
				printFiscalReceipt: async () => ({
					success: true,
					receiptIssuedAt: fixedClock.now().toISOString(),
					status: "printed",
				}),
				openShift: async () => ({
					success: true,
					status: "opened",
					issuedAt: fixedClock.now().toISOString(),
				}),
				closeShift: async () => ({
					success: true,
					status: "closed",
					issuedAt: fixedClock.now().toISOString(),
				}),
				printXReport: async () => ({
					success: true,
					status: "printed",
					issuedAt: fixedClock.now().toISOString(),
				}),
			},
			aiGateway: {
				generateStructuredJson: async <T>(
					schema: z.ZodType<T>,
					messages: Array<{ role: string; content: string }>,
					options?: { system?: string | undefined },
				) => {
					aiCalls.push({ system: options?.system, prompt: messages[0]?.content ?? "" });
					const data = schema.parse({ verdict: "ok" });
					return { data, rawText: JSON.stringify(data) };
				},
			},
			dadataAddressClient: {
				findPartyByInn: async (inn) => {
					dadataCalls.push(`inn:${inn}`);
					return { ok: true, statusCode: 200, suggestions: [{ value: "ООО Стоматология" }] };
				},
				suggestAddress: async (query) => {
					dadataCalls.push(`addr:${query}`);
					return { ok: true, statusCode: 200, suggestions: [{ value: "г Москва, ул Тверская, д 1" }] };
				},
			},
		});

		assert.equal(strictContainer.security.allowSyntheticDemoIds, false);
		assert.equal(strictContainer.policies.allowEphemeralLabPortalSecret, false);
		assert.equal(strictContainer.policies.allowSberLocalhostReturnUrl, false);
		assert.equal(strictContainer.policies.allowUnconfiguredSbpQrFallback, false);
		assert.equal(strictContainer.policies.allowSbpPayloadFallback, false);
		assert.equal(strictContainer.policies.allowOmnichannelTestSimulation, false);
		assert.equal(strictContainer.policies.allowMissingTelegramWebhookSecret, false);
		assert.equal(strictContainer.policies.requireTelephonySmsTimestamp, true);
		assert.equal(strictContainer.clock.nowMs(), Date.parse("2026-12-16T10:00:00.000Z"));

		const kktStatus = await strictContainer.infra.kktPrinter.checkDeviceStatus();
		assert.equal(kktStatus.modelName, "ATOL-DI-TEST");
		assert.equal(kktStatus.lastCheckAt, "2026-12-16T10:00:00.000Z");

		const pingRes = await strictContainer.infra.kktPrinter.pingSocket("192.168.1.44", 5555, 1200);
		assert.equal(pingRes.reachable, true);
		assert.deepEqual(pingCalls, [{ host: "192.168.1.44", port: 5555, timeoutMs: 1200 }]);

		const aiRes = await strictContainer.infra.aiGateway.generateStructuredJson(
			z.object({ verdict: z.string() }),
			[{ role: "user", content: "check" }],
			{ system: "clinical" },
		);
		assert.equal(aiRes.data.verdict, "ok");
		assert.deepEqual(aiCalls, [{ system: "clinical", prompt: "check" }]);

		const addrRes = await strictContainer.infra.dadataAddressClient.suggestAddress("Тверская 1");
		assert.equal(addrRes.ok, true);
		assert.equal(addrRes.suggestions[0]?.value, "г Москва, ул Тверская, д 1");
		assert.deepEqual(dadataCalls, ["addr:Тверская 1"]);

		let disposedOrder: string[] = [];
		strictContainer.registerDisposer(() => {
			disposedOrder.push("first");
		});
		strictContainer.registerDisposer(() => {
			disposedOrder.push("second");
		});
		await strictContainer.dispose();
		await strictContainer.dispose(); // idempotent
		assert.deepEqual(disposedOrder, ["second", "first"]);
	});

	it("2. Fiscal KKT routes resolve kktPrinter and allowLoopbackKkt strictly from DI container", async () => {
		await seedOwnerSessionUser(ORG_A, USER_A);
		const fakeClock = createFakeClock("2026-12-16T11:30:00.000Z");
		const pinged: string[] = [];

		const container = createApiContainer({
			allowSyntheticDemoIds: false,
			policies: { allowLoopbackKkt: false },
			clock: fakeClock,
			security: {
				verifyActiveStaffSession: async () => true,
			},
			kktPrinter: {
				checkDeviceStatus: async () => ({
					online: true,
					paperOk: true,
					coverClosed: true,
					fnPresent: true,
					fnFiscalized: true,
					modelName: "DI-FAKE-KKT",
					fnSerial: "111122223333",
					kktSerialNumber: "444455556666",
					lastCheckAt: fakeClock.now().toISOString(),
					latencyMs: 3,
				}),
				pingSocket: async (host, port) => {
					pinged.push(`${host}:${port}`);
					return { reachable: true, latencyMs: 4 };
				},
				printFiscalReceipt: async () => ({
					success: true,
					receiptIssuedAt: fakeClock.now().toISOString(),
					status: "printed",
				}),
				openShift: async () => ({
					success: true,
					status: "opened",
					issuedAt: fakeClock.now().toISOString(),
				}),
				closeShift: async () => ({
					success: true,
					status: "closed",
					issuedAt: fakeClock.now().toISOString(),
				}),
				printXReport: async () => ({
					success: true,
					status: "printed",
					issuedAt: fakeClock.now().toISOString(),
				}),
			},
		});

		const app = createTenantTestApp();
		appsToClose.push(app);
		await app.register(registerFiscalReceiptRoutes, { container });
		await app.ready();

		const clinicToken = makeClinicToken(ORG_A);
		const staffToken = makeStaffToken(ORG_A, USER_A, "owner");

		const statusRes = await app.inject({
			method: "GET",
			url: "/api/fiscal/devices/status",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
			},
		});
		assert.equal(statusRes.statusCode, 200);
		assert.equal(statusRes.json().status.modelName, "DI-FAKE-KKT");

		// Loopback blocked via DI policy (even though NODE_ENV=test)
		const blockedPing = await app.inject({
			method: "POST",
			url: "/api/fiscal/devices/test-connection",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
			},
			payload: { host: "127.0.0.1", port: 5555, timeoutMs: 500 },
		});
		assert.equal(blockedPing.statusCode, 400);
		assert.equal(blockedPing.json().error, "InvalidKktTarget");
		assert.equal(pinged.length, 0);

		// Private LAN allowed and routed through DI kktPrinter
		const lanPing = await app.inject({
			method: "POST",
			url: "/api/fiscal/devices/test-connection",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
			},
			payload: { host: "192.168.1.150", port: 5555, timeoutMs: 500 },
		});
		assert.equal(lanPing.statusCode, 200);
		assert.equal(lanPing.json().success, true);
		assert.deepEqual(pinged, ["192.168.1.150:5555"]);
	});

	it("3. SBP QR, SBP Webhook Context & Sberbank returnUrl respect DI options without NODE_ENV mutation", async () => {
		const fixedClock = createFakeClock("2026-12-16T12:00:00.000Z");

		// Strictly disabled unconfigured fallback -> SbpNotConfiguredError even in test runner
		await assert.rejects(
			() =>
				generateSbpDynamicQrAsyncService(
					{
						operationId: "OP-DI-1",
						bankMemberId: "100000000111",
						amountKopecks: 150000,
						currency: "RUB",
						ttlSeconds: 600,
						merchantName: "DENTE CLINIC",
						merchantCity: "MOSCOW",
						mcc: "8021",
					},
					{ allowUnconfiguredFallback: false, clock: fixedClock },
				),
			(err: unknown) => err instanceof SbpNotConfiguredError,
		);

		// Explicitly enabled via DI -> deterministic expiresAt from injected clock
		const qr = await generateSbpDynamicQrAsyncService(
			{
				operationId: "OP-DI-2",
				bankMemberId: "100000000111",
				amountKopecks: 150000,
				currency: "RUB",
				ttlSeconds: 600,
				merchantName: "DENTE CLINIC",
				merchantCity: "MOSCOW",
				mcc: "8021",
			},
			{ allowUnconfiguredFallback: true, clock: fixedClock },
		);
		assert.equal(qr.success, true);
		assert.equal(qr.expiresAt, "2026-12-16T12:10:00.000Z");

		// SBP payload fallback blocked via DI
		const ctxBlocked = await locateSbpWebhookContext(
			"NON-EXISTENT-OP-DI",
			{ organizationId: ORG_A, patientId: PATIENT_A },
			{ allowPayloadFallback: false },
		);
		assert.equal(ctxBlocked, null);

		// Sberbank returnUrl localhost fallback controlled by DI
		const prevAppUrl = process.env.APP_URL;
		const prevPublicWeb = process.env.PUBLIC_WEB_URL;
		const prevFrontendUrl = process.env.FRONTEND_URL;
		try {
			delete process.env.APP_URL;
			delete process.env.PUBLIC_WEB_URL;
			delete process.env.FRONTEND_URL;

			assert.equal(resolveSberReturnUrl(undefined, { allowLocalhostFallback: false }), null);
			assert.equal(
				resolveSberReturnUrl(undefined, { allowLocalhostFallback: true }),
				"http://localhost:3000/cabinet",
			);
			assert.equal(
				resolveSberReturnUrl(undefined, {
					allowLocalhostFallback: false,
					configuredBaseUrl: "https://clinic.example.ru/",
				}),
				"https://clinic.example.ru/cabinet",
			);
		} finally {
			if (prevAppUrl !== undefined) process.env.APP_URL = prevAppUrl;
			if (prevPublicWeb !== undefined) process.env.PUBLIC_WEB_URL = prevPublicWeb;
			if (prevFrontendUrl !== undefined) process.env.FRONTEND_URL = prevFrontendUrl;
		}
	});

	it("4. Lab Portal Token Security isolates per-container ephemeral secrets and obeys DI clock", () => {
		const prevLab = process.env.LAB_PORTAL_SECRET;
		const prevAuthToken = process.env.AUTH_TOKEN_SECRET;
		const prevJwt = process.env.JWT_SECRET;
		const prevAuth = process.env.AUTH_SECRET;
		try {
			delete process.env.LAB_PORTAL_SECRET;
			delete process.env.AUTH_TOKEN_SECRET;
			delete process.env.JWT_SECRET;
			delete process.env.AUTH_SECRET;

			assert.throws(
				() => getLabPortalSecret({ allowEphemeralSecret: false }),
				/FATAL_SECURITY_ERROR: LAB_PORTAL_SECRET/,
			);

			const c1 = createApiContainer({ policies: { allowEphemeralLabPortalSecret: true } });
			const c2 = createApiContainer({ policies: { allowEphemeralLabPortalSecret: true } });

			const tokenFromC1 = generateLabGuestPortalToken("order-1", ORG_A, {
				allowEphemeralSecret: c1.policies.allowEphemeralLabPortalSecret,
				ephemeralSecretCache: c1.state.labPortalEphemeralSecret,
			});

			const validInC1 = validateLabGuestPortalToken(tokenFromC1, null, {
				allowEphemeralSecret: c1.policies.allowEphemeralLabPortalSecret,
				ephemeralSecretCache: c1.state.labPortalEphemeralSecret,
			});
			assert.equal(validInC1.valid, true);

			// Container 2 has an independent ephemeral secret slot and MUST reject C1 token
			const invalidInC2 = validateLabGuestPortalToken(tokenFromC1, null, {
				allowEphemeralSecret: c2.policies.allowEphemeralLabPortalSecret,
				ephemeralSecretCache: c2.state.labPortalEphemeralSecret,
			});
			assert.equal(invalidInC2.valid, false);
			assert.equal(invalidInC2.reason, "InvalidSignature");

			// Legacy UUID token expiration respects injected clock
			const futureClock = createFakeClock("2027-06-01T00:00:00.000Z");
			const expiredLegacy = validateLabGuestPortalToken(
				"11111111-1111-4111-8111-111111111111",
				"2026-01-01T00:00:00.000Z",
				{ clock: futureClock },
			);
			assert.equal(expiredLegacy.valid, false);
			assert.equal(expiredLegacy.expired, true);
			assert.equal(expiredLegacy.reason, "OrderExpired");
		} finally {
			if (prevLab !== undefined) process.env.LAB_PORTAL_SECRET = prevLab;
			else delete process.env.LAB_PORTAL_SECRET;
			if (prevAuthToken !== undefined) process.env.AUTH_TOKEN_SECRET = prevAuthToken;
			else delete process.env.AUTH_TOKEN_SECRET;
			if (prevJwt !== undefined) process.env.JWT_SECRET = prevJwt;
			else delete process.env.JWT_SECRET;
			if (prevAuth !== undefined) process.env.AUTH_SECRET = prevAuth;
			else delete process.env.AUTH_SECRET;
		}
	});

	it("5. OmnichannelBots, Telegram Webhook & Settings Guards obey DI flags without NODE_ENV", async () => {
		// (a) OmnichannelBots /api/bots/test-incoming requires staffToken (B452: 401 StaffAuthRequired)
		// and is forbidden for non-demo org when allowSyntheticDemoIds: false (403 Forbidden)
		await seedOwnerSessionUser(ORG_A, USER_A);
		const strictContainer = createApiContainer({
			allowSyntheticDemoIds: false,
			policies: {
				allowMissingTelegramWebhookSecret: false,
				allowUnguardedSettingsMutations: false,
			},
			security: {
				verifyActiveStaffSession: async () => false,
			},
		});

		const omniApp = createTenantTestApp();
		appsToClose.push(omniApp);
		await omniApp.register(registerOmnichannelBotRoutes, { container: strictContainer });
		await omniApp.ready();

		const bareSimRes = await omniApp.inject({
			method: "POST",
			url: "/api/bots/test-incoming",
			headers: { [CLINIC_TOKEN_HEADER]: makeClinicToken(ORG_A) },
			payload: { channel: "telegram", senderId: "u1", text: "hi" },
		});
		assert.equal(bareSimRes.statusCode, 401);
		assert.equal(bareSimRes.json().error, "StaffAuthRequired");

		const strictBotsContainer = createApiContainer({
			allowSyntheticDemoIds: false,
			security: {
				verifyActiveStaffSession: async () => true,
			},
		});
		const omniStaffApp = createTenantTestApp();
		appsToClose.push(omniStaffApp);
		await omniStaffApp.register(registerOmnichannelBotRoutes, { container: strictBotsContainer });
		await omniStaffApp.ready();

		const simRes = await omniStaffApp.inject({
			method: "POST",
			url: "/api/bots/test-incoming",
			headers: {
				[CLINIC_TOKEN_HEADER]: makeClinicToken(ORG_A),
				[STAFF_TOKEN_HEADER]: makeStaffToken(ORG_A, USER_A, "owner"),
			},
			payload: { channel: "telegram", senderId: "u1", text: "hi" },
		});
		assert.equal(simRes.statusCode, 403);
		assert.equal(simRes.json().error, "Forbidden");

		// (b) Settings guard calls injected verifyActiveStaffSession and fails closed when false
		let capturedUserId: string | null = null;
		const settingsContainer = createApiContainer({
			security: {
				verifyActiveStaffSession: async (_req, reply, _orgId, userId) => {
					capturedUserId = userId;
					reply.code(401).send({ error: "SessionRevokedDiTest" });
					return false;
				},
			},
		});

		const settingsApp = Fastify({ logger: false });
		appsToClose.push(settingsApp);
		attachApiContainerToFastify(settingsApp, settingsContainer);
		settingsApp.get("/di-settings-probe", async (request, reply) => {
			const orgId = await requireSettingsAccess(request, reply);
			if (!orgId) return;
			return { orgId };
		});
		await settingsApp.ready();

		const probeRes = await settingsApp.inject({
			method: "GET",
			url: "/di-settings-probe",
			headers: {
				[CLINIC_TOKEN_HEADER]: makeClinicToken(ORG_A),
				[STAFF_TOKEN_HEADER]: makeStaffToken(ORG_A, USER_A, "owner"),
			},
		});
		assert.equal(probeRes.statusCode, 401);
		assert.equal(probeRes.json().error, "SessionRevokedDiTest");
		assert.equal(capturedUserId, USER_A);

		// (c) Telegram webhook requires secret when DI allowMissingTelegramWebhookSecret === false
		const prevTgSecret = process.env.DENTE_TELEGRAM_WEBHOOK_SECRET;
		try {
			delete process.env.DENTE_TELEGRAM_WEBHOOK_SECRET;
			const tgApp = createTenantTestApp();
			appsToClose.push(tgApp);
			await tgApp.register(registerTelegramRoutes, {
				container: strictContainer,
				allowMissingWebhookSecret: false,
				inMemoryFallback: true,
			});
			await tgApp.ready();

			const tgRes = await tgApp.inject({
				method: "POST",
				url: "/api/telegram/webhook",
				payload: { update_id: 1, message: { text: "/start" } },
			});
			assert.equal(tgRes.statusCode, 503);
			assert.equal(tgRes.json().error, "TelegramWebhookSecretRequired");
		} finally {
			if (prevTgSecret !== undefined) process.env.DENTE_TELEGRAM_WEBHOOK_SECRET = prevTgSecret;
		}
	});

	it("6. Portal Auth cache isolation across two containers and clean dispose on app.close()", async () => {
		const prevPersistence = process.env.DENTAL_STATE_PERSISTENCE;
		process.env.DENTAL_STATE_PERSISTENCE = "off";
		try {
			const containerA = createApiContainer({
				policies: { allowPortalDeveloperLogFallback: true, statePersistenceOff: true },
			});
			const containerB = createApiContainer({
				policies: { allowPortalDeveloperLogFallback: true, statePersistenceOff: true },
			});

			const appA = createTenantTestApp();
			const appB = createTenantTestApp();
			appsToClose.push(appA, appB);
			await appA.register(portalRoutes, { prefix: "/api/portal", container: containerA });
			await appB.register(portalRoutes, { prefix: "/api/portal", container: containerB });
			await appA.ready();
			await appB.ready();

			const portalToken = signToken(
				{ sub: PATIENT_A, organizationId: ORG_A, kind: PORTAL_TOKEN_KIND, jti: "jti-di-1" },
				authTokenSecret(),
				3600,
			);

			// Logout on appA revokes token ONLY in containerA's cache store
			const logoutRes = await appA.inject({
				method: "POST",
				url: "/api/portal/auth/logout",
				headers: { authorization: `Bearer ${portalToken}` },
			});
			assert.equal(logoutRes.statusCode, 200);

			const authInA = await extractPortalPatientFromRawToken(
				portalToken,
				undefined,
				containerA.state.portalAuthCaches,
			);
			const authInB = await extractPortalPatientFromRawToken(
				portalToken,
				undefined,
				containerB.state.portalAuthCaches,
			);
			assert.equal(authInA, null, "Token revoked in containerA must be rejected in containerA");
			assert.deepEqual(authInB, {
				patientId: PATIENT_A,
				organizationId: ORG_A,
			});
		} finally {
			if (prevPersistence !== undefined) process.env.DENTAL_STATE_PERSISTENCE = prevPersistence;
			else delete process.env.DENTAL_STATE_PERSISTENCE;
		}
	});

	it("7. createDenteApiApp() wires container, encapsulates plugin hooks, and calls container.dispose() on close()", async () => {
		await seedOwnerSessionUser(ORG_A, USER_A);
		let disposed = false;
		const customContainer: DenteApiContainer = createApiContainer({
			allowSyntheticDemoIds: false,
			security: {
				verifyActiveStaffSession: async () => true,
			},
			kktPrinter: {
				checkDeviceStatus: async () => ({
					online: true,
					paperOk: true,
					coverClosed: true,
					fnPresent: true,
					fnFiscalized: true,
					modelName: "BOOT-APP-DI-KKT",
					fnSerial: "888877776666",
					kktSerialNumber: "555544443333",
					lastCheckAt: "2026-12-16T12:00:00.000Z",
					latencyMs: 2,
				}),
				pingSocket: async () => ({ reachable: true, latencyMs: 2 }),
				printFiscalReceipt: async () => ({
					success: true,
					receiptIssuedAt: "2026-12-16T12:00:00.000Z",
					status: "printed",
				}),
				openShift: async () => ({
					success: true,
					status: "opened",
					issuedAt: "2026-12-16T12:00:00.000Z",
				}),
				closeShift: async () => ({
					success: true,
					status: "closed",
					issuedAt: "2026-12-16T12:00:00.000Z",
				}),
				printXReport: async () => ({
					success: true,
					status: "printed",
					issuedAt: "2026-12-16T12:00:00.000Z",
				}),
			},
		});
		customContainer.registerDisposer(() => {
			disposed = true;
		});

		const app = await createDenteApiApp({
			startTelegramWorker: false,
			startCommunicationWorker: false,
			startMigrationWorker: false,
			startDaemonScheduler: false,
			startEgiszWorker: false,
			container: customContainer,
		});
		appsToClose.push(app);

		assert.equal(getApiContainerForFastify(app), customContainer);

		// Staff + Clinic token MUST NOT be blocked on health/fiscal by encapsulated max/whatsapp preHandlers
		const doctorClinic = makeClinicToken(ORG_A);
		const ownerStaff = makeStaffToken(ORG_A, USER_A, "owner");
		const kktRes = await app.inject({
			method: "GET",
			url: "/api/fiscal/devices/status",
			headers: {
				[CLINIC_TOKEN_HEADER]: doctorClinic,
				[STAFF_TOKEN_HEADER]: ownerStaff,
			},
		});
		assert.equal(kktRes.statusCode, 200);
		assert.equal(kktRes.json().status.modelName, "BOOT-APP-DI-KKT");

		// Bare clinicToken MUST be rejected with 401 StaffAuthRequired (B452)
		const bareSimRes = await app.inject({
			method: "POST",
			url: "/api/bots/test-incoming",
			headers: {
				[CLINIC_TOKEN_HEADER]: doctorClinic,
				"idempotency-key": "01940000-0000-7000-8000-000000000998",
			},
			payload: { channel: "telegram", senderId: "u2", text: "test" },
		});
		assert.equal(bareSimRes.statusCode, 401);
		assert.equal(bareSimRes.json().error, "StaffAuthRequired");

		// Omnichannel simulation blocked for non-demo org with staffToken via customContainer allowSyntheticDemoIds: false
		const simRes = await app.inject({
			method: "POST",
			url: "/api/bots/test-incoming",
			headers: {
				[CLINIC_TOKEN_HEADER]: doctorClinic,
				[STAFF_TOKEN_HEADER]: ownerStaff,
				"idempotency-key": "01940000-0000-7000-8000-000000000999",
			},
			payload: { channel: "telegram", senderId: "u2", text: "test" },
		});
		assert.equal(simRes.statusCode, 403);
		assert.equal(simRes.json().error, "Forbidden");

		await app.close();
		assert.equal(disposed, true, "app.close() must invoke container.dispose()");
	});

	it("8. Telephony SMS webhook enforces requireTimestamp and clock strictly via DI container", async () => {
		const TELEPHONY_ORG = fixtureUuid("diContainerTelephonySms", 1);
		const TELEPHONY_SECRET = "di-telephony-webhook-secret-123";
		const TELEPHONY_DID = "+74957778899";
		const TELEPHONY_DID_KEY = "4957778899";
		await deletePublicRouteIndex("clinic_phone", TELEPHONY_DID_KEY, TELEPHONY_ORG);
		await purgeFixtureOrganizations([TELEPHONY_ORG]);
		await withFixtureTenant(TELEPHONY_ORG, async () => {
			await db.insert(organizations).values({
				id: TELEPHONY_ORG,
				name: "DI Telephony Test Clinic",
				workspaceFeatureFlags: {
					telephonyWebhookSecret: TELEPHONY_SECRET,
				},
			});
		});
		await upsertPublicRouteIndex({
			kind: "clinic_phone",
			rawToken: TELEPHONY_DID_KEY,
			organizationId: TELEPHONY_ORG,
		});

		try {
			const strictTelephonyContainer = createApiContainer({
				allowSyntheticDemoIds: false,
				clock: createFakeClock("2026-12-16T15:00:00.000Z"),
				policies: { requireTelephonySmsTimestamp: true },
			});
			const app = createTenantTestApp();
			appsToClose.push(app);
			await app.register(telephonyRoutes, {
				prefix: "/api/telephony",
				container: strictTelephonyContainer,
			});
			await app.ready();

			// Missing timestamp MUST fail with 400 MissingTimestamp when DI requireTelephonySmsTimestamp: true
			const missingTsRes = await app.inject({
				method: "POST",
				url: `/api/telephony/${TELEPHONY_ORG}/sms/webhook`,
				headers: {
					"x-webhook-secret": TELEPHONY_SECRET,
				},
				payload: {
					from: "+79991112233",
					to: TELEPHONY_DID,
					message: "Подтверждаю приём",
				},
			});
			assert.equal(missingTsRes.statusCode, 400);
			assert.equal(missingTsRes.json().error, "MissingTimestamp");

			// Stale timestamp relative to DI clock (15:00 vs 14:40 -> >300s drift) MUST fail
			const staleTsSec = Math.floor(Date.parse("2026-12-16T14:40:00.000Z") / 1000);
			const staleTsRes = await app.inject({
				method: "POST",
				url: `/api/telephony/${TELEPHONY_ORG}/sms/webhook`,
				headers: {
					"x-webhook-secret": TELEPHONY_SECRET,
				},
				payload: {
					from: "+79991112233",
					to: TELEPHONY_DID,
					message: "Подтверждаю приём",
					timestamp: staleTsSec,
				},
			});
			assert.equal(staleTsRes.statusCode, 400);
			assert.equal(staleTsRes.json().error, "Timestamp drift window exceeded (>300s)");
		} finally {
			await deletePublicRouteIndex("clinic_phone", TELEPHONY_DID_KEY, TELEPHONY_ORG);
			await purgeFixtureOrganizations([TELEPHONY_ORG]);
		}
	});

	it("9. createDenteApiContainer isolates directStorageEphemeralSecret, MDLP unsigned sandbox & SSRF HTTPS policy without NODE_ENV", async () => {
		const prevAuthTokenSecret = process.env.AUTH_TOKEN_SECRET;
		const prevAuthSecret = process.env.AUTH_SECRET;
		const prevJwtSecret = process.env.JWT_SECRET;
		const prevStorageSecret = process.env.STORAGE_SIGNING_SECRET;
		const prevLabSecret = process.env.LAB_PORTAL_SECRET;
		const prevMdlpToken = process.env.MDLP_CLIENT_TOKEN;
		const prevMdlpThumb = process.env.MDLP_CERT_THUMBPRINT;
		const prevCrptThumb = process.env.CRPT_CERT_THUMBPRINT;
		const prevCryptoThumb = process.env.CRYPTOPRO_THUMBPRINT;
		try {
			delete process.env.AUTH_TOKEN_SECRET;
			delete process.env.AUTH_SECRET;
			delete process.env.JWT_SECRET;
			delete process.env.STORAGE_SIGNING_SECRET;
			delete process.env.LAB_PORTAL_SECRET;
			delete process.env.MDLP_CERT_THUMBPRINT;
			delete process.env.CRPT_CERT_THUMBPRINT;
			delete process.env.CRYPTOPRO_THUMBPRINT;

			const strictC = createDenteApiContainer({ allowSyntheticDemoIds: false });
			assert.equal(strictC.policies.allowEphemeralDirectStorageSecret, false);
			assert.equal(strictC.policies.allowUnsignedMdlpSandbox, false);
			assert.equal(strictC.policies.requireOutboundWebhookHttps, true);

			// Strict DI fails closed when storage secrets are not configured (without mutating NODE_ENV)
			assert.throws(
				() =>
					getDirectStorageSecret({
						allowEphemeralSecret: strictC.policies.allowEphemeralDirectStorageSecret,
						ephemeralSecretCache: strictC.state.directStorageEphemeralSecret,
					}),
				/FATAL_SECURITY_ERROR: AUTH_SECRET/,
			);

			// Two permissive containers produce independent ephemeral signatures & clear on dispose()
			const c1 = createDenteApiContainer({ policies: { allowEphemeralDirectStorageSecret: true } });
			const c2 = createDenteApiContainer({ policies: { allowEphemeralDirectStorageSecret: true } });
			const sig1 = createDirectStorageSignature(
				{ storageKey: "org_a/lab_orders/1/jaw.stl", action: "download", expiresAtSeconds: 1900000000 },
				{
					allowEphemeralSecret: c1.policies.allowEphemeralDirectStorageSecret,
					ephemeralSecretCache: c1.state.directStorageEphemeralSecret,
				},
			);
			const sig2 = createDirectStorageSignature(
				{ storageKey: "org_a/lab_orders/1/jaw.stl", action: "download", expiresAtSeconds: 1900000000 },
				{
					allowEphemeralSecret: c2.policies.allowEphemeralDirectStorageSecret,
					ephemeralSecretCache: c2.state.directStorageEphemeralSecret,
				},
			);
			assert.notEqual(sig1, sig2, "Each DI container must isolate its own ephemeral storage secret");
			assert.ok(c1.state.directStorageEphemeralSecret.get());
			await c1.dispose();
			assert.equal(c1.state.directStorageEphemeralSecret.get(), null);
			await c2.dispose();

			// SSRF guard obeys container.policies.requireOutboundWebhookHttps without NODE_ENV
			await assert.rejects(
				() =>
					assertSafeOutboundWebhookUrl("http://partner.example.com/hook", {
						requireHttps: strictC.policies.requireOutboundWebhookHttps,
						resolveDns: async () => [{ address: "93.184.216.34", family: 4 }],
					}),
				(err: unknown) => err instanceof WebhookSsrfError,
			);

			// MDLP outbox daemon obeys allowUnsignedSandbox: false via DI (rejects missing UKЭП thumbprint)
			process.env.MDLP_CLIENT_TOKEN = "di-synthetic-crpt-token";
			const controller = new AbortController();
			await assert.rejects(
				() =>
					defaultCrptTransport(
						{
							id: "01940000-0000-7000-8000-000000000777",
							organizationId: ORG_A,
							entityType: "visit",
							entityId: null,
							documentType: "10531",
							mdlpSchemaCode: "10531",
							registrarDeviceId: null,
							offlineHoldReason: null,
							idempotencyKey: "01940000-0000-7000-8000-000000000778",
							payload: { schemaDoc: { xmlContent: "<documents/>" } },
							status: "in_flight",
							attempts: 1,
							maxAttempts: 5,
							nextRetryAt: new Date(),
							lockedAt: null,
							lockedBy: null,
							lastError: null,
							crptOperationId: null,
							crptResponsePayload: null,
							createdAt: new Date(),
							updatedAt: new Date(),
						},
						controller.signal,
						{ allowUnsignedSandbox: strictC.policies.allowUnsignedMdlpSandbox },
					),
				/отсутствует подпись УКЭП/,
			);
			await strictC.dispose();
		} finally {
			if (prevAuthTokenSecret !== undefined) process.env.AUTH_TOKEN_SECRET = prevAuthTokenSecret;
			else delete process.env.AUTH_TOKEN_SECRET;
			if (prevAuthSecret !== undefined) process.env.AUTH_SECRET = prevAuthSecret;
			else delete process.env.AUTH_SECRET;
			if (prevJwtSecret !== undefined) process.env.JWT_SECRET = prevJwtSecret;
			else delete process.env.JWT_SECRET;
			if (prevStorageSecret !== undefined) process.env.STORAGE_SIGNING_SECRET = prevStorageSecret;
			else delete process.env.STORAGE_SIGNING_SECRET;
			if (prevLabSecret !== undefined) process.env.LAB_PORTAL_SECRET = prevLabSecret;
			else delete process.env.LAB_PORTAL_SECRET;
			if (prevMdlpToken !== undefined) process.env.MDLP_CLIENT_TOKEN = prevMdlpToken;
			else delete process.env.MDLP_CLIENT_TOKEN;
			if (prevMdlpThumb !== undefined) process.env.MDLP_CERT_THUMBPRINT = prevMdlpThumb;
			else delete process.env.MDLP_CERT_THUMBPRINT;
			if (prevCrptThumb !== undefined) process.env.CRPT_CERT_THUMBPRINT = prevCrptThumb;
			else delete process.env.CRPT_CERT_THUMBPRINT;
			if (prevCryptoThumb !== undefined) process.env.CRYPTOPRO_THUMBPRINT = prevCryptoThumb;
			else delete process.env.CRYPTOPRO_THUMBPRINT;
		}
	});

	it("10. executeGracefulShutdown isolates failing non-critical daemons and guarantees WS, Fastify & PG pool teardown", async () => {
		const order: string[] = [];
		const warnings: unknown[] = [];
		const errors: unknown[] = [];
		const silentLogger = {
			info: () => {},
			warn: (...args: unknown[]) => warnings.push(args),
			error: (...args: unknown[]) => errors.push(args),
		};

		let reportedExit = -1;
		const exitCodeOk = await executeGracefulShutdown({
			signal: "SIGTERM",
			logger: silentLogger,
			onComplete: (code) => {
				reportedExit = code;
			},
			steps: [
				{
					name: "failingDaemon",
					run: async () => {
						order.push("failingDaemon");
						throw new Error("daemon hung on stop");
					},
				},
				{
					name: "wsBroker",
					run: async () => {
						order.push("wsBroker");
					},
				},
				{
					name: "fastifyApp",
					critical: true,
					run: async () => {
						order.push("fastifyApp");
					},
				},
				{
					name: "pgPool",
					critical: true,
					run: async () => {
						order.push("pgPool");
					},
				},
			],
		});

		assert.equal(exitCodeOk, 0);
		assert.equal(reportedExit, 0);
		assert.deepEqual(order, ["failingDaemon", "wsBroker", "fastifyApp", "pgPool"]);
		assert.equal(warnings.length, 1);
		assert.equal(errors.length, 0);

		// Critical step failure (e.g. PG pool close throws) must still run remaining steps and return exitCode 1
		const criticalOrder: string[] = [];
		const exitCodeFail = await executeGracefulShutdown({
			signal: "SIGINT",
			logger: silentLogger,
			steps: [
				{
					name: "fastifyApp",
					critical: true,
					run: async () => {
						criticalOrder.push("fastifyApp");
						throw new Error("close failure");
					},
				},
				{
					name: "pgPool",
					critical: true,
					run: async () => {
						criticalOrder.push("pgPool");
					},
				},
			],
		});
		assert.equal(exitCodeFail, 1);
		assert.deepEqual(criticalOrder, ["fastifyApp", "pgPool"]);
		assert.equal(errors.length, 1);
	});

	it("11. requireSettingsAccess refuses missing orgId with 401 AuthRequired when statePersistenceOff is true (no nil-UUID fallback)", async () => {
		const container = createApiContainer({
			policies: {
				allowUnguardedSettingsMutations: true,
				statePersistenceOff: true,
			},
		});

		const app = Fastify({ logger: false });
		appsToClose.push(app);
		attachApiContainerToFastify(app, container);
		app.get("/di-settings-no-org", async (request, reply) => {
			const orgId = await requireSettingsAccess(request, reply);
			if (!orgId) return;
			return { orgId };
		});
		await app.ready();

		const res = await app.inject({
			method: "GET",
			url: "/di-settings-no-org",
		});
		assert.equal(res.statusCode, 401);
		assert.equal(res.json().error, "AuthRequired");
		assert.equal(res.body.includes("00000000-0000-0000-0000-000000000001"), false);

		// Forged/broken clinic token with allowUnguardedSettingsMutations=false must fail with 403/503, never nil-UUID
		const strictContainer = createApiContainer({
			policies: {
				allowUnguardedSettingsMutations: false,
				statePersistenceOff: true,
			},
		});
		const strictApp = Fastify({ logger: false });
		appsToClose.push(strictApp);
		attachApiContainerToFastify(strictApp, strictContainer);
		strictApp.get("/di-settings-forged", async (request, reply) => {
			const orgId = await requireSettingsAccess(request, reply);
			if (!orgId) return;
			return { orgId };
		});
		await strictApp.ready();

		const forgedRes = await strictApp.inject({
			method: "GET",
			url: "/di-settings-forged",
			headers: {
				[CLINIC_TOKEN_HEADER]: "not-a-valid-jwt.broken.sig",
			},
		});
		assert.ok(forgedRes.statusCode === 403 || forgedRes.statusCode === 503);
		assert.equal(forgedRes.body.includes("00000000-0000-0000-0000-000000000001"), false);
	});
});
