import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import {
	getDefaultFallbackSocks5Proxy,
	getGlobalProxyUrl,
} from "../../ai/network/proxyDispatcher.js";
import {
	getNetworkShieldStatus,
	resolveNetworkShieldProxyUrl,
} from "../../ai/network/networkShield.js";
import {
	recomputeDoctorClinicalStyleFromHistory,
} from "../../ai/memory/doctorClinicalStyleService.js";
import { GoogleDecisionsClient } from "../../ai/router/googleDecisionsClient.js";
import {
	clinicSettingsV2,
	organizations,
	patients,
	serviceCatalogItems,
	treatmentItems,
	users,
	visits,
} from "../../db/schema.js";
import { registerAgentC1C4Routes } from "../../routes/agent/agentC1C4Routes.js";
import { registerMessageTemplateRoutes } from "../../routes/messageTemplates.js";
import { registerV3B5OpenPlatformRoutes } from "../../routes/v3b5/openPlatformRoutes.js";
import { registerCalendarSyncRoutes } from "../../routes/integrations/calendarSyncRoutes.js";
import { registerBookingHubRoutes } from "../../routes/v3b4/bookingHubRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { ssrfSafeAcquiringFetch } from "../../services/acquiring/acquiringProviderAdapter.js";
import { ssrfSafeCaldavFetch } from "../../services/calendar/caldavClient.js";
import { ssrfSafeBridgeFetch } from "../../services/communications/bridges/messengerBridgeTypes.js";
import { ssrfSafeEdoFetch } from "../../services/edo/edoModules/edoHttpTransport.js";
import { dispatchCloudOrMiddlewareReceipt } from "../../services/kkt/cloudFiscalProviders.js";
import { FiscalReceiptFactory } from "../../services/kkt/FiscalReceiptFactory.js";
import { ssrfSafeCloudKktFetch } from "../../services/kkt/providers/cloudKktTypes.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const RUN_NS = `proxySsrfDraftGuard6G-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
const ORG_ID = fixtureUuid(RUN_NS, 1);
const OWNER_ID = fixtureUuid(RUN_NS, 10);
const PATIENT_ID = fixtureUuid(RUN_NS, 20);
const VISIT_ID = fixtureUuid(RUN_NS, 30);
const SERVICE_ID = fixtureUuid(RUN_NS, 40);
const TREATMENT_ID = fixtureUuid(RUN_NS, 50);

const PROXY_ENV_KEYS = [
	"USE_PROXY",
	"GLOBAL_LLM_PROXY_URL",
	"DEFAULT_FALLBACK_SOCKS5_PROXY",
	"LLM_PROXY_URL",
	"PROXY_URL",
	"LLM_PROXY",
	"HTTPS_PROXY",
	"https_proxy",
	"HTTP_PROXY",
	"http_proxy",
	"ALL_PROXY",
	"all_proxy",
	"SOCKS_PROXY",
	"socks_proxy",
] as const;

describe("P0 Proxy Env-Only, allowTestLoopback DI Hardening, Decisions #12 Route & Style Empty Diagnosis", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let ownerToken = "";

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Тест Proxy/SSRF/Decisions #12",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OWNER_ID,
					organizationId: ORG_ID,
					fullName: "Владелец Тест",
					role: "owner",
					isActive: true,
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Морозова Ольга Петровна",
					phone: "+79161112233",
					status: "active",
				})
				.onConflictDoNothing();
			await tx
				.insert(visits)
				.values({
					id: VISIT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					status: "draft",
					diagnosis: "   ",
					isTrainingSandbox: false,
				})
				.onConflictDoNothing();
			await tx
				.insert(serviceCatalogItems)
				.values({
					id: SERVICE_ID,
					organizationId: ORG_ID,
					code: "DIAG-01",
					title: "Осмотр без диагноза",
					priceKopecks: 200_000n,
					basePriceKopecks: 200_000n,
				})
				.onConflictDoNothing();
			await tx
				.insert(treatmentItems)
				.values({
					id: TREATMENT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_ID,
					serviceId: SERVICE_ID,
					plannedDoctorUserId: OWNER_ID,
					toothCode: "16",
					title: "Осмотр без диагноза",
					priceKopecks: 200_000n,
					unitPriceKopecks: 200_000n,
					status: "completed",
				})
				.onConflictDoNothing();
		});

		const session = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: OWNER_ID,
				fullName: "Владелец Тест",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		ownerToken = session.staffToken;
		clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret(), 3600);

		app = createTenantTestApp();
		await registerV3B5OpenPlatformRoutes(app);
		await registerCalendarSyncRoutes(app);
		await registerBookingHubRoutes(app);
		await registerAgentC1C4Routes(app);
		await registerMessageTemplateRoutes(app, {
			draftGuardOptions: {
				client: new GoogleDecisionsClient({
					apiKeys: ["AQ.synthetic_slot12_route_test_key_0000000000000000"],
					allowDirectFallback: true,
					fetchFn: async () =>
						new Response(
							JSON.stringify({
								answers: {
									contains_fabricated_promise_or_discount: { noul: 0.05 },
									hostile_or_pressuring_tone: { noul: 0.03 },
									clinical_jargon_for_patient: { noul: 0.04 },
									possible_other_patient_phi_leak: { noul: 0.02 },
								},
							}),
							{ status: 200, headers: { "content-type": "application/json" } },
						),
				}),
			},
		});
		await app.ready();
	});

	after(async () => {
		await app?.close();
		invalidateStaffSessionCache(OWNER_ID, ORG_ID);
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("1. proxyDispatcher/networkShield read proxy URL strictly from env and contain no hardcoded credentials", () => {
		const saved = new Map<string, string | undefined>();
		for (const key of PROXY_ENV_KEYS) {
			saved.set(key, process.env[key]);
			delete process.env[key];
		}

		try {
			process.env.USE_PROXY = "true";
			assert.equal(getDefaultFallbackSocks5Proxy(), undefined);
			assert.equal(getGlobalProxyUrl(), undefined);
			assert.equal(resolveNetworkShieldProxyUrl(), undefined);
			assert.equal(getNetworkShieldStatus().proxyUrlMasked, null);

			process.env.GLOBAL_LLM_PROXY_URL = "socks5://env-user:env-pass@proxy.example.internal:1080";
			assert.equal(
				getDefaultFallbackSocks5Proxy(),
				"socks5://env-user:env-pass@proxy.example.internal:1080",
			);
			assert.equal(
				getGlobalProxyUrl(),
				"socks5://env-user:env-pass@proxy.example.internal:1080",
			);
			assert.equal(
				resolveNetworkShieldProxyUrl(),
				"socks5://env-user:env-pass@proxy.example.internal:1080",
			);
			assert.equal(getNetworkShieldStatus().proxyUrlMasked?.includes("env-pass"), false);

			delete process.env.GLOBAL_LLM_PROXY_URL;
			process.env.DEFAULT_FALLBACK_SOCKS5_PROXY = "socks5://fallback.example.test:1080";
			assert.equal(
				getDefaultFallbackSocks5Proxy(),
				"socks5://fallback.example.test:1080",
			);
			assert.equal(getGlobalProxyUrl(), "socks5://fallback.example.test:1080");
		} finally {
			for (const [key, val] of saved.entries()) {
				if (val === undefined) delete process.env[key];
				else process.env[key] = val;
			}
		}
	});

	test("2. All SSRF-guarded transports and routes block 127.0.0.1 / 169.254.169.254 without server-side DI", async () => {
		let fetchCalls = 0;
		const spyFetch: typeof fetch = async () => {
			fetchCalls += 1;
			return new Response("{}", { status: 200 });
		};

		for (const target of [
			"http://127.0.0.1:5432/hook",
			"http://169.254.169.254/latest/meta-data/",
		]) {
			await assert.rejects(() =>
				ssrfSafeAcquiringFetch("yookassa", "t:acq", target, { method: "GET" }, { fetchFn: spyFetch }),
			);
			await assert.rejects(() =>
				ssrfSafeCaldavFetch("t:cal", target, { method: "PROPFIND" }, { fetchFn: spyFetch }),
			);
			await assert.rejects(() =>
				ssrfSafeBridgeFetch("wazzup24", "t:br", target, { method: "GET" }, { fetchFn: spyFetch }),
			);
			await assert.rejects(() =>
				ssrfSafeEdoFetch("diadoc", "t:edo", target, { method: "GET" }, { fetchFn: spyFetch }),
			);
			await assert.rejects(() =>
				ssrfSafeCloudKktFetch("cloud_kassir", "t:kkt", target, { method: "GET" }, { fetchFn: spyFetch }),
			);
		}
		assert.equal(fetchCalls, 0, "Blocked SSRF targets must never invoke fetch");

		const receipt = FiscalReceiptFactory.buildFfd12Receipt({
			patientId: PATIENT_ID,
			customerContact: "patient@example.com",
			cashierFullName: "Кассир",
			operationType: "income",
			taxationSystem: "usn_income",
			totalKopecks: 100_000,
			cashKopecks: 0,
			electronicCardKopecks: 100_000,
			sbpKopecks: 0,
			prepaidKopecks: 0,
			creditKopecks: 0,
			items: [
				{
					name: "Услуга",
					priceKopecks: 100_000,
					quantity: 1,
					amountKopecks: 100_000,
					subject: "service",
					method: "full_payment",
					vatRate: "vat_none",
					measure: "piece",
					taxDeductionCode: "code_1_standard",
					medicalServiceCode804n: "B01.065.001",
					isUpsell: false,
					requiresAddendum: false,
					addendumConfirmed: false,
				},
			],
			isCorrection: false,
			addendumConfirmed: false,
			taxDeductionSummaryCode: "code_1_standard",
		});
		const kktBlocked = await dispatchCloudOrMiddlewareReceipt(receipt, {
			provider: "komtet_kassa",
			baseUrl: "http://127.0.0.1:65535",
			organizationId: ORG_ID,
			companyInn: "7707083893",
			shopId: "s",
			secretKey: "k",
			externalRequestId: randomUUID(),
		});
		assert.equal(kktBlocked.success, false);
		assert.equal(kktBlocked.errorCode, "CLOUD_KKT_SSRF_BLOCKED");

		const authHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: ownerToken,
			"idempotency-key": randomUUID(),
		};

		// Client attempts to sneak allowTestLoopback / allowPrivateLanForAllowedHost via HTTP body
		const webhookLoopback = await app.inject({
			method: "POST",
			url: "/api/platform/webhooks",
			headers: authHeaders,
			payload: {
				name: "SSRF Probe",
				targetUrl: "http://127.0.0.1:5432/hook",
				eventTypes: ["appointment.created"],
				allowTestLoopback: true,
			},
		});
		assert.equal(webhookLoopback.statusCode, 400, webhookLoopback.body);

		const caldavLoopback = await app.inject({
			method: "POST",
			url: "/api/integrations/calendar-sync/config",
			headers: authHeaders,
			payload: {
				provider: "generic_caldav",
				calendarUrl: "http://169.254.169.254/latest/meta-data/",
				allowTestLoopback: true,
			},
		});
		assert.equal(caldavLoopback.statusCode, 400, caldavLoopback.body);

		const skillPrivateLan = await app.inject({
			method: "POST",
			url: "/api/agent/skills/backup-health/run-script",
			headers: authHeaders,
			payload: {
				scriptPath: "scripts/check.mjs",
				args: {},
				allowPrivateLanForAllowedHost: true,
			},
		});
		assert.equal(skillPrivateLan.statusCode, 400, skillPrivateLan.body);
	});

	test("3. POST /api/v1/message-templates/render runs Decisions #12 outside PG TX, honours rf_only (0 HTTP), and fails open on outage", async () => {
		const authHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: ownerToken,
		};

		const okRes = await app.inject({
			method: "POST",
			url: "/api/v1/message-templates/render",
			headers: authHeaders,
			payload: {
				templateText: "Здравствуйте, {patient_name}! Ждём вас на осмотр.",
				channel: "sms",
				patientId: PATIENT_ID,
				runDraftGuard: true,
			},
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		const okBody = okRes.json() as {
			success: boolean;
			draftGuard: { allowed: boolean; checked: boolean; guardStatus: string };
		};
		assert.equal(okBody.success, true);
		assert.equal(okBody.draftGuard.allowed, true);
		assert.equal(okBody.draftGuard.checked, true);
		assert.equal(okBody.draftGuard.guardStatus, "checked");

		// rf_only MUST send 0 outbound HTTP calls and still return 200 OK
		let rfHttpCalls = 0;
		const rfApp = createTenantTestApp();
		await registerMessageTemplateRoutes(rfApp, {
			draftGuardOptions: {
				client: new GoogleDecisionsClient({
					apiKeys: ["AQ.synthetic_rf_only_key_000000000000000000000000"],
					allowDirectFallback: true,
					fetchFn: async () => {
						rfHttpCalls += 1;
						throw new Error("Must never call HTTP in rf_only");
					},
				}),
			},
		});
		await rfApp.ready();
		try {
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx
					.insert(clinicSettingsV2)
					.values({
						organizationId: ORG_ID,
						scopeType: "org",
						scopeId: ORG_ID,
						settingKey: "ai.privacy.compliance_mode",
						valueJson: "rf_only",
					})
					.onConflictDoNothing();
			});

			const rfRes = await rfApp.inject({
				method: "POST",
				url: "/api/v1/message-templates/render",
				headers: authHeaders,
				payload: {
					templateText: "Напоминаем о записи к врачу.",
					channel: "telegram",
					runDraftGuard: true,
				},
			});
			assert.equal(rfRes.statusCode, 200, rfRes.body);
			const rfBody = rfRes.json() as {
				draftGuard: {
					allowed: boolean;
					checked: boolean;
					guardStatus: string;
					skippedReason?: string;
				};
			};
			assert.equal(rfHttpCalls, 0);
			assert.equal(rfBody.draftGuard.allowed, true);
			assert.equal(rfBody.draftGuard.checked, false);
			assert.equal(rfBody.draftGuard.guardStatus, "skipped_disabled");
			assert.equal(rfBody.draftGuard.skippedReason, "rf_only");
		} finally {
			await rfApp.close();
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx
					.delete(clinicSettingsV2)
					.where(eq(clinicSettingsV2.organizationId, ORG_ID));
			});
		}

		// Decisions outage (HTTP 503) MUST fail open with 200 OK + allowed: true + skipped_unavailable
		const downApp = createTenantTestApp();
		await registerMessageTemplateRoutes(downApp, {
			draftGuardOptions: {
				client: new GoogleDecisionsClient({
					apiKeys: ["AQ.synthetic_down_key_000000000000000000000000000"],
					allowDirectFallback: true,
					fetchFn: async () => new Response("unavailable", { status: 503 }),
				}),
			},
		});
		await downApp.ready();
		try {
			const downRes = await downApp.inject({
				method: "POST",
				url: "/api/v1/message-templates/render",
				headers: authHeaders,
				payload: {
					templateText: "Ждём вас завтра в 10:00.",
					channel: "sms",
					runDraftGuard: true,
				},
			});
			assert.equal(downRes.statusCode, 200, downRes.body);
			const downBody = downRes.json() as {
				draftGuard: { allowed: boolean; checked: boolean; guardStatus: string };
			};
			assert.equal(downBody.draftGuard.allowed, true);
			assert.equal(downBody.draftGuard.checked, false);
			assert.equal(downBody.draftGuard.guardStatus, "skipped_unavailable");
		} finally {
			await downApp.close();
		}
	});

	test("4. doctorClinicalStyleService does not fabricate K02.9 when visit diagnosis is empty", async () => {
		const profile = await withFixtureTenant(ORG_ID, (tx) =>
			recomputeDoctorClinicalStyleFromHistory(tx, ORG_ID, OWNER_ID),
		);
		assert.equal(profile.topComboTriples.length, 1);
		assert.equal(profile.topComboTriples[0]?.diagnosisCode, "");
		assert.equal(profile.stylePromptHint.includes("K02.9"), false);
		assert.equal(profile.stylePromptHint.includes("без МКБ"), true);
	});
});
