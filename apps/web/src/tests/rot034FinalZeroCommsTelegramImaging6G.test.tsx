import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DentalUniversal3DViewer } from "../components/imaging/DentalUniversal3DViewer";
import { IntraoralScan3DViewerModal } from "../components/radiology/IntraoralScan3DViewerModal";
import { MessengerBridgesSettingsCard } from "../features/settings-onboarding/sections/integrations/MessengerBridgesSettingsCard";
import { TelegramChannelPanel } from "../features/settings-onboarding/sections/integrations/TelegramChannelPanel";
import { TelegramPersonalAccountCard } from "../features/settings-onboarding/sections/integrations/TelegramPersonalAccountCard";
import { TelegramStudioModal } from "../features/settings-onboarding/sections/integrations/TelegramStudioModal";
import { TelegramSupervisorAndBillingCard } from "../features/settings-onboarding/sections/integrations/TelegramSupervisorAndBillingCard";
import { WhatsappChannelPanel } from "../features/settings-onboarding/sections/integrations/WhatsappChannelPanel";
import {
	fetchWhatsappQrStatus,
	startWhatsappQrSession,
} from "../features/settings-onboarding/sections/integrations/integrationsApi";
import { HttpResponseError } from "../lib/apiResponseHandler";
import {
	connectWhatsappWabaApi,
	exportBotSourceZipStreamApi,
	fetchWhatsappWabaStatusApi,
	probeMessengerBridgeApi,
	sendViaMessengerBridgeApi,
	sendWhatsappTestMessageApi,
	syncWhatsappTemplatesApi,
	testWhatsappWabaConnectionApi,
} from "../services/communicationsApi";
import {
	listPatientScanSessionsApi,
	uploadIntraoralScanSessionApi,
} from "../services/imagingApi";
import {
	changeTelegramBillingPlanApi,
	confirmTelegramAccountQrApi,
	disconnectTelegramAccountApi,
	evaluateTelegramPostOpSurveyApi,
	fetchTelegramAccountStatusApi,
	fetchTelegramBillingPlansApi,
	fetchTelegramBillingUsageApi,
	fetchTelegramSupervisorBotHealthApi,
	fetchTelegramSupervisorStatusApi,
	reloadTelegramSupervisorBotApi,
	requestTelegramAccountCodeApi,
	requestTelegramAccountQrApi,
	verifyTelegramAccount2faApi,
	verifyTelegramAccountCodeApi,
} from "../services/telegramApi";

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

function makeJsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

function getHeaderCaseInsensitive(
	headers: HeadersInit | undefined,
	name: string,
): string | undefined {
	if (!headers) return undefined;
	const target = name.toLowerCase();
	if (headers instanceof Headers) {
		return headers.get(name) ?? undefined;
	}
	if (Array.isArray(headers)) {
		const found = headers.find(([k]) => k.toLowerCase() === target);
		return found?.[1];
	}
	for (const [k, v] of Object.entries(headers)) {
		if (k.toLowerCase() === target) return v;
	}
	return undefined;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe("ROT-034 Final Zero (22 -> 0) — Comms, Telegram & 3D Scan UI Wiring 6G", () => {
	it("mounts Telegram personal account, supervisor/billing/post-op cards inside TelegramChannelPanel and renders TelegramStudioModal", () => {
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const panelHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: queryClient },
				React.createElement(TelegramChannelPanel, {
					clinicName: "Клиника Дента",
					publicWebhookBaseUrl: "https://clinic.example.ru",
				}),
			),
		);
		assert.ok(panelHtml.includes('data-testid="telegram-personal-account-section"'));
		assert.ok(panelHtml.includes('data-testid="telegram-account-request-qr-btn"'));
		assert.ok(panelHtml.includes('data-testid="telegram-supervisor-billing-section"'));
		assert.ok(panelHtml.includes('data-testid="telegram-supervisor-health-btn"'));
		assert.ok(panelHtml.includes('data-testid="telegram-supervisor-reload-btn"'));
		assert.ok(panelHtml.includes('data-testid="telegram-billing-change-plan-btn"'));
		assert.ok(panelHtml.includes('data-testid="telegram-eval-postop-survey-btn"'));

		const accountCardHtml = renderToStaticMarkup(React.createElement(TelegramPersonalAccountCard));
		assert.ok(accountCardHtml.includes("Личный аккаунт Telegram"));

		const supCardHtml = renderToStaticMarkup(React.createElement(TelegramSupervisorAndBillingCard));
		assert.ok(supCardHtml.includes("Тариф и квота сообщений Telegram"));

		const modalHtml = renderToStaticMarkup(
			React.createElement(TelegramStudioModal, {
				isOpen: true,
				onClose: () => {},
				initialChannel: "telegram",
				defaultClinicName: "Клиника Дента",
			}),
		);
		assert.ok(modalHtml.includes('data-testid="bot-studio-export-zip-btn"'));
	});

	it("mounts WhatsApp WABA connect, template sync, and messenger bridges inside WhatsappChannelPanel", () => {
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const waHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: queryClient },
				React.createElement(WhatsappChannelPanel, {
					publicWebhookBaseUrl: "https://clinic.example.ru",
				}),
			),
		);
		assert.ok(waHtml.includes('data-testid="whatsapp-waba-phone-id-input"'));
		assert.ok(waHtml.includes('data-testid="whatsapp-waba-token-input"'));
		assert.ok(waHtml.includes('data-testid="whatsapp-waba-connect-btn"'));
		assert.ok(waHtml.includes('data-testid="whatsapp-waba-test-btn"'));
		assert.ok(waHtml.includes('data-testid="whatsapp-sync-templates-btn"'));
		assert.ok(waHtml.includes('data-testid="whatsapp-test-message-card"'));
		assert.ok(waHtml.includes('data-testid="whatsapp-test-phone-input"'));
		assert.ok(waHtml.includes('data-testid="whatsapp-test-message-input"'));
		assert.ok(waHtml.includes('data-testid="whatsapp-send-test-btn"'));
		assert.ok(waHtml.includes('data-testid="whatsapp-messenger-bridges-section"'));
		assert.ok(waHtml.includes('data-testid="messenger-bridge-probe-btn"'));
		assert.ok(waHtml.includes('data-testid="messenger-bridge-send-btn"'));
		assert.equal(waHtml.toLowerCase().includes("wappi"), false);

		const bridgesHtml = renderToStaticMarkup(React.createElement(MessengerBridgesSettingsCard));
		assert.ok(bridgesHtml.includes("Wazzup24"));
	});

	it("renders DentalUniversal3DViewer and IntraoralScan3DViewerModal with patientId cleanly", () => {
		const viewerHtml = renderToStaticMarkup(
			React.createElement(DentalUniversal3DViewer, {
				patientId: "11111111-1111-4111-8111-111111111111",
				patientName: "Соколова И. П.",
				toothCode: 26,
			}),
		);
		assert.ok(viewerHtml.includes('data-testid="dental-universal-3d-viewer"'));
		assert.ok(viewerHtml.includes('data-testid="3d-viewer-empty-state"'));

		const modalHtml = renderToStaticMarkup(
			React.createElement(IntraoralScan3DViewerModal, {
				isOpen: true,
				onClose: () => {},
				patientId: "11111111-1111-4111-8111-111111111111",
				patientName: "Соколова И. П.",
			}),
		);
		assert.ok(modalHtml.includes('data-testid="intraoral-scan-3d-viewer-modal"'));
	});

	it("verifies all 14 telegramApi functions strip admin-secret, attach UUIDv7 Idempotency-Key on mutations, unwrap envelopes, and propagate errors", async () => {
		const calls: Array<{ url: string; method: string; idemp?: string; adminSecret?: string }> = [];
		globalThis.fetch = async (input, init) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			calls.push({
				url,
				method,
				idemp: getHeaderCaseInsensitive(init?.headers, "idempotency-key"),
				adminSecret: getHeaderCaseInsensitive(init?.headers, "x-dente-admin-secret"),
			});
			if (url.includes("/api/telegram/account/status")) {
				return makeJsonResponse({ connected: true, phone: "+79990001122" });
			}
			if (url.includes("/api/telegram/billing/plans")) {
				return makeJsonResponse({
					plans: [{ id: "free", nameRu: "Базовый" }],
					tiers: {},
					defaultPlanId: "free",
					currency: "RUB",
				});
			}
			if (url.includes("/api/telegram/billing/usage")) {
				return makeJsonResponse({ planId: "pro", messagesSentThisMonth: 42, monthlyLimit: 500 });
			}
			if (url.includes("/api/telegram/billing/change-plan")) {
				return makeJsonResponse({ success: true, message: "Тариф обновлён", usage: { planId: "pro" } });
			}
			if (url.includes("/api/telegram/supervisor/status")) {
				return makeJsonResponse({ ok: true, supervisor: { tenantBotsCount: 1, totalBots: 2 } });
			}
			if (url.includes("/api/telegram/supervisor/bots/bot-1/health")) {
				return makeJsonResponse({ ok: true, health: { healthy: true, status: "running" } });
			}
			if (url.includes("/api/telegram/supervisor/bots/bot-1/reload")) {
				return makeJsonResponse({ ok: true, bot: { botId: "bot-1", status: "running" } });
			}
			if (url.includes("/api/telegram/surveys/evaluate-post-op")) {
				return makeJsonResponse({ ok: true, survey: { day: 1, painScore: 4 }, evaluation: { severity: "urgent" } });
			}
			return makeJsonResponse({ ok: true, token: "qr-tok-1", phoneCodeHash: "hash-1" });
		};

		const forbiddenHeaders = { "x-dente-admin-secret": "should-never-leak" };

		const accStatus = await fetchTelegramAccountStatusApi("+79990001122", { headers: forbiddenHeaders });
		assert.equal(accStatus.connected, true);
		await requestTelegramAccountQrApi({}, { headers: forbiddenHeaders });
		await confirmTelegramAccountQrApi({ token: "qr-tok-1" }, { headers: forbiddenHeaders });
		await requestTelegramAccountCodeApi("+79990001122", { headers: forbiddenHeaders });
		await verifyTelegramAccountCodeApi(
			{ phone: "+79990001122", phoneCodeHash: "hash-1", code: "54321" },
			{ headers: forbiddenHeaders },
		);
		await verifyTelegramAccount2faApi(
			{ phone: "+79990001122", password: "cloud-pass-mock" },
			{ headers: forbiddenHeaders },
		);
		await disconnectTelegramAccountApi({ phone: "+79990001122" }, { headers: forbiddenHeaders });

		const plans = await fetchTelegramBillingPlansApi({ headers: forbiddenHeaders });
		assert.equal(plans.defaultPlanId, "free");
		const usage = await fetchTelegramBillingUsageApi(undefined, { headers: forbiddenHeaders });
		assert.equal(usage.planId, "pro");
		const changed = await changeTelegramBillingPlanApi({ planId: "pro" }, { headers: forbiddenHeaders });
		assert.equal(changed.success, true);

		const sup = await fetchTelegramSupervisorStatusApi({ headers: forbiddenHeaders });
		assert.equal(sup.tenantBotsCount, 1);
		const health = await fetchTelegramSupervisorBotHealthApi("bot-1", { headers: forbiddenHeaders });
		assert.equal(health.healthy, true);
		const reloaded = await reloadTelegramSupervisorBotApi("bot-1", { headers: forbiddenHeaders });
		assert.equal(reloaded.status, "running");

		const survey = await evaluateTelegramPostOpSurveyApi(
			{ day: 1, painScore: 4, hasFever: true },
			{ headers: forbiddenHeaders },
		);
		assert.equal(survey.evaluation.severity, "urgent");

		assert.equal(calls.length, 14);
		for (const call of calls) {
			assert.equal(call.adminSecret, undefined, `Admin secret leaked on ${call.url}`);
			if (call.method === "POST") {
				assert.ok(call.idemp && UUID_RE.test(call.idemp), `Missing valid UUIDv7 Idempotency-Key on ${call.url}`);
			}
		}

		// Negative: empty input validation & 403 error propagation
		await assert.rejects(() => confirmTelegramAccountQrApi({ token: "   " }), (err: unknown) => {
			assert.ok(err instanceof HttpResponseError);
			assert.equal(err.status, 400);
			return true;
		});

		globalThis.fetch = async () => makeJsonResponse({ error: "Forbidden", message: "Нет прав" }, 403);
		await assert.rejects(() => fetchTelegramSupervisorStatusApi(), (err: unknown) => {
			assert.ok(err instanceof HttpResponseError);
			assert.equal(err.status, 403);
			return true;
		});
	});

	it("verifies all 6 communicationsApi functions + deduplicated integrationsApi QR helpers + error paths", async () => {
		const calls: Array<{ url: string; method: string; idemp?: string; adminSecret?: string }> = [];
		globalThis.fetch = async (input, init) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			calls.push({
				url,
				method,
				idemp: getHeaderCaseInsensitive(init?.headers, "idempotency-key"),
				adminSecret: getHeaderCaseInsensitive(init?.headers, "x-dente-admin-secret"),
			});
			if (url.includes("/api/whatsapp/waba/status")) {
				return makeJsonResponse({ data: { connected: true, phoneNumberId: "109876" } });
			}
			if (url.includes("/api/whatsapp/waba/connect")) {
				return makeJsonResponse({ ok: true, connected: true, id: "cfg-1", message: "Сохранено" });
			}
			if (url.includes("/api/whatsapp/templates/sync")) {
				return makeJsonResponse({
					ok: true,
					data: [{ name: "appointment_reminder" }],
					count: 1,
					syncedAt: "2026-12-24T10:00:00Z",
					wabaConnected: true,
				});
			}
			if (url.includes("/export-zip")) {
				return new Response(new Uint8Array([80, 75, 3, 4]), {
					status: 200,
					headers: {
						"Content-Type": "application/zip",
						"Content-Disposition": 'attachment; filename="clinic-bot.zip"',
					},
				});
			}
			if (url.includes("/api/communications/bridges/wazzup24/probe")) {
				return makeJsonResponse({ ok: true, humanMessageRu: "Шлюз Wazzup24 доступен" });
			}
			if (url.includes("/api/communications/bridges/wazzup24/send")) {
				return makeJsonResponse({ ok: true, provider: "wazzup24", providerMessageId: "msg-1" });
			}
			if (url.includes("/api/whatsapp/qr/session/status") || url.includes("/api/whatsapp/qr/session/start")) {
				return makeJsonResponse({ connected: true, wabaConnected: false, state: "open" });
			}
			return makeJsonResponse({ error: "NotFound" }, 404);
		};

		const forbidden = { "x-dente-admin-secret": "blocked" };

		const wabaStatus = await fetchWhatsappWabaStatusApi({ headers: forbidden });
		assert.equal(wabaStatus.connected, true);

		const wabaConn = await connectWhatsappWabaApi(
			{ phoneNumberId: "109876", accessToken: "mock-token-123" },
			{ headers: forbidden },
		);
		assert.equal(wabaConn.connected, true);

		const syncRes = await syncWhatsappTemplatesApi({ headers: forbidden });
		assert.equal(syncRes.count, 1);

		const zipRes = await exportBotSourceZipStreamApi("telegram", { headers: forbidden });
		assert.equal(zipRes.filename, "clinic-bot.zip");

		const probeRes = await probeMessengerBridgeApi("wazzup24", { headers: forbidden });
		assert.equal(probeRes.ok, true);

		const sendRes = await sendViaMessengerBridgeApi(
			"wazzup24",
			{ recipient: "+79991112233", text: "Напоминание о визите" },
			{ headers: forbidden },
		);
		assert.equal(sendRes.provider, "wazzup24");

		const qrStatus = await fetchWhatsappQrStatus();
		assert.equal(qrStatus.qrConnected, true);
		const qrStarted = await startWhatsappQrSession();
		assert.equal(qrStarted.qrConnected, true);

		assert.equal(calls.length, 8);
		for (const call of calls) {
			assert.equal(call.adminSecret, undefined);
			if (call.method === "POST") {
				assert.ok(call.idemp && UUID_RE.test(call.idemp), `Missing UUIDv7 on ${call.url}`);
			}
		}

		// Negative: 500 error throws HttpResponseError (never returns fake connected:false)
		globalThis.fetch = async () => makeJsonResponse({ message: "Шлюз перегружен" }, 500);
		await assert.rejects(() => fetchWhatsappQrStatus(), (err: unknown) => {
			assert.ok(err instanceof HttpResponseError);
			assert.equal(err.status, 500);
			assert.match(err.message, /Шлюз перегружен/);
			return true;
		});

		await assert.rejects(
			() => connectWhatsappWabaApi({ phoneNumberId: "", accessToken: "tok" }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 400,
		);
	});

	it("W6: verifies testWhatsappWabaConnectionApi and sendWhatsappTestMessageApi contracts, Idempotency-Key, AbortSignal, and 4xx/5xx errors", async () => {
		const calls: Array<{ url: string; method: string; idemp?: string; body?: string }> = [];
		globalThis.fetch = async (input, init) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			calls.push({
				url,
				method,
				idemp: getHeaderCaseInsensitive(init?.headers, "idempotency-key"),
				body: typeof init?.body === "string" ? init.body : undefined,
			});
			if (url.endsWith("/api/whatsapp/waba/test")) {
				return makeJsonResponse({
					ok: true,
					verifiedName: "Стоматология Улыбка",
					displayPhoneNumber: "+7 999 000-00-00",
					qualityRating: "GREEN",
					message: "Подключение подтверждено",
				});
			}
			if (url.endsWith("/api/whatsapp/test-message")) {
				return makeJsonResponse({
					ok: true,
					providerMessageId: "wamid.123",
					message: "Тестовое сообщение отправлено",
				});
			}
			return makeJsonResponse({ error: "NotFound" }, 404);
		};

		const wabaOk = await testWhatsappWabaConnectionApi({ phoneNumberId: "123456" });
		assert.equal(wabaOk.ok, true);
		assert.equal(wabaOk.verifiedName, "Стоматология Улыбка");
		const sendOk = await sendWhatsappTestMessageApi({
			phone: "+7 999 111-22-33",
			message: "Проверка связи",
		});
		assert.equal(sendOk.ok, true);
		assert.equal(sendOk.providerMessageId, "wamid.123");
		assert.equal(calls.length, 2);
		for (const call of calls) {
			assert.equal(call.method, "POST");
			assert.ok(call.idemp && UUID_RE.test(call.idemp), `Missing UUIDv7 on ${call.url}`);
		}

		// Local validation negative (does not hit network)
		await assert.rejects(
			() => sendWhatsappTestMessageApi({ phone: "12", message: "Тест" }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 400,
		);

		// 422 medical secrecy / 429 rate limit / 502 gateway errors propagate honestly
		globalThis.fetch = async () =>
			makeJsonResponse({ error: "MedicalSecrecyViolation", message: "Врачебная тайна" }, 422);
		await assert.rejects(
			() => sendWhatsappTestMessageApi({ phone: "+79991112233", message: "Диагноз" }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 422,
		);

		globalThis.fetch = async () =>
			makeJsonResponse({ error: "WabaConnectionFailed", message: "Ключ не принят" }, 400);
		await assert.rejects(
			() => testWhatsappWabaConnectionApi({ phoneNumberId: "123456", accessToken: "bad" }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 400 && err.message.includes("Ключ не принят"),
		);

		// AbortSignal propagation
		const ctrl = new AbortController();
		ctrl.abort();
		globalThis.fetch = async (_input, init) => {
			if (init?.signal?.aborted) {
				const err = new Error("Aborted");
				err.name = "AbortError";
				throw err;
			}
			return makeJsonResponse({ ok: true });
		};
		await assert.rejects(
			() => testWhatsappWabaConnectionApi({}, { signal: ctrl.signal }),
			(err: unknown) => err instanceof Error && err.name === "AbortError",
		);
	});

	it("verifies imagingApi listPatientScanSessionsApi & uploadIntraoralScanSessionApi contracts, AbortSignal & error handling", async () => {
		const patientId = "33333333-3333-4333-8333-333333333333";
		const calls: Array<{ url: string; method: string; idemp?: string; contentType?: string }> = [];

		globalThis.fetch = async (input, init) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			calls.push({
				url,
				method,
				idemp: getHeaderCaseInsensitive(init?.headers, "idempotency-key"),
				contentType: getHeaderCaseInsensitive(init?.headers, "content-type"),
			});
			if (url.includes(`/api/v1/scans/sessions/patient/${patientId}`)) {
				return makeJsonResponse({
					data: {
						sessions: [
							{
								id: "sess-1",
								patientId,
								vendor: "medit",
								scannerModel: "Medit i700",
								files: [{ fileName: "upper.ply", role: "UPPER" }],
							},
						],
					},
				});
			}
			if (url === "/api/v1/scans/session" && method === "POST") {
				return makeJsonResponse({
					data: {
						session: {
							id: "sess-2",
							patientId,
							vendor: "manual_upload",
							files: [{ fileName: "jaw.stl", role: "upper" }],
						},
					},
				});
			}
			return makeJsonResponse({ error: "NotFound" }, 404);
		};

		const sessions = await listPatientScanSessionsApi(patientId);
		assert.equal(sessions.length, 1);
		assert.equal(sessions[0]?.id, "sess-1");
		assert.equal(sessions[0]?.files[0]?.role, "upper");
		assert.ok(sessions[0]?.files[0]?.url.includes("/api/v1/scans/files/sess-1/upper.ply"));

		const fd = new FormData();
		fd.append("patientId", patientId);
		const uploaded = await uploadIntraoralScanSessionApi(fd);
		assert.equal(uploaded.id, "sess-2");
		assert.equal(calls[1]?.contentType, undefined, "FormData upload must omit JSON Content-Type so browser sets boundary");
		assert.ok(calls[1]?.idemp && UUID_RE.test(calls[1].idemp));

		// Negative: malformed session payload throws 502 HttpResponseError
		globalThis.fetch = async () => makeJsonResponse({ data: { unexpected: true } }, 200);
		await assert.rejects(
			() => uploadIntraoralScanSessionApi({ patientId, vendor: "manual_upload" }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 502,
		);

		// AbortSignal propagation
		const abortController = new AbortController();
		abortController.abort();
		globalThis.fetch = async (_input, init) => {
			if (init?.signal?.aborted) {
				const err = new Error("Aborted");
				err.name = "AbortError";
				throw err;
			}
			return makeJsonResponse({ sessions: [] });
		};
		await assert.rejects(
			() => listPatientScanSessionsApi(patientId, { signal: abortController.signal }),
			(err: unknown) => err instanceof Error && err.name === "AbortError",
		);
	});
});
