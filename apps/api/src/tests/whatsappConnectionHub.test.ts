import assert from "node:assert";
import { Writable } from "node:stream";
import { describe, test } from "node:test";
import pino from "pino";
import { bindServerLogger } from "../observability/logger.js";
import {
	generatePairingCode,
	WHATSAPP_GRAPH_API_VERSION,
	WhatsappConnectionHubService,
} from "../services/messaging/whatsappConnectionHub.js";

describe("WhatsApp Connection Hub (QR & WABA Cloud API)", () => {
	const testOrgId = "00000000-0000-0000-0000-000000000001";

	test("generatePairingCode: creates 8-symbol formatted code without ambiguous chars", () => {
		const code = generatePairingCode();
		assert.strictEqual(code.length, 9, "Код сопряжения должен быть длины 9 (8 знаков + дефис)");
		assert.strictEqual(code[4], "-", "Код должен быть разделен дефисом по центру");

		// Символы 0, O, 1, I должны отсутствовать во избежание ошибок ввода персоналом
		assert.ok(!code.includes("0"), "Не должен содержать цифру 0");
		assert.ok(!code.includes("O"), "Не должен содержать букву O");
		assert.ok(!code.includes("1"), "Не должен содержать цифру 1");
		assert.ok(!code.includes("I"), "Не должен содержать букву I");
	});

	test("QR Session Lifecycle: always fails closed with not_configured and never emits fake QR", () => {
		const prevGateway = process.env.WHATSAPP_GATEWAY_URL;
		const prevGreenApi = process.env.GREEN_API_INSTANCE_ID;
		const prevDemo = process.env.DENTE_DEMO_MODE;
		const prevDemoLogin = process.env.DENTE_ALLOW_DEMO_LOGIN;
		const prevDemoShowcase = process.env.DENTE_DEMO_SHOWCASE;
		delete process.env.WHATSAPP_GATEWAY_URL;
		delete process.env.GREEN_API_INSTANCE_ID;
		delete process.env.DENTE_DEMO_MODE;
		delete process.env.DENTE_ALLOW_DEMO_LOGIN;
		delete process.env.DENTE_DEMO_SHOWCASE;

		try {
			const unconf = WhatsappConnectionHubService.startQrSession({
				organizationId: testOrgId,
				pairingPhone: "+7 (999) 000-11-22",
				forceRefresh: true,
			});
			assert.strictEqual(unconf.status, "not_configured");
			assert.strictEqual(unconf.errorCode, "WHATSAPP_QR_GATEWAY_NOT_CONFIGURED");
			assert.strictEqual(unconf.qrSvg, "");
			assert.strictEqual(unconf.qrDataUrl, "");
			assert.strictEqual(unconf.qrPayload, "");
			assert.strictEqual(unconf.pairingCode, "");
			assert.strictEqual(unconf.expiresAt, 0);
			assert.ok(unconf.notConfiguredReason?.includes("Wazzup24"));

			// Even in demo mode or with env gateway hint, never fabricate an unscannable SHA-256 QR.
			process.env.DENTE_DEMO_MODE = "1";
			process.env.WHATSAPP_GATEWAY_URL = "https://gateway.example.test";
			const stillHonest = WhatsappConnectionHubService.startQrSession({
				organizationId: testOrgId,
				forceRefresh: true,
			});
			assert.strictEqual(stillHonest.status, "not_configured");
			assert.strictEqual(stillHonest.qrDataUrl, "");
			assert.strictEqual(stillHonest.qrPayload, "");

			const status = WhatsappConnectionHubService.getQrSessionStatus(testOrgId);
			assert.strictEqual(status.status, "not_configured");
			assert.strictEqual(status.qrDataUrl, null);
			assert.strictEqual(status.qrSvg, null);
			assert.strictEqual(status.pairingCode, null);

			const disconnected = WhatsappConnectionHubService.disconnectQrSession(testOrgId);
			assert.strictEqual(disconnected, true);

			const statusAfterDisconnect = WhatsappConnectionHubService.getQrSessionStatus(testOrgId);
			assert.strictEqual(statusAfterDisconnect.status, "disconnected");
			assert.strictEqual(statusAfterDisconnect.connectedPhone, null);
		} finally {
			if (prevGateway === undefined) delete process.env.WHATSAPP_GATEWAY_URL;
			else process.env.WHATSAPP_GATEWAY_URL = prevGateway;
			if (prevGreenApi === undefined) delete process.env.GREEN_API_INSTANCE_ID;
			else process.env.GREEN_API_INSTANCE_ID = prevGreenApi;
			if (prevDemo === undefined) delete process.env.DENTE_DEMO_MODE;
			else process.env.DENTE_DEMO_MODE = prevDemo;
			if (prevDemoLogin === undefined) delete process.env.DENTE_ALLOW_DEMO_LOGIN;
			else process.env.DENTE_ALLOW_DEMO_LOGIN = prevDemoLogin;
			if (prevDemoShowcase === undefined) delete process.env.DENTE_DEMO_SHOWCASE;
			else process.env.DENTE_DEMO_SHOWCASE = prevDemoShowcase;
		}
	});

	test("testWabaConnection: uses Meta Graph API v25.0 and never fabricates missing fields", async (t) => {
		assert.strictEqual(WHATSAPP_GRAPH_API_VERSION, "v25.0");
		// Meta Graph API v25.0 (v21.0 sunsets 2027-01-21): https://developers.facebook.com/docs/graph-api/changelog/versions
		const fetchMock = t.mock.method(
			globalThis,
			"fetch",
			async (input: string | URL | Request, init?: RequestInit) => {
				const url = String(input);
				const headers = init?.headers as Record<string, string> | undefined;

				assert.ok(
					url.startsWith("https://graph.facebook.com/v25.0/109876543210"),
					`Ожидался запрос к Meta Graph API v25.0, получено: ${url}`,
				);
				assert.equal(headers?.Authorization, "Bearer meta_crm_valid_token");

				return new Response(
					JSON.stringify({
						verified_name: "Стоматологическая Клиника ДЕНТЕ",
						display_phone_number: "+7 (495) 911-20-20",
						quality_rating: "GREEN",
						code_verification_status: "VERIFIED",
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			},
		);

		const validResult = await WhatsappConnectionHubService.testWabaConnection({
			phoneNumberId: "109876543210",
			accessToken: "meta_crm_valid_token",
		});

		assert.strictEqual(validResult.ok, true);
		assert.strictEqual(validResult.verifiedName, "Стоматологическая Клиника ДЕНТЕ");
		assert.strictEqual(validResult.displayPhoneNumber, "+7 (495) 911-20-20");
		assert.strictEqual(validResult.qualityRating, "GREEN");
		assert.strictEqual(validResult.codeVerificationStatus, "VERIFIED");

		// Empty fields from Meta must return null (no fake "GREEN" / "VERIFIED" / clinic name fallbacks).
		fetchMock.mock.mockImplementation(async () => {
			return new Response(JSON.stringify({}), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		});

		const sparseResult = await WhatsappConnectionHubService.testWabaConnection({
			phoneNumberId: "109876543210",
			accessToken: "meta_crm_valid_token",
		});
		assert.strictEqual(sparseResult.ok, true);
		assert.strictEqual(sparseResult.verifiedName, null);
		assert.strictEqual(sparseResult.displayPhoneNumber, null);
		assert.strictEqual(sparseResult.qualityRating, null);
		assert.strictEqual(sparseResult.codeVerificationStatus, null);

		// 2. Ошибка недействительного токена Meta Graph API (HTTP 401)
		fetchMock.mock.mockImplementation(async () => {
			return new Response(
				JSON.stringify({
					error: {
						message: "Error validating access token: Session has expired",
						code: 190,
					},
				}),
				{ status: 401, headers: { "Content-Type": "application/json" } },
			);
		});

		const invalidResult = await WhatsappConnectionHubService.testWabaConnection({
			phoneNumberId: "109876543210",
			accessToken: "test_mock_token_invalid_expired",
		});

		assert.strictEqual(invalidResult.ok, false);
		assert.strictEqual(invalidResult.errorCode, 190);
		assert.ok(invalidResult.errorMessage?.includes("Error validating access token"));

		// 3. Повреждённый JSON при HTTP 200 не должен давать ложный ok: true
		const logLines: string[] = [];
		const sink = new Writable({
			write(chunk, _encoding, callback) {
				logLines.push(Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk));
				callback();
			},
		});
		bindServerLogger(pino({ level: "debug" }, sink));
		try {
			fetchMock.mock.mockImplementation(async () => {
				return new Response("<html>Broken Proxy HTML</html>", {
					status: 200,
					headers: { "Content-Type": "text/html" },
				});
			});

			const corruptedResult = await WhatsappConnectionHubService.testWabaConnection({
				phoneNumberId: "109876543210",
				accessToken: "meta_crm_valid_token",
			});

			assert.strictEqual(corruptedResult.ok, false);
			assert.strictEqual(corruptedResult.errorCode, 200);
			assert.ok(corruptedResult.errorMessage?.includes("некорректный JSON-ответ"));
			assert.ok(
				logLines.some((line) => line.includes("Failed to parse HTTP response JSON")),
				`Expected warn log for corrupted JSON response, got: ${logLines.join("\n")}`,
			);
		} finally {
			bindServerLogger(null);
		}
	});
});
