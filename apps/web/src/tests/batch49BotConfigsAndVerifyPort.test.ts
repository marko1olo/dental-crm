import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	fetchSavedBotConfigsApi,
	parseSavedBotConfigsPayload,
	saveBotConfigApi,
} from "../features/settings-onboarding/sections/integrations/integrationsApi";
import { MessengerBridgesSettingsCard } from "../features/settings-onboarding/sections/integrations/MessengerBridgesSettingsCard";
import { TelegramChannelPanel } from "../features/settings-onboarding/sections/integrations/TelegramChannelPanel";
import { TelegramStudioModal } from "../features/settings-onboarding/sections/integrations/TelegramStudioModal";
import { HttpResponseError } from "../lib/apiResponseHandler";
import { verifyTelegramBotTokenApi } from "../services/telegramApi";
import { useAppStore } from "../store/appStore";

const originalFetch = globalThis.fetch;
const originalClinicProfileDraft = useAppStore.getState().clinicProfileDraft;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STRICT_SAVE_BOT_CONFIG_KEYS = new Set([
	"channel",
	"botConfigId",
	"clinicId",
	"token",
	"secretKey",
	"confirmationCode",
	"groupId",
	"phoneNumberId",
	"provider",
	"greenApiInstanceId",
	"greenApiToken",
	"maxBotId",
	"isActive",
	"enabledPlugins",
]);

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
	if (headers instanceof Headers) return headers.get(name) ?? undefined;
	if (Array.isArray(headers)) {
		return headers.find(([k]) => k.toLowerCase() === target)?.[1];
	}
	for (const [k, v] of Object.entries(headers)) {
		if (k.toLowerCase() === target) return v;
	}
	return undefined;
}

afterEach(() => {
	globalThis.fetch = originalFetch;
	useAppStore.setState({ clinicProfileDraft: originalClinicProfileDraft });
});

describe("Batch49 — BotConfigs & Telegram Verify Port (SSOT Contract Tests)", () => {
	it("fetchSavedBotConfigsApi parses green_api configs, strips admin-secret, and rejects 503 / malformed payloads", async () => {
		const seen: Array<{ url: string; method: string; adminSecret?: string | undefined }> = [];
		globalThis.fetch = async (input, init) => {
			seen.push({
				url: String(input),
				method: init?.method ?? "GET",
				adminSecret: getHeaderCaseInsensitive(init?.headers, "x-dente-admin-secret"),
			});
			return makeJsonResponse({
				telegram: {
					id: "tg-1",
					botUsername: "dent_clinic_bot",
					tokenMasked: "enc:v1:****",
					isActive: true,
				},
				whatsapp: {
					id: "wa-1",
					provider: "green_api",
					greenApiInstanceId: "1109988776",
					tokenMasked: "grn_****",
					isActive: true,
					isEnabled: true,
				},
				vk: null,
				max: null,
			});
		};

		const loaded = await fetchSavedBotConfigsApi({
			headers: { "x-dente-admin-secret": "must-be-stripped" },
		});
		assert.equal(seen.length, 1);
		assert.equal(seen[0]?.url, "/api/bots/configs");
		assert.equal(seen[0]?.method, "GET");
		assert.equal(seen[0]?.adminSecret, undefined);
		assert.deepEqual(loaded.whatsapp, {
			isActive: true,
			hasToken: true,
			provider: "green_api",
			greenApiInstanceId: "1109988776",
			isEnabled: true,
		});
		assert.deepEqual(loaded.telegram, {
			isActive: true,
			hasToken: true,
			botUsername: "dent_clinic_bot",
		});

		// 503 must throw HttpResponseError (never fake connected)
		globalThis.fetch = async () =>
			makeJsonResponse({ error: "ServiceUnavailable", message: "Сервис временно недоступен" }, 503);
		await assert.rejects(
			() => fetchSavedBotConfigsApi(),
			(err: unknown) => {
				assert.ok(err instanceof HttpResponseError);
				assert.equal(err.status, 503);
				assert.match(err.message, /Сервис временно недоступен/);
				return true;
			},
		);

		// Malformed payload (array / primitive) must throw 502 instead of silent empty object
		globalThis.fetch = async () => makeJsonResponse(["unexpected"], 200);
		await assert.rejects(
			() => fetchSavedBotConfigsApi(),
			(err: unknown) => err instanceof HttpResponseError && err.status === 502,
		);
	});

	it("saveBotConfigApi enforces strict Zod shape, skips masked secrets, attaches UUIDv7, and propagates 403/503", async () => {
		const seen: Array<{
			url: string;
			method: string;
			idemp?: string | undefined;
			adminSecret?: string | undefined;
			body: Record<string, unknown>;
		}> = [];

		globalThis.fetch = async (input, init) => {
			const rawBody = typeof init?.body === "string" ? init.body : "{}";
			const parsed: unknown = JSON.parse(rawBody);
			seen.push({
				url: String(input),
				method: init?.method ?? "POST",
				idemp: getHeaderCaseInsensitive(init?.headers, "idempotency-key"),
				adminSecret: getHeaderCaseInsensitive(init?.headers, "x-dente-admin-secret"),
				body: typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
					? (parsed as Record<string, unknown>)
					: {},
			});
			return makeJsonResponse({
				ok: true,
				botId: "whatsapp:org-1:default",
				channel: "whatsapp",
				isActive: true,
				tokenMasked: "grn_****",
			});
		};

		const saved = await saveBotConfigApi(
			{
				channel: "whatsapp",
				provider: "green_api",
				greenApiInstanceId: " 1109988776 ",
				greenApiToken: "grn_****masked",
				token: "   ",
				isActive: true,
			},
			{ headers: { "x-dente-admin-secret": "blocked" } },
		);

		assert.equal(saved.ok, true);
		assert.equal(saved.channel, "whatsapp");
		assert.equal(seen.length, 1);
		const req = seen[0];
		assert.ok(req);
		assert.equal(req.url, "/api/bots/configs");
		assert.equal(req.method, "POST");
		assert.equal(req.adminSecret, undefined);
		assert.ok(req.idemp && UUID_RE.test(req.idemp));
		assert.equal(req.body.provider, "green_api");
		assert.equal(req.body.greenApiInstanceId, "1109988776");
		assert.equal(req.body.botConfigId, "default");
		assert.equal("greenApiToken" in req.body, false, "Masked token must never overwrite encrypted DB secret");
		assert.equal("token" in req.body, false, "Blank token must be omitted");
		for (const key of Object.keys(req.body)) {
			assert.ok(STRICT_SAVE_BOT_CONFIG_KEYS.has(key), `Unexpected non-strict body key: ${key}`);
		}

		// Local validation: empty greenApiInstanceId must fail without hitting network
		let hitNetwork = false;
		globalThis.fetch = async () => {
			hitNetwork = true;
			return makeJsonResponse({ ok: true });
		};
		await assert.rejects(
			() =>
				saveBotConfigApi({
					channel: "whatsapp",
					provider: "green_api",
					greenApiInstanceId: "   ",
					isActive: true,
				}),
			(err: unknown) => err instanceof HttpResponseError && err.status === 400,
		);
		assert.equal(hitNetwork, false);

		// 403 RBAC DoctorsNotAllowed propagates verbatim
		globalThis.fetch = async () =>
			makeJsonResponse({ error: "DoctorsNotAllowed", message: "Врачам это действие закрыто." }, 403);
		await assert.rejects(
			() =>
				saveBotConfigApi({
					channel: "whatsapp",
					provider: "green_api",
					greenApiInstanceId: "1109988776",
					greenApiToken: "secret-api-token",
					isActive: true,
				}),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 403 &&
				err.message.includes("Врачам это действие закрыто"),
		);

		// 200 with invalid response shape must throw 502 (never fake success)
		globalThis.fetch = async () => makeJsonResponse({ ok: false, error: "SaveFailed" }, 200);
		await assert.rejects(
			() =>
				saveBotConfigApi({
					channel: "whatsapp",
					provider: "green_api",
					greenApiInstanceId: "1109988776",
					isActive: false,
				}),
			(err: unknown) => err instanceof HttpResponseError && err.status === 502,
		);
	});

	it("verifyTelegramBotTokenApi checks token, rejects invalid/503/empty tokens, strips admin-secret, and forwards AbortSignal", async () => {
		const seen: Array<{
			url: string;
			method: string;
			idemp?: string | undefined;
			adminSecret?: string | undefined;
			body: Record<string, unknown>;
		}> = [];

		globalThis.fetch = async (input, init) => {
			const parsed: unknown = JSON.parse(typeof init?.body === "string" ? init.body : "{}");
			seen.push({
				url: String(input),
				method: init?.method ?? "POST",
				idemp: getHeaderCaseInsensitive(init?.headers, "idempotency-key"),
				adminSecret: getHeaderCaseInsensitive(init?.headers, "x-dente-admin-secret"),
				body: typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
					? (parsed as Record<string, unknown>)
					: {},
			});
			return makeJsonResponse({
				ok: true,
				id: 999111,
				username: "real_clinic_bot",
				firstName: "Клиника",
			});
		};

		const verified = await verifyTelegramBotTokenApi(" 123456:TEST_TOKEN ", {
			headers: { "x-dente-admin-secret": "must-strip" },
		});
		assert.deepEqual(verified, {
			ok: true,
			id: 999111,
			username: "real_clinic_bot",
			firstName: "Клиника",
		});
		assert.equal(seen[0]?.url, "/api/telegram/bot/verify");
		assert.equal(seen[0]?.method, "POST");
		assert.equal(seen[0]?.adminSecret, undefined);
		assert.ok(seen[0]?.idemp && UUID_RE.test(seen[0].idemp));
		assert.deepEqual(seen[0]?.body, { token: "123456:TEST_TOKEN" });

		// Empty token fails locally (400) without network call
		let called = false;
		globalThis.fetch = async () => {
			called = true;
			return makeJsonResponse({ ok: true });
		};
		await assert.rejects(
			() => verifyTelegramBotTokenApi("   "),
			(err: unknown) => err instanceof HttpResponseError && err.status === 400,
		);
		assert.equal(called, false);

		// Invalid token (HTTP 400 from Telegram getMe)
		globalThis.fetch = async () =>
			makeJsonResponse({ ok: false, error: "Unauthorized" }, 400);
		await assert.rejects(
			() => verifyTelegramBotTokenApi("bad:token"),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 400 &&
				err.message.includes("Unauthorized"),
		);

		// HTTP 200 with ok:false must never be treated as verified and must preserve server reason (status 400)
		globalThis.fetch = async () =>
			makeJsonResponse({ ok: false, error: "Неверный формат ключа" }, 200);
		await assert.rejects(
			() => verifyTelegramBotTokenApi("bad:token"),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 400 &&
				err.message.includes("Неверный формат ключа"),
		);

		// 503 network outage
		globalThis.fetch = async () =>
			makeJsonResponse({ message: "Шлюз недоступен" }, 503);
		await assert.rejects(
			() => verifyTelegramBotTokenApi("123:ABC"),
			(err: unknown) => err instanceof HttpResponseError && err.status === 503,
		);

		// AbortSignal propagation
		const ctrl = new AbortController();
		ctrl.abort();
		globalThis.fetch = async (_input, init) => {
			if (init?.signal?.aborted) {
				const abortErr = new Error("Aborted");
				abortErr.name = "AbortError";
				throw abortErr;
			}
			return makeJsonResponse({ ok: true });
		};
		await assert.rejects(
			() => verifyTelegramBotTokenApi("123:ABC", { signal: ctrl.signal }),
			(err: unknown) => err instanceof Error && err.name === "AbortError",
		);
	});

	it("parseSavedBotConfigsPayload handles cloud_api vs green_api and rejects invalid shapes", () => {
		assert.equal(parseSavedBotConfigsPayload(undefined), null);
		assert.equal(parseSavedBotConfigsPayload(42), null);

		const parsed = parseSavedBotConfigsPayload({
			whatsapp: {
				provider: "cloud_api",
				phoneNumberId: "10987654",
				tokenMasked: "   ",
				isActive: false,
				isEnabled: false,
			},
		});
		assert.deepEqual(parsed, {
			whatsapp: {
				isActive: false,
				hasToken: false,
				provider: "cloud_api",
				phoneNumberId: "10987654",
				isEnabled: false,
			},
		});
	});

	it("live UI mounts verify-token, Green-API bridges, and missing-contact warning without phantom statuses", () => {
		useAppStore.setState({
			clinicProfileDraft: {
				...originalClinicProfileDraft,
				clinicName: "",
				address: "",
				phone: "",
			},
		});

		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const tgHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: queryClient },
				React.createElement(TelegramChannelPanel, {
					publicWebhookBaseUrl: "",
				}),
			),
		);
		assert.ok(tgHtml.includes('data-testid="telegram-verify-token-btn"'), "Проверка ключа обязана быть видна и без HTTPS-адреса");
		assert.ok(tgHtml.includes('data-testid="telegram-verify-token-input"'));
		assert.equal(/<button[^>]*\sdisabled(?==|[\s>])/i.test(tgHtml), false);

		const bridgesHtml = renderToStaticMarkup(React.createElement(MessengerBridgesSettingsCard));
		assert.ok(bridgesHtml.includes("Wazzup24"));
		assert.equal(bridgesHtml.includes("Green-API подключён"), false);

		const modalHtml = renderToStaticMarkup(
			React.createElement(TelegramStudioModal, {
				isOpen: true,
				onClose: () => {},
				initialChannel: "telegram",
			}),
		);
		assert.ok(modalHtml.includes('data-testid="bot-export-missing-contacts-warning"'));
		assert.ok(modalHtml.includes('data-testid="bot-studio-clinic-phone-input"'));
		assert.ok(modalHtml.includes('data-testid="bot-studio-clinic-address-input"'));
		assert.equal(/<button[^>]*\sdisabled(?==|[\s>])/i.test(modalHtml), false);
	});
});
