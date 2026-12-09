import assert from "node:assert";
import { afterEach, describe, mock, test } from "node:test";
import type { FastifyBaseLogger } from "fastify";
import {
	bindServerLogger,
	redactInlineUrlSecrets,
	safeLogError,
	sanitizeUrlCredentials,
} from "../observability/logger.js";
import {
	editTelegramMessageText,
	sendTelegramPhotoMessage,
	sendTelegramTextMessage,
} from "../telegramTransport.js";

describe("sendTelegramTextMessage", () => {
	const originalFetch = globalThis.fetch;

	function makeFetchMock(
		impl: (input: string | URL | Request, init?: RequestInit) => Promise<Response>,
	): typeof fetch {
		return impl;
	}

	afterEach(() => {
		bindServerLogger(null);
		globalThis.fetch = originalFetch;
		mock.restoreAll();
	});

	const baseInput = {
		botToken: "fake_bot_token",
		chatId: "fake_chat_id",
		text: "Hello, World!",
	};

	test("handles successful response", async () => {
		globalThis.fetch = makeFetchMock(async () => {
			return new Response(JSON.stringify({ result: { message_id: 12345 } }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		});

		const result = await sendTelegramTextMessage(baseInput);

		assert.deepStrictEqual(result, {
			ok: true,
			telegramMessageId: 12345,
			retryAfterSeconds: null,
			errorCode: null,
			errorClass: null,
		});
	});

	test("handles rate limit error (429) with retry_after", async () => {
		globalThis.fetch = makeFetchMock(async () => {
			return new Response(JSON.stringify({ parameters: { retry_after: 42 } }), {
				status: 429,
				headers: { "content-type": "application/json" },
			});
		});

		const result = await sendTelegramTextMessage(baseInput);

		assert.deepStrictEqual(result, {
			ok: false,
			telegramMessageId: null,
			retryAfterSeconds: 42,
			errorCode: 429,
			errorClass: "rate_limited",
		});
	});

	test("handles auth error (401)", async () => {
		globalThis.fetch = makeFetchMock(async () => {
			return new Response(JSON.stringify({}), {
				status: 401,
				headers: { "content-type": "application/json" },
			});
		});

		const result = await sendTelegramTextMessage(baseInput);

		assert.deepStrictEqual(result, {
			ok: false,
			telegramMessageId: null,
			retryAfterSeconds: null,
			errorCode: 401,
			errorClass: "auth",
		});
	});

	test("handles timeout error (AbortError)", async () => {
		globalThis.fetch = makeFetchMock(async () => {
			const error = new DOMException("The operation was aborted", "AbortError");
			throw error;
		});

		const result = await sendTelegramTextMessage(baseInput);

		assert.deepStrictEqual(result, {
			ok: false,
			telegramMessageId: null,
			retryAfterSeconds: null,
			errorCode: null,
			errorClass: "timeout",
		});
	});

	test("handles generic network error", async () => {
		globalThis.fetch = makeFetchMock(async () => {
			throw new Error("Network failure");
		});

		const result = await sendTelegramTextMessage(baseInput);

		assert.deepStrictEqual(result, {
			ok: false,
			telegramMessageId: null,
			retryAfterSeconds: null,
			errorCode: null,
			errorClass: "network",
		});
	});

	test("152-FZ / 323-ФЗ: blocks outgoing message with clinical diagnosis before sending to Telegram socket", async () => {
		let fetchCalled = false;
		globalThis.fetch = makeFetchMock(async () => {
			fetchCalled = true;
			return new Response(JSON.stringify({ result: { message_id: 1 } }), { status: 200 });
		});

		const result = await sendTelegramTextMessage({
			botToken: "fake_token",
			chatId: "12345",
			text: "Здравствуйте, Иван! У вас острый пульпит зуба 46 и кариес. Ждем на лечение.",
		});

		assert.strictEqual(fetchCalled, false, "Запрос к Telegram Bot API не должен выполняться при утечке тайны");
		assert.strictEqual(result.ok, false);
		assert.strictEqual(result.errorClass, "medical_secrecy_violation");
		assert.strictEqual(result.errorCode, 422);
		assert.ok(result.details?.includes("врачебной тайны"));
	});

	test("152-FZ / 323-ФЗ: blocks photo message with clinical diagnosis in caption", async () => {
		let fetchCalled = false;
		globalThis.fetch = makeFetchMock(async () => {
			fetchCalled = true;
			return new Response(JSON.stringify({ result: { message_id: 2 } }), { status: 200 });
		});

		const result = await sendTelegramPhotoMessage({
			botToken: "fake_token",
			chatId: "12345",
			photoUrl: "https://clinic.example.com/xray.jpg",
			caption: "Снимок КЛКТ: обнаружен периодонтит зуба 26 и гранулема.",
		});

		assert.strictEqual(fetchCalled, false);
		assert.strictEqual(result.ok, false);
		assert.strictEqual(result.errorClass, "medical_secrecy_violation");
		assert.strictEqual(result.errorCode, 422);
	});

	test("redacts Telegram botToken in error URLs and never logs chatId or encrypted chatTransportRef", async () => {
		const warnLogs: Array<{ obj: unknown; msg?: string | undefined }> = [];
		const makeLogger = (): FastifyBaseLogger => ({
			level: "info",
			fatal: () => undefined,
			error: () => undefined,
			warn: (obj: unknown, msg?: string) => {
				warnLogs.push({ obj, msg });
			},
			info: () => undefined,
			debug: () => undefined,
			trace: () => undefined,
			silent: () => undefined,
			child: () => makeLogger(),
		});
		bindServerLogger(makeLogger());

		const secretToken = "99887766:AAH_superSecretBotToken_42";
		const secretChatRef = "v1.ivSecretPart.tagSecretPart.cipherChatPayload";

		globalThis.fetch = makeFetchMock(async () => {
			throw new Error(
				`fetch failed for https://api.telegram.org/bot${secretToken}/sendMessage`,
			);
		});

		const sendRes = await sendTelegramTextMessage({
			botToken: secretToken,
			chatId: secretChatRef,
			text: "Напоминаем о визите завтра в 10:00.",
		});
		assert.strictEqual(sendRes.ok, false);
		assert.strictEqual(sendRes.errorClass, "network");

		const editRes = await editTelegramMessageText({
			botToken: secretToken,
			chatId: secretChatRef,
			messageId: 77,
			text: "Обновлённое время приёма: 11:00.",
		});
		assert.strictEqual(editRes.ok, false);
		assert.strictEqual(editRes.errorClass, "network");

		assert.strictEqual(warnLogs.length, 2);
		const serialized = JSON.stringify(warnLogs);
		assert.ok(serialized.includes("api.telegram.org/bot***/sendMessage"));
		assert.ok(!serialized.includes(secretToken));
		assert.ok(!serialized.includes("AAH_superSecretBotToken_42"));
		assert.ok(!serialized.includes(secretChatRef));
		assert.ok(!serialized.includes('"chatId"'));
	});
});

describe("observability logger Telegram bot token redaction", () => {
	test("redactInlineUrlSecrets, sanitizeUrlCredentials, and safeLogError mask /bot<token> and /file/bot<token> without false positives", () => {
		const token = "123456789:BBG_testSecret_Token99";
		const apiErr = new Error(
			`ECONNRESET https://api.telegram.org/bot${token}/getFile?timeout=5`,
		);
		const loggedApiErr = safeLogError(apiErr);
		assert.ok(loggedApiErr.message.includes("api.telegram.org/bot***/getFile"));
		assert.ok(!loggedApiErr.message.includes(token));

		const fileErr = new Error(
			`stream aborted https://api.telegram.org/file/bot${token}/voice/msg.ogg`,
		);
		const loggedFileErr = safeLogError(fileErr);
		assert.ok(loggedFileErr.message.includes("api.telegram.org/file/bot***/voice/msg.ogg"));
		assert.ok(!loggedFileErr.message.includes(token));

		const localBotApiErr = safeLogError({
			url: `https://bot-proxy.clinic.local:8081/bot${token}/sendMessage`,
		});
		assert.ok(localBotApiErr.message.includes("bot-proxy.clinic.local:8081/bot***/sendMessage"));
		assert.ok(!localBotApiErr.message.includes(token));

		const sanitizedUrl = sanitizeUrlCredentials(
			`https://api.telegram.org/bot${token}/sendMessage?key=abc`,
		);
		assert.strictEqual(sanitizedUrl, "https://api.telegram.org/bot***/sendMessage?key=***");

		const unrelatedUrl = redactInlineUrlSecrets(
			"https://example.com/botany/guide?page=2",
		);
		assert.strictEqual(unrelatedUrl, "https://example.com/botany/guide?page=2");
	});
});
