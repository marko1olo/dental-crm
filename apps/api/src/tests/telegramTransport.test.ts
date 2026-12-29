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
	buildVisitReminderText,
	downloadTelegramFile,
	editTelegramMessageText,
	getTelegramFile,
	MAX_TELEGRAM_FILE_BYTES,
	sendTelegramPhotoMessage,
	sendTelegramTextMessage,
	sendVisitCancellationNotification,
	sendVisitConfirmationReceipt,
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

	test("encodes botToken in URL, enforces 20MB download limit (Content-Length & stream), blocks traversal, and respects clinicTimezone", async () => {
		const origFetch = globalThis.fetch;
		const seenUrls: string[] = [];
		const specialToken = "123456:token/with?special#chars";
		const encodedToken = encodeURIComponent(specialToken);
		try {
			globalThis.fetch = async (input) => {
				const url = String(input);
				seenUrls.push(url);
				if (url.includes("/getFile")) {
					return new Response(
						JSON.stringify({ ok: true, result: { file_id: "f1", file_unique_id: "u1", file_path: "voice/msg_1.ogg" } }),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				}
				return new Response(JSON.stringify({ ok: true, result: { message_id: 99 } }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			};

			await sendTelegramTextMessage({ botToken: specialToken, chatId: "42", text: "Напоминание о визите." });
			const fileInfo = await getTelegramFile({ botToken: specialToken, fileId: "f1" });
			assert.equal(fileInfo.ok, true);
			assert.ok(seenUrls[0]?.includes(`/bot${encodedToken}/sendMessage`));
			assert.ok(seenUrls[1]?.includes(`/bot${encodedToken}/getFile`));

			// Path traversal & query injection rejected BEFORE fetch
			seenUrls.length = 0;
			for (const badPath of ["../secret", "voice/../../etc/passwd", "voice/a?b=c", "voice/%2e%2e/secret", "/etc/passwd"]) {
				const res = await downloadTelegramFile({ botToken: specialToken, filePath: badPath });
				assert.equal(res.ok, false, `Expected rejection for "${badPath}"`);
			}
			assert.equal(seenUrls.length, 0);

			// Content-Length > 20 MB rejected immediately
			globalThis.fetch = async (input) => {
				seenUrls.push(String(input));
				return new Response(new Uint8Array([1, 2, 3]), {
					status: 200,
					headers: { "content-length": String(MAX_TELEGRAM_FILE_BYTES + 1) },
				});
			};
			const oversizedHeaderRes = await downloadTelegramFile({ botToken: specialToken, filePath: "voice/big.ogg" });
			assert.equal(oversizedHeaderRes.ok, false);
			if (!oversizedHeaderRes.ok) {
				assert.match(oversizedHeaderRes.error, /20 МБ/);
			}
			assert.ok(seenUrls[0]?.includes(`/file/bot${encodedToken}/voice/big.ogg`));

			// Stream > 20 MB without Content-Length stops reading and fails closed
			let chunksEmitted = 0;
			const oversizedStream = new ReadableStream<Uint8Array>({
				pull(controller) {
					chunksEmitted += 1;
					controller.enqueue(new Uint8Array(6 * 1024 * 1024));
					if (chunksEmitted >= 6) controller.close();
				},
			});
			globalThis.fetch = async () => new Response(oversizedStream, { status: 200 });
			const oversizedStreamRes = await downloadTelegramFile({ botToken: specialToken, filePath: "voice/stream.ogg" });
			assert.equal(oversizedStreamRes.ok, false);
			if (!oversizedStreamRes.ok) {
				assert.match(oversizedStreamRes.error, /20 МБ/);
			}
			assert.ok(chunksEmitted <= 5);

			// Explicit clinicTimezone changes rendered visit hour across Moscow vs Vladivostok
			const utcIso = "2026-06-15T10:00:00.000Z";
			const mskText = buildVisitReminderText({
				clinicName: "Клиника",
				appointmentStartsAt: utcIso,
				clinicTimezone: "Europe/Moscow",
			});
			const vvoText = buildVisitReminderText({
				clinicName: "Клиника",
				appointmentStartsAt: utcIso,
				clinicTimezone: "Asia/Vladivostok",
			});
			assert.ok(mskText.includes("13:00"), `Expected 13:00 MSK, got: ${mskText}`);
			assert.ok(vvoText.includes("20:00"), `Expected 20:00 VVO, got: ${vvoText}`);

			const sentTexts: string[] = [];
			globalThis.fetch = async (_input, init) => {
				if (typeof init?.body === "string") {
					const parsed = JSON.parse(init.body) as { text?: string };
					if (parsed.text) sentTexts.push(parsed.text);
				}
				return new Response(JSON.stringify({ ok: true, result: { message_id: 101 } }), { status: 200 });
			};
			await sendVisitCancellationNotification({
				botToken: specialToken,
				chatId: "42",
				organizationId: "org-1",
				clinicName: "Клиника",
				appointmentStartsAt: utcIso,
				clinicTimezone: "Asia/Vladivostok",
			});
			await sendVisitConfirmationReceipt({
				botToken: specialToken,
				chatId: "42",
				organizationId: "org-1",
				clinicName: "Клиника",
				appointmentStartsAt: utcIso,
				clinicTimezone: "Europe/Moscow",
			});
			assert.ok(sentTexts[0]?.includes("20:00"));
			assert.ok(sentTexts[1]?.includes("13:00"));
		} finally {
			globalThis.fetch = origFetch;
		}
	});
});
