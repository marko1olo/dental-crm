/**
 * deadRoutesApiClientsBatch8.test.ts — Contract tests for Batch 8 wired clinic *Api.ts clients
 * (37 routes closed: KNOWN_DEAD_ROUTES 283 -> 246).
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { HttpResponseError } from "../../lib/apiResponseHandler";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
} from "../../lib/safeLocalStorage";
import { createTelegramControlPlaneHeaders } from "../../hooks/telegram/useTelegramTokenValidation";
import { scanLabExchangeSlaAlertsApi } from "../../components/lab/exchange/useLabExchangeApi";
import {
	connectWhatsappWabaApi,
	exportBotSourceZipStreamApi,
	fetchWhatsappWabaStatusApi,
	probeMessengerBridgeApi,
	sendViaMessengerBridgeApi,
	syncWhatsappTemplatesApi,
} from "../communicationsApi";
import {
	fetchLeadPipelineMetricsApi,
	fetchLeadStageHistoryApi,
	fetchMarketingOnlineBookingFunnelApi,
	fetchMarketingReportsApi,
	fetchMarketingRomiChannelsPersistedApi,
	resetMarketingRomiChannelsPersistedApi,
	saveMarketingRomiChannelsPersistedApi,
	transitionLeadStageApi,
} from "../marketingApi";
import {
	applyTelegramBotPresetApi,
	calculateTelegramInstallmentApi,
	changeTelegramBillingPlanApi,
	confirmTelegramAccountQrApi,
	createTelegramLinkCodeApi,
	disconnectTelegramAccountApi,
	evaluateTelegramPostOpSurveyApi,
	fetchPendingTelegramTreatmentPlansApi,
	fetchTelegramAccountStatusApi,
	fetchTelegramBillingPlansApi,
	fetchTelegramBillingUsageApi,
	fetchTelegramBotPresetByIdApi,
	fetchTelegramBotPresetsApi,
	fetchTelegramChatLinksApi,
	fetchTelegramControlPlaneStatusApi,
	fetchTelegramFeaturePlanApi,
	fetchTelegramLinkCodesApi,
	fetchTelegramOnboardingGuideApi,
	fetchTelegramOutboxApi,
	fetchTelegramRetentionRadarApi,
	fetchTelegramSupervisorBotHealthApi,
	fetchTelegramSupervisorStatusApi,
	previewTelegramMessageApi,
	reloadTelegramSupervisorBotApi,
	requestTelegramAccountCodeApi,
	requestTelegramAccountQrApi,
	revokeTelegramChatLinkApi,
	sendDueTelegramOutboxApi,
	sendTelegramOutboxItemApi,
	setupTelegramBotWebhookApi,
	updateTelegramSettingsApi,
	verifyTelegramAccount2faApi,
	verifyTelegramAccountCodeApi,
} from "../telegramApi";

const UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function createMemoryStorage(initial: Record<string, string> = {}) {
	const store = new Map<string, string>(Object.entries(initial));
	return {
		getItem: (key: string) => store.get(key) ?? null,
		setItem: (key: string, val: string) => {
			store.set(key, val);
		},
		removeItem: (key: string) => {
			store.delete(key);
		},
		clear: () => {
			store.clear();
		},
		key: (idx: number) => Array.from(store.keys())[idx] ?? null,
		get length() {
			return store.size;
		},
	};
}

interface CapturedRequest {
	readonly url: string;
	readonly method: string;
	readonly headers: Record<string, string>;
	readonly body: string | null;
}

function toLowerHeaders(input: RequestInit["headers"]): Record<string, string> {
	const result: Record<string, string> = {};
	if (!input) return result;
	if (input instanceof Headers) {
		input.forEach((value, key) => {
			result[key.toLowerCase()] = value;
		});
		return result;
	}
	if (Array.isArray(input)) {
		for (const [k, v] of input) {
			result[k.toLowerCase()] = v;
		}
		return result;
	}
	for (const [k, v] of Object.entries(input)) {
		if (typeof v === "string") {
			result[k.toLowerCase()] = v;
		}
	}
	return result;
}

describe("Batch 8 wired clinic *Api.ts clients (37 routes)", () => {
	const originalFetch = globalThis.fetch;
	const originalWindow = globalThis.window;
	const originalLocalStorage = globalThis.localStorage;
	let calls: CapturedRequest[] = [];

	function installStorage(tokens: Record<string, string>) {
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		const ls = createMemoryStorage(tokens);
		Object.defineProperty(globalThis, "localStorage", {
			value: ls,
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "window", {
			value: {
				localStorage: ls,
				location: {
					origin: "http://127.0.0.1:5173",
					protocol: "http:",
					hostname: "127.0.0.1",
				},
			},
			configurable: true,
			writable: true,
		});
	}

	function mockFetch(
		status: number,
		body: string,
		headers: Record<string, string> = { "Content-Type": "application/json" },
	) {
		globalThis.fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url;
			calls.push({
				url,
				method: init?.method ?? "GET",
				headers: toLowerHeaders(init?.headers),
				body: typeof init?.body === "string" ? init.body : null,
			});
			return new Response(body, { status, headers });
		}) as typeof fetch;
	}

	function assertReadAuth(req: CapturedRequest | undefined, expectedAuth = "Bearer staff-batch8-tok") {
		assert.ok(req, "expected captured request");
		assert.equal(req.method, "GET");
		assert.equal(req.headers.authorization, expectedAuth);
		assert.equal("x-dente-admin-secret" in req.headers, false);
	}

	function assertMutationAuth(
		req: CapturedRequest | undefined,
		expectedMethod: string,
		expectedAuth = "Bearer staff-batch8-tok",
	) {
		assert.ok(req, "expected captured request");
		assert.equal(req.method, expectedMethod);
		assert.equal(req.headers.authorization, expectedAuth);
		assert.equal("x-dente-admin-secret" in req.headers, false);
		assert.match(req.headers["idempotency-key"] ?? "", UUID_RE);
	}

	beforeEach(() => {
		calls = [];
		installStorage({
			[DENTE_CLINIC_TOKEN_KEY]: "clinic-fallback-tok",
			[DENTE_STAFF_TOKEN_KEY]: "staff-batch8-tok",
			dente_admin_secret: "forbidden-secret",
		});
	});

	afterEach(() => {
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		globalThis.fetch = originalFetch;
		if (originalWindow === undefined) {
			delete (globalThis as { window?: unknown }).window;
		} else {
			Object.defineProperty(globalThis, "window", {
				value: originalWindow,
				configurable: true,
				writable: true,
			});
		}
		if (originalLocalStorage === undefined) {
			delete (globalThis as { localStorage?: unknown }).localStorage;
		} else {
			Object.defineProperty(globalThis, "localStorage", {
				value: originalLocalStorage,
				configurable: true,
				writable: true,
			});
		}
	});

	it("wires all 22 Telegram routes with strict auth, UUIDv7 Idempotency-Key and Zod checks", async () => {
		mockFetch(200, JSON.stringify({ connected: true, phone: "+79001234567" }));
		await fetchTelegramAccountStatusApi("+79001234567", {
			headers: { "x-dente-admin-secret": "strip" },
		});
		assert.equal(
			calls.at(-1)?.url,
			"http://127.0.0.1:5173/api/telegram/account/status?phone=%2B79001234567",
		);
		assertReadAuth(calls.at(-1));

		mockFetch(200, JSON.stringify({ ok: true, disconnected: true }));
		await disconnectTelegramAccountApi({ phone: "+79001234567" });
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/telegram/account/disconnect");
		assertMutationAuth(calls.at(-1), "POST");

		mockFetch(200, JSON.stringify({ ok: true, token: "qr-tok-1" }));
		await requestTelegramAccountQrApi({});
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/telegram/account/request-qr");
		assertMutationAuth(calls.at(-1), "POST");

		mockFetch(200, JSON.stringify({ ok: true, connected: true }));
		await confirmTelegramAccountQrApi({ token: "qr-tok-1" });
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/telegram/account/confirm-qr");
		assertMutationAuth(calls.at(-1), "POST");

		mockFetch(200, JSON.stringify({ ok: true, phoneCodeHash: "hash-1" }));
		await requestTelegramAccountCodeApi("+79001234567");
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/telegram/account/request-code");
		assertMutationAuth(calls.at(-1), "POST");

		mockFetch(200, JSON.stringify({ ok: true, requires2fa: true }));
		await verifyTelegramAccountCodeApi({
			phone: "+79001234567",
			phoneCodeHash: "hash-1",
			code: "12345",
		});
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/telegram/account/verify-code");
		assertMutationAuth(calls.at(-1), "POST");

		mockFetch(200, JSON.stringify({ ok: true, connected: true }));
		await verifyTelegramAccount2faApi({
			phone: "+79001234567",
			password: "Synthetic2faPassword!",
		});
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/telegram/account/verify-2fa");
		assertMutationAuth(calls.at(-1), "POST");

		mockFetch(
			200,
			JSON.stringify({ plans: [], tiers: {}, defaultPlanId: "free", currency: "RUB" }),
		);
		await fetchTelegramBillingPlansApi();
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/telegram/billing/plans");
		assertReadAuth(calls.at(-1));

		mockFetch(200, JSON.stringify({ planId: "free", sentThisMonth: 12 }));
		await fetchTelegramBillingUsageApi("org-1");
		assert.equal(
			calls.at(-1)?.url,
			"http://127.0.0.1:5173/api/telegram/billing/usage?organizationId=org-1",
		);
		assertReadAuth(calls.at(-1));

		mockFetch(200, JSON.stringify({ success: true, message: "Обновлено", usage: {} }));
		await changeTelegramBillingPlanApi({ planId: "pro" });
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/telegram/billing/change-plan");
		assertMutationAuth(calls.at(-1), "POST");

		mockFetch(200, JSON.stringify({ ok: true, presetId: "universal_clinic", guideMarkdown: "# Guide" }));
		await fetchTelegramOnboardingGuideApi("universal_clinic");
		assert.equal(
			calls.at(-1)?.url,
			"http://127.0.0.1:5173/api/telegram/onboarding-guide?presetId=universal_clinic",
		);
		assertReadAuth(calls.at(-1));

		mockFetch(200, JSON.stringify({ ok: true, presets: [{ id: "universal_clinic" }] }));
		const presets = await fetchTelegramBotPresetsApi();
		assert.equal(presets.length, 1);
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/telegram/presets");
		assertReadAuth(calls.at(-1));

		mockFetch(200, JSON.stringify({ ok: true, preset: { id: "universal_clinic" } }));
		await fetchTelegramBotPresetByIdApi("universal_clinic");
		assert.equal(
			calls.at(-1)?.url,
			"http://127.0.0.1:5173/api/telegram/presets/universal_clinic",
		);
		assertReadAuth(calls.at(-1));

		mockFetch(200, JSON.stringify({ ok: true }));
		await applyTelegramBotPresetApi({ presetId: "universal_clinic", botToken: "synthetic-tok" });
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/telegram/bot/apply-preset");
		assertMutationAuth(calls.at(-1), "POST");

		await setupTelegramBotWebhookApi({
			token: "synthetic-tok",
			webhookUrl: "https://clinic.example.ru/api/telegram/webhook",
		});
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/telegram/bot/setup-webhook");
		assertMutationAuth(calls.at(-1), "POST");

		mockFetch(200, JSON.stringify({ ok: true, supervisor: { activeBots: 1 } }));
		await fetchTelegramSupervisorStatusApi();
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/telegram/supervisor/status");
		assertReadAuth(calls.at(-1));

		mockFetch(200, JSON.stringify({ ok: true, health: { status: "ok" } }));
		await fetchTelegramSupervisorBotHealthApi("bot/1");
		assert.equal(
			calls.at(-1)?.url,
			"http://127.0.0.1:5173/api/telegram/supervisor/bots/bot%2F1/health",
		);
		assertReadAuth(calls.at(-1));

		mockFetch(200, JSON.stringify({ ok: true, bot: { botId: "bot-1" } }));
		await reloadTelegramSupervisorBotApi("bot-1");
		assert.equal(
			calls.at(-1)?.url,
			"http://127.0.0.1:5173/api/telegram/supervisor/bots/bot-1/reload",
		);
		assertMutationAuth(calls.at(-1), "POST");

		mockFetch(200, JSON.stringify({ ok: true, survey: {}, evaluation: { urgency: "normal" } }));
		await evaluateTelegramPostOpSurveyApi({ day: 1, painScore: 2, hasFever: false });
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/telegram/surveys/evaluate-post-op");
		assertMutationAuth(calls.at(-1), "POST");

		mockFetch(200, JSON.stringify({ success: true, count: 0, candidates: [] }));
		await fetchTelegramRetentionRadarApi({ minMonths: 6, limit: 25 });
		assert.equal(
			calls.at(-1)?.url,
			"http://127.0.0.1:5173/api/telegram/loyalty/retention-radar?minMonths=6&limit=25",
		);
		assertReadAuth(calls.at(-1));

		mockFetch(200, JSON.stringify({ ok: true, patientId: "p-1", plans: [] }));
		await fetchPendingTelegramTreatmentPlansApi("p-1");
		assert.equal(
			calls.at(-1)?.url,
			"http://127.0.0.1:5173/api/telegram/treatment-plans/pending/p-1",
		);
		assertReadAuth(calls.at(-1));

		mockFetch(200, JSON.stringify({ ok: true, planId: "plan-1", monthsCount: 12 }));
		await calculateTelegramInstallmentApi("plan-1", { monthsCount: 12, bankProvider: "tinkoff" });
		assert.equal(
			calls.at(-1)?.url,
			"http://127.0.0.1:5173/api/telegram/treatment-plans/plan-1/installment-calc",
		);
		assertMutationAuth(calls.at(-1), "POST");

		// Clinic token fallback when staff token is absent
		installStorage({ [DENTE_CLINIC_TOKEN_KEY]: "clinic-only-batch8" });
		mockFetch(200, JSON.stringify({ ok: true, supervisor: {} }));
		await fetchTelegramSupervisorStatusApi();
		assertReadAuth(calls.at(-1), "Bearer clinic-only-batch8");

		// Fail-closed param guards before fetch
		const countBefore = calls.length;
		await assert.rejects(() => confirmTelegramAccountQrApi({ token: "  " }), HttpResponseError);
		await assert.rejects(() => requestTelegramAccountCodeApi(""), HttpResponseError);
		await assert.rejects(() => reloadTelegramSupervisorBotApi(" "), HttpResponseError);
		await assert.rejects(() => fetchPendingTelegramTreatmentPlansApi(""), HttpResponseError);
		assert.equal(calls.length, countBefore);
	});

	it("wires WhatsApp WABA, bots export-zip, bridges, marketing, leads, and lab SLA scan routes", async () => {
		mockFetch(200, JSON.stringify({ ok: true, connected: false }));
		await fetchWhatsappWabaStatusApi();
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/whatsapp/waba/status");
		assertReadAuth(calls.at(-1));

		mockFetch(200, JSON.stringify({ ok: true, connected: true, id: "wa-1", message: "Сохранено" }));
		await connectWhatsappWabaApi({ phoneNumberId: "123456", accessToken: "synthetic-token-123" });
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/whatsapp/waba/connect");
		assertMutationAuth(calls.at(-1), "POST");

		mockFetch(
			200,
			JSON.stringify({ ok: true, data: [], count: 0, syncedAt: "2026-12-21T00:00:00Z", wabaConnected: true }),
		);
		await syncWhatsappTemplatesApi();
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/whatsapp/templates/sync");
		assertMutationAuth(calls.at(-1), "POST");

		mockFetch(200, "PK-synthetic-zip", {
			"Content-Type": "application/zip",
			"Content-Disposition": 'attachment; filename="clinic-bot.zip"',
		});
		const zipRes = await exportBotSourceZipStreamApi("telegram:org-1:default");
		assert.equal(zipRes.filename, "clinic-bot.zip");
		assert.equal(
			calls.at(-1)?.url,
			"http://127.0.0.1:5173/api/bots/telegram%3Aorg-1%3Adefault/export-zip",
		);
		assertReadAuth(calls.at(-1));

		mockFetch(200, JSON.stringify({ ok: true, providerCode: "wazzup24" }));
		await probeMessengerBridgeApi("wazzup24");
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/communications/bridges/wazzup24/probe");
		assertMutationAuth(calls.at(-1), "POST");

		mockFetch(200, JSON.stringify({ ok: true, providerMessageId: "msg-1" }));
		await sendViaMessengerBridgeApi("wazzup24", { recipient: "+79001234567", text: "Напоминание" });
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/communications/bridges/wazzup24/send");
		assertMutationAuth(calls.at(-1), "POST");

		mockFetch(200, JSON.stringify({ steps: [] }));
		await fetchMarketingOnlineBookingFunnelApi({ period: "30d" });
		assert.equal(
			calls.at(-1)?.url,
			"http://127.0.0.1:5173/api/marketing/online-booking/funnel?period=30d",
		);
		assertReadAuth(calls.at(-1));

		mockFetch(200, JSON.stringify({ summary: {} }));
		await fetchMarketingReportsApi({ period: "month" });
		assert.equal(
			calls.at(-1)?.url,
			"http://127.0.0.1:5173/api/marketing/reports?period=month",
		);
		assertReadAuth(calls.at(-1));

		mockFetch(200, JSON.stringify({ success: true, channels: [] }));
		await fetchMarketingRomiChannelsPersistedApi();
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/marketing/romi-channels");
		assertReadAuth(calls.at(-1));

		await saveMarketingRomiChannelsPersistedApi([]);
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/marketing/romi-channels");
		assertMutationAuth(calls.at(-1), "POST");

		await resetMarketingRomiChannelsPersistedApi();
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/marketing/romi-channels/reset");
		assertMutationAuth(calls.at(-1), "POST");

		mockFetch(200, JSON.stringify({ totalLeads: 4 }));
		await fetchLeadPipelineMetricsApi();
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/leads/pipeline-metrics");
		assertReadAuth(calls.at(-1));

		mockFetch(200, JSON.stringify([{ fromStage: "new", toStage: "contacted" }]));
		const history = await fetchLeadStageHistoryApi("lead-1");
		assert.equal(history.length, 1);
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/leads/lead-1/stage-history");
		assertReadAuth(calls.at(-1));

		mockFetch(200, JSON.stringify({ id: "lead-1", status: "contacted" }));
		await transitionLeadStageApi("lead-1", { toStage: "contacted", notes: "Перезвонить" });
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/leads/lead-1/stage");
		assertMutationAuth(calls.at(-1), "PATCH");

		mockFetch(200, JSON.stringify({ alerts: [] }));
		await scanLabExchangeSlaAlertsApi(48);
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/lab-exchange/sla-alerts/scan");
		assertMutationAuth(calls.at(-1), "POST");

		// Reject 401/403/500/broken JSON/invalid window honestly
		await assert.rejects(() => scanLabExchangeSlaAlertsApi(999), HttpResponseError);

		mockFetch(401, JSON.stringify({ message: "Требуется вход" }));
		await assert.rejects(
			() => fetchTelegramAccountStatusApi(),
			(err: unknown) => err instanceof HttpResponseError && err.status === 401,
		);
		mockFetch(403, JSON.stringify({ message: "Нет прав" }));
		await assert.rejects(
			() => probeMessengerBridgeApi("wazzup24"),
			(err: unknown) => err instanceof HttpResponseError && err.status === 403,
		);
		mockFetch(500, JSON.stringify({ message: "Сбой сервера" }));
		await assert.rejects(
			() => fetchMarketingReportsApi(),
			(err: unknown) => err instanceof HttpResponseError && err.status === 500,
		);
		mockFetch(200, "{broken-json");
		await assert.rejects(() => fetchLeadPipelineMetricsApi(), HttpResponseError);
		mockFetch(200, JSON.stringify({ wrong: true }));
		await assert.rejects(() => fetchTelegramBotPresetsApi(), HttpResponseError);
	});

	it("wires Telegram control-plane functions with strict Zod checks, Idempotency-Key UUIDv7, and header preservation", async () => {
		const orgId = "01950000-0000-7000-8000-000000000001";
		const subjectId = "01950000-0000-7000-8000-000000000002";
		const linkId = "01950000-0000-7000-8000-000000000003";
		const controlHeaders = {
			Authorization: "Bearer staff-control-plane",
			"x-dente-admin-secret": "legacy-ctrl-secret",
		};
		const statusFixture = {
			settings: {
				version: 1,
				organizationId: orgId,
				mode: "shared_dente_bot",
				botUsername: "dente_bot",
				ownBotUsername: null,
				webhookBaseUrl: null,
				patientPortalBaseUrl: null,
				welcomeImageUrl: null,
				visualCardUrls: {},
				clinicReviewUrl: null,
				clinicMapsUrl: null,
				enabledFeatures: ["appointment_reminders"],
				patientLinkTokenTtlMinutes: 60,
				appointmentReminderLeadTimesHours: [24],
				reviewRequestDelayHours: 2,
				postVisitCheckupDelayHoursByTopic: {},
				allowVoiceIntake: false,
				staffEscalationChannel: null,
				privacyMode: "no_phi_by_default",
				updatedAt: "2026-12-21T10:00:00.000Z",
			},
			organizationId: orgId,
			clinicId: null,
			botConfigId: "default",
			mode: "shared_dente_bot",
			botUsername: "dente_bot",
			tokenConfigured: true,
			webhookSecretConfigured: true,
			webhookReady: true,
			clinicOwnedBotReady: false,
			warnings: [],
			nextActions: [],
			processedUpdateCount: 0,
			pendingLinkCodeCount: 0,
			activeChatLinkCount: 0,
			recentEvents: [],
		};

		mockFetch(200, JSON.stringify(statusFixture));
		const status = await fetchTelegramControlPlaneStatusApi("/api/telegram/status", controlHeaders);
		assert.equal(status.organizationId, orgId);
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/telegram/status");
		assert.equal(calls.at(-1)?.headers.authorization, "Bearer staff-control-plane");
		assert.equal(calls.at(-1)?.headers["x-dente-admin-secret"], "legacy-ctrl-secret");

		const scopedStatus = await fetchTelegramControlPlaneStatusApi(
			`/api/telegram/status/${orgId}/bot-main`,
			controlHeaders,
		);
		assert.equal(scopedStatus.organizationId, orgId);
		assert.equal(
			calls.at(-1)?.url,
			`http://127.0.0.1:5173/api/telegram/status/${orgId}/bot-main`,
		);

		mockFetch(
			200,
			JSON.stringify({
				productName: "DENTE",
				botUsername: "dente_bot",
				modes: ["shared_dente_bot"],
				enabledFeatures: ["appointment_reminders"],
				patientSafeActions: [],
				staffSafeActions: [],
				blockedByDefault: [],
			}),
		);
		const plan = await fetchTelegramFeaturePlanApi(controlHeaders);
		assert.equal(plan.productName, "DENTE");
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/telegram/feature-plan");

		mockFetch(
			200,
			JSON.stringify({
				generatedAt: "2026-12-21T10:00:00.000Z",
				mode: "shared_dente_bot",
				transportReady: true,
				totalCount: 0,
				filteredCount: 0,
				limit: 80,
				cursor: null,
				nextCursor: null,
				readyCount: 0,
				dueCount: 0,
				notDueCount: 0,
				blockedCount: 0,
				items: [],
				warnings: [],
			}),
		);
		const outbox = await fetchTelegramOutboxApi(new URLSearchParams({ limit: "80" }), controlHeaders);
		assert.equal(outbox.limit, 80);
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/telegram/outbox?limit=80");

		mockFetch(
			200,
			JSON.stringify({
				status: "dry_run",
				outboxItem: null,
				taskId: null,
				eventId: null,
				telegramMessageId: null,
				clientMutationId: "mut-1",
				warnings: [],
				retryAfterSeconds: null,
				blockedReason: null,
			}),
		);
		const sendRes = await sendTelegramOutboxItemApi(
			"item/1",
			"?organizationId=org-1",
			{ dryRun: true, clientMutationId: "mut-1" },
			controlHeaders,
		);
		assert.equal(sendRes.status, "dry_run");
		assert.equal(
			calls.at(-1)?.url,
			"http://127.0.0.1:5173/api/telegram/outbox/item%2F1/send?organizationId=org-1",
		);
		assert.equal(calls.at(-1)?.method, "POST");
		assert.match(calls.at(-1)?.headers["idempotency-key"] ?? "", UUID_RE);

		mockFetch(
			200,
			JSON.stringify({
				ok: true,
				dryRun: false,
				requestedLimit: 25,
				dueCount: 0,
				notDueCount: 0,
				attemptedCount: 0,
				sentCount: 0,
				dryRunCount: 0,
				blockedCount: 0,
				failedCount: 0,
				results: [],
			}),
		);
		const dueRes = await sendDueTelegramOutboxApi("", { dryRun: false, limit: 25 }, controlHeaders);
		assert.equal(dueRes.sentCount, 0);
		assert.match(calls.at(-1)?.headers["idempotency-key"] ?? "", UUID_RE);

		mockFetch(
			200,
			JSON.stringify({
				totalCount: 0,
				filteredCount: 0,
				limit: 8,
				cursor: null,
				nextCursor: null,
				pendingCount: 0,
				usedCount: 0,
				expiredCount: 0,
				revokedCount: 0,
				linkCodes: [],
			}),
		);
		const linkCodes = await fetchTelegramLinkCodesApi(new URLSearchParams({ limit: "8" }), controlHeaders);
		assert.equal(linkCodes.limit, 8);

		mockFetch(
			200,
			JSON.stringify({
				id: linkId,
				organizationId: orgId,
				status: "pending",
				code: "ABCD1234",
				createdAt: "2026-12-21T10:00:00.000Z",
				clinicId: null,
				botConfigId: "default",
				subjectType: "patient",
				subjectId,
				codeLast4: "1234",
				expiresAt: "2026-12-21T11:00:00.000Z",
				usedAt: null,
				createdByUserId: null,
				deepLink: null,
				qrSvg: null,
				shareText: "Код привязки: ABCD1234",
			}),
		);
		const created = await createTelegramLinkCodeApi(
			{ subjectType: "patient", subjectId },
			controlHeaders,
		);
		assert.equal(created.codeLast4, "1234");
		assert.match(calls.at(-1)?.headers["idempotency-key"] ?? "", UUID_RE);

		mockFetch(
			200,
			JSON.stringify({
				totalCount: 0,
				filteredCount: 0,
				limit: 8,
				cursor: null,
				nextCursor: null,
				activeCount: 0,
				revokedCount: 0,
				chatLinks: [],
			}),
		);
		const chatLinks = await fetchTelegramChatLinksApi(new URLSearchParams({ limit: "8" }), controlHeaders);
		assert.equal(chatLinks.limit, 8);

		mockFetch(200, JSON.stringify({ ok: true }));
		await revokeTelegramChatLinkApi(linkId, "", {
			...controlHeaders,
			"Idempotency-Key": "01950000-0000-7000-8000-000000000099",
		});
		assert.equal(
			calls.at(-1)?.headers["idempotency-key"],
			"01950000-0000-7000-8000-000000000099",
		);
		assert.equal("content-type" in (calls.at(-1)?.headers ?? {}), false);

		mockFetch(
			200,
			JSON.stringify({
				templateKind: "appointment_reminder",
				classification: "no_phi",
				allowedByDefault: true,
				text: "Напоминаем о приёме",
				replyMarkup: null,
				photoUrl: null,
				variablesUsed: [],
				warnings: [],
				blockedReason: null,
			}),
		);
		const preview = await previewTelegramMessageApi(
			"",
			{ templateKind: "appointment_reminder", includePhi: false },
			controlHeaders,
		);
		assert.equal(preview.classification, "no_phi");

		mockFetch(200, JSON.stringify(statusFixture));
		const updated = await updateTelegramSettingsApi(
			{ mode: "shared_dente_bot" },
			{
				...controlHeaders,
				"X-Dente-Admin-Secret": "must-be-stripped-clinical",
				"x-admin-secret": "must-be-stripped-legacy",
			},
		);
		assert.equal(updated.tokenConfigured, true);
		assert.equal(calls.at(-1)?.method, "PUT");
		assert.match(calls.at(-1)?.headers["idempotency-key"] ?? "", UUID_RE);
		assert.equal("x-dente-admin-secret" in (calls.at(-1)?.headers ?? {}), false);
		assert.equal("x-admin-secret" in (calls.at(-1)?.headers ?? {}), false);

		const hookHeaders = createTelegramControlPlaneHeaders(
			{
				"X-Custom": "kept",
				"X-Dente-Admin-Secret": "strip-from-extra",
				"x-admin-secret": "strip-legacy-extra",
			},
			"override-secret-must-not-leak",
			"session-secret-must-not-leak",
		);
		const hookHeaderKeysLower = Object.keys(hookHeaders).map((k) => k.toLowerCase());
		assert.equal(hookHeaderKeysLower.includes("x-dente-admin-secret"), false);
		assert.equal(hookHeaderKeysLower.includes("x-admin-secret"), false);
		assert.equal(hookHeaders["X-Custom"], "kept");

		// Reject empty params before fetch and reject 401/403/500/invalid JSON/schema mismatch
		const countBefore = calls.length;
		await assert.rejects(() => fetchTelegramControlPlaneStatusApi("  ", controlHeaders), HttpResponseError);
		await assert.rejects(() => fetchTelegramControlPlaneStatusApi("https://evil.example/steal", controlHeaders), HttpResponseError);
		await assert.rejects(() => sendTelegramOutboxItemApi("", "", { dryRun: true }, controlHeaders), HttpResponseError);
		await assert.rejects(() => revokeTelegramChatLinkApi(" ", "", controlHeaders), HttpResponseError);
		assert.equal(calls.length, countBefore);

		mockFetch(403, JSON.stringify({ message: "Нет прав на отзыв связки" }));
		await assert.rejects(
			() => revokeTelegramChatLinkApi(linkId, "", controlHeaders),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 403 &&
				err.message === "Нет прав на отзыв связки",
		);
		mockFetch(500, JSON.stringify({ message: "Сбой очереди" }));
		await assert.rejects(
			() => fetchTelegramOutboxApi(new URLSearchParams(), controlHeaders),
			(err: unknown) => err instanceof HttpResponseError && err.status === 500,
		);
		mockFetch(200, "{bad-json");
		await assert.rejects(() => fetchTelegramFeaturePlanApi(controlHeaders), HttpResponseError);
		mockFetch(200, JSON.stringify({ invalid: true }));
		await assert.rejects(() => fetchTelegramLinkCodesApi(new URLSearchParams(), controlHeaders), HttpResponseError);
	});
});
